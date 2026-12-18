import { useSyncExternalStore } from 'react';
import type { ConvertOptions, MediaItem, Preset, QCThresholds } from './types';
import { loadPresets, loadThresholds, savePresets, saveThresholds } from './presets/presets';
import { uid, extOf } from './core/format';
import { videoThumbnail, statsFromBlob } from './core/frameSampler';
import { runFullVideoQC, runLightVideoQC } from './core/qcVideo';
import { evaluateImage, statusFromIssues } from './core/qcRules';
import { convertVideo, type EncodeSpeed } from './core/convert';
import { engine } from './core/ffmpegEngine';
import { isHeavyForDevice } from './core/device';
import { sha256File } from './core/hash';
import type { ReportOptions } from './core/report';

export type Tab = 'qc' | 'convert' | 'images' | 'presets';

export interface Toast {
  id: string;
  kind: 'ok' | 'warn' | 'error' | 'info';
  text: string;
}

export interface AppState {
  tab: Tab;
  items: MediaItem[];
  selectedId?: string;
  presets: Preset[];
  activePresetId: string;
  thresholds: QCThresholds;
  report: ReportOptions;
  toasts: Toast[];
  convertSpeed: EncodeSpeed;
  /** Copia de trabajo del preset para el panel de conversión (no altera el preset guardado). */
  convertPreset?: Preset;
  convertOverrides: Omit<ConvertOptions, 'preset'>;
}

const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'wmv', 'mpg', 'mpeg', 'ts', 'mts', 'm2ts', 'mxf', 'flv', '3gp'];
const IMAGE_EXT = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp', 'heic', 'heif', 'tif', 'tiff'];

export function kindOf(file: File): 'video' | 'image' | null {
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('image/')) return 'image';
  const ext = extOf(file.name);
  if (VIDEO_EXT.includes(ext)) return 'video';
  if (IMAGE_EXT.includes(ext)) return 'image';
  return null;
}

const REPORT_KEY = 'bqc.report.v1';
const ACTIVE_KEY = 'bqc.activePreset.v1';

function initialReport(): ReportOptions {
  try {
    return { company: '', client: '', includeInfo: false, ...(JSON.parse(localStorage.getItem(REPORT_KEY) ?? '{}') as Partial<ReportOptions>) };
  } catch {
    return { company: '', client: '', includeInfo: false };
  }
}

let state: AppState = {
  tab: 'qc',
  items: [],
  presets: loadPresets(),
  activePresetId: localStorage.getItem(ACTIVE_KEY) ?? 'broadcast-tv-hd',
  thresholds: loadThresholds(),
  report: initialReport(),
  toasts: [],
  convertSpeed: 'veryfast',
  convertOverrides: { rotation: 0, flipH: false, flipV: false, volumeDb: 0, audioMode: 'normalize' },
};

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)): void {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  emit();
}

export function getState(): AppState {
  return state;
}

export function useStore<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => selector(state),
  );
}

export function useEngine() {
  return useSyncExternalStore(
    (cb) => engine.subscribe(cb),
    () => engineSnapshot(),
  );
}

let lastEngine = { loaded: false, loading: false, multiThread: false, busy: false, error: undefined as string | undefined };
function engineSnapshot() {
  const s = { loaded: engine.loaded, loading: engine.loading, multiThread: engine.multiThread, busy: engine.busy, error: engine.error };
  if (Object.keys(s).some((k) => s[k as keyof typeof s] !== lastEngine[k as keyof typeof s])) lastEngine = s;
  return lastEngine;
}

// ---------------------------------------------------------------- helpers

export function activePreset(s: AppState = state): Preset {
  return s.presets.find((p) => p.id === s.activePresetId) ?? s.presets[0];
}

export function toast(text: string, kind: Toast['kind'] = 'info'): void {
  const t: Toast = { id: uid(), kind, text };
  setState((s) => ({ toasts: [...s.toasts, t] }));
  setTimeout(() => setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) })), kind === 'error' ? 7000 : 4000);
}

