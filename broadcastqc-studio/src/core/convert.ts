import type { ConvertOptions, MediaProbe, OutputFile, Preset, QCResult } from '../types';
import { engine } from './ffmpegEngine';
import { safeBaseName } from './format';
import { parseProbe } from './probe';

export type EncodeSpeed = 'ultrafast' | 'veryfast' | 'medium';

export interface ConvertJob {
  file: File;
  probe?: MediaProbe;
  qc?: QCResult;
  options: ConvertOptions;
  speed: EncodeSpeed;
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Peso estimado de salida en bytes (bitrate objetivo × duración). */
export function estimateOutputBytes(preset: Preset, durationSec: number | undefined, audio: boolean): number | undefined {
  if (!durationSec) return undefined;
  const kbps = preset.videoBitrateKbps + (audio ? preset.audioBitrateKbps : 0);
  return Math.round(((kbps * 1000) / 8) * durationSec * 1.02);
}

function fitFilter(p: Preset, inLabel: string, outLabel: string): string {
  const W = even(p.width);
  const H = even(p.height);
  switch (p.fit) {
    case 'stretch':
      return `[${inLabel}]scale=${W}:${H},setsar=1[${outLabel}]`;
    case 'cover':
      return `[${inLabel}]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1[${outLabel}]`;
    case 'contain-blur': {
      // Fondo difuminado calculado a baja resolución para que sea rápido en WASM.
      const bw = even(W / 8);
      const bh = even(H / 8);
      return [
        `[${inLabel}]split=2[bgsrc][fgsrc]`,
        `[bgsrc]scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},boxblur=8:2,scale=${W}:${H},eq=brightness=-0.08[bg]`,
        `[fgsrc]scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2[fg]`,
        `[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[${outLabel}]`,
      ].join(';');
    }
    case 'contain':
    default:
      return `[${inLabel}]scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1[${outLabel}]`;
  }
}

/** Construye los argumentos de FFmpeg para convertir según el preset. */
export function buildConvertArgs(inputPath: string, outputPath: string, job: ConvertJob, threads: string[] = []): string[] {
  const { options, probe, qc } = job;
  const p = options.preset;
  const v = probe?.video;
  const fps = p.fps;
  const pre: string[] = [];
  const chain: string[] = [];

  // 1) Correcciones de origen
  if (v?.interlaced) chain.push('yadif=mode=send_frame');
  // Nota: no se hace mapeo de tonos HDR→SDR: zscale provoca una excepción en el núcleo WASM.
  // 2) Rotación/volteo manual (la rotación por metadatos la aplica FFmpeg automáticamente)
  if (options.rotation === 90) chain.push('transpose=1');
  if (options.rotation === 180) chain.push('hflip,vflip');
  if (options.rotation === 270) chain.push('transpose=2');
  if (options.flipH) chain.push('hflip');
  if (options.flipV) chain.push('vflip');
  // 3) Frame rate constante
  chain.push(`fps=${fps}`);

  const pre0 = chain.length ? `[0:v:0]${chain.join(',')}[v0]` : `[0:v:0]null[v0]`;
  const graph = [pre0, fitFilter(p, 'v0', 'v1'), `[v1]format=yuv420p[vout]`];

  // Recorte temporal
  if (options.trimStart && options.trimStart > 0) pre.push('-ss', options.trimStart.toFixed(3));
  const args: string[] = ['-hide_banner', ...threads, ...pre, '-i', inputPath];

  // Audio
  const hasAudio = !!probe?.audio;
  const wantAudio = options.audioMode !== 'mute' && (hasAudio || p.audioRequired);
  let audioGraph = '';
  if (wantAudio) {
    const afilters: string[] = [];
    if (hasAudio) {
      if (options.audioMode === 'normalize') {
        const I = qc?.audio?.integratedLufs;
        const tp = qc?.audio?.truePeakDb;
        if (I !== undefined && I > -60 && tp !== undefined) {
          // Normalización estática (2 pasadas: la medición ya se hizo en el QC). Conserva la dinámica.
          const gain = p.loudnessTarget - I;
          afilters.push(`volume=${gain.toFixed(2)}dB`);
          if (tp + gain > -1.5) afilters.push('alimiter=limit=0.84:level=false');
        } else {
          afilters.push(`loudnorm=I=${p.loudnessTarget}:TP=-1.5:LRA=11`);
        }
      }
      if (options.volumeDb !== 0) afilters.push(`volume=${options.volumeDb}dB`);
      afilters.push(`aresample=${p.audioSampleRate}`);
      audioGraph = `[0:a:0]${afilters.join(',')}[aout]`;
    } else {
      // Destino exige audio y el archivo no tiene: pista silenciosa.
      args.push('-f', 'lavfi', '-i', `anullsrc=r=${p.audioSampleRate}:cl=stereo`);
      audioGraph = `[1:a]anull[aout]`;
    }
    graph.push(audioGraph);
  }

  if (threads.length) args.push('-filter_complex_threads', threads[1]);
  args.push('-filter_complex', graph.join(';'), ...threads, '-map', '[vout]');
  if (wantAudio) args.push('-map', '[aout]');

  // Duración
  if (options.trimEnd && options.trimEnd > (options.trimStart ?? 0)) {
    args.push('-t', (options.trimEnd - (options.trimStart ?? 0)).toFixed(3));
  } else if (wantAudio && !hasAudio) {
    args.push('-shortest');
  }

  // Video
  const kb = p.videoBitrateKbps;
  const gop = Math.round(fps * 2);
  if (p.videoCodec === 'h264') {
    args.push('-c:v', 'libx264', '-preset', job.speed, '-profile:v', p.h264Profile, '-pix_fmt', 'yuv420p');
    args.push('-g', String(gop), '-keyint_min', String(Math.round(fps)), '-sc_threshold', '0');
    if (p.rateControl === 'cbr') {
      args.push('-b:v', `${kb}k`, '-minrate', `${kb}k`, '-maxrate', `${kb}k`, '-bufsize', `${kb}k`, '-x264-params', 'nal-hrd=cbr:force-cfr=1');
    } else {
      args.push('-b:v', `${kb}k`, '-maxrate', `${Math.round(kb * 1.5)}k`, '-bufsize', `${kb * 2}k`);
    }
  } else if (p.videoCodec === 'h265') {
    args.push('-c:v', 'libx265', '-preset', job.speed, '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1');
    const vbv = p.rateControl === 'cbr' ? `vbv-maxrate=${kb}:vbv-bufsize=${kb}` : `vbv-maxrate=${Math.round(kb * 1.5)}:vbv-bufsize=${kb * 2}`;
    args.push('-b:v', `${kb}k`, '-x265-params', `keyint=${gop}:min-keyint=${Math.round(fps)}:${vbv}:log-level=error`);
  } else {
    args.push('-c:v', 'libvpx', '-b:v', `${kb}k`, '-deadline', 'realtime', '-cpu-used', job.speed === 'medium' ? '4' : '8', '-pix_fmt', 'yuv420p', '-g', String(gop));
    if (p.rateControl === 'cbr') args.push('-minrate', `${kb}k`, '-maxrate', `${kb}k`);
  }
  args.push('-fps_mode', 'cfr', '-r', String(fps));

  if (wantAudio) {
    // libvorbis: libopus provoca un fallo de memoria en el núcleo WASM al pasar de mono a estéreo.
    if (p.container === 'webm') args.push('-c:a', 'libvorbis', '-b:a', `${Math.min(p.audioBitrateKbps, 192)}k`, '-ar', String(p.audioSampleRate), '-ac', '2');
    else args.push('-c:a', 'aac', '-b:a', `${p.audioBitrateKbps}k`, '-ar', String(p.audioSampleRate), '-ac', '2');
  } else {
    args.push('-an');
  }

  if (p.container === 'mp4' || p.container === 'mov') args.push('-movflags', '+faststart');
  args.push('-map_metadata', '-1', '-y', outputPath);
  return args;
}

export function outputName(file: File, preset: Preset): string {
  return `${safeBaseName(file.name)}_${preset.width}x${preset.height}_${preset.fps}fps.${preset.container}`;
}

const MIME: Record<string, string> = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };

