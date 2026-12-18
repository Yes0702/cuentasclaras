import { useRef, useState } from 'react';
import { Activity, Camera, Gauge, ListChecks, PlayCircle, ScanSearch, Trash2, Wand2, XOctagon, Feather } from 'lucide-react';
import type { MediaItem, QCIssue } from '../types';
import { addFiles, cancelEngineWork, clearItems, convertItem, runQC, runQCAll, setTab, toast, useEngine, useStore } from '../store';
import { aspectLabel, downloadBlob, formatBytes, formatTime, safeBaseName } from '../core/format';
import { extractFrame } from '../core/convert';
import { isHeavyForDevice, isMobile } from '../core/device';
import { DropZone } from './DropZone';
import { MediaCard } from './MediaList';
import { PlayerTimeline, type PlayerHandle } from './PlayerTimeline';
import { IssueList } from './IssueList';
import { ReportPanel } from './ReportPanel';
import { Card, Empty, ProgressBar, StatusBadge } from './ui';

function Meta({ item }: { item: MediaItem }) {
  const v = item.probe?.video;
  const a = item.probe?.audio;
  const w = v?.width ?? item.width;
  const h = v?.height ?? item.height;
  const rows: [string, string][] = [
    ['Resolución', w && h ? `${w}×${h}` : '—'],
    ['Aspecto', aspectLabel(w, h)],
    ['Duración', formatTime(item.probe?.durationSec ?? item.durationSec)],
    ['Peso', formatBytes(item.file.size)],
  ];
  if (item.kind === 'video') {
    rows.push(
      ['FPS', v?.fps ? `${v.fps}${item.qc?.vfr?.detected ? ' (VFR)' : ''}` : '—'],
      ['Códec', v ? `${v.codec}${v.profile ? ` ${v.profile}` : ''}` : '—'],
      ['Píxel', v?.pixFmt ?? '—'],
      ['Bitrate', item.probe?.totalBitrateKbps ? `${(item.probe.totalBitrateKbps / 1000).toFixed(2)} Mbps` : '—'],
      ['Audio', a ? `${a.codec} ${a.sampleRate ? `${a.sampleRate / 1000}kHz` : ''} ${a.channels ?? ''}` : item.probe ? 'sin audio' : '—'],
      ['Sonoridad', item.qc?.audio?.integratedLufs !== undefined ? `${item.qc.audio.integratedLufs.toFixed(1)} LUFS` : '—'],
    );
  }
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-white/[0.06] bg-white/[0.04] sm:grid-cols-5">
      {rows.map(([k, val]) => (
        <div key={k} className="bg-ink-900/80 px-3 py-2">
          <p className="text-[10px] uppercase tracking-wider text-slate-500">{k}</p>
          <p className="truncate font-mono text-[12px] text-slate-100" title={val}>
            {val}
          </p>
        </div>
      ))}
    </div>
  );
}

