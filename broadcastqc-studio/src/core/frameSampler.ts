import type { FrameStats } from '../types';
import { frameStatsFromRGBA } from './qcAnalysis';

const ANALYSIS_WIDTH = 480;

function makeCanvas(w: number, h: number): { ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D; toDataURL: () => Promise<string> } {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D no disponible');
    return { ctx, toDataURL: async () => c.toDataURL('image/jpeg', 0.72) };
  }
  const oc = new OffscreenCanvas(w, h);
  const ctx = oc.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('OffscreenCanvas 2D no disponible');
  return {
    ctx,
    toDataURL: async () => {
      const blob = await oc.convertToBlob({ type: 'image/jpeg', quality: 0.72 });
      return blobToDataURL(blob);
    },
  };
}

export function blobToDataURL(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Calcula estadísticas de un frame (JPG/PNG) y genera miniatura. */
export async function statsFromImageSource(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  time: number,
  withThumb = true,
): Promise<FrameStats> {
  const w = Math.min(ANALYSIS_WIDTH, srcW);
  const h = Math.max(1, Math.round((srcH / srcW) * w));
  const { ctx, toDataURL } = makeCanvas(w, h);
  ctx.drawImage(source, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const s = frameStatsFromRGBA(data, w, h);
  return {
    time,
    meanLuma: s.meanLuma,
    highClipPct: s.highClipPct,
    lowClipPct: s.lowClipPct,
    sharpness: s.sharpness,
    lumaStd: s.lumaStd,
    thumb: withThumb ? await toDataURL() : undefined,
  };
}

export async function statsFromBlob(blob: Blob, time: number): Promise<FrameStats> {
  const bmp = await createImageBitmap(blob);
  try {
    return await statsFromImageSource(bmp, bmp.width, bmp.height, time);
  } finally {
    bmp.close();
  }
}

/** Carga metadatos básicos con el reproductor del navegador (rápido, sin FFmpeg). */
export function loadVideoElement(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.playsInline = true;
    v.crossOrigin = 'anonymous';
    const timer = setTimeout(() => reject(new Error('timeout')), 15000);
    v.onloadedmetadata = () => {
      clearTimeout(timer);
      resolve(v);
    };
    v.onerror = () => {
      clearTimeout(timer);
      reject(new Error('El navegador no puede decodificar este video'));
    };
    v.src = url;
  });
}

export function seekVideo(v: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('seek timeout')), 8000);
    const done = () => {
      clearTimeout(timer);
      v.removeEventListener('seeked', done);
      resolve();
    };
    v.addEventListener('seeked', done);
    v.currentTime = Math.max(0, Math.min(t, (v.duration || t) - 0.05));
  });
}

/** Muestras de frames usando el reproductor del navegador (QC ligero). */
export async function sampleWithVideoElement(url: string, count: number): Promise<FrameStats[]> {
  const v = await loadVideoElement(url);
  const out: FrameStats[] = [];
  const dur = v.duration;
  if (!Number.isFinite(dur) || dur <= 0) return out;
  // Safari necesita datos cargados antes de dibujar.
  v.preload = 'auto';
  for (let i = 0; i < count; i++) {
    const t = ((i + 0.5) / count) * dur;
    try {
      await seekVideo(v, t);
      out.push(await statsFromImageSource(v, v.videoWidth, v.videoHeight, t));
    } catch {
      /* continuar con el resto */
    }
  }
  v.removeAttribute('src');
  v.load();
  return out;
}

export async function videoThumbnail(url: string): Promise<{ thumb?: string; width: number; height: number; duration: number } | null> {
  try {
    const v = await loadVideoElement(url);
    const res = { width: v.videoWidth, height: v.videoHeight, duration: v.duration, thumb: undefined as string | undefined };
    try {
      await seekVideo(v, Math.min(1, v.duration * 0.1));
      const w = 320;
      const h = Math.round((v.videoHeight / v.videoWidth) * w) || 180;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d')?.drawImage(v, 0, 0, w, h);
      res.thumb = c.toDataURL('image/jpeg', 0.7);
    } catch {
      /* sin miniatura */
    }
    v.removeAttribute('src');
    v.load();
    return res.width ? res : null;
  } catch {
    return null;
  }
}
