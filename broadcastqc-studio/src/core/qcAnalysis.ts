/**
 * Interpretación de logs de filtros FFmpeg y análisis de la señal de luminancia.
 * Funciones puras (sin DOM) para poder probarlas fuera del navegador.
 */

export interface Interval {
  start: number;
  end: number;
  duration: number;
}

export interface ParsedQCLog {
  black: Interval[];
  freeze: Interval[];
  silence: Interval[];
  vfr?: { vfrRatio: number; detected: boolean };
  loudness?: { integrated?: number; lra?: number; truePeak?: number };
  astats?: { peakDb?: number; rmsDb?: number; flatFactor?: number; maxLevel?: number; minLevel?: number };
}

export function parseQCLog(lines: string[], durationSec?: number): ParsedQCLog {
  const out: ParsedQCLog = { black: [], freeze: [], silence: [] };
  let freezeStart: number | undefined;
  let silenceStart: number | undefined;
  let inEbur = false;
  let inAstatsOverall = false;
  const loud: NonNullable<ParsedQCLog['loudness']> = {};
  const ast: NonNullable<ParsedQCLog['astats']> = {};

  for (const line of lines) {
    const b = /black_start:\s*(-?[\d.]+)\s+black_end:\s*(-?[\d.]+)\s+black_duration:\s*([\d.]+)/.exec(line);
    if (b) {
      out.black.push({ start: +b[1], end: +b[2], duration: +b[3] });
      continue;
    }
    const fs = /freezedetect\.freeze_start:\s*([\d.]+)/.exec(line);
    if (fs) {
      freezeStart = +fs[1];
      continue;
    }
    const fe = /freezedetect\.freeze_end:\s*([\d.]+)/.exec(line);
    if (fe && freezeStart !== undefined) {
      out.freeze.push({ start: freezeStart, end: +fe[1], duration: +fe[1] - freezeStart });
      freezeStart = undefined;
      continue;
    }
    const ss = /silence_start:\s*(-?[\d.]+)/.exec(line);
    if (ss) {
      silenceStart = Math.max(0, +ss[1]);
      continue;
    }
    const se = /silence_end:\s*([\d.]+)\s*\|\s*silence_duration:\s*([\d.]+)/.exec(line);
    if (se) {
      const end = +se[1];
      out.silence.push({ start: silenceStart ?? end - +se[2], end, duration: +se[2] });
      silenceStart = undefined;
      continue;
    }
    const vfr = /VFR:\s*([\d.]+|-?nan)\s*\((\d+)\/(\d+)\)/.exec(line);
    if (vfr && +vfr[3] > 0) {
      const ratio = +vfr[2] / +vfr[3];
      out.vfr = { vfrRatio: ratio, detected: ratio > 0.02 };
      continue;
    }
    if (/ebur128.*Summary:/.test(line)) {
      inEbur = true;
      continue;
    }
    if (inEbur) {
      const i = /^\s*I:\s*(-?[\d.]+|-inf) LUFS/.exec(line);
      if (i) loud.integrated = i[1] === '-inf' ? -70 : +i[1];
      const lra = /^\s*LRA:\s*([\d.]+) LU/.exec(line);
      if (lra) loud.lra = +lra[1];
      const pk = /^\s*Peak:\s*(-?[\d.]+|-inf) dBFS/.exec(line);
      if (pk) {
        loud.truePeak = pk[1] === '-inf' ? -70 : +pk[1];
        inEbur = false;
      }
      continue;
    }
    if (/astats.*\] Overall/.test(line)) {
      inAstatsOverall = true;
      continue;
    }
    if (inAstatsOverall) {
      const m = /\] ([A-Za-z ]+): (-?[\d.]+|-?inf)/.exec(line);
      if (m) {
        const val = /inf/.test(m[2]) ? (m[2].startsWith('-') ? -Infinity : Infinity) : +m[2];
        switch (m[1].trim()) {
          case 'Peak level dB':
            ast.peakDb = val;
            break;
          case 'RMS level dB':
            ast.rmsDb = val;
            break;
          case 'Flat factor':
            ast.flatFactor = val;
            break;
          case 'Max level':
            ast.maxLevel = val;
            break;
          case 'Min level':
            ast.minLevel = val;
            break;
          case 'Number of samples':
            inAstatsOverall = false;
            break;
        }
      }
    }
  }
  // Intervalos abiertos al final del archivo.
  if (freezeStart !== undefined && durationSec)
    out.freeze.push({ start: freezeStart, end: durationSec, duration: durationSec - freezeStart });
  if (silenceStart !== undefined && durationSec)
    out.silence.push({ start: silenceStart, end: durationSec, duration: durationSec - silenceStart });
  if (Object.keys(loud).length) out.loudness = loud;
  if (Object.keys(ast).length) out.astats = ast;
  return out;
}

