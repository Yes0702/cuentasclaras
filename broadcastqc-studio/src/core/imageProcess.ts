import type { FitMode, ImageFormat } from '../types';
import { frameStatsFromRGBA } from './qcAnalysis';

export interface ImageSettings {
  sizeMode: 'exact' | 'percent';
  width: number;
  height: number;
  percent: number;
  fit: FitMode;
  background: string;
  noUpscale: boolean;
  format: ImageFormat;
  quality: number; // 1–100
}

export interface ImageProcessResult {
  blob: Blob;
  thumb: Blob;
  srcW: number;
  srcH: number;
  outW: number;
  outH: number;
  stats: { meanLuma: number; highClipPct: number; lowClipPct: number; sharpness: number; lumaStd: number };
}

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function createCanvas(w: number, h: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function ctxOf(c: AnyCanvas, readback = false): Ctx2D {
  const ctx = c.getContext('2d', { willReadFrequently: readback, alpha: true }) as Ctx2D | null;
  if (!ctx) throw new Error('Canvas 2D no disponible');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

const MIME: Record<ImageFormat, string> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
};

function canvasToBlob(c: AnyCanvas, format: ImageFormat, quality: number): Promise<Blob> {
  const type = MIME[format];
  const q = Math.min(1, Math.max(0.01, quality / 100));
  if ('convertToBlob' in c) return c.convertToBlob({ type, quality: q });
  return new Promise((resolve, reject) =>
    (c as HTMLCanvasElement).toBlob((b) => (b ? resolve(b) : reject(new Error('No se pudo codificar'))), type, q),
  );
}

/** Comprueba si el navegador puede codificar el formato (AVIF/WEBP varían por navegador). */
export async function canEncode(format: ImageFormat): Promise<boolean> {
  try {
    const c = createCanvas(2, 2);
    ctxOf(c).fillRect(0, 0, 2, 2);
    const b = await canvasToBlob(c, format, 80);
    return b.type === MIME[format];
  } catch {
    return false;
  }
}

/** Escalado en pasos de 1/2 para evitar aliasing al reducir mucho (fotos de 48 MP → 1080p). */
function drawHighQuality(ctx: Ctx2D, src: CanvasImageSource, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void {
  let source: CanvasImageSource = src;
  let w = sw;
  let h = sh;
  while (w / 2 > dw * 1.05 && h / 2 > dh * 1.05) {
    const nw = Math.round(w / 2);
    const nh = Math.round(h / 2);
    const tmp = createCanvas(nw, nh);
    ctxOf(tmp).drawImage(source, 0, 0, w, h, 0, 0, nw, nh);
    source = tmp as CanvasImageSource;
    w = nw;
    h = nh;
  }
  ctx.drawImage(source, 0, 0, w, h, dx, dy, dw, dh);
}

export async function processImage(file: Blob, s: ImageSettings): Promise<ImageProcessResult> {
  const bmp = await createImageBitmap(file);
  try {
    const srcW = bmp.width;
    const srcH = bmp.height;

    // Estadísticas de QC sobre una versión reducida.
    const aw = Math.min(480, srcW);
    const ah = Math.max(1, Math.round((srcH / srcW) * aw));
    const ac = createCanvas(aw, ah);
    const actx = ctxOf(ac, true);
    actx.drawImage(bmp, 0, 0, aw, ah);
    const stats = frameStatsFromRGBA(actx.getImageData(0, 0, aw, ah).data, aw, ah);

    // Dimensiones de salida
    let W = s.sizeMode === 'percent' ? Math.round((srcW * s.percent) / 100) : s.width;
    let H = s.sizeMode === 'percent' ? Math.round((srcH * s.percent) / 100) : s.height;
    let fit: FitMode = s.sizeMode === 'percent' ? 'stretch' : s.fit;
    if (s.noUpscale && s.sizeMode === 'exact' && srcW <= W && srcH <= H) {
      // No agrandar: se conserva el tamaño original (solo cambia formato/calidad).
      W = srcW;
      H = srcH;
      fit = 'stretch';
    }
    W = Math.max(1, W);
    H = Math.max(1, H);

    const out = createCanvas(W, H);
    const ctx = ctxOf(out);
    const needsBg = s.format === 'jpeg' || fit === 'contain';
    if (needsBg) {
      ctx.fillStyle = s.background;
      ctx.fillRect(0, 0, W, H);
    }

    const coverScale = Math.max(W / srcW, H / srcH);
    const containScale = Math.min(W / srcW, H / srcH);

    if (fit === 'stretch') {
      drawHighQuality(ctx, bmp, srcW, srcH, 0, 0, W, H);
    } else if (fit === 'cover') {
      const cw = W / coverScale;
      const ch = H / coverScale;
      const sx = (srcW - cw) / 2;
      const sy = (srcH - ch) / 2;
      const crop = createCanvas(Math.round(cw), Math.round(ch));
      ctxOf(crop).drawImage(bmp, sx, sy, cw, ch, 0, 0, Math.round(cw), Math.round(ch));
      drawHighQuality(ctx, crop as CanvasImageSource, Math.round(cw), Math.round(ch), 0, 0, W, H);
    } else {
      if (fit === 'contain-blur') {
        // Fondo difuminado: reducir mucho y volver a ampliar (rápido y compatible con Safari).
        const tw = Math.max(8, Math.round(W / 24));
        const th = Math.max(8, Math.round(H / 24));
        const tiny = createCanvas(tw, th);
        const tctx = ctxOf(tiny);
        const bw = srcW * Math.max(tw / srcW, th / srcH);
        const bh = srcH * Math.max(tw / srcW, th / srcH);
        tctx.drawImage(bmp, (tw - bw) / 2, (th - bh) / 2, bw, bh);
        ctx.drawImage(tiny as CanvasImageSource, 0, 0, tw, th, 0, 0, W, H);
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.fillRect(0, 0, W, H);
      }
      const dw = Math.round(srcW * containScale);
      const dh = Math.round(srcH * containScale);
      drawHighQuality(ctx, bmp, srcW, srcH, Math.round((W - dw) / 2), Math.round((H - dh) / 2), dw, dh);
    }

    const blob = await canvasToBlob(out, s.format, s.quality);

    const tw = 160;
    const th = Math.max(1, Math.round((H / W) * tw));
    const tc = createCanvas(tw, th);
    ctxOf(tc).drawImage(out as CanvasImageSource, 0, 0, W, H, 0, 0, tw, th);
    const thumb = await canvasToBlob(tc, 'jpeg', 70);

    // Liberar memoria de los canvas grandes lo antes posible.
    out.width = out.height = 1;
    ac.width = ac.height = 1;

    return { blob, thumb, srcW, srcH, outW: W, outH: H, stats };
  } finally {
    bmp.close();
  }
}
