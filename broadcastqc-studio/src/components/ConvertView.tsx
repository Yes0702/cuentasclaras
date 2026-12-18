import { Download, FlipHorizontal2, FlipVertical2, RotateCw, Save, SlidersHorizontal, Volume2, VolumeX, Wand2, XOctagon, Film, RotateCcw } from 'lucide-react';
import type { AudioMode, Rotation } from '../types';
import { activePreset, addFiles, cancelEngineWork, convertAll, convertItem, convertPresetOf, setState, toast, updatePresets, useEngine, useStore } from '../store';
import { estimateOutputBytes, type EncodeSpeed } from '../core/convert';
import { downloadBlob, formatBytes, formatTime } from '../core/format';
import { newCustomPreset } from '../presets/presets';
import { PresetForm } from './PresetForm';
import { DropZone } from './DropZone';
import { Card, Empty, Field, ProgressBar, Segmented, StatusIcon } from './ui';

export function ConvertView() {
  const allItems = useStore((s) => s.items);
  const items = allItems.filter((i) => i.kind === 'video');
  const preset = useStore((s) => convertPresetOf(s));
  const base = useStore((s) => activePreset(s));
  const presets = useStore((s) => s.presets);
  const overrides = useStore((s) => s.convertOverrides);
  const speed = useStore((s) => s.convertSpeed);
  const eng = useEngine();
  const modified = JSON.stringify(preset) !== JSON.stringify(base);

  const setOv = (patch: Partial<typeof overrides>) => setState((s) => ({ convertOverrides: { ...s.convertOverrides, ...patch } }));

  const totalIn = items.reduce((a, i) => a + i.file.size, 0);
  const totalOut = items.reduce((a, i) => {
    const d = i.probe?.durationSec ?? i.durationSec;
    const eff = overrides.trimEnd && overrides.trimEnd > (overrides.trimStart ?? 0) ? overrides.trimEnd - (overrides.trimStart ?? 0) : d;
    return a + (estimateOutputBytes(preset, eff, overrides.audioMode !== 'mute') ?? 0);
  }, 0);
  const busy = items.some((i) => !!i.progressLabel);

  return (
    <div className="grid gap-4 lg:grid-cols-[420px_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card
          title="Ingeniería de salida"
          icon={<SlidersHorizontal className="h-4 w-4 text-accent" />}
          actions={
            modified ? (
              <div className="flex gap-1">
                <button type="button" className="btn-ghost !px-2 !py-1 text-[11px]" onClick={() => setState({ convertPreset: undefined })} title="Descartar cambios">
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  className="btn-ghost !px-2 !py-1 text-[11px]"
                  onClick={() => {
                    const p = { ...newCustomPreset(preset), name: `${base.name} (personalizado)` };
                    updatePresets([...presets, p]);
                    setState({ activePresetId: p.id, convertPreset: undefined });
                    toast('Preset guardado.', 'ok');
                  }}
                >
                  <Save className="h-3.5 w-3.5" /> Guardar preset
                </button>
              </div>
            ) : (
              <span className="chip">{base.name}</span>
            )
          }
        >
          <PresetForm value={preset} onChange={(p) => setState({ convertPreset: p })} multiThread={eng.multiThread} compact />
        </Card>

        <Card title="Herramientas rápidas" icon={<Wand2 className="h-4 w-4 text-accent" />}>
          <div className="space-y-4">
            <Field label="Rotar">
              <Segmented<Rotation>
                value={overrides.rotation}
                options={[
                  { value: 0, label: '0°' },
                  { value: 90, label: '90°' },
                  { value: 180, label: '180°' },
                  { value: 270, label: '270°' },
                ]}
                onChange={(v) => setOv({ rotation: v })}
              />
            </Field>
            <div className="flex gap-2">
              <button type="button" className={`btn-ghost flex-1 ${overrides.flipH ? '!border-accent/60 text-cyan-200' : ''}`} onClick={() => setOv({ flipH: !overrides.flipH })}>
                <FlipHorizontal2 className="h-4 w-4" /> Voltear H
              </button>
              <button type="button" className={`btn-ghost flex-1 ${overrides.flipV ? '!border-accent/60 text-cyan-200' : ''}`} onClick={() => setOv({ flipV: !overrides.flipV })}>
                <FlipVertical2 className="h-4 w-4" /> Voltear V
              </button>
            </div>
            <Field label="Audio">
              <Segmented<AudioMode>
                value={overrides.audioMode}
                options={[
                  { value: 'normalize', label: `Normalizar ${preset.loudnessTarget} LUFS` },
                  { value: 'keep', label: 'Conservar' },
                  { value: 'mute', label: 'Silenciar' },
                ]}
                onChange={(v) => setOv({ audioMode: v })}
              />
            </Field>
            <Field label={`Ganancia adicional: ${overrides.volumeDb > 0 ? '+' : ''}${overrides.volumeDb} dB`}>
              <div className="flex items-center gap-2">
                <VolumeX className="h-4 w-4 text-slate-500" />
                <input type="range" min={-20} max={20} step={1} value={overrides.volumeDb} onChange={(e) => setOv({ volumeDb: +e.target.value })} className="flex-1" disabled={overrides.audioMode === 'mute'} />
                <Volume2 className="h-4 w-4 text-slate-500" />
              </div>
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Recortar desde (s)">
                <input className="input font-mono" type="number" min={0} step={0.1} value={overrides.trimStart ?? ''} placeholder="0" onChange={(e) => setOv({ trimStart: e.target.value ? +e.target.value : undefined })} />
              </Field>
              <Field label="Hasta (s)">
                <input className="input font-mono" type="number" min={0} step={0.1} value={overrides.trimEnd ?? ''} placeholder="fin" onChange={(e) => setOv({ trimEnd: e.target.value ? +e.target.value : undefined })} />
              </Field>
            </div>
            <Field label="Velocidad de codificación" hint="En el navegador codificar es 5–20× más lento que en software de escritorio. 'Rápida' es suficiente para la mayoría de spots.">
              <Segmented<EncodeSpeed>
                value={speed}
                options={[
                  { value: 'ultrafast', label: 'Máxima' },
                  { value: 'veryfast', label: 'Rápida' },
                  { value: 'medium', label: 'Calidad' },
                ]}
                onChange={(v) => setState({ convertSpeed: v })}
              />
            </Field>
          </div>
        </Card>
      </div>

      <div className="min-w-0 space-y-4">
        <DropZone onFiles={(f) => void addFiles(f)} accept="video/*,.mov,.mkv,.mxf,.avi" title="Agregar videos a la cola" subtitle="Se aplicará el perfil de salida a todos" compact />
        <Card
          title={`Cola de conversión (${items.length})`}
          icon={<Film className="h-4 w-4 text-accent" />}
          actions={
            <div className="flex items-center gap-2">
              {eng.busy && (
                <button type="button" className="btn-danger !py-1 text-xs" onClick={cancelEngineWork}>
                  <XOctagon className="h-3.5 w-3.5" /> Detener
                </button>
              )}
              <button type="button" className="btn-primary !py-1.5 text-xs" disabled={!items.length || busy} onClick={() => void convertAll()}>
                <Wand2 className="h-3.5 w-3.5" /> Convertir todo
              </button>
            </div>
          }
        >
          {items.length ? (
            <>
              <div className="mb-3 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-ink-950/60 p-2">
                  <p className="text-[10px] uppercase text-slate-500">Entrada</p>
                  <p className="font-mono text-sm text-slate-100">{formatBytes(totalIn)}</p>
                </div>
                <div className="rounded-lg bg-ink-950/60 p-2">
                  <p className="text-[10px] uppercase text-slate-500">Salida estimada</p>
                  <p className="font-mono text-sm text-cyan-200">{totalOut ? `≈ ${formatBytes(totalOut)}` : '—'}</p>
                </div>
                <div className="rounded-lg bg-ink-950/60 p-2">
                  <p className="text-[10px] uppercase text-slate-500">Perfil</p>
                  <p className="truncate font-mono text-sm text-slate-100">
                    {preset.width}×{preset.height}@{preset.fps}
                  </p>
                </div>
              </div>
              <div className="space-y-2">
                {items.map((it) => {
                  const est = estimateOutputBytes(preset, it.probe?.durationSec ?? it.durationSec, overrides.audioMode !== 'mute');
                  return (
                    <div key={it.id} className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-ink-950/40 p-2.5">
                      <div className="h-12 w-20 shrink-0 overflow-hidden rounded-md bg-black">{it.thumb && <img src={it.thumb} alt="" className="h-full w-full object-contain" />}</div>
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 truncate text-[13px] text-slate-100">
                          <StatusIcon status={it.status} className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{it.file.name}</span>
                        </p>
                        <p className="font-mono text-[10px] text-slate-400">
                          {formatTime(it.probe?.durationSec ?? it.durationSec, false)} · {formatBytes(it.file.size)} → {est ? `≈ ${formatBytes(est)}` : '—'}
                          {it.output && <span className="text-emerald-300"> · real {formatBytes(it.output.blob.size)}</span>}
                        </p>
                        {it.progressLabel && (
                          <div className="mt-1">
                            <ProgressBar value={it.progress} label={it.progressLabel} />
                          </div>
                        )}
                        {it.error && !it.progressLabel && <p className="mt-1 line-clamp-2 text-[10px] text-red-300">{it.error}</p>}
                      </div>
                      {it.output ? (
                        <button type="button" className="btn-primary !px-3 !py-1.5 text-xs" onClick={() => downloadBlob(it.output!.blob, it.output!.name)}>
                          <Download className="h-3.5 w-3.5" /> Descargar
                        </button>
                      ) : (
                        <button type="button" className="btn-ghost !px-3 !py-1.5 text-xs" disabled={!!it.progressLabel} onClick={() => void convertItem(it.id)}>
                          <RotateCw className="h-3.5 w-3.5" /> Convertir
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {items.some((i) => i.output) && (
                <p className="mt-3 text-[11px] text-slate-500">
                  Recomendación: vuelve a pasar el QC sobre el archivo convertido antes de programarlo (arrástralo a la pestaña QC).
                </p>
              )}
            </>
          ) : (
            <Empty icon={<Film className="h-10 w-10" />} title="Sin videos en cola" text="Agrega videos aquí o desde la pestaña QC. Se convertirán con códec, resolución, CFR, bitrate y audio del perfil." />
          )}
        </Card>
      </div>
    </div>
  );
}
