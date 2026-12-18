import type { AudioStats, FrameStats, MediaProbe, Preset, QCIssue, QCStatus, QCThresholds } from '../types';
import type { LumaAnalysis, ParsedQCLog } from './qcAnalysis';
import { aspectLabel, formatTime } from './format';

let counter = 0;
const issue = (i: Omit<QCIssue, 'id'>): QCIssue => ({ id: `iss-${++counter}`, ...i });

const EDGE_SEC = 0.6; // margen al inicio/fin donde un negro corto suele ser un fundido intencional

export interface VideoQCInput {
  probe: MediaProbe;
  preset: Preset;
  thresholds: QCThresholds;
  log?: ParsedQCLog;
  luma?: LumaAnalysis;
  frames: FrameStats[];
}

export function statusFromIssues(issues: QCIssue[]): QCStatus {
  if (issues.some((i) => i.severity === 'critical')) return 'rejected';
  if (issues.some((i) => i.severity === 'warning')) return 'warnings';
  return 'approved';
}

/** Reglas técnicas que solo necesitan metadatos (sirven también para el QC ligero). */
export function technicalRules(probe: MediaProbe, preset: Preset, thresholds: QCThresholds): QCIssue[] {
  const out: QCIssue[] = [];
  const v = probe.video;
  const dur = probe.durationSec;

  if (!v) {
    out.push(issue({ severity: 'critical', category: 'tecnico', title: 'Sin pista de video', detail: 'El archivo no contiene una pista de video reconocible.' }));
    return out;
  }

  // ----- Orientación y relación de aspecto -----
  const rotated = v.rotation === 90 || v.rotation === 270;
  const w = rotated ? v.height : v.width;
  const h = rotated ? v.width : v.height;
  const srcVertical = h > w;
  const dstVertical = preset.height > preset.width;
  const srcRatio = w / h;
  const dstRatio = preset.width / preset.height;

  if (srcVertical !== dstVertical && Math.abs(srcRatio - 1) > 0.05) {
    out.push(
      issue({
        severity: 'critical',
        category: 'tecnico',
        title: 'Orientación incompatible',
        detail: `El video es ${srcVertical ? 'vertical' : 'horizontal'} (${aspectLabel(w, h)}) y la pantalla destino es ${dstVertical ? 'vertical' : 'horizontal'} (${aspectLabel(preset.width, preset.height)}). Convertirlo dejará franjas grandes o recortará contenido: lo correcto es pedir la pieza en el formato de la pantalla.`,
        fixable: false,
      }),
    );
  } else if (Math.abs(srcRatio - dstRatio) / dstRatio > 0.03) {
    out.push(
      issue({
        severity: 'warning',
        category: 'tecnico',
        title: 'Relación de aspecto distinta',
        detail: `Origen ${aspectLabel(w, h)}, destino ${aspectLabel(preset.width, preset.height)}. Al convertir se agregarán franjas o se recortará según el encuadre elegido (${preset.fit}).`,
        fixable: true,
      }),
    );
  }

  if (v.rotation !== 0) {
    out.push(
      issue({
        severity: 'warning',
        category: 'tecnico',
        title: `Rotación por metadatos (${v.rotation}°)`,
        detail: 'El video depende de una etiqueta de rotación (típico de celulares). Muchos players de señalización la ignoran y lo muestran girado. La conversión aplica la rotación a los píxeles.',
        fixable: true,
      }),
    );
  }

  // ----- Resolución -----
  const scaleRatio = Math.min(w / preset.width, h / preset.height);
  if (scaleRatio < 0.5) {
    out.push(issue({ severity: 'critical', category: 'video', title: 'Resolución muy baja', detail: `${w}×${h} es menos de la mitad del destino ${preset.width}×${preset.height}. Se verá pixelado en pantalla; solicitar archivo en mayor resolución.`, fixable: false }));
  } else if (scaleRatio < 0.9) {
    out.push(issue({ severity: 'warning', category: 'video', title: 'Resolución menor al destino', detail: `${w}×${h} deberá ampliarse a ${preset.width}×${preset.height}; puede perder nitidez.`, fixable: true }));
  } else if (w !== preset.width || h !== preset.height) {
    out.push(issue({ severity: 'info', category: 'tecnico', title: 'Resolución distinta', detail: `${w}×${h} → se ajustará a ${preset.width}×${preset.height}.`, fixable: true }));
  }

  // ----- Códec / formato de píxel / HDR / entrelazado -----
  const codec = v.codec.toLowerCase();
  const expected = preset.videoCodec === 'h265' ? 'hevc' : preset.videoCodec;
  if (codec !== expected && codec !== 'desconocido') {
    const unusual = !['h264', 'hevc', 'vp9', 'vp8', 'av1'].includes(codec);
    out.push(
      issue({
        severity: unusual ? 'critical' : 'warning',
        category: 'tecnico',
        title: `Códec ${v.codec.toUpperCase()}`,
        detail: unusual
          ? `El códec ${v.codec} (p. ej. ProRes, MPEG-2, mjpeg) no es apto para reproducción directa en players. Debe convertirse a ${preset.videoCodec.toUpperCase()}.`
          : `Se esperaba ${preset.videoCodec.toUpperCase()}. Algunos players no decodifican ${v.codec.toUpperCase()} por hardware.`,
        fixable: true,
      }),
    );
  }
  if (v.pixFmt && !/^yuvj?420p$/.test(v.pixFmt)) {
    out.push(
      issue({
        severity: v.is10bit || /422|444|rgb|gbr|yuva/.test(v.pixFmt) ? 'critical' : 'warning',
        category: 'tecnico',
        title: `Formato de píxel ${v.pixFmt}`,
        detail: 'Los players y decodificadores por hardware esperan 8 bits 4:2:0 (yuv420p). Con 10 bits, 4:2:2 o 4:4:4 el video puede no reproducirse o trabarse.',
        fixable: true,
      }),
    );
  }
  if (v.isHDR) {
    out.push(
      issue({
        severity: 'critical',
        category: 'video',
        title: 'Video HDR (BT.2020 / PQ / HLG)',
        detail: 'Grabado en HDR (común en iPhone). En pantallas SDR se verá lavado o con colores incorrectos. Solicitar exportación SDR Rec.709: el motor del navegador no puede hacer mapeo de tonos de forma fiable.',
        fixable: false,
      }),
    );
  }
  if (v.interlaced) {
    out.push(issue({ severity: 'warning', category: 'video', title: 'Video entrelazado', detail: 'Se verán "peines" en movimientos en pantallas progresivas. La conversión aplica desentrelazado.', fixable: true }));
  }

  // ----- Frame rate -----
  if (v.fps && Math.abs(v.fps - preset.fps) > 0.1 && Math.abs(v.fps - preset.fps * 1000 / 1001) > 0.02) {
    out.push(issue({ severity: v.fps < 20 ? 'warning' : 'info', category: 'tecnico', title: `Frame rate ${v.fps} fps`, detail: `El destino es ${preset.fps} fps CFR.${v.fps < 20 ? ' Un frame rate bajo produce movimiento entrecortado.' : ''}`, fixable: true }));
  }

  // ----- Bitrate por píxel -----
  const vKbps = v.bitrateKbps ?? (probe.totalBitrateKbps ? probe.totalBitrateKbps - (probe.audio?.bitrateKbps ?? 0) : undefined);
  if (vKbps && v.width && v.height) {
    const fps = v.fps || 30;
    const bpp = (vKbps * 1000) / (v.width * v.height * fps);
    const factor = codec === 'hevc' || codec === 'vp9' || codec === 'av1' ? 0.6 : 1;
    const min = thresholds.minBitsPerPixel * factor;
    if (bpp < min / 2) {
      out.push(issue({ severity: 'critical', category: 'video', title: 'Bitrate muy bajo (falsa alta definición)', detail: `${(vKbps / 1000).toFixed(2)} Mbps para ${v.width}×${v.height}@${fps} = ${bpp.toFixed(3)} bits/píxel. Probable pixelado o bloques; volver a convertir no recupera calidad. Pedir un archivo de mayor calidad.`, fixable: false }));
    } else if (bpp < min) {
      out.push(issue({ severity: 'warning', category: 'video', title: 'Bitrate bajo', detail: `${(vKbps / 1000).toFixed(2)} Mbps = ${bpp.toFixed(3)} bits/píxel. Escenas con mucho movimiento pueden pixelarse. Revisar visualmente.`, fixable: false }));
    }
  }

  // ----- Duración del spot -----
  if (dur !== undefined && preset.allowedDurations.length) {
    const nearest = preset.allowedDurations.reduce((a, b) => (Math.abs(b - dur) < Math.abs(a - dur) ? b : a));
    const delta = dur - nearest;
    if (Math.abs(delta) > preset.durationToleranceSec) {
      out.push(
        issue({
          severity: Math.abs(delta) > 1 ? 'critical' : 'warning',
          category: 'contenido',
          title: 'Duración fuera de pauta',
          detail: `Dura ${dur.toFixed(2)} s; la pauta más cercana es ${nearest} s (${delta > 0 ? '+' : ''}${delta.toFixed(2)} s). Duraciones permitidas: ${preset.allowedDurations.join(', ')} s. Puede cortarse el final o quedar negro en el bloque.`,
          fixable: false,
        }),
      );
    }
  }

  // ----- Contenedor -----
  if (probe.container && !/mp4|mov/.test(probe.container) && preset.container !== 'webm') {
    out.push(issue({ severity: 'warning', category: 'tecnico', title: `Contenedor ${probe.container.split(',')[0]}`, detail: `Se recomienda ${preset.container.toUpperCase()}.`, fixable: true }));
  }

  // ----- Audio (metadatos) -----
  if (!probe.audio) {
    out.push(
      issue({
        severity: preset.audioRequired ? 'critical' : 'info',
        category: 'audio',
        title: 'Sin pista de audio',
        detail: preset.audioRequired ? 'Este destino requiere audio.' : 'Correcto para pantallas sin sonido.',
        fixable: preset.audioRequired,
      }),
    );
  } else {
    if (probe.audio.sampleRate && probe.audio.sampleRate !== preset.audioSampleRate) {
      out.push(issue({ severity: 'info', category: 'audio', title: `Audio a ${probe.audio.sampleRate / 1000} kHz`, detail: `Se remuestreará a ${preset.audioSampleRate / 1000} kHz.`, fixable: true }));
    }
    if (!['aac'].includes(probe.audio.codec) && preset.container !== 'webm') {
      out.push(issue({ severity: 'info', category: 'audio', title: `Audio ${probe.audio.codec}`, detail: 'Se recomienda AAC. La conversión lo corrige.', fixable: true }));
    }
  }
  return out;
}

