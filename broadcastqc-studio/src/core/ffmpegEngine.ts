import { FFmpeg, FFFSType } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';
import { cpuCores, shouldUseMultiThread } from './device';

/**
 * Envoltura única de FFmpeg WASM.
 *  - Un solo núcleo por pestaña; los trabajos se serializan con una cola (mutex).
 *  - Los archivos de entrada se montan con WORKERFS: FFmpeg los lee directamente del
 *    File/Blob sin copiarlos a la memoria WASM (clave para videos grandes en móviles).
 *  - Multihilo cuando hay SharedArrayBuffer; si falla, cae automáticamente a un solo hilo.
 *  - El núcleo multihilo se cae ("function signature mismatch") si FFmpeg pide más hilos que
 *    su pool: por eso todos los comandos llevan -threads explícito (máx. 4, verificado).
 *  - Watchdog: si FFmpeg no escribe nada en STALL_MS, se reinicia el núcleo en vez de colgarse.
 */

const MAX_THREADS = 4;
const STALL_MS = 60_000;

export interface ExecResult {
  code: number;
  logs: string[];
}

type Listener = () => void;

class FFmpegEngine {
  private ffmpeg: FFmpeg | null = null;
  private loadPromise: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private logSink: ((line: string) => void) | null = null;
  private progressSink: ((timeSec: number) => void) | null = null;
  private listeners = new Set<Listener>();

  private forceSingleThread = false;
  private cancelRequested = false;

