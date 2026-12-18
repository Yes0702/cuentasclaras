import { Copy, FileDown, FileText, Printer, Share2, MessageCircle } from 'lucide-react';
import type { MediaItem } from '../types';
import { activePreset, toast, updateReport, useStore } from '../store';
import { htmlReport, printReport, textReport, whatsappSummary } from '../core/report';
import { downloadBlob } from '../core/format';
import { Card, Toggle } from './ui';

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export function ReportPanel({ items, scopeLabel }: { items: MediaItem[]; scopeLabel: string }) {
  const report = useStore((s) => s.report);
  const preset = useStore((s) => activePreset(s));
  const analyzed = items.filter((i) => i.qc);
  const disabled = analyzed.length === 0;
  const stamp = new Date().toISOString().slice(0, 16).replace(/\D/g, '');
  const base = `reporte_qc_${(report.client || 'cliente').replace(/\s+/g, '_')}_${stamp}`;

  return (
    <Card title={`Reporte para el cliente · ${scopeLabel}`} icon={<FileText className="h-4 w-4 text-accent" />}>
      <div className="grid gap-2 sm:grid-cols-2">
        <input className="input" placeholder="Tu empresa" value={report.company} onChange={(e) => updateReport({ company: e.target.value })} />
        <input className="input" placeholder="Cliente / campaña" value={report.client} onChange={(e) => updateReport({ client: e.target.value })} />
      </div>
      <div className="mt-1">
        <Toggle checked={report.includeInfo} onChange={(v) => updateReport({ includeInfo: v })} label="Incluir notas informativas" />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <button
          type="button"
          className="btn-primary"
          disabled={disabled}
          onClick={async () => {
            const ok = await copy(whatsappSummary(analyzed, preset, report));
            toast(ok ? 'Resumen copiado. Pégalo en WhatsApp o correo.' : 'No se pudo copiar.', ok ? 'ok' : 'error');
          }}
        >
          <Copy className="h-4 w-4" /> Copiar resumen
        </button>
        {typeof navigator.share === 'function' && (
          <button
            type="button"
            className="btn-ghost"
            disabled={disabled}
            onClick={() => navigator.share({ title: 'Reporte QC', text: whatsappSummary(analyzed, preset, report) }).catch(() => undefined)}
          >
            <Share2 className="h-4 w-4" /> Compartir
          </button>
        )}
        <a
          className={`btn-ghost ${disabled ? 'pointer-events-none opacity-40' : ''}`}
          href={`https://wa.me/?text=${encodeURIComponent(disabled ? '' : whatsappSummary(analyzed, preset, report))}`}
          target="_blank"
          rel="noreferrer"
        >
          <MessageCircle className="h-4 w-4" /> WhatsApp
        </a>
        <button type="button" className="btn-ghost" disabled={disabled} onClick={() => downloadBlob(new Blob([htmlReport(analyzed, preset, report)], { type: 'text/html' }), `${base}.html`)}>
          <FileDown className="h-4 w-4" /> HTML
        </button>
        <button
          type="button"
          className="btn-ghost"
          disabled={disabled}
          onClick={() => {
            if (!printReport(htmlReport(analyzed, preset, report))) {
              toast('El navegador bloqueó la ventana. Descarga el HTML y usa Imprimir → Guardar como PDF.', 'warn');
            }
          }}
        >
          <Printer className="h-4 w-4" /> PDF
        </button>
        <button type="button" className="btn-ghost" disabled={disabled} onClick={() => downloadBlob(new Blob([textReport(analyzed, preset, report)], { type: 'text/plain;charset=utf-8' }), `${base}.txt`)}>
          <FileText className="h-4 w-4" /> TXT
        </button>
      </div>
      {disabled && <p className="mt-2 text-[11px] text-slate-500">Analiza al menos un archivo para generar el reporte.</p>}
    </Card>
  );
}
