import { useState } from 'react';
import { AlertOctagon, AlertTriangle, Info, Wrench, ImageIcon } from 'lucide-react';
import type { QCIssue } from '../types';
import { formatTimecode } from '../core/format';
import { sevLabel } from './ui';

const icon = {
  critical: <AlertOctagon className="h-4 w-4 text-bad" />,
  warning: <AlertTriangle className="h-4 w-4 text-warn" />,
  info: <Info className="h-4 w-4 text-accent" />,
};
const border = { critical: 'border-l-bad', warning: 'border-l-warn', info: 'border-l-accent' };

export function IssueList({ issues, fps, activeId, onSelect }: { issues: QCIssue[]; fps: number; activeId?: string; onSelect: (i: QCIssue) => void }) {
  const [showInfo, setShowInfo] = useState(true);
  const [zoom, setZoom] = useState<string | null>(null);
  const visible = issues.filter((i) => showInfo || i.severity !== 'info');
  const infoCount = issues.filter((i) => i.severity === 'info').length;

  if (!issues.length) {
    return <p className="rounded-xl border border-ok/30 bg-ok/10 p-4 text-sm text-emerald-200">Sin observaciones: el archivo cumple con el destino seleccionado.</p>;
  }

  return (
    <div className="space-y-2">
      {infoCount > 0 && (
        <button type="button" className="text-[11px] text-slate-400 underline-offset-2 hover:underline" onClick={() => setShowInfo((v) => !v)}>
          {showInfo ? `Ocultar ${infoCount} nota(s) informativa(s)` : `Mostrar ${infoCount} nota(s) informativa(s)`}
        </button>
      )}
      {visible.map((i) => (
        <div
          key={i.id}
          className={`rounded-lg border border-l-4 border-white/[0.06] ${border[i.severity]} bg-ink-950/50 p-3 transition ${activeId === i.id ? 'ring-1 ring-accent/60' : ''}`}
        >
          <div className="flex items-start gap-2">
            <span className="mt-0.5">{icon[i.severity]}</span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-slate-100">{i.title}</span>
                <span className="text-[10px] uppercase tracking-wider text-slate-500">{sevLabel[i.severity]}</span>
                {i.start !== undefined && (
                  <button type="button" className="chip hover:border-accent/60 hover:text-cyan-200" onClick={() => onSelect(i)}>
                    ▶ {formatTimecode(i.start, fps)}
                    {i.end !== undefined && i.end - i.start > 0.05 ? ` → ${formatTimecode(i.end, fps)}` : ''}
                  </button>
                )}
                {i.fixable && (
                  <span className="chip !text-emerald-300" title="La conversión con el preset lo corrige">
                    <Wrench className="h-3 w-3" /> corregible
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">{i.detail}</p>
            </div>
            {i.evidence && (
              <button type="button" onClick={() => setZoom(zoom === i.id ? null : i.id)} className="shrink-0 overflow-hidden rounded-md ring-1 ring-white/10" title="Ver evidencia">
                {zoom === i.id ? <ImageIcon className="m-2 h-4 w-4 text-slate-400" /> : <img src={i.evidence} alt="Evidencia" className="h-12 w-20 object-cover" />}
              </button>
            )}
          </div>
          {zoom === i.id && i.evidence && <img src={i.evidence} alt="Evidencia" className="mt-2 w-full rounded-md" />}
        </div>
      ))}
    </div>
  );
}
