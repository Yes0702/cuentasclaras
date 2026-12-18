import { CheckCircle2, AlertTriangle, XCircle, Info } from 'lucide-react';
import { useStore } from '../store';

const icon = {
  ok: <CheckCircle2 className="h-4 w-4 text-ok" />,
  warn: <AlertTriangle className="h-4 w-4 text-warn" />,
  error: <XCircle className="h-4 w-4 text-bad" />,
  info: <Info className="h-4 w-4 text-accent" />,
};

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 lg:bottom-6 lg:items-end">
      {toasts.map((t) => (
        <div key={t.id} className="glass pointer-events-auto flex max-w-md items-start gap-2 px-3 py-2.5 text-sm text-slate-100">
          <span className="mt-0.5">{icon[t.kind]}</span>
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}
