import type { AudioStreamInfo, MediaProbe, VideoStreamInfo } from '../types';

/**
 * Interpreta la salida de `ffmpeg -i archivo` (FFmpeg 5.1) y extrae los metadatos técnicos.
 * No depende del DOM para poder probarse en Node.
 */
export function parseProbe(log: string): MediaProbe {
  const probe: MediaProbe = { audioStreams: 0, raw: log };

  const input = /Input #0, ([^,]+(?:,[^,\s]+)*), from/.exec(log);
  if (input) probe.container = input[1];

  const dur = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(log);
  if (dur) probe.durationSec = +dur[1] * 3600 + +dur[2] * 60 + parseFloat(dur[3]);

  const br = /Duration:.*?bitrate: (\d+) kb\/s/.exec(log);
  if (br) probe.totalBitrateKbps = +br[1];

  const lines = log.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/Stream #\d+:\d+.*: Video:/.test(line) && !probe.video && !/attached pic/.test(line)) {
      probe.video = parseVideoLine(line);
      // Rotación y side data en las líneas siguientes del mismo stream.
      for (let j = i + 1; j < Math.min(lines.length, i + 14); j++) {
        if (/Stream #/.test(lines[j])) break;
        const rot = /rotation of (-?\d+(?:\.\d+)?) degrees/.exec(lines[j]);
        if (rot) probe.video.rotation = normalizeRotation(parseFloat(rot[1]));
        const tagRot = /^\s*rotate\s*:\s*(-?\d+)/.exec(lines[j]);
        if (tagRot) probe.video.rotation = normalizeRotation(parseFloat(tagRot[1]));
      }
    } else if (/Stream #\d+:\d+.*: Audio:/.test(line)) {
      probe.audioStreams++;
      if (!probe.audio) probe.audio = parseAudioLine(line);
    }
  }
  return probe;
}

function normalizeRotation(deg: number): number {
  const r = Math.round(((deg % 360) + 360) % 360);
  return r;
}

/** Separa por comas de primer nivel (ignora comas dentro de paréntesis). */
function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function parseVideoLine(line: string): VideoStreamInfo {
  const body = line.replace(/^.*?Video:\s*/, '');
  const parts = splitTopLevel(body);
  const codecPart = parts[0] ?? '';
  const codec = codecPart.split(/\s+/)[0] ?? 'desconocido';
  const profile = /\(([^)]+)\)/.exec(codecPart)?.[1];

  const info: VideoStreamInfo = {
    codec,
    profile: profile && !/\//.test(profile) ? profile : undefined,
    width: 0,
    height: 0,
    rotation: 0,
    isHDR: false,
    interlaced: false,
    is10bit: false,
  };

  for (const p of parts.slice(1)) {
    const pixm = /^([a-z0-9_]+)(?:\(([^)]*)\))?$/.exec(p);
    if (!info.pixFmt && pixm && /^(yuv|yuvj|rgb|bgr|gbr|nv|p0|gray|argb|rgba|bgra|yuva)/.test(pixm[1])) {
      info.pixFmt = pixm[1];
      const extra = pixm[2] ?? '';
      info.colorInfo = extra || undefined;
      if (/smpte2084|arib-std-b67|bt2020/.test(extra)) info.isHDR = true;
      if (/top first|bottom first|top coded|bottom coded|\btt\b|\bbb\b|\btb\b|\bbt\b/.test(extra)) info.interlaced = true;
      if (/10|12/.test(pixm[1].replace(/^yuv(j)?4[0-9]{2}/, ''))) info.is10bit = true;
      continue;
    }
    const res = /^(\d{2,5})x(\d{2,5})(?:\s*\[SAR (\d+:\d+) DAR (\d+:\d+)\])?/.exec(p);
    if (res && !info.width) {
      info.width = +res[1];
      info.height = +res[2];
      info.sar = res[3];
      info.dar = res[4];
      continue;
    }
    const kbs = /^(\d+) kb\/s/.exec(p);
    if (kbs) info.bitrateKbps = +kbs[1];
    const fps = /^(\d+(?:\.\d+)?)k? fps/.exec(p);
    if (fps) info.fps = parseFloat(fps[1]) * (/k fps/.test(p) ? 1000 : 1);
    const tbr = /^(\d+(?:\.\d+)?) tbr/.exec(p);
    if (tbr && !info.fps) info.fps = parseFloat(tbr[1]);
  }
  return info;
}

function parseAudioLine(line: string): AudioStreamInfo {
  const body = line.replace(/^.*?Audio:\s*/, '');
  const parts = splitTopLevel(body);
  const info: AudioStreamInfo = { codec: (parts[0] ?? '').split(/\s+/)[0] || 'desconocido' };
  for (const p of parts.slice(1)) {
    const hz = /^(\d+) Hz/.exec(p);
    if (hz) info.sampleRate = +hz[1];
    if (/^(mono|stereo|5\.1|7\.1|quad|[0-9]+ channels)/.test(p)) info.channels = p.split('(')[0].trim();
    const kbs = /^(\d+) kb\/s/.exec(p);
    if (kbs) info.bitrateKbps = +kbs[1];
  }
  return info;
}