function Detail({ item }: { item: MediaItem }) {
  const player = useRef<PlayerHandle>(null);
  const [active, setActive] = useState<string>();
  const eng = useEngine();
  const fps = item.probe?.video?.fps ?? 30;
  const busy = item.status === 'analyzing' || !!item.progressLabel;

  const onIssue = (i: QCIssue) => {
    setActive(i.id);
    if (i.start !== undefined) player.current?.seek(i.start + (/colado/.test(i.title) ? 0.5 / fps : 0));
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-white" title={item.file.name}>
            {item.file.name}
          </h2>
          <StatusBadge status={item.status} large />
        </div>
        <PlayerTimeline ref={player} item={item} activeIssueId={active} onIssueClick={onIssue} />
        {item.progressLabel && (
          <div className="mt-3 flex items-center gap-3">
            <div className="flex-1">
              <ProgressBar value={item.progress} label={item.progressLabel} />
            </div>
            {eng.busy && (
              <button type="button" className="btn-danger !py-1 text-xs" onClick={cancelEngineWork}>
                <XOctagon className="h-3.5 w-3.5" /> Cancelar
              </button>
            )}
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="btn-primary" disabled={busy} onClick={() => runQC(item.id, 'full')}>
            <ScanSearch className="h-4 w-4" /> {item.qc ? 'Re-analizar' : 'Analizar QC completo'}
          </button>
          {item.kind === 'video' && (
            <>
              <button type="button" className="btn-ghost" disabled={busy || !item.browserPlayable} onClick={() => runQC(item.id, 'light')} title="Rápido, sin descargar el motor: no revisa negros, congelados ni audio">
                <Feather className="h-4 w-4" /> QC ligero
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={busy}
                onClick={async () => {
                  const t = player.current?.currentTime() ?? 0;
                  try {
                    toast('Extrayendo frame en resolución completa…');
                    const blob = await extractFrame(item.file, t);
                    downloadBlob(blob, `${safeBaseName(item.file.name)}_${t.toFixed(2)}s.png`);
                  } catch (err) {
                    toast(err instanceof Error ? err.message : 'Error al extraer el frame', 'error');
                  }
                }}
              >
                <Camera className="h-4 w-4" /> Capturar frame
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={busy}
                onClick={() => {
                  setTab('convert');
                  void convertItem(item.id);
                }}
              >
                <Wand2 className="h-4 w-4" /> Corregir / convertir
              </button>
            </>
          )}
        </div>
        {isHeavyForDevice(item.file.size) && (
          <p className="mt-2 rounded-lg border border-warn/30 bg-warn/10 p-2 text-[11px] text-amber-200">
            Archivo de {formatBytes(item.file.size)} en un móvil: el QC completo puede tardar varios minutos y calentar el equipo. El QC ligero está disponible y el análisis completo es más rápido en un PC.
          </p>
        )}
      </Card>

      <Meta item={item} />

      {item.qc && (
        <Card
          title={`Hallazgos (${item.qc.issues.length})`}
          icon={<ListChecks className="h-4 w-4 text-accent" />}
          actions={<span className="font-mono text-[10px] text-slate-500">QC {item.qc.mode} · {item.qc.elapsedSec.toFixed(1)} s</span>}
        >
          <IssueList issues={item.qc.issues} fps={fps} activeId={active} onSelect={onIssue} />
          {item.qc.sha256 && <p className="mt-3 break-all font-mono text-[10px] text-slate-500">SHA-256 {item.qc.sha256}</p>}
        </Card>
      )}

      {item.qc && item.qc.frames.length > 1 && (
        <Card title="Exposición y nitidez de muestras" icon={<Activity className="h-4 w-4 text-accent" />}>
          <div className="flex h-24 items-end gap-1">
            {item.qc.frames.map((f) => (
              <button
                type="button"
                key={f.time}
                title={`${formatTime(f.time)} · luma ${f.meanLuma.toFixed(0)} · nitidez ${f.sharpness.toFixed(0)}`}
                onClick={() => player.current?.seek(f.time)}
                className="group relative flex h-full flex-1 flex-col justify-end"
              >
                <span className="w-full rounded-t bg-gradient-to-t from-accent/30 to-accent/80 transition group-hover:to-cyan-300" style={{ height: `${Math.max(4, (f.meanLuma / 255) * 100)}%` }} />
                <span className={`mt-0.5 h-1 w-full rounded ${f.meanLuma < 12 || (f.lumaStd ?? 99) < 8 ? 'bg-slate-600' : f.sharpness < 20 ? 'bg-warn' : 'bg-ok/70'}`} />
              </button>
            ))}
          </div>
          <p className="mt-2 text-[10px] text-slate-500">Barra = luminancia media de cada muestra. Línea inferior: verde nitidez normal, ámbar posible desenfoque (orientativo), gris cuadro uniforme (no evaluable).</p>
        </Card>
      )}
    </div>
  );
}

export function QCView() {
  const items = useStore((s) => s.items);
  const selectedId = useStore((s) => s.selectedId);
  const selected = items.find((i) => i.id === selectedId);
  const pending = items.filter((i) => i.status === 'pending' || i.status === 'error').length;
  const totals = {
    ok: items.filter((i) => i.status === 'approved').length,
    warn: items.filter((i) => i.status === 'warnings').length,
    bad: items.filter((i) => i.status === 'rejected').length,
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[400px_minmax(0,1fr)] xl:grid-cols-[440px_minmax(0,1fr)]">
      <div className="space-y-3 lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:pr-1 scroll-thin">
        <DropZone
          onFiles={(f) => void addFiles(f)}
          accept="video/*,image/*,.mov,.mkv,.mxf,.avi"
          title={isMobile() ? 'Toca para elegir videos o imágenes' : 'Arrastra videos e imágenes aquí'}
          subtitle="MP4, MOV, MKV, WEBM, JPG, PNG, WEBP… Nada sale de tu dispositivo."
          compact={items.length > 0}
        />
        {items.length > 0 && (
          <>
            <div className="flex items-center gap-2">
              <button type="button" className="btn-primary flex-1" disabled={!pending} onClick={() => void runQCAll()}>
                <PlayCircle className="h-4 w-4" /> Analizar cola ({pending})
              </button>
              <button type="button" className="btn-ghost" onClick={clearItems} title="Vaciar cola">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <div className="flex gap-2 font-mono text-[11px]">
              <span className="chip text-emerald-300">✓ {totals.ok}</span>
              <span className="chip text-amber-300">! {totals.warn}</span>
              <span className="chip text-red-300">✕ {totals.bad}</span>
              <span className="chip ml-auto">{items.length} archivos</span>
            </div>
            <div className="space-y-2">
              {items.map((it) => (
                <MediaCard key={it.id} item={it} selected={it.id === selectedId} />
              ))}
            </div>
          </>
        )}
      </div>

      <div className="min-w-0 space-y-4">
        {selected ? (
          <>
            <Detail item={selected} />
            <ReportPanel items={[selected]} scopeLabel="archivo seleccionado" />
            {items.filter((i) => i.qc).length > 1 && <ReportPanel items={items} scopeLabel={`toda la cola (${items.filter((i) => i.qc).length})`} />}
          </>
        ) : (
          <Card>
            <Empty
              icon={<Gauge className="h-12 w-12" />}
              title="Carga material para revisar"
              text="Detecta negros, congelados, frames colados, silencios, sonoridad, VFR, HDR, rotación, resolución, bitrate bajo, duración fuera de pauta y más, contra el destino seleccionado arriba."
            />
          </Card>
        )}
      </div>
    </div>
  );
}
