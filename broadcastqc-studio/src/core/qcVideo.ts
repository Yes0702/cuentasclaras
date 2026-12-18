import type { FrameStats, MediaProbe, Preset, QCResult, QCThresholds } from '../types';
import { engine } from './ffmpegEngine';
import { parseProbe } from './probe';
import { analyzeLuma, parseQCLog, type LumaAnalysis } from './qcAnalysis';
import { evaluateVideo, technicalRules, sortIssues } from './qcRules';
import { blobToDataURL, sampleWithVideoElement, statsFromBlob } from './frameSampler';
import { sha256File } from './hash';

export type ProgressFn = (fraction: number, label: string) => void;

const SAMPLE_COUNT = 12;
const MAX_EVIDENCE = 10;

/** Lee metadatos técnicos con FFmpeg (no copia el archivo a memoria). */
export async function probeFile(file: File): Promise<MediaProbe> {
  return engine.run(async (ff) => {
    const input = await engine.mountInput(ff, file);
    try {
      const { logs } = await engine.exec(ff, ['-hide_banner', '-i', input.path]);
      return parseProbe(logs.join('\n'));
    } finally {
      await input.unmount();
    }
  });
}

/** QC completo: una sola pasada de decodificación con todos los detectores. */
export async function runFullVideoQC(
  file: File,
  preset: Preset,
  thresholds: QCThresholds,
  onProgress: ProgressFn,
  knownProbe?: MediaProbe,
): Promise<{ result: QCResult; probe: MediaProbe; posterThumb?: string }> {
  const t0 = performance.now();
  onProgress(0.02, 'Cargando motor de análisis…');
  await engine.load();

  return engine.run(async (ff) => {
    const input = await engine.mountInput(ff, file);
    try {
      let probe = knownProbe;
      if (!probe) {
        onProgress(0.04, 'Leyendo metadatos…');
        const { logs } = await engine.exec(ff, ['-hide_banner', '-i', input.path]);
        probe = parseProbe(logs.join('\n'));
      }
      if (!probe.video) {
        return {
          probe,
          result: {
            analyzedAt: new Date().toISOString(),
            presetId: preset.id,
            issues: technicalRules(probe, preset, thresholds),
            frames: [],
            mode: 'completo' as const,
            elapsedSec: (performance.now() - t0) / 1000,
          },
        };
      }

      const dur = probe.durationSec ?? 0;
      const long = dur > 600;
      const tw = long ? 32 : 64;
      const th = long ? 18 : 36;
      const step = dur > 0 ? dur / SAMPLE_COUNT : 1;
      const offset = step / 2;
      const pixTh = thresholds.blackPixelThreshold.toFixed(2);

      const graph: string[] = [
        `[0:v:0]split=3[q][t][s]`,
        `[q]scale=640:-2,blackdetect=d=${thresholds.blackMinSec}:pix_th=${pixTh},freezedetect=n=${thresholds.freezeNoiseDb}dB:d=${thresholds.freezeMinSec},vfrdet[qo]`,
        `[t]scale=${tw}:${th}:flags=area,format=gray[to]`,
        `[s]select='gte(t\\,${offset.toFixed(3)})*(isnan(prev_selected_t)+gte(t-prev_selected_t\\,${(step * 0.98).toFixed(3)}))',scale=480:-2[so]`,
      ];
      const hasAudio = !!probe.audio;
      if (hasAudio) {
        graph.push(
          `[0:a:0]silencedetect=n=${thresholds.silenceDb}dB:d=${thresholds.silenceMinSec},ebur128=peak=true:framelog=verbose,astats=measure_perchannel=none[ao]`,
        );
      }
      const thr = engine.threadArgs();
      const args = [
        '-hide_banner',
        ...thr,
        '-i',
        input.path,
        '-filter_complex_threads',
        thr[1],
        '-filter_complex',
        graph.join(';'),
        ...thr,
        '-map',
        '[qo]',
        '-f',
        'null',
        '-',
        ...thr,
        '-map',
        '[to]',
        '-fps_mode',
        'passthrough',
        '-f',
        'rawvideo',
        '/luma.raw',
        ...thr,
        '-map',
        '[so]',
        '-fps_mode',
        'vfr',
        '-frames:v',
        String(SAMPLE_COUNT),
        '-q:v',
        '4',
        '/qcframe_%02d.jpg',
      ];
      if (hasAudio) args.push(...thr, '-map', '[ao]', '-f', 'null', '-');

      onProgress(0.06, 'Analizando video y audio…');
      const { logs, code } = await engine.exec(ff, args, (time) => {
        if (dur > 0) onProgress(0.06 + Math.min(0.8, (time / dur) * 0.8), `Analizando… ${Math.min(100, Math.round((time / dur) * 100))}%`);
      });
      if (code !== 0) throw new Error(`FFmpeg terminó con código ${code}. ${logs.slice(-3).join(' ')}`);

      const parsed = parseQCLog(logs, dur);

      onProgress(0.88, 'Detectando frames colados…');
      let luma: LumaAnalysis | undefined;
      try {
        const raw = await engine.readAndDelete(ff, '/luma.raw');
        const n = Math.floor(raw.length / (tw * th));
        // Con CFR se usa el fps nominal (tiempos exactos); si no coincide (VFR), el efectivo.
        const measured = dur > 0 && n > 0 ? n / dur : undefined;
        const nominal = probe.video.fps;
        const effFps = nominal && (!measured || Math.abs(measured - nominal) < 0.5) ? nominal : measured ?? 30;
        luma = analyzeLuma(raw, tw, th, effFps, thresholds.flashMaxFrames);
      } catch (err) {
        console.warn('Sin señal de luminancia', err);
      }

      onProgress(0.9, 'Midiendo exposición y nitidez…');
      const frames: FrameStats[] = [];
      for (let i = 1; i <= SAMPLE_COUNT; i++) {
        const path = `/qcframe_${i.toString().padStart(2, '0')}.jpg`;
        try {
          const data = await engine.readAndDelete(ff, path);
          frames.push(await statsFromBlob(new Blob([data], { type: 'image/jpeg' }), offset + (i - 1) * step));
        } catch {
          break;
        }
      }

      const { issues, audio } = evaluateVideo({ probe, preset, thresholds, log: parsed, luma, frames });

      // Evidencias: captura del instante de cada falla con tiempo.
      onProgress(0.93, 'Capturando evidencias…');
      const timed = issues.filter((i) => i.start !== undefined && i.severity !== 'info').slice(0, MAX_EVIDENCE);
      for (const iss of timed) {
        // -ss antes de -i es preciso al cuadro en FFmpeg 5.x (accurate_seek) y mucho más rápido.
        const isFlash = /colado/.test(iss.title);
        const frameDur = 1 / (probe.video.fps || 30);
        // Para un frame colado se busca un cuarto de frame antes: FFmpeg entrega el primer frame con pts >= t.
        const t = isFlash ? Math.max(0, (iss.start ?? 0) - frameDur / 4) : Math.min((iss.start ?? 0) + 0.15, Math.max(0, dur - 0.05));
        const out = `/evidence.jpg`;
        const r = await engine.exec(ff, [
          '-hide_banner',
          '-nostats',
          ...engine.threadArgs(),
          '-ss',
          t.toFixed(3),
          '-i',
          input.path,
          ...engine.threadArgs(),
          '-frames:v',
          '1',
          '-vf',
          'scale=480:-2',
          '-q:v',
          '4',
          '-y',
          out,
        ]);
        if (r.code === 0) {
          try {
            const data = await engine.readAndDelete(ff, out);
            iss.evidence = await blobToDataURL(new Blob([data], { type: 'image/jpeg' }));
          } catch {
            /* sin evidencia */
          }
        }
      }

      onProgress(0.97, 'Calculando huella SHA-256…');
      const sha256 = await sha256File(file).catch(() => undefined);

      const result: QCResult = {
        analyzedAt: new Date().toISOString(),
        presetId: preset.id,
        issues,
        frames,
        audio,
        vfr: parsed.vfr,
        sha256,
        mode: 'completo',
        elapsedSec: (performance.now() - t0) / 1000,
      };
      const mid = frames[Math.floor(frames.length / 2)];
      return { result, probe, posterThumb: mid?.thumb };
    } finally {
      await input.unmount();
    }
  });
}

