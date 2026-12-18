import type { Container, FitMode, Preset, RateControl, VideoCodec } from '../types';
import { Field, Segmented, Toggle } from './ui';
import { aspectLabel } from '../core/format';

const RES_SHORTCUTS: [number, number][] = [
  [1920, 1080],
  [1080, 1920],
  [1280, 720],
  [720, 1280],
  [1080, 1080],
  [3840, 2160],
];

export const FIT_OPTIONS: { value: FitMode; label: string }[] = [
  { value: 'contain', label: 'Encajar (franjas)' },
  { value: 'contain-blur', label: 'Encajar + fondo difuminado' },
  { value: 'cover', label: 'Rellenar (recorta)' },
  { value: 'stretch', label: 'Estirar' },
];

interface Props {
  value: Preset;
  onChange: (p: Preset) => void;
  multiThread: boolean;
  compact?: boolean;
}

export function PresetForm({ value: p, onChange, multiThread, compact = false }: Props) {
  const set = <K extends keyof Preset>(k: K, v: Preset[K]) => onChange({ ...p, [k]: v });
  const num = (v: string, fallback: number) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  };

  return (
    <div className="space-y-4">
      {!compact && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nombre">
            <input className="input" value={p.name} onChange={(e) => set('name', e.target.value)} />
          </Field>
          <Field label="Descripción">
            <input className="input" value={p.description} onChange={(e) => set('description', e.target.value)} />
          </Field>
        </div>
      )}

      <div>
        <span className="label">Resolución de salida · {aspectLabel(p.width, p.height)}</span>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {RES_SHORTCUTS.map(([w, h]) => (
            <button
              type="button"
              key={`${w}x${h}`}
              onClick={() => onChange({ ...p, width: w, height: h })}
              className={`chip transition hover:border-accent/50 ${p.width === w && p.height === h ? 'border-accent/60 text-cyan-200' : ''}`}
            >
              {w}×{h}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <input className="input font-mono" type="number" min={16} step={2} value={p.width} onChange={(e) => set('width', Math.round(num(e.target.value, p.width)))} aria-label="Ancho" />
          <input className="input font-mono" type="number" min={16} step={2} value={p.height} onChange={(e) => set('height', Math.round(num(e.target.value, p.height)))} aria-label="Alto" />
        </div>
      </div>

      <Field label="Encuadre">
        <Segmented<FitMode> value={p.fit} options={FIT_OPTIONS} onChange={(v) => set('fit', v)} />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Frame rate (CFR)">
          <select className="input" value={p.fps} onChange={(e) => set('fps', num(e.target.value, 30))}>
            {[23.976, 24, 25, 29.97, 30, 50, 59.94, 60].map((f) => (
              <option key={f} value={f}>
                {f} fps
              </option>
            ))}
          </select>
        </Field>
        <Field label="Contenedor">
          <select
            className="input"
            value={p.container}
            onChange={(e) => {
              const c = e.target.value as Container;
              onChange({ ...p, container: c, videoCodec: c === 'webm' ? 'vp8' : p.videoCodec === 'vp8' ? 'h264' : p.videoCodec });
            }}
          >
            <option value="mp4">MP4</option>
            <option value="mov">MOV</option>
            <option value="webm">WEBM</option>
          </select>
        </Field>
        <Field label="Códec de video" hint={p.videoCodec === 'h265' ? (multiThread ? 'Experimental: lento en el navegador.' : 'Requiere motor multihilo (no disponible aquí).') : undefined}>
          <select className="input" value={p.videoCodec} onChange={(e) => set('videoCodec', e.target.value as VideoCodec)} disabled={p.container === 'webm'}>
            <option value="h264">H.264 / AVC</option>
            <option value="h265">H.265 / HEVC (experimental)</option>
            {p.container === 'webm' && <option value="vp8">VP8</option>}
          </select>
        </Field>
        <Field label="Perfil H.264">
          <select className="input" value={p.h264Profile} onChange={(e) => set('h264Profile', e.target.value as Preset['h264Profile'])} disabled={p.videoCodec !== 'h264'}>
            <option value="baseline">Baseline</option>
            <option value="main">Main</option>
            <option value="high">High</option>
          </select>
        </Field>
        <Field label="Control de bitrate">
          <Segmented<RateControl>
            value={p.rateControl}
            options={[
              { value: 'cbr', label: 'CBR' },
              { value: 'vbr', label: 'VBR' },
            ]}
            onChange={(v) => set('rateControl', v)}
          />
        </Field>
        <Field label="Bitrate video (kbps)">
          <input className="input font-mono" type="number" min={200} step={100} value={p.videoBitrateKbps} onChange={(e) => set('videoBitrateKbps', Math.round(num(e.target.value, p.videoBitrateKbps)))} />
        </Field>
        <Field label="Audio (kbps)">
          <select className="input" value={p.audioBitrateKbps} onChange={(e) => set('audioBitrateKbps', num(e.target.value, 192))}>
            {[96, 128, 160, 192, 256, 320].map((b) => (
              <option key={b} value={b}>
                {b} kbps
              </option>
            ))}
          </select>
        </Field>
        <Field label="Frecuencia audio">
          <select className="input" value={p.audioSampleRate} onChange={(e) => set('audioSampleRate', num(e.target.value, 48000))}>
            <option value={48000}>48 kHz (broadcast)</option>
            <option value={44100}>44.1 kHz</option>
          </select>
        </Field>
        <Field label="Sonoridad objetivo">
          <select className="input" value={p.loudnessTarget} onChange={(e) => set('loudnessTarget', num(e.target.value, -23))}>
            <option value={-23}>-23 LUFS (EBU R128 TV)</option>
            <option value={-24}>-24 LKFS (ATSC A/85)</option>
            <option value={-16}>-16 LUFS (web / redes)</option>
            <option value={-14}>-14 LUFS (streaming)</option>
          </select>
        </Field>
      </div>

      {!compact && (
        <div className="space-y-3 rounded-xl border border-white/5 bg-ink-950/40 p-3">
          <p className="label !mb-0">Criterios de QC de este destino</p>
          <Toggle checked={p.audioRequired} onChange={(v) => set('audioRequired', v)} label="Exigir pista de audio" />
          <Toggle checked={p.allowStaticFrames} onChange={(v) => set('allowStaticFrames', v)} label="Permitir placas estáticas (congelados = info)" />
          <Field label="Duraciones de spot permitidas (s, separadas por coma)" hint="Vacío = cualquier duración.">
            <input
              className="input font-mono"
              defaultValue={p.allowedDurations.join(', ')}
              onBlur={(e) =>
                set(
                  'allowedDurations',
                  e.target.value
                    .split(/[,;\s]+/)
                    .map((x) => parseFloat(x))
                    .filter((x) => Number.isFinite(x) && x > 0),
                )
              }
            />
          </Field>
          <Field label="Tolerancia de duración (s)">
            <input className="input font-mono" type="number" min={0} step={0.05} value={p.durationToleranceSec} onChange={(e) => set('durationToleranceSec', num(e.target.value, 0.2))} />
          </Field>
        </div>
      )}
    </div>
  );
}
