import { useRef, useState } from 'react';
import { ClipboardList, Copy, Download, Gauge, Plus, RotateCcw, Trash2, Upload, Layers } from 'lucide-react';
import type { Preset, QCThresholds } from '../types';
import { setActivePreset, toast, updatePresets, updateThresholds, useEngine, useStore } from '../store';
import { BUILT_IN_PRESETS, DEFAULT_THRESHOLDS, newCustomPreset } from '../presets/presets';
import { aspectLabel, downloadBlob } from '../core/format';
import { PresetForm } from './PresetForm';
import { Card, Field } from './ui';

/** Ficha técnica para enviar al cliente ANTES de que produzca el material: previene errores. */
export function clientSpecSheet(p: Preset): string {
  const lines = [
    `*Especificaciones técnicas – ${p.name}*`,
    `• Resolución: ${p.width}×${p.height} px (${aspectLabel(p.width, p.height)}, ${p.height > p.width ? 'vertical' : 'horizontal'})`,
    `• Formato: ${p.container.toUpperCase()} · video ${p.videoCodec === 'h264' ? 'H.264' : p.videoCodec.toUpperCase()} · 8 bits 4:2:0 (yuv420p) · SDR Rec.709 (no HDR)`,
    `• Cuadros por segundo: ${p.fps} fps constantes (no variable)`,
    `• Bitrate recomendado: ${(p.videoBitrateKbps / 1000).toFixed(1)} Mbps o superior`,
    p.audioRequired
      ? `• Audio: AAC estéreo 48 kHz, sonoridad ${p.loudnessTarget} LUFS, sin saturación`
      : '• Audio: opcional (las pantallas no reproducen sonido)',
    p.allowedDurations.length ? `• Duración exacta: ${p.allowedDurations.join(' / ')} segundos` : '',
    '• Sin cuadros negros intermedios ni frames sueltos de otras escenas',
    '• Textos e información importante dentro del 90% central de la pantalla',
    '• Exportar directamente desde el editor (no grabar la pantalla ni reenviar por WhatsApp)',
  ];
  return lines.filter(Boolean).join('\n');
}