function patchItem(id: string, patch: Partial<MediaItem>): void {
  setState((s) => ({ items: s.items.map((it) => (it.id === id ? { ...it, ...patch } : it)) }));
}

const getItem = (id: string) => state.items.find((i) => i.id === id);

// ---------------------------------------------------------------- acciones

export function setTab(tab: Tab): void {
  setState({ tab });
}

export function setActivePreset(id: string): void {
  localStorage.setItem(ACTIVE_KEY, id);
  setState({ activePresetId: id, convertPreset: undefined });
}

export function convertPresetOf(s: AppState = state): Preset {
  return s.convertPreset ?? activePreset(s);
}

export function updatePresets(presets: Preset[]): void {
  savePresets(presets);
  setState((s) => ({ presets, activePresetId: presets.some((p) => p.id === s.activePresetId) ? s.activePresetId : presets[0].id, convertPreset: undefined }));
}

export function updateThresholds(t: QCThresholds): void {
  saveThresholds(t);
  setState({ thresholds: t });
}

export function updateReport(r: Partial<ReportOptions>): void {
  const report = { ...state.report, ...r };
  localStorage.setItem(REPORT_KEY, JSON.stringify(report));
  setState({ report });
}

export async function addFiles(files: FileList | File[]): Promise<void> {
  const list = Array.from(files);
  const accepted: MediaItem[] = [];
  let rejected = 0;
  for (const file of list) {
    const kind = kindOf(file);
    if (!kind) {
      rejected++;
      continue;
    }
    accepted.push({
      id: uid(),
      file,
      kind,
      url: URL.createObjectURL(file),
      browserPlayable: false,
      status: 'pending',
      progress: 0,
    });
  }
  if (rejected) toast(`${rejected} archivo(s) ignorado(s): formato no soportado.`, 'warn');
  if (!accepted.length) return;
  setState((s) => ({ items: [...s.items, ...accepted], selectedId: s.selectedId ?? accepted[0].id }));

  for (const it of accepted) {
    if (it.kind === 'video') {
      const meta = await videoThumbnail(it.url);
      if (meta) patchItem(it.id, { thumb: meta.thumb, width: meta.width, height: meta.height, durationSec: meta.duration, browserPlayable: true });
      if (isHeavyForDevice(it.file.size)) {
        toast(`"${it.file.name}" pesa más de 250 MB: en este móvil el QC completo puede tardar mucho. Usa el QC ligero o analízalo en un PC.`, 'warn');
      }
    } else {
      try {
        const bmp = await createImageBitmap(it.file);
        const w = 320;
        const h = Math.round((bmp.height / bmp.width) * w);
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d')?.drawImage(bmp, 0, 0, w, h);
        patchItem(it.id, { thumb: c.toDataURL('image/jpeg', 0.75), width: bmp.width, height: bmp.height, browserPlayable: true });
        bmp.close();
      } catch {
        patchItem(it.id, { error: 'El navegador no puede abrir esta imagen (¿HEIC/TIFF?). Conviértela a JPG.' });
      }
    }
  }
}

export function removeItem(id: string): void {
  const it = getItem(id);
  if (it) {
    URL.revokeObjectURL(it.url);
    if (it.output) URL.revokeObjectURL(it.output.url);
  }
  setState((s) => {
    const items = s.items.filter((x) => x.id !== id);
    return { items, selectedId: s.selectedId === id ? items[0]?.id : s.selectedId };
  });
}

export function clearItems(): void {
  state.items.forEach((it) => {
    URL.revokeObjectURL(it.url);
    if (it.output) URL.revokeObjectURL(it.output.url);
  });
  setState({ items: [], selectedId: undefined });
}

export function selectItem(id: string): void {
  setState({ selectedId: id });
}