  loaded = false;
  loading = false;
  multiThread = false;
  busy = false;
  error: string | undefined;

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    this.listeners.forEach((fn) => fn());
  }

  private baseUrl(path: string): string {
    return new URL(path, document.baseURI).href;
  }

  private async loadCore(mt: boolean): Promise<FFmpeg> {
    const ff = new FFmpeg();
    ff.on('log', ({ message }) => this.logSink?.(message));
    ff.on('progress', ({ time }) => {
      // time viene en microsegundos
      if (time > 0) this.progressSink?.(time / 1_000_000);
    });
    const dir = mt ? 'ffmpeg/mt/' : 'ffmpeg/st/';
    const coreURL = await toBlobURL(this.baseUrl(`${dir}ffmpeg-core.js`), 'text/javascript');
    const wasmURL = await toBlobURL(this.baseUrl(`${dir}ffmpeg-core.wasm`), 'application/wasm');
    if (mt) {
      const workerURL = await toBlobURL(this.baseUrl(`${dir}ffmpeg-core.worker.js`), 'text/javascript');
      await ff.load({ coreURL, wasmURL, workerURL });
    } else {
      await ff.load({ coreURL, wasmURL });
    }
    return ff;
  }

  load(): Promise<void> {
    if (this.loadPromise) return this.loadPromise;
    this.loading = true;
    this.error = undefined;
    this.emit();
    this.loadPromise = (async () => {
      const wantMT = shouldUseMultiThread() && !this.forceSingleThread;
      try {
        this.ffmpeg = await this.loadCore(wantMT);
        this.multiThread = wantMT;
      } catch (err) {
        if (!wantMT) throw err;
        console.warn('[FFmpeg] Falló el núcleo multihilo, usando un solo hilo.', err);
        this.ffmpeg = await this.loadCore(false);
        this.multiThread = false;
      }
      this.loaded = true;
    })()
      .catch((err: unknown) => {
        this.error = `No se pudo cargar el motor de video: ${err instanceof Error ? err.message : String(err)}`;
        this.loadPromise = null;
        throw err;
      })
      .finally(() => {
        this.loading = false;
        this.emit();
      });
    return this.loadPromise;
  }

  /** Argumentos de hilos seguros para el núcleo cargado. */
  threadArgs(): string[] {
    return ['-threads', String(this.multiThread ? Math.min(MAX_THREADS, cpuCores()) : 1)];
  }

  /** Ejecuta una tarea con acceso exclusivo al núcleo. Si falla en multihilo, reintenta en un hilo. */
  run<T>(task: (ff: FFmpeg) => Promise<T>): Promise<T> {
    const next = this.queue.then(async () => {
      this.cancelRequested = false;
      await this.load();
      if (!this.ffmpeg) throw new Error('Motor FFmpeg no disponible');
      this.busy = true;
      this.emit();
      try {
        try {
          return await task(this.ffmpeg);
        } catch (err) {
          if (!this.multiThread || this.cancelRequested) throw err;
          console.warn('[FFmpeg] Falló en multihilo; se reintenta con un solo hilo.', err);
          this.terminate();
          this.forceSingleThread = true;
          await this.load();
          if (!this.ffmpeg) throw err;
          this.busy = true;
          this.emit();
          return await task(this.ffmpeg);
        }
      } finally {
        this.busy = false;
        this.logSink = null;
        this.progressSink = null;
        this.emit();
      }
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Ejecuta un comando capturando el log. Debe llamarse dentro de run(). */
  async exec(
    ff: FFmpeg,
    args: string[],
    onProgress?: (timeSec: number) => void,
    onLog?: (line: string) => void,
  ): Promise<ExecResult> {
    const logs: string[] = [];
    this.logSink = (line) => {
      logs.push(line);
      onLog?.(line);
    };
    this.progressSink = onProgress ?? null;
    let last = Date.now();
    let stalled = false;
    const sink = this.logSink;
    this.logSink = (line) => {
      last = Date.now();
      sink(line);
    };
    const timer = setInterval(() => {
      if (Date.now() - last > STALL_MS) {
        stalled = true;
        clearInterval(timer);
        this.terminate();
      }
    }, 5000);
    try {
      const code = await ff.exec(args);
      return { code, logs };
    } catch (err) {
      if (stalled) throw new Error('El motor de video dejó de responder y se reinició. Prueba de nuevo o usa un PC.');
      if (this.cancelRequested) throw new Error('Cancelado por el usuario');
      throw err;
    } finally {
      clearInterval(timer);
      this.logSink = null;
      this.progressSink = null;
    }
  }

  /**
   * Monta un File en /in/<nombre seguro> sin copiarlo a memoria y devuelve la ruta.
   * El nombre se normaliza para que FFmpeg no lo confunda con un protocolo.
   */
  async mountInput(ff: FFmpeg, file: File): Promise<{ path: string; unmount: () => Promise<void> }> {
    const ext = (/\.([a-z0-9]{1,5})$/i.exec(file.name)?.[1] ?? 'bin').toLowerCase();
    const mountPoint = `/in_${Math.random().toString(36).slice(2, 8)}`;
    const safeName = `input.${ext}`;
    const renamed = new File([file], safeName, { type: file.type });
    await ff.createDir(mountPoint);
    await ff.mount(FFFSType.WORKERFS, { files: [renamed] }, mountPoint);
    return {
      path: `${mountPoint}/${safeName}`,
      unmount: async () => {
        try {
          await ff.unmount(mountPoint);
          await ff.deleteDir(mountPoint);
        } catch {
          /* ignorar */
        }
      },
    };
  }

  async readAndDelete(ff: FFmpeg, path: string): Promise<Uint8Array> {
    const data = (await ff.readFile(path)) as Uint8Array;
    try {
      await ff.deleteFile(path);
    } catch {
      /* ignorar */
    }
    return data;
  }

  /** Cancelación pedida por el usuario (no dispara el reintento en un hilo). */
  cancel(): void {
    this.cancelRequested = true;
    this.terminate();
  }

  /** Reinicia el núcleo (aborta el trabajo en curso). */
  terminate(): void {
    if (this.ffmpeg) {
      this.ffmpeg.terminate();
      this.ffmpeg = null;
    }
    this.loaded = false;
    this.loadPromise = null;
    this.busy = false;
    this.emit();
  }
}

export const engine = new FFmpegEngine();