export function evaluateVideo(input: VideoQCInput): { issues: QCIssue[]; audio?: AudioStats } {
  const { probe, preset, thresholds, log, luma, frames } = input;
  const issues = technicalRules(probe, preset, thresholds);
  const dur = probe.durationSec ?? 0;

  if (log) {
    for (const b of log.black) {
      const atEdge = b.start <= EDGE_SEC || (dur > 0 && b.end >= dur - EDGE_SEC);
      const full = dur > 0 && b.duration >= dur * 0.9;
      issues.push(
        issue({
          severity: full ? 'critical' : atEdge ? (b.duration > 1 ? 'warning' : 'info') : 'critical',
          category: 'video',
          title: full ? 'Video completamente negro' : atEdge ? 'Negro al inicio/fin' : 'Lapso en negro',
          detail: `${formatTime(b.start)} → ${formatTime(b.end)} (${b.duration.toFixed(2)} s).${atEdge && !full ? ' Suele ser un fundido intencional; verificar que no recorte el spot.' : ''}`,
          start: b.start,
          end: b.end,
        }),
      );
    }
    for (const f of log.freeze) {
      const blackOverlap = log.black.some((b) => b.start <= f.start + 0.1 && b.end >= f.end - 0.1);
      if (blackOverlap) continue; // un negro también "congela": ya se reporta como negro
      issues.push(
        issue({
          severity: preset.allowStaticFrames ? 'info' : 'warning',
          category: 'video',
          title: 'Imagen congelada',
          detail: `${formatTime(f.start)} → ${formatTime(f.end)} (${f.duration.toFixed(2)} s) sin cambios.${preset.allowStaticFrames ? ' Puede ser una placa estática intencional.' : ' Verificar que no sea un error de exportación.'}`,
          start: f.start,
          end: f.end,
        }),
      );
    }
    if (log.vfr?.detected) {
      issues.push(issue({ severity: 'warning', category: 'tecnico', title: 'Frame rate variable (VFR)', detail: `${(log.vfr.vfrRatio * 100).toFixed(1)}% de los frames tienen duración irregular (típico de celulares y grabaciones de pantalla). Puede causar desincronía o tirones en el player. La conversión lo pasa a CFR.`, fixable: true }));
    }

    if (probe.audio) {
      const silences = log.silence.filter((s) => s.duration >= thresholds.silenceMinSec);
      const fullSilence = dur > 0 && silences.some((s) => s.duration >= dur * 0.95);
      if (fullSilence) {
        issues.push(issue({ severity: preset.audioRequired ? 'critical' : 'info', category: 'audio', title: 'Pista de audio muda', detail: 'Hay pista de audio pero está en silencio todo el video.' }));
      } else {
        for (const s of silences) {
          const atEdge = s.start <= EDGE_SEC || s.end >= dur - EDGE_SEC;
          issues.push(
            issue({
              severity: preset.audioRequired && !atEdge ? 'warning' : 'info',
              category: 'audio',
              title: 'Silencio prolongado',
              detail: `${formatTime(s.start)} → ${formatTime(s.end)} (${s.duration.toFixed(1)} s) por debajo de ${thresholds.silenceDb} dB.`,
              start: s.start,
              end: s.end,
            }),
          );
        }
      }
    }
  }

  // ----- Audio: sonoridad y clipping -----
  let audio: AudioStats | undefined;
  if (log?.loudness || log?.astats) {
    audio = {
      integratedLufs: log.loudness?.integrated,
      truePeakDb: log.loudness?.truePeak,
      lra: log.loudness?.lra,
      peakDb: log.astats?.peakDb,
      rmsDb: log.astats?.rmsDb,
    };
    const I = audio.integratedLufs;
    if (I !== undefined && I > -69) {
      const delta = I - preset.loudnessTarget;
      if (delta < -6) issues.push(issue({ severity: 'warning', category: 'audio', title: 'Audio muy bajo', detail: `Sonoridad ${I.toFixed(1)} LUFS (objetivo ${preset.loudnessTarget} LUFS). Se escuchará bajo frente a otros spots. La normalización lo corrige.`, fixable: true }));
      else if (delta > 4) issues.push(issue({ severity: 'warning', category: 'audio', title: 'Audio muy alto', detail: `Sonoridad ${I.toFixed(1)} LUFS (objetivo ${preset.loudnessTarget} LUFS). Sonará notablemente más fuerte que el resto de la pauta.`, fixable: true }));
      else if (Math.abs(delta) > 2) issues.push(issue({ severity: 'info', category: 'audio', title: 'Sonoridad fuera del objetivo', detail: `${I.toFixed(1)} LUFS vs ${preset.loudnessTarget} LUFS (±2 LU).`, fixable: true }));
    }
    const clipped =
      (log.astats?.flatFactor ?? 0) > 0.5 ||
      Math.max(Math.abs(log.astats?.maxLevel ?? 0), Math.abs(log.astats?.minLevel ?? 0)) >= 0.999;
    if (clipped) {
      issues.push(issue({ severity: 'warning', category: 'audio', title: 'Saturación (clipping)', detail: 'Se detectaron muestras recortadas a 0 dBFS: distorsión audible. La normalización baja el nivel pero no elimina la distorsión ya grabada.', fixable: false }));
    } else if ((audio.truePeakDb ?? -99) > -1) {
      issues.push(issue({ severity: 'info', category: 'audio', title: 'Pico verdadero alto', detail: `True peak ${audio.truePeakDb?.toFixed(1)} dBTP (> -1 dBTP recomendado).`, fixable: true }));
    }
  }

  // ----- Frames colados / cortes -----
  if (luma) {
    for (const f of luma.flashes) {
      issues.push(
        issue({
          severity: 'critical',
          category: 'video',
          title: f.frames === 1 ? 'Frame colado (flash frame)' : `${f.frames} frames colados`,
          detail: `En ${formatTime(f.start)} aparece${f.frames > 1 ? 'n' : ''} ${f.frames} frame${f.frames > 1 ? 's' : ''} ajeno${f.frames > 1 ? 's' : ''} a la escena (salto visual). Típico de un error de edición.`,
          start: f.start,
          end: f.end,
        }),
      );
    }
    if (dur > 4 && luma.cuts.length / dur > 2.5) {
      issues.push(issue({ severity: 'info', category: 'contenido', title: 'Cortes muy rápidos', detail: `${luma.cuts.length} cortes en ${dur.toFixed(1)} s (${(luma.cuts.length / dur).toFixed(1)}/s). Verificar que el ritmo sea intencional y legible en pantalla.` }));
    }
  }

  // ----- Exposición y nitidez (frames muestreados) -----
  const meaningful = frames.filter((f) => f.meanLuma > 12 && f.meanLuma < 245);
  if (meaningful.length >= 3) {
    const dark = meaningful.filter((f) => f.meanLuma < 45).length / meaningful.length;
    const burned = meaningful.filter((f) => f.highClipPct > 20).length / meaningful.length;
    if (dark > 0.5) issues.push(issue({ severity: 'warning', category: 'video', title: 'Video muy oscuro', detail: `${Math.round(dark * 100)}% de las muestras tienen luminancia media muy baja. En pantallas LED de exterior se perderá el detalle.` }));
    if (burned > 0.3) issues.push(issue({ severity: 'warning', category: 'video', title: 'Sobreexposición', detail: `${Math.round(burned * 100)}% de las muestras tienen más del 20% de píxeles quemados (blanco puro).` }));
    const sharp = meaningful.map((f) => f.sharpness).sort((a, b) => a - b);
    const median = sharp[Math.floor(sharp.length / 2)];
    if (median < 20) {
      issues.push(issue({ severity: 'warning', category: 'video', title: 'Posible desenfoque', detail: `La nitidez media de las muestras es baja (índice ${median.toFixed(0)}). Puede ser un video ampliado o desenfocado. Es una medida orientativa: confirmar visualmente.` }));
    }
  }

  return { issues: sortIssues(issues), audio };
}