export async function runQC(id: string, mode: 'auto' | 'full' | 'light' = 'auto'): Promise<void> {
  const it = getItem(id);
  if (!it || it.status === 'analyzing') return;
  const preset = activePreset();
  const thresholds = state.thresholds;
  patchItem(id, { status: 'analyzing', progress: 0, progressLabel: 'En cola…', error: undefined });

  try {
    if (it.kind === 'image') {
      const stats = await statsFromBlob(it.file, 0);
      const bmpW = it.width ?? 0;
      const bmpH = it.height ?? 0;
      const fullStats = { ...stats, lumaStd: stats.lumaStd ?? 20 };
      const issues = evaluateImage(bmpW, bmpH, it.file.size, fullStats, preset);
      const sha256 = await sha256File(it.file).catch(() => undefined);
      patchItem(id, {
        status: statusFromIssues(issues),
        progress: 1,
        progressLabel: undefined,
        qc: { analyzedAt: new Date().toISOString(), presetId: preset.id, issues, frames: [stats], mode: 'completo', elapsedSec: 0, sha256 },
      });
      return;
    }

    const light = mode === 'light' || (mode === 'auto' && isHeavyForDevice(it.file.size));
    if (light) {
      if (!it.browserPlayable) throw new Error('El navegador no puede reproducir este archivo: el QC ligero no es posible. Usa el QC completo.');
      const qc = await runLightVideoQC(it.file, it.url, it, preset, thresholds, (p, label) => patchItem(id, { progress: p, progressLabel: label }));
      patchItem(id, { qc, status: statusFromIssues(qc.issues), progress: 1, progressLabel: undefined });
      return;
    }

    const { result, probe, posterThumb } = await runFullVideoQC(it.file, preset, thresholds, (p, label) => patchItem(id, { progress: p, progressLabel: label }), it.probe);
    const current = getItem(id);
    patchItem(id, {
      qc: result,
      probe,
      status: statusFromIssues(result.issues),
      progress: 1,
      progressLabel: undefined,
      thumb: current?.thumb ?? posterThumb,
      width: current?.width ?? probe.video?.width,
      height: current?.height ?? probe.video?.height,
      durationSec: current?.durationSec ?? probe.durationSec,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    patchItem(id, { status: 'error', error: msg, progressLabel: undefined });
    toast(`Error analizando "${it.file.name}": ${msg}`, 'error');
  }
}

export async function runQCAll(): Promise<void> {
  const ids = state.items.filter((i) => i.status === 'pending' || i.status === 'error').map((i) => i.id);
  for (const id of ids) await runQC(id);
  if (ids.length) toast(`Análisis terminado: ${ids.length} archivo(s).`, 'ok');
}

export async function convertItem(id: string): Promise<void> {
  const it = getItem(id);
  if (!it || it.kind !== 'video') return;
  const preset = convertPresetOf();
  patchItem(id, { progress: 0, progressLabel: 'En cola para convertir…', error: undefined });
  try {
    if (it.output) URL.revokeObjectURL(it.output.url);
    const out = await convertVideo(
      { file: it.file, probe: it.probe, qc: it.qc, options: { ...state.convertOverrides, preset }, speed: state.convertSpeed },
      (p, label) => patchItem(id, { progress: p, progressLabel: label }),
    );
    patchItem(id, { output: out, progress: 1, progressLabel: undefined });
    toast(`Convertido: ${out.name}`, 'ok');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    patchItem(id, { error: msg, progressLabel: undefined });
    toast(`Error convirtiendo "${it.file.name}": ${msg}`, 'error');
  }
}

export async function convertAll(): Promise<void> {
  const ids = state.items.filter((i) => i.kind === 'video').map((i) => i.id);
  for (const id of ids) {
    await convertItem(id);
  }
}

export function cancelEngineWork(): void {
  engine.cancel();
  setState((s) => ({
    items: s.items.map((it) => (it.progressLabel ? { ...it, status: it.status === 'analyzing' ? 'pending' : it.status, progressLabel: undefined, progress: 0 } : it)),
  }));
  toast('Proceso cancelado. El motor se recargará en la próxima tarea.', 'warn');
}
