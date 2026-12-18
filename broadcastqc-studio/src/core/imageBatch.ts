import JSZip from 'jszip';
import type { ImageFormat } from '../types';
import { imageConcurrency, supportsOffscreenCanvas } from './device';
import { processImage, type ImageProcessResult, type ImageSettings } from './imageProcess';
import type { ImageWorkerRequest, ImageWorkerResponse } from './imageWorker';

/**
 * Pool de Web Workers con concurrencia controlada. Si el navegador no tiene
 * OffscreenCanvas (iOS < 16.4), procesa en el hilo principal de a uno.
 */
export class ImagePool {
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private waiting: (() => void)[] = [];
  private pending = new Map<string, { resolve: (r: ImageProcessResult) => void; reject: (e: Error) => void }>();
  readonly useWorkers: boolean;
  readonly size: number;

  constructor(size = imageConcurrency()) {
    this.useWorkers = supportsOffscreenCanvas();
    this.size = this.useWorkers ? size : 1;
    if (this.useWorkers) {
      for (let i = 0; i < this.size; i++) {
        const w = new Worker(new URL('./imageWorker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (e: MessageEvent<ImageWorkerResponse>) => {
          const msg = e.data;
          const p = this.pending.get(msg.id);
          if (!p) return;
          this.pending.delete(msg.id);
          if (msg.ok) {
            const { id: _id, ok: _ok, ...res } = msg;
            p.resolve(res);
          } else p.reject(new Error(msg.error));
          this.release(w);
        };
        this.workers.push(w);
        this.idle.push(w);
      }
    }
  }

  private release(w: Worker): void {
    this.idle.push(w);
    const next = this.waiting.shift();
    next?.();
  }

  private async acquire(): Promise<Worker> {
    while (!this.idle.length) await new Promise<void>((r) => this.waiting.push(r));
    return this.idle.pop()!;
  }

  private mainThreadBusy: Promise<unknown> = Promise.resolve();

  async process(id: string, file: Blob, settings: ImageSettings): Promise<ImageProcessResult> {
    if (!this.useWorkers) {
      const run = this.mainThreadBusy.then(() => processImage(file, settings));
      this.mainThreadBusy = run.catch(() => undefined);
      return run;
    }
    const w = await this.acquire();
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const msg: ImageWorkerRequest = { id, file, settings };
      w.postMessage(msg);
    });
  }

  terminate(): void {
    this.workers.forEach((w) => w.terminate());
    this.workers = [];
    this.idle = [];
    this.pending.forEach((p) => p.reject(new Error('Cancelado')));
    this.pending.clear();
    this.waiting.forEach((r) => r());
    this.waiting = [];
  }
}

export const FORMAT_EXT: Record<ImageFormat, string> = { jpeg: 'jpg', png: 'png', webp: 'webp', avif: 'avif' };

/**
 * Patrón de renombrado: {nombre} nombre original, {n} correlativo (001), {ancho}, {alto}, {fecha}.
 */
export function applyRenamePattern(
  pattern: string,
  ctx: { original: string; index: number; total: number; width: number; height: number; ext: string },
): string {
  const pad = Math.max(3, String(ctx.total).length);
  const base = ctx.original.replace(/\.[^.]+$/, '');
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const name = (pattern.trim() || '{nombre}')
    .replace(/\{nombre\}/g, base)
    .replace(/\{n\}/g, String(ctx.index + 1).padStart(pad, '0'))
    .replace(/\{ancho\}/g, String(ctx.width))
    .replace(/\{alto\}/g, String(ctx.height))
    .replace(/\{fecha\}/g, date)
    .replace(/[\\/:*?"<>|]+/g, '_');
  return `${name}.${ctx.ext}`;
}

/** Evita nombres repetidos dentro del ZIP. */
export function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((n) => {
    const count = seen.get(n) ?? 0;
    seen.set(n, count + 1);
    if (count === 0) return n;
    return n.replace(/(\.[^.]+)$/, `_${count + 1}$1`);
  });
}

export async function buildZip(
  files: { name: string; blob: Blob }[],
  onProgress: (pct: number) => void,
): Promise<Blob> {
  const zip = new JSZip();
  for (const f of files) {
    // Los formatos de imagen ya están comprimidos: STORE es más rápido y usa menos memoria.
    zip.file(f.name, f.blob, { binary: true, compression: 'STORE' });
  }
  return zip.generateAsync({ type: 'blob', streamFiles: true, compression: 'STORE' }, (meta) => onProgress(meta.percent));
}