export interface LumaAnalysis {
  frameCount: number;
  /** Frames "colados": segmento corto distinto a ambos vecinos, con vecinos similares entre sí. */
  flashes: { start: number; end: number; frames: number; index: number }[];
  /** Cortes de escena (cambios bruscos entre frames consecutivos). */
  cuts: number[];
  /** Luma media por segundo (0–255), útil para gráficos de exposición. */
  lumaPerSecond: number[];
  meanLuma: number;
  /** Proporción de frames prácticamente idénticos al anterior (contenido estático). */
  staticRatio: number;
}

/**
 * Analiza frames en escala de grises muy reducidos (p. ej. 64×36) concatenados en `raw`.
 * Diferencias en escala 0–100 (media de |a−b| / 255 × 100).
 */
export function analyzeLuma(
  raw: Uint8Array,
  w: number,
  h: number,
  fps: number,
  maxFlashFrames = 3,
  cutThreshold = 14,
  similarThreshold = 6,
): LumaAnalysis {
  const size = w * h;
  const n = Math.floor(raw.length / size);
  const frame = (i: number) => raw.subarray(i * size, (i + 1) * size);
  const diff = (a: number, b: number): number => {
    const fa = frame(a);
    const fb = frame(b);
    let sum = 0;
    for (let k = 0; k < size; k++) sum += Math.abs(fa[k] - fb[k]);
    return (sum / size / 255) * 100;
  };

  const means = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const f = frame(i);
    let s = 0;
    for (let k = 0; k < size; k++) s += f[k];
    means[i] = s / size;
  }
  const consecutive = new Float32Array(n);
  let staticCount = 0;
  for (let i = 1; i < n; i++) {
    consecutive[i] = diff(i - 1, i);
    if (consecutive[i] < 0.4) staticCount++;
  }

  const flashes: LumaAnalysis['flashes'] = [];
  const flashFrames = new Set<number>();
  for (let i = 1; i < n - 1; i++) {
    if (consecutive[i] < cutThreshold) continue;
    for (let len = 1; len <= maxFlashFrames && i + len < n; len++) {
      const exitIdx = i + len;
      if (consecutive[exitIdx] < cutThreshold) continue;
      // Antes y después del segmento deben parecerse entre sí.
      if (diff(i - 1, exitIdx) > similarThreshold) continue;
      // El interior del segmento debe ser coherente.
      if (len > 1 && diff(i, exitIdx - 1) > cutThreshold) continue;
      flashes.push({ index: i, frames: len, start: i / fps, end: exitIdx / fps });
      for (let k = i; k <= exitIdx; k++) flashFrames.add(k);
      i = exitIdx;
      break;
    }
  }

  const cuts: number[] = [];
  for (let i = 1; i < n; i++) {
    if (consecutive[i] >= cutThreshold && !flashFrames.has(i)) cuts.push(i / fps);
  }

  const perSec: number[] = [];
  const step = Math.max(1, Math.round(fps));
  for (let i = 0; i < n; i += step) {
    let s = 0;
    let c = 0;
    for (let k = i; k < Math.min(n, i + step); k++) {
      s += means[k];
      c++;
    }
    perSec.push(c ? s / c : 0);
  }
  let total = 0;
  for (let i = 0; i < n; i++) total += means[i];

  return {
    frameCount: n,
    flashes,
    cuts,
    lumaPerSecond: perSec,
    meanLuma: n ? total / n : 0,
    staticRatio: n > 1 ? staticCount / (n - 1) : 0,
  };
}

/** Estadísticas de un frame RGBA: luma media, % recortado y nitidez (varianza del Laplaciano). */
export function frameStatsFromRGBA(
  data: Uint8ClampedArray | Uint8Array,
  w: number,
  h: number,
): { meanLuma: number; highClipPct: number; lowClipPct: number; sharpness: number; lumaStd: number } {
  const gray = new Float32Array(w * h);
  let sum = 0;
  let sumSq = 0;
  let high = 0;
  let low = 0;
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    const y = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
    gray[i] = y;
    sum += y;
    sumSq += y * y;
    if (y >= 250) high++;
    if (y <= 5) low++;
  }
  const count = gray.length;
  const mean = sum / count;
  const std = Math.sqrt(Math.max(0, sumSq / count - mean * mean));

  let lSum = 0;
  let lSumSq = 0;
  let lCount = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = gray[i - w] + gray[i + w] + gray[i - 1] + gray[i + 1] - 4 * gray[i];
      lSum += lap;
      lSumSq += lap * lap;
      lCount++;
    }
  }
  const lMean = lCount ? lSum / lCount : 0;
  const sharpness = lCount ? lSumSq / lCount - lMean * lMean : 0;

  return {
    meanLuma: mean,
    highClipPct: (high / count) * 100,
    lowClipPct: (low / count) * 100,
    sharpness,
    lumaStd: std,
  };
}
