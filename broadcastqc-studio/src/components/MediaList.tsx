import { Film, Image as ImageIcon, Trash2, Play } from 'lucide-react';
import type { MediaItem } from '../types';
import { formatBytes, formatTime, aspectLabel } from '../core/format';
import { removeItem, runQC, selectItem } from '../store';
import { ProgressBar, StatusBadge, TrafficLight } from './ui';

export function MediaCard({ item, selected }: { item: MediaItem; selected: boolean }) {
  const v = item.probe?.video;
  const w = v?.width ?? item.width;
  const h = v?.height ?? item.height;
  const dur = item.probe?.durationSec ?? item.durationSec;
  const counts = item.qc
    ? {
        c: item.qc.issues.filter((i) => i.severity === 'critical').length,
        w: item.qc.issues.filter((i) => i.severity === 'warning').length,
      }
    : null;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => selectItem(item.id)}
      onKeyDown={(e) => e.key === 'Enter' && selectItem(item.id)}
      className={`group flex cursor-pointer gap-3 rounded-xl border p-2.5 transition ${
        selected ? 'border-accent/50 bg-accent/[0.07] shadow-glow' : 'border-white/[0.06] bg-ink-900/40 hover:border-white/15'
      }`}
    >
      <div className="relative h-16 w-24 shrink-0 overflow-hidden rounded-lg bg-black">
        {item.thumb ? (
          <img src={item.thumb} alt="" className="h-full w-full object-contain" />
        ) : (
          <div className="grid h-full w-full place-items-center text-slate-600">{item.kind === 'video' ? <Film className="h-6 w-6" /> : <ImageIcon className="h-6 w-6" />}</div>
        )}
        {dur !== undefined && <span className="absolute bottom-0.5 right-0.5 rounded bg-black/70 px-1 font-mono text-[9px] text-slate-200">{formatTime(dur, false)}</span>}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-slate-100" title={item.file.name}>
          {item.file.name}
        </p>
        <p className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
          {w && h ? `${w}×${h} · ${aspectLabel(w, h)}` : '—'}
          {v?.fps ? ` · ${v.fps}fps` : ''}
          {v?.codec ? ` · ${v.codec}` : ''} · {formatBytes(item.file.size)}
        </p>
        <div className="mt-1.5 flex items-center gap-2">
          <StatusBadge status={item.status} />
          {counts && (counts.c > 0 || counts.w > 0) && (
            <span className="font-mono text-[10px] text-slate-400">
              {counts.c > 0 && <span className="text-red-300">{counts.c}✕ </span>}
              {counts.w > 0 && <span className="text-amber-300">{counts.w}! </span>}
            </span>
          )}
          {item.output && <span className="chip !text-[9px] text-emerald-300">convertido</span>}
        </div>
        {item.progressLabel && (
          <div className="mt-1.5">
            <ProgressBar value={item.progress} label={item.progressLabel} />
          </div>
        )}
        {item.error && !item.progressLabel && <p className="mt-1 line-clamp-2 text-[10px] text-red-300">{item.error}</p>}
      </div>
      <div className="flex flex-col items-center justify-between gap-1">
        <TrafficLight status={item.status} />
        <div className="flex gap-1 opacity-70 transition group-hover:opacity-100">
          {item.status === 'pending' && (
            <button
              type="button"
              title="Analizar"
              className="rounded-md p-1 text-accent hover:bg-accent/10"
              onClick={(e) => {
                e.stopPropagation();
                void runQC(item.id);
              }}
            >
              <Play className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            title="Quitar"
            className="rounded-md p-1 text-slate-500 hover:bg-bad/10 hover:text-red-300"
            onClick={(e) => {
              e.stopPropagation();
              removeItem(item.id);
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
