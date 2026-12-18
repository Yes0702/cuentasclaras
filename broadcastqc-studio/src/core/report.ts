import type { MediaItem, Preset, QCIssue, QCStatus } from '../types';
import { aspectLabel, formatBytes, formatTime, formatTimecode } from './format';

export const STATUS_LABEL: Record<QCStatus, string> = {
  pending: 'PENDIENTE',
  analyzing: 'ANALIZANDO',
  approved: 'APROBADO',
  warnings: 'CON ADVERTENCIAS',
  rejected: 'RECHAZADO',
  error: 'ERROR',
};

const STATUS_EMOJI: Record<QCStatus, string> = {
  pending: '⏳',
  analyzing: '⏳',
  approved: '✅',
  warnings: '⚠️',
  rejected: '❌',
  error: '⛔',
};

const SEV_LABEL: Record<QCIssue['severity'], string> = { critical: 'CRÍTICO', warning: 'ADVERTENCIA', info: 'INFO' };

function when(i: QCIssue, fps?: number): string {
  if (i.start === undefined) return '';
  const tc = formatTimecode(i.start, fps ?? 30);
  return i.end !== undefined && i.end - i.start > 0.05 ? `${tc} → ${formatTimecode(i.end, fps ?? 30)}` : tc;
}

export interface ReportOptions {
  company: string;
  client: string;
  includeInfo: boolean;
}

/** Texto corto para WhatsApp/correo: solo lo que el cliente debe corregir. */
export function whatsappSummary(items: MediaItem[], preset: Preset, opts: ReportOptions): string {
  const lines: string[] = [];
  lines.push(`*Revisión técnica de material* ${opts.client ? `– ${opts.client}` : ''}`.trim());
  lines.push(`Destino: ${preset.name} (${preset.width}×${preset.height}, ${preset.fps} fps)`);
  lines.push('');
  for (const it of items) {
    if (!it.qc) continue;
    lines.push(`${STATUS_EMOJI[it.status]} *${it.file.name}* — ${STATUS_LABEL[it.status]}`);
    const relevant = it.qc.issues.filter((i) => i.severity !== 'info' || opts.includeInfo);
    for (const i of relevant) {
      const t = when(i, it.probe?.video?.fps);
      lines.push(`   • ${i.title}${t ? ` (${t})` : ''}${i.fixable ? ' — lo corregimos nosotros' : ''}`);
    }
    if (!relevant.length) lines.push('   • Sin observaciones.');
    lines.push('');
  }
  const needAction = items.some((it) => it.qc?.issues.some((i) => i.severity === 'critical' && !i.fixable));
  lines.push(
    needAction
      ? 'Para programarlo necesitamos una nueva versión corrigiendo los puntos marcados ❌. Quedamos atentos.'
      : 'El material puede programarse. Los ajustes técnicos menores los realizamos internamente.',
  );
  if (opts.company) lines.push(`— ${opts.company}`);
  return lines.join('\n');
}