/**
 * QC ligero: sin FFmpeg. Usa el reproductor del navegador para metadatos básicos,
 * exposición y nitidez. No detecta negros, congelados, frames colados ni audio.
 */
export async function runLightVideoQC(
  file: File,
  url: string,
  meta: { width?: number; height?: number; durationSec?: number },
  preset: Preset,
  thresholds: QCThresholds,
  onProgress: ProgressFn,
): Promise<QCResult> {
  const t0 = performance.now();
  onProgress(0.1, 'QC ligero: muestreando frames…');
  const probe: MediaProbe = {
    durationSec: meta.durationSec,
    audioStreams: 0,
    raw: '',
    video: meta.width && meta.height
      ? { codec: 'desconocido', width: meta.width, height: meta.height, rotation: 0, isHDR: false, interlaced: false, is10bit: false }
      : undefined,
    totalBitrateKbps: meta.durationSec ? Math.round((file.size * 8) / 1000 / meta.durationSec) : undefined,
  };
  const frames = await sampleWithVideoElement(url, 8).catch(() => []);
  onProgress(0.9, 'Evaluando…');
  const { issues } = evaluateVideo({ probe, preset, thresholds, frames });
  const merged = sortIssues([
    // Sin FFmpeg no se conoce la pista de audio: no se reporta su ausencia.
    ...issues.filter((i) => i.title !== 'Sin pista de audio'),
    {
      id: 'light-mode',
      severity: 'info',
      category: 'tecnico',
      title: 'QC ligero',
      detail: 'Análisis rápido sin motor de video: no se revisaron negros, congelados, frames colados, VFR, códec ni audio. Ejecuta el QC completo (idealmente en un PC) para validar la pieza.',
    },
  ]);
  return {
    analyzedAt: new Date().toISOString(),
    presetId: preset.id,
    issues: merged,
    frames,
    mode: 'ligero',
    elapsedSec: (performance.now() - t0) / 1000,
  };
}