function ThresholdsEditor() {
  const t = useStore((s) => s.thresholds);
  const set = (k: keyof QCThresholds, v: number) => updateThresholds({ ...t, [k]: v });
  const fields: [keyof QCThresholds, string, number, string][] = [
    ['blackMinSec', 'Negro mínimo (s)', 0.05, 'Duración mínima para reportar un lapso negro.'],
    ['blackPixelThreshold', 'Umbral de píxel negro (0–1)', 0.01, '0.10 = píxeles por debajo del 10% de luminancia.'],
    ['freezeMinSec', 'Congelado mínimo (s)', 0.1, ''],
    ['freezeNoiseDb', 'Ruido para congelado (dB)', 1, 'Más bajo = más estricto.'],
    ['flashMaxFrames', 'Frames colados máx.', 1, 'Segmentos de 1–N frames ajenos a la escena.'],
    ['silenceDb', 'Umbral de silencio (dB)', 1, ''],
    ['silenceMinSec', 'Silencio mínimo (s)', 0.5, ''],
    ['minBitsPerPixel', 'Bits/píxel mínimo (H.264)', 0.005, '0.05 es un mínimo razonable para 1080p.'],
  ];
  return (
    <Card
      title="Umbrales de detección QC"
      icon={<Gauge className="h-4 w-4 text-accent" />}
      actions={
        <button type="button" className="btn-ghost !px-2 !py-1 text-[11px]" onClick={() => updateThresholds(DEFAULT_THRESHOLDS)}>
          <RotateCcw className="h-3.5 w-3.5" /> Valores por defecto
        </button>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {fields.map(([k, label, step, hint]) => (
          <Field key={k} label={label} hint={hint || undefined}>
            <input className="input font-mono" type="number" step={step} value={t[k]} onChange={(e) => Number.isFinite(+e.target.value) && set(k, +e.target.value)} />
          </Field>
        ))}
      </div>
    </Card>
  );
}

export function PresetsView() {
  const presets = useStore((s) => s.presets);
  const activeId = useStore((s) => s.activePresetId);
  const eng = useEngine();
  const [editId, setEditId] = useState(activeId);
  const editing = presets.find((p) => p.id === editId) ?? presets[0];
  const fileInput = useRef<HTMLInputElement>(null);

  const save = (p: Preset) => updatePresets(presets.map((x) => (x.id === p.id ? p : x)));

  return (
    <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
      <div className="space-y-3">
        <Card
          title="Perfiles de destino"
          icon={<Layers className="h-4 w-4 text-accent" />}
          actions={
            <button
              type="button"
              className="btn-ghost !px-2 !py-1 text-[11px]"
              onClick={() => {
                const p = newCustomPreset(editing);
                updatePresets([...presets, p]);
                setEditId(p.id);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Duplicar
            </button>
          }
        >
          <div className="space-y-1.5">
            {presets.map((p) => (
              <button
                type="button"
                key={p.id}
                onClick={() => setEditId(p.id)}
                className={`w-full rounded-lg border px-3 py-2 text-left transition ${p.id === editId ? 'border-accent/50 bg-accent/10' : 'border-white/[0.06] hover:border-white/15'}`}
              >
                <p className="flex items-center gap-2 text-sm font-medium text-slate-100">
                  {p.name}
                  {p.id === activeId && <span className="chip !text-[9px] text-emerald-300">activo</span>}
                  {!p.builtIn && <span className="chip !text-[9px]">propio</span>}
                </p>
                <p className="truncate font-mono text-[10px] text-slate-400">
                  {p.width}×{p.height} · {p.fps}fps · {(p.videoBitrateKbps / 1000).toFixed(1)}Mbps {p.rateControl.toUpperCase()}
                </p>
              </button>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" className="btn-ghost text-xs" onClick={() => downloadBlob(new Blob([JSON.stringify(presets, null, 2)], { type: 'application/json' }), 'broadcastqc_presets.json')}>
              <Download className="h-3.5 w-3.5" /> Exportar
            </button>
            <button type="button" className="btn-ghost text-xs" onClick={() => fileInput.current?.click()}>
              <Upload className="h-3.5 w-3.5" /> Importar
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                try {
                  const data = JSON.parse(await f.text()) as Preset[];
                  if (!Array.isArray(data) || !data.every((p) => p.id && p.width && p.height)) throw new Error('formato inválido');
                  const merged = [...presets.filter((p) => !data.some((d) => d.id === p.id)), ...data];
                  updatePresets(merged);
                  toast(`${data.length} preset(s) importado(s).`, 'ok');
                } catch (err) {
                  toast(`No se pudo importar: ${err instanceof Error ? err.message : String(err)}`, 'error');
                }
              }}
            />
          </div>
          <p className="mt-2 text-[10px] text-slate-500">Exporta los presets para que todo el equipo use exactamente los mismos criterios.</p>
        </Card>
      </div>

      <div className="min-w-0 space-y-4">
        <Card
          title={`Editar: ${editing.name}`}
          actions={
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className="btn-primary !px-2.5 !py-1 text-[11px]" disabled={editing.id === activeId} onClick={() => setActivePreset(editing.id)}>
                Usar como destino
              </button>
              <button
                type="button"
                className="btn-ghost !px-2.5 !py-1 text-[11px]"
                onClick={async () => {
                  await navigator.clipboard.writeText(clientSpecSheet(editing)).catch(() => undefined);
                  toast('Ficha técnica copiada: envíala al cliente antes de que produzca el material.', 'ok');
                }}
              >
                <ClipboardList className="h-3.5 w-3.5" /> Ficha para el cliente
              </button>
              {editing.builtIn ? (
                <button
                  type="button"
                  className="btn-ghost !px-2.5 !py-1 text-[11px]"
                  onClick={() => {
                    const original = BUILT_IN_PRESETS.find((b) => b.id === editing.id);
                    if (original) save(original);
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Restaurar
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-danger !px-2.5 !py-1 text-[11px]"
                  onClick={() => {
                    updatePresets(presets.filter((p) => p.id !== editing.id));
                    setEditId(presets[0].id);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Eliminar
                </button>
              )}
            </div>
          }
        >
          <PresetForm key={editing.id} value={editing} onChange={save} multiThread={eng.multiThread} />
          <div className="mt-4 rounded-xl border border-white/5 bg-ink-950/40 p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="label !mb-0">Vista previa de la ficha técnica</span>
              <Copy className="h-3.5 w-3.5 text-slate-500" />
            </div>
            <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-slate-300">{clientSpecSheet(editing)}</pre>
          </div>
        </Card>
        <ThresholdsEditor />
      </div>
    </div>
  );
}