export function textReport(items: MediaItem[], preset: Preset, opts: ReportOptions): string {
  const out: string[] = [];
  out.push('REPORTE DE CONTROL DE CALIDAD (QC)');
  out.push('='.repeat(40));
  if (opts.company) out.push(`Emitido por: ${opts.company}`);
  if (opts.client) out.push(`Cliente: ${opts.client}`);
  out.push(`Fecha: ${new Date().toLocaleString('es')}`);
  out.push(`Perfil destino: ${preset.name} — ${preset.description}`);
  out.push('');
  for (const it of items) {
    out.push('-'.repeat(40));
    out.push(`Archivo: ${it.file.name}`);
    out.push(`Estado: ${STATUS_LABEL[it.status]}`);
    out.push(`Peso: ${formatBytes(it.file.size)}`);
    const v = it.probe?.video;
    if (v) out.push(`Video: ${v.codec} ${v.profile ?? ''} ${v.width}×${v.height} (${aspectLabel(v.width, v.height)}) ${v.fps ?? '?'} fps ${v.pixFmt ?? ''}`);
    if (it.probe?.durationSec) out.push(`Duración: ${formatTime(it.probe.durationSec)}`);
    if (it.probe?.audio) out.push(`Audio: ${it.probe.audio.codec} ${it.probe.audio.sampleRate ?? ''} Hz ${it.probe.audio.channels ?? ''}`);
    if (it.qc?.audio?.integratedLufs !== undefined) out.push(`Sonoridad: ${it.qc.audio.integratedLufs.toFixed(1)} LUFS · True peak ${it.qc.audio.truePeakDb?.toFixed(1)} dBTP`);
    if (it.qc?.sha256) out.push(`SHA-256: ${it.qc.sha256}`);
    out.push('');
    for (const i of it.qc?.issues ?? []) {
      if (i.severity === 'info' && !opts.includeInfo) continue;
      const t = when(i, v?.fps);
      out.push(`[${SEV_LABEL[i.severity]}] ${i.title}${t ? ` @ ${t}` : ''}`);
      out.push(`    ${i.detail}`);
    }
    out.push('');
  }
  return out.join('\n');
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function htmlReport(items: MediaItem[], preset: Preset, opts: ReportOptions): string {
  const color: Record<QCStatus, string> = {
    pending: '#64748b',
    analyzing: '#06b6d4',
    approved: '#10b981',
    warnings: '#f59e0b',
    rejected: '#ef4444',
    error: '#ef4444',
  };
  const sevColor = { critical: '#ef4444', warning: '#f59e0b', info: '#06b6d4' };
  const cards = items
    .filter((it) => it.qc)
    .map((it) => {
      const v = it.probe?.video;
      const meta = [
        ['Peso', formatBytes(it.file.size)],
        ['Duración', formatTime(it.probe?.durationSec ?? it.durationSec)],
        ['Resolución', v ? `${v.width}×${v.height} (${aspectLabel(v.width, v.height)})` : it.width ? `${it.width}×${it.height}` : '—'],
        ['Video', v ? `${v.codec} ${v.profile ?? ''} · ${v.fps ?? '?'} fps · ${v.pixFmt ?? ''}` : '—'],
        ['Audio', it.probe?.audio ? `${it.probe.audio.codec} · ${it.probe.audio.sampleRate ?? '?'} Hz · ${it.probe.audio.channels ?? ''}` : it.kind === 'image' ? '—' : 'Sin audio'],
        ['Sonoridad', it.qc?.audio?.integratedLufs !== undefined ? `${it.qc.audio.integratedLufs.toFixed(1)} LUFS · TP ${it.qc.audio.truePeakDb?.toFixed(1)} dBTP` : '—'],
        ['Análisis', it.qc?.mode === 'ligero' ? 'Ligero (parcial)' : 'Completo'],
      ];
      const issues = (it.qc?.issues ?? [])
        .filter((i) => i.severity !== 'info' || opts.includeInfo)
        .map(
          (i) => `
        <div class="issue" style="border-left-color:${sevColor[i.severity]}">
          <div class="it-head"><span class="sev" style="background:${sevColor[i.severity]}">${SEV_LABEL[i.severity]}</span>
          <strong>${esc(i.title)}</strong>${i.start !== undefined ? `<span class="tc">${esc(when(i, v?.fps))}</span>` : ''}
          ${i.fixable ? '<span class="fix">corregible</span>' : ''}</div>
          <p>${esc(i.detail)}</p>
          ${i.evidence ? `<img class="ev" src="${i.evidence}" alt="Evidencia"/>` : ''}
        </div>`,
        )
        .join('');
      return `
    <section class="card">
      <div class="head">
        ${it.thumb ? `<img class="thumb" src="${it.thumb}" alt=""/>` : ''}
        <div>
          <h2>${esc(it.file.name)}</h2>
          <span class="badge" style="background:${color[it.status]}">${STATUS_LABEL[it.status]}</span>
        </div>
      </div>
      <table>${meta.map(([k, val]) => `<tr><th>${k}</th><td>${esc(val)}</td></tr>`).join('')}</table>
      ${it.qc?.sha256 ? `<p class="hash">SHA-256: ${it.qc.sha256}</p>` : ''}
      ${issues || '<p class="ok">Sin observaciones técnicas.</p>'}
    </section>`;
    })
    .join('');

  return `<!doctype html><html lang="es"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Reporte QC ${esc(opts.client)}</title>
<style>
  *{box-sizing:border-box} body{font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;background:#f1f5f9;color:#0f172a}
  header{background:#0f172a;color:#e2e8f0;padding:24px 32px} header h1{margin:0;font-size:22px} header p{margin:4px 0 0;color:#94a3b8;font-size:13px}
  main{max-width:960px;margin:0 auto;padding:24px}
  .card{background:#fff;border-radius:14px;padding:20px;margin-bottom:20px;box-shadow:0 1px 3px rgba(0,0,0,.08);page-break-inside:avoid}
  .head{display:flex;gap:16px;align-items:center} .thumb{width:160px;border-radius:8px;background:#000}
  h2{font-size:16px;margin:0 0 8px;word-break:break-all}
  .badge{color:#fff;font-weight:700;font-size:12px;padding:4px 10px;border-radius:999px;letter-spacing:.04em}
  table{width:100%;border-collapse:collapse;margin:16px 0;font-size:13px} th{text-align:left;color:#64748b;font-weight:500;width:140px;padding:4px 0} td{padding:4px 0}
  .issue{border-left:4px solid;padding:8px 12px;margin:10px 0;background:#f8fafc;border-radius:0 8px 8px 0;page-break-inside:avoid}
  .issue p{margin:6px 0 0;font-size:13px;color:#334155}
  .it-head{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:14px}
  .sev{color:#fff;font-size:10px;font-weight:700;padding:2px 6px;border-radius:4px}
  .tc{font-family:ui-monospace,Menlo,monospace;font-size:12px;background:#e2e8f0;padding:2px 6px;border-radius:4px}
  .fix{font-size:11px;color:#059669;border:1px solid #059669;padding:1px 6px;border-radius:4px}
  .ev{margin-top:8px;max-width:320px;border-radius:6px;display:block}
  .hash{font-family:ui-monospace,Menlo,monospace;font-size:11px;color:#64748b;word-break:break-all}
  .ok{color:#059669;font-weight:600}
  footer{text-align:center;color:#94a3b8;font-size:11px;padding:16px}
  @media print{body{background:#fff}.card{box-shadow:none;border:1px solid #e2e8f0}}
</style></head><body>
<header><h1>Reporte de Control de Calidad</h1>
<p>${opts.company ? `${esc(opts.company)} · ` : ''}${opts.client ? `Cliente: ${esc(opts.client)} · ` : ''}${new Date().toLocaleString('es')}</p>
<p>Perfil destino: ${esc(preset.name)} — ${esc(preset.description)}</p></header>
<main>${cards}</main>
<footer>Generado con BroadcastQC Studio. Tiempos en formato HH:MM:SS:FF. Las mediciones automáticas de nitidez y exposición son orientativas.</footer>
</body></html>`;
}

/** Abre el reporte en una ventana e invoca imprimir (el usuario elige "Guardar como PDF"). */
export function printReport(html: string): boolean {
  const blob = new Blob([html.replace('</body>', '<script>setTimeout(()=>window.print(),400)</script></body>')], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  const w = window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return !!w;
}