const sevOrder: Record<string, number> = { critical: 0, warning: 1, info: 2 };
export function sortIssues(list: QCIssue[]): QCIssue[] {
  return [...list].sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity] || (a.start ?? 0) - (b.start ?? 0));
}

/** QC de imagen fija contra el destino. */
export function evaluateImage(
  width: number,
  height: number,
  sizeBytes: number,
  stats: { sharpness: number; meanLuma: number; highClipPct: number; lumaStd: number },
  preset: Preset,
): QCIssue[] {
  const out: QCIssue[] = [];
  const srcVertical = height > width;
  const dstVertical = preset.height > preset.width;
  const srcRatio = width / height;
  const dstRatio = preset.width / preset.height;
  if (srcVertical !== dstVertical && Math.abs(srcRatio - 1) > 0.05) {
    out.push(issue({ severity: 'critical', category: 'imagen', title: 'Orientación incompatible', detail: `Imagen ${aspectLabel(width, height)} para pantalla ${aspectLabel(preset.width, preset.height)}.` }));
  } else if (Math.abs(srcRatio - dstRatio) / dstRatio > 0.03) {
    out.push(issue({ severity: 'warning', category: 'imagen', title: 'Relación de aspecto distinta', detail: `${aspectLabel(width, height)} vs ${aspectLabel(preset.width, preset.height)}: habrá franjas o recorte.`, fixable: true }));
  }
  const ratio = Math.min(width / preset.width, height / preset.height);
  if (ratio < 0.5) out.push(issue({ severity: 'critical', category: 'imagen', title: 'Resolución muy baja', detail: `${width}×${height} para destino ${preset.width}×${preset.height}.` }));
  else if (ratio < 0.9) out.push(issue({ severity: 'warning', category: 'imagen', title: 'Resolución menor al destino', detail: `${width}×${height} se ampliará a ${preset.width}×${preset.height}.` }));
  if (stats.lumaStd > 8 && stats.sharpness < 20) out.push(issue({ severity: 'warning', category: 'imagen', title: 'Posible desenfoque', detail: `Índice de nitidez ${stats.sharpness.toFixed(0)} (orientativo).` }));
  if (stats.highClipPct > 30) out.push(issue({ severity: 'info', category: 'imagen', title: 'Áreas quemadas', detail: `${stats.highClipPct.toFixed(0)}% de píxeles en blanco puro.` }));
  if (sizeBytes > 15 * 1024 * 1024) out.push(issue({ severity: 'info', category: 'imagen', title: 'Archivo pesado', detail: 'Más de 15 MB: conviene comprimir antes de cargar al player.', fixable: true }));
  return sortIssues(out);
}
