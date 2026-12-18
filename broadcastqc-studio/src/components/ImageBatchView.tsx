import { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Images, Play, Square, Trash2, Wand2 } from 'lucide-react';
import type { FitMode, ImageFormat, Preset, QCStatus } from '../types';
import { activePreset, toast, useStore } from '../store';
import { ImagePool, applyRenamePattern, buildZip, uniqueNames, FORMAT_EXT } from '../core/imageBatch';
import { canEncode, type ImageSettings } from '../core/imageProcess';
import { evaluateImage, statusFromIssues } from '../core/qcRules';
import { downloadBlob, formatBytes, uid } from '../core/format';
import { imageConcurrency } from '../core/device';
import { DropZone } from './DropZone';
import { FIT_OPTIONS } from './PresetForm';
import { Card, Empty, Field, ProgressBar, Segmented, StatusIcon, Toggle } from './ui';

interface BatchItem {
  id: string;
  file: File;
  status: 'queued' | 'processing' | 'done' | 'error';
  qc?: QCStatus;
  qcNotes?: string;
  out?: Blob;
  outName?: string;
  thumbUrl?: string;
  outW?: number;
  outH?: number;
  srcW?: number;
  srcH?: number;
  error?: string;
}

const SIZE_PRESETS: [number, number, string][] = [
  [1920, 1080, 'FHD 16:9'],
  [1080, 1920, 'Vertical 9:16'],
  [1080, 1080, 'Cuadrado'],
  [1280, 720, 'HD'],
  [3840, 2160, '4K'],
];

/** Bytes por píxel aproximados por formato y calidad (fotografía típica). */
function bytesPerPixel(format: ImageFormat, q: number): number {
  const jpeg = 0.05 + Math.pow(q / 100, 3) * 0.55;
  switch (format) {
    case 'png':
      return 1.8;
    case 'webp':
      return jpeg * 0.7;
    case 'avif':
      return jpeg * 0.5;
    default:
      return jpeg;
  }
}

const fromPreset = (p: Preset): ImageSettings => ({
  sizeMode: 'exact',
  width: p.width,
  height: p.height,
  percent: 50,
  fit: p.fit,
  background: '#000000',
  noUpscale: false,
  format: p.imageFormat,
  quality: p.imageQuality,
});

