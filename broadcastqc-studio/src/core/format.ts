export const uid = (): string =>
  (typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);

export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

/** 83.456 -> "01:23.456" */
export function formatTime(sec: number | undefined, withMs = true): string {
  if (sec === undefined || !Number.isFinite(sec)) return '—';
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  const ss = withMs ? rest.toFixed(3).padStart(6, '0') : Math.floor(rest).toString().padStart(2, '0');
  return `${m.toString().padStart(2, '0')}:${ss}`;
}

/** Timecode HH:MM:SS:FF */
export function formatTimecode(sec: number | undefined, fps = 30): string {
  if (sec === undefined || !Number.isFinite(sec)) return '—';
  const f = Math.round(fps);
  const totalFrames = Math.round(sec * f);
  const ff = totalFrames % f;
  const totalSec = Math.floor(totalFrames / f);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  return [hh, mm, ss, ff].map((n) => n.toString().padStart(2, '0')).join(':');
}

export function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

export function aspectLabel(w?: number, h?: number): string {
  if (!w || !h) return '—';
  const known: [number, string][] = [
    [16 / 9, '16:9'],
    [9 / 16, '9:16'],
    [4 / 3, '4:3'],
    [3 / 4, '3:4'],
    [1, '1:1'],
    [4 / 5, '4:5'],
    [21 / 9, '21:9'],
    [32 / 9, '32:9'],
  ];
  const r = w / h;
  for (const [v, label] of known) if (Math.abs(r - v) / v < 0.01) return label;
  const g = gcd(w, h);
  return `${w / g}:${h / g}`;
}

export function safeBaseName(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80) || 'archivo';
}

export function extOf(name: string): string {
  const m = /\.([^.]+)$/.exec(name);
  return m ? m[1].toLowerCase() : '';
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