export async function convertVideo(
  job: ConvertJob,
  onProgress: (fraction: number, label: string) => void,
): Promise<OutputFile> {
  await engine.load();
  if (job.options.preset.videoCodec === 'h265' && !engine.multiThread) {
    throw new Error('H.265 solo está disponible con el motor multihilo (PC con Chrome/Edge/Firefox). En este dispositivo usa H.264.');
  }
  return engine.run(async (ff) => {
    const input = await engine.mountInput(ff, job.file);
    const outPath = `/out.${job.options.preset.container}`;
    try {
      if (!job.probe) {
        // Sin metadatos no sabríamos si hay audio, HDR o entrelazado: se leen antes de convertir.
        onProgress(0, 'Leyendo metadatos…');
        const { logs } = await engine.exec(ff, ['-hide_banner', '-i', input.path]);
        job = { ...job, probe: parseProbe(logs.join('\n')) };
      }
      const totalDur =
        job.options.trimEnd && job.options.trimEnd > (job.options.trimStart ?? 0)
          ? job.options.trimEnd - (job.options.trimStart ?? 0)
          : (job.probe?.durationSec ?? 0) - (job.options.trimStart ?? 0);
      const args = buildConvertArgs(input.path, outPath, job, engine.threadArgs());
      const { code, logs } = await engine.exec(ff, args, (t) => {
        if (totalDur > 0) onProgress(Math.min(0.99, t / totalDur), `Convirtiendo… ${Math.min(99, Math.round((t / totalDur) * 100))}%`);
      });
      if (code !== 0) {
        const tail = logs.filter((l) => /error|invalid|failed/i.test(l)).slice(-3).join(' · ');
        throw new Error(`La conversión falló (código ${code}). ${tail}`);
      }
      const data = await engine.readAndDelete(ff, outPath);
      const name = outputName(job.file, job.options.preset);
      const blob = new Blob([data], { type: MIME[job.options.preset.container] ?? 'video/mp4' });
      onProgress(1, 'Listo');
      return { name, blob, url: URL.createObjectURL(blob) };
    } finally {
      await input.unmount();
    }
  });
}

/** Extrae un frame a resolución completa en PNG (herramienta "captura"). */
export async function extractFrame(file: File, timeSec: number): Promise<Blob> {
  await engine.load();
  return engine.run(async (ff) => {
    const input = await engine.mountInput(ff, file);
    try {
      const th = engine.threadArgs();
      const { code } = await engine.exec(ff, ['-hide_banner', '-nostats', ...th, '-ss', timeSec.toFixed(3), '-i', input.path, ...th, '-frames:v', '1', '-y', '/frame.png']);
      if (code !== 0) throw new Error('No se pudo extraer el frame');
      const data = await engine.readAndDelete(ff, '/frame.png');
      return new Blob([data], { type: 'image/png' });
    } finally {
      await input.unmount();
    }
  });
}
