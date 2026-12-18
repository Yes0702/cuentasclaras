import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { MediaItem, QCIssue } from '../types';
import { formatTimecode } from '../core/format';
import { sevColor } from './ui';

export interface PlayerHandle {
  seek: (t: number) => void;
  currentTime: () => number;
}

interface Props {
  item: MediaItem;
  activeIssueId?: string;
  onIssueClick: (issue: QCIssue) => void;
}

export const PlayerTimeline = forwardRef<PlayerHandle, Props>(function PlayerTimeline({ item, activeIssueId, onIssueClick }, ref) {
  const video = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const [playError, setPlayError] = useState(false);
  const duration = item.probe?.durationSec ?? item.durationSec ?? 0;
  const fps = item.probe?.video?.fps ?? 30;
  const issues = (item.qc?.issues ?? []).filter((i) => i.start !== undefined);
  const frames = item.qc?.frames ?? [];
  const activeIssue = issues.find((i) => i.id === activeIssueId);

  useEffect(() => {
    setPlayError(false);
    setTime(0);
  }, [item.id]);

  useImperativeHandle(ref, () => ({
    seek: (t: number) => {
      setTime(t);
      if (video.current) {
        video.current.currentTime = t;
        video.current.pause();
      }
    },
    currentTime: () => video.current?.currentTime ?? time,
  }));

  const canPlay = item.kind === 'video' && item.browserPlayable && !playError;

  const pct = (t: number) => (duration > 0 ? `${Math.min(100, Math.max(0, (t / duration) * 100))}%` : '0%');

  // Frame más cercano para archivos que el navegador no reproduce.
  const nearestFrame = frames.length ? frames.reduce((a, b) => (Math.abs(b.time - time) < Math.abs(a.time - time) ? b : a)) : undefined;

  return (
    <div className="space-y-3">
      <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black ring-1 ring-white/10">
        {item.kind === 'image' ? (
          <img src={item.url} alt={item.file.name} className="h-full w-full object-contain" />
        ) : canPlay ? (
          <video
            key={item.id}
            ref={video}
            src={item.url}
            controls
            playsInline
            preload="metadata"
            className="h-full w-full object-contain"
            onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            onSeeked={(e) => setTime(e.currentTarget.currentTime)}
            onError={() => setPlayError(true)}
          />
        ) : activeIssue?.evidence ? (
          <img src={activeIssue.evidence} alt="Evidencia" className="h-full w-full object-contain" />
        ) : nearestFrame?.thumb ? (
          <img src={nearestFrame.thumb} alt="Frame muestreado" className="h-full w-full object-contain" />
        ) : (
          <div className="grid h-full place-items-center p-6 text-center text-xs text-slate-400">
            El navegador no puede reproducir este códec (p. ej. ProRes/HEVC). Ejecuta el QC completo para ver frames y evidencias.
          </div>
        )}
        {!canPlay && item.kind === 'video' && (
          <span className="absolute left-2 top-2 rounded bg-black/70 px-2 py-0.5 text-[10px] text-amber-300">Vista previa por frames (códec no reproducible en el navegador)</span>
        )}
        <span className="absolute bottom-2 right-2 rounded bg-black/70 px-2 py-0.5 font-mono text-[11px] text-cyan-200">{formatTimecode(time, fps)}</span>
      </div>

      {item.kind === 'video' && duration > 0 && (
        <div>
          <div
            className="relative h-10 cursor-pointer rounded-lg border border-white/10 bg-ink-950/80"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const t = ((e.clientX - rect.left) / rect.width) * duration;
              setTime(t);
              if (video.current) video.current.currentTime = t;
            }}
          >
            {/* tira de frames muestreados */}
            <div className="absolute inset-0 flex overflow-hidden rounded-lg opacity-40">
              {frames.map((f) => (f.thumb ? <img key={f.time} src={f.thumb} alt="" className="h-full min-w-0 flex-1 object-cover" /> : null))}
            </div>
            {issues.map((i) => {
              const width = i.end !== undefined ? Math.max(0.6, ((i.end - (i.start ?? 0)) / duration) * 100) : 0.6;
              return (
                <button
                  type="button"
                  key={i.id}
                  title={`${i.title} · ${formatTimecode(i.start, fps)}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onIssueClick(i);
                  }}
                  className={`absolute top-0 h-full rounded-sm transition hover:brightness-125 ${activeIssueId === i.id ? 'ring-2 ring-white' : ''}`}
                  style={{ left: pct(i.start ?? 0), width: `${width}%`, minWidth: 4, background: `${sevColor[i.severity]}cc` }}
                />
              );
            })}
            <div className="pointer-events-none absolute top-0 h-full w-0.5 bg-white shadow-[0_0_8px_white]" style={{ left: pct(time) }} />
          </div>
          <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500">
            <span>00:00:00:00</span>
            <span className="flex gap-3">
              <span className="text-red-300">■ crítico</span>
              <span className="text-amber-300">■ advertencia</span>
              <span className="text-cyan-300">■ info</span>
            </span>
            <span>{formatTimecode(duration, fps)}</span>
          </div>
        </div>
      )}
    </div>
  );
});
