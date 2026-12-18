import type { ReactNode } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Loader2, Clock, Ban } from 'lucide-react';
import type { QCStatus, Severity } from '../types';
import { STATUS_LABEL } from '../core/report';

export function Card({ children, className = '', title, icon, actions }: { children: ReactNode; className?: string; title?: string; icon?: ReactNode; actions?: ReactNode }) {
  return (
    <section className={`glass p-4 ${className}`}>
      {(title || actions) && (
        <header className="mb-3 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            {icon}
            {title}
          </h3>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

const statusStyle: Record<QCStatus, string> = {
  pending: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  analyzing: 'bg-accent/15 text-cyan-300 border-accent/40',
  approved: 'bg-ok/15 text-emerald-300 border-ok/40',
  warnings: 'bg-warn/15 text-amber-300 border-warn/40',
  rejected: 'bg-bad/15 text-red-300 border-bad/50',
  error: 'bg-bad/15 text-red-300 border-bad/50',
};

export function StatusIcon({ status, className = 'h-4 w-4' }: { status: QCStatus; className?: string }) {
  switch (status) {
    case 'approved':
      return <CheckCircle2 className={`${className} text-ok`} />;
    case 'warnings':
      return <AlertTriangle className={`${className} text-warn`} />;
    case 'rejected':
      return <XCircle className={`${className} text-bad`} />;
    case 'analyzing':
      return <Loader2 className={`${className} animate-spin text-accent`} />;
    case 'error':
      return <Ban className={`${className} text-bad`} />;
    default:
      return <Clock className={`${className} text-slate-400`} />;
  }
}

export function StatusBadge({ status, large = false }: { status: QCStatus; large?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border font-bold tracking-wide ${statusStyle[status]} ${large ? 'px-3 py-1 text-xs' : 'px-2 py-0.5 text-[10px]'}`}>
      <StatusIcon status={status} className={large ? 'h-4 w-4' : 'h-3 w-3'} />
      {STATUS_LABEL[status]}
    </span>
  );
}

/** Semáforo de 3 luces. */
export function TrafficLight({ status }: { status: QCStatus }) {
  const on = (s: QCStatus[], color: string) => (s.includes(status) ? `${color} shadow-[0_0_12px_currentColor]` : 'bg-white/5 text-transparent');
  return (
    <div className="flex flex-col gap-1 rounded-full border border-white/10 bg-ink-950/80 p-1">
      <span className={`h-2.5 w-2.5 rounded-full ${on(['rejected', 'error'], 'bg-bad text-bad')}`} />
      <span className={`h-2.5 w-2.5 rounded-full ${on(['warnings'], 'bg-warn text-warn')}`} />
      <span className={`h-2.5 w-2.5 rounded-full ${on(['approved'], 'bg-ok text-ok')}`} />
    </div>
  );
}

export const sevColor: Record<Severity, string> = { critical: '#EF4444', warning: '#F59E0B', info: '#06B6D4' };
export const sevLabel: Record<Severity, string> = { critical: 'Crítico', warning: 'Advertencia', info: 'Info' };

export function ProgressBar({ value, label }: { value: number; label?: string }) {
  return (
    <div className="w-full">
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/5">
        <div className="h-full rounded-full bg-gradient-to-r from-accent to-ok transition-[width] duration-300" style={{ width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%` }} />
      </div>
      {label && <p className="mt-1 truncate font-mono text-[10px] text-slate-400">{label}</p>}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-slate-500">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" onClick={() => onChange(!checked)} className="flex w-full items-center justify-between gap-3 rounded-lg px-1 py-1.5 text-left text-sm text-slate-300">
      <span>{label}</span>
      <span className={`relative h-5 w-9 shrink-0 rounded-full transition ${checked ? 'bg-accent' : 'bg-white/10'}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? 'left-[18px]' : 'left-0.5'}`} />
      </span>
    </button>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1 rounded-lg border border-white/10 bg-ink-950/60 p-1">
      {options.map((o) => (
        <button
          type="button"
          key={String(o.value)}
          onClick={() => onChange(o.value)}
          className={`flex-1 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition ${value === o.value ? 'bg-accent/20 text-cyan-200 ring-1 ring-accent/50' : 'text-slate-400 hover:text-slate-200'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Empty({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
      <div className="text-slate-600">{icon}</div>
      <p className="text-sm font-medium text-slate-300">{title}</p>
      <p className="max-w-sm text-xs text-slate-500">{text}</p>
    </div>
  );
}