export function ImageBatchView() {
  const preset = useStore((s) => activePreset(s));
  const [items, setItems] = useState<BatchItem[]>([]);
  const [settings, setSettings] = useState<ImageSettings>(() => fromPreset(preset));
  const [pattern, setPattern] = useState('cliente_{n}');
  const [running, setRunning] = useState(false);
  const [zipPct, setZipPct] = useState<number | null>(null);
  const [formats, setFormats] = useState<Record<ImageFormat, boolean>>({ jpeg: true, png: true, webp: true, avif: false });
  const poolRef = useRef<ImagePool | null>(null);
  const stopRef = useRef(false);

  useEffect(() => {
    void Promise.all((['webp', 'avif'] as ImageFormat[]).map(async (f) => [f, await canEncode(f)] as const)).then((res) =>
      setFormats((prev) => ({ ...prev, ...Object.fromEntries(res) })),
    );
  }, []);

  // Liberar URLs al desmontar.
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useEffect(() => () => itemsRef.current.forEach((i) => i.thumbUrl && URL.revokeObjectURL(i.thumbUrl)), []);

  const set = <K extends keyof ImageSettings>(k: K, v: ImageSettings[K]) => setSettings((s) => ({ ...s, [k]: v }));

  const done = items.filter((i) => i.status === 'done').length;
  const errors = items.filter((i) => i.status === 'error').length;
  const totalIn = items.reduce((a, i) => a + i.file.size, 0);
  const totalOut = items.reduce((a, i) => a + (i.out?.size ?? 0), 0);
  const estimate = useMemo(() => {
    if (settings.sizeMode === 'exact') return items.length * settings.width * settings.height * bytesPerPixel(settings.format, settings.quality);
    return undefined;
  }, [items.length, settings]);

  const addImages = (files: File[]) => {
    const imgs = files.filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|avif|gif|bmp)$/i.test(f.name));
    if (imgs.length < files.length) toast(`${files.length - imgs.length} archivo(s) no son imágenes y se ignoraron.`, 'warn');
    setItems((prev) => [...prev, ...imgs.map((file) => ({ id: uid(), file, status: 'queued' as const }))]);
  };

  const patch = (id: string, p: Partial<BatchItem>) => setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...p } : i)));

  const run = async () => {
    const queue = items.filter((i) => i.status !== 'done');
    if (!queue.length) return;
    if (settings.format === 'avif' && !formats.avif) {
      toast('Este navegador no puede generar AVIF. Elige WEBP o JPG.', 'warn');
      return;
    }
    setRunning(true);
    stopRef.current = false;
    const pool = new ImagePool();
    poolRef.current = pool;
    const total = items.length;
    const qcPreset: Preset = { ...preset, width: settings.width, height: settings.height };
    let next = 0;

    const worker = async () => {
      while (!stopRef.current) {
        const it = queue[next++];
        if (!it) return;
        patch(it.id, { status: 'processing' });
        try {
          const res = await pool.process(it.id, it.file, settings);
          const issues = settings.sizeMode === 'exact' ? evaluateImage(res.srcW, res.srcH, it.file.size, res.stats, qcPreset) : [];
          const index = items.findIndex((x) => x.id === it.id);
          const name = applyRenamePattern(pattern, { original: it.file.name, index, total, width: res.outW, height: res.outH, ext: FORMAT_EXT[settings.format] });
          patch(it.id, {
            status: 'done',
            out: res.blob,
            outName: name,
            thumbUrl: URL.createObjectURL(res.thumb),
            outW: res.outW,
            outH: res.outH,
            srcW: res.srcW,
            srcH: res.srcH,
            qc: statusFromIssues(issues),
            qcNotes: issues.filter((i) => i.severity !== 'info').map((i) => i.title).join(' · '),
          });
        } catch (err) {
          patch(it.id, { status: 'error', error: err instanceof Error ? err.message : String(err) });
        }
      }
    };

    await Promise.all(Array.from({ length: pool.size }, worker));
    pool.terminate();
    poolRef.current = null;
    setRunning(false);
    if (!stopRef.current) toast('Lote procesado.', 'ok');
  };

  const stop = () => {
    stopRef.current = true;
    poolRef.current?.terminate();
    setItems((prev) => prev.map((i) => (i.status === 'processing' ? { ...i, status: 'queued' } : i)));
  };

  const downloadZip = async () => {
    const ready = items.filter((i) => i.out && i.outName);
    if (!ready.length) return;
    setZipPct(0);
    try {
      const names = uniqueNames(ready.map((i) => i.outName!));
      const zip = await buildZip(
        ready.map((i, k) => ({ name: names[k], blob: i.out! })),
        (p) => setZipPct(p),
      );
      downloadBlob(zip, `imagenes_${settings.width}x${settings.height}_${new Date().toISOString().slice(0, 10)}.zip`);
    } catch (err) {
      toast(`No se pudo crear el ZIP: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setZipPct(null);
    }
  };

  const clear = () => {
    items.forEach((i) => i.thumbUrl && URL.revokeObjectURL(i.thumbUrl));
    setItems([]);
  };

  const previewName = applyRenamePattern(pattern, { original: 'foto_original.jpg', index: 0, total: Math.max(items.length, 1), width: settings.width, height: settings.height, ext: FORMAT_EXT[settings.format] });

  return (
    <div className="grid gap-4 lg:grid-cols-[400px_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card title="Ajustes del lote" icon={<Wand2 className="h-4 w-4 text-accent" />} actions={<button type="button" className="btn-ghost !px-2 !py-1 text-[11px]" onClick={() => setSettings(fromPreset(preset))}>Usar destino</button>}>
          <div className="space-y-4">
            <Segmented<'exact' | 'percent'>
              value={settings.sizeMode}
              options={[
                { value: 'exact', label: 'Tamaño exacto' },
                { value: 'percent', label: 'Porcentaje' },
              ]}
              onChange={(v) => set('sizeMode', v)}
            />
            {settings.sizeMode === 'exact' ? (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {SIZE_PRESETS.map(([w, h, l]) => (
                    <button type="button" key={l} onClick={() => setSettings((s) => ({ ...s, width: w, height: h }))} className={`chip hover:border-accent/50 ${settings.width === w && settings.height === h ? 'border-accent/60 text-cyan-200' : ''}`}>
                      {w}×{h}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input className="input font-mono" type="number" min={1} value={settings.width} onChange={(e) => set('width', Math.max(1, +e.target.value || 1))} aria-label="Ancho" />
                  <input className="input font-mono" type="number" min={1} value={settings.height} onChange={(e) => set('height', Math.max(1, +e.target.value || 1))} aria-label="Alto" />
                </div>
                <Field label="Encuadre">
                  <Segmented<FitMode> value={settings.fit} options={FIT_OPTIONS} onChange={(v) => set('fit', v)} />
                </Field>
                {settings.fit === 'contain' && (
                  <Field label="Color de fondo">
                    <input type="color" className="h-9 w-full cursor-pointer rounded-lg border border-white/10 bg-transparent" value={settings.background} onChange={(e) => set('background', e.target.value)} />
                  </Field>
                )}
                <Toggle checked={settings.noUpscale} onChange={(v) => set('noUpscale', v)} label="No agrandar imágenes más pequeñas" />
              </>
            ) : (
              <Segmented<number>
                value={settings.percent}
                options={[25, 50, 75].map((p) => ({ value: p, label: `${p}%` }))}
                onChange={(v) => set('percent', v)}
              />
            )}
            <Field label="Formato de salida">
              <Segmented<ImageFormat>
                value={settings.format}
                options={(['jpeg', 'png', 'webp', 'avif'] as ImageFormat[]).filter((f) => formats[f]).map((f) => ({ value: f, label: f === 'jpeg' ? 'JPG' : f.toUpperCase() }))}
                onChange={(v) => set('format', v)}
              />
            </Field>
            {!formats.avif && <p className="-mt-2 text-[10px] text-slate-500">AVIF no disponible: este navegador no puede codificarlo.</p>}
            {settings.format !== 'png' && (
              <Field label={`Calidad: ${settings.quality}%`}>
                <input type="range" min={1} max={100} value={settings.quality} onChange={(e) => set('quality', +e.target.value)} className="w-full" />
              </Field>
            )}
            <Field label="Renombrado" hint={`Variables: {nombre} {n} {ancho} {alto} {fecha} · Ej: ${previewName}`}>
              <input className="input font-mono" value={pattern} onChange={(e) => setPattern(e.target.value)} />
            </Field>
          </div>
        </Card>
      </div>

      <div className="min-w-0 space-y-4">
        <DropZone onFiles={addImages} accept="image/*" title="Arrastra cientos de imágenes" subtitle={`Procesamiento en ${imageConcurrency()} hilos en paralelo · la memoria se libera tras cada archivo`} compact={items.length > 0} />
        <Card
          title={`Lote de imágenes (${items.length})`}
          icon={<Images className="h-4 w-4 text-accent" />}
          actions={
            <div className="flex gap-2">
              {items.length > 0 && !running && (
                <button type="button" className="btn-ghost !px-2 !py-1.5" onClick={clear} title="Vaciar">
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
              {running ? (
                <button type="button" className="btn-danger !py-1.5 text-xs" onClick={stop}>
                  <Square className="h-3.5 w-3.5" /> Detener
                </button>
              ) : (
                <button type="button" className="btn-primary !py-1.5 text-xs" disabled={!items.length || done === items.length} onClick={() => void run()}>
                  <Play className="h-3.5 w-3.5" /> Procesar
                </button>
              )}
              <button type="button" className="btn-primary !py-1.5 text-xs" disabled={!done || running || zipPct !== null} onClick={() => void downloadZip()}>
                <Archive className="h-3.5 w-3.5" /> ZIP
              </button>
            </div>
          }
        >
          {items.length ? (
            <>
              <div className="mb-3 space-y-2">
                <ProgressBar value={items.length ? done / items.length : 0} label={`Procesadas ${done} / ${items.length}${errors ? ` · ${errors} con error` : ''}`} />
                {zipPct !== null && <ProgressBar value={zipPct / 100} label={`Empaquetando ZIP… ${zipPct.toFixed(0)}%`} />}
                <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                  <span className="chip">Entrada {formatBytes(totalIn)}</span>
                  <span className="chip text-cyan-200">{totalOut ? `Salida ${formatBytes(totalOut)}` : estimate ? `Estimado ≈ ${formatBytes(estimate)}` : 'Estimado —'}</span>
                  {totalOut > 0 && totalIn > 0 && <span className="chip text-emerald-300">{Math.round((1 - totalOut / totalIn) * 100)}% menos</span>}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                {items.map((it) => (
                  <div key={it.id} className="overflow-hidden rounded-xl border border-white/[0.06] bg-ink-950/50">
                    <div className="relative aspect-video bg-black">
                      {it.thumbUrl ? (
                        <img src={it.thumbUrl} alt="" className="h-full w-full object-contain" loading="lazy" />
                      ) : (
                        <div className="grid h-full place-items-center text-[10px] text-slate-600">{it.status === 'processing' ? 'Procesando…' : it.status === 'error' ? 'Error' : 'En cola'}</div>
                      )}
                      {it.qc && (
                        <span className="absolute right-1 top-1 rounded-full bg-black/70 p-0.5" title={it.qcNotes || 'Sin observaciones'}>
                          <StatusIcon status={it.qc} className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </div>
                    <div className="p-1.5">
                      <p className="truncate text-[11px] text-slate-200" title={it.outName ?? it.file.name}>
                        {it.outName ?? it.file.name}
                      </p>
                      <p className="truncate font-mono text-[9px] text-slate-500">
                        {it.srcW ? `${it.srcW}×${it.srcH} → ${it.outW}×${it.outH}` : formatBytes(it.file.size)}
                        {it.out ? ` · ${formatBytes(it.out.size)}` : ''}
                      </p>
                      {it.qcNotes && <p className="truncate text-[9px] text-amber-300" title={it.qcNotes}>{it.qcNotes}</p>}
                      {it.error && <p className="truncate text-[9px] text-red-300" title={it.error}>{it.error}</p>}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <Empty icon={<Images className="h-10 w-10" />} title="Sin imágenes" text="Redimensiona, recorta, convierte y comprime lotes de 100+ imágenes, con QC de resolución, aspecto y nitidez, y descarga todo en un ZIP." />
          )}
        </Card>
      </div>
    </div>
  );
}
