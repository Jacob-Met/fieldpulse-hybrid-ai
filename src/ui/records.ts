import type { DefectRecord, InspectionReport, Severity } from '../types';
import { icon } from './icons';
export const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
export const pad = (n: number) => String(n).padStart(2, '0');
const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const stages = { LOCAL_ONLY: 'Local only', QUEUED_CLOUD: 'Queued for cloud', SYNCED_FIRESTORE: 'Synced to Firestore' };
const amount = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const mark = (severity: Severity) => `<span class="tag severity-${severity}"><i></i>${esc(severity)}</span>`;
export function registerRow(record: DefectRecord, selectedId: string | null) {
  return `<button class="record-row" data-defect-id="${esc(record.id)}" aria-pressed="${record.id === selectedId}"><span class="record-top"><b>FP-${String(record.number).padStart(3,'0')}</b>${mark(record.severity)}</span><strong>${esc(record.title)}</strong><span class="record-sub">${esc(titleCase(record.trade))}<span aria-hidden="true">·</span>${record.sample ? 'Sample' : esc(stages[record.syncState])}${record.reviewed ? '<span aria-label="Reviewed">✓</span>' : ''}</span></button>`;
}
export function detail(record: DefectRecord) {
  return `<div class="detail-head"><span class="panel-kicker"><i></i>Selected defect</span><b>FP-${String(record.number).padStart(3,'0')}</b></div><h3>${esc(record.title)}</h3>
    <p>${esc(record.rawNote)}</p><dl class="detail-data"><dt>Category</dt><dd>${esc(record.codeCategory)}</dd><dt>Location</dt><dd>X ${record.position.x.toFixed(3)} / Y ${record.position.y.toFixed(3)}</dd>${record.measurement ? `<dt>Reading</dt><dd>${esc(record.measurement)}</dd>` : ''}<dt>Evidence</dt><dd>${record.photoIds.length} photo${record.photoIds.length === 1 ? '' : 's'}</dd><dt>Triage</dt><dd>${esc(record.modelLabel)} · ${Math.round(record.latencyMs)} ms</dd><dt>Sync</dt><dd>${esc(stages[record.syncState])}</dd></dl>${record.photoIds.length ? '<div class="photo-grid" data-evidence></div>' : ''}<p><b>Immediate action</b><br>${esc(record.safetyAction)}</p><p>${esc(record.reasoning)}</p>${record.lastError ? `<p class="inline-alert">${esc(record.lastError)}</p>` : ''}<button class="secondary" data-review="${esc(record.id)}" ${record.reviewed ? 'disabled' : ''}>${icon('check')}${record.reviewed ? 'Reviewed' : 'Mark reviewed'}</button>`;
}
export function reportBody(report: InspectionReport | null) {
  if (!report) return '<p class="report-empty">Escalate the current drawing’s defects to review correlations, priorities and estimated remediation costs.</p>';
  return `<div class="report-source"><i></i>${report.source === 'local-demo' ? 'Local demo report' : 'Firebase cloud report'} · ${esc(report.modelLabel)}</div><h3>${esc(report.title)}</h3><p>${esc(report.summary)}</p>${report.correlations.length ? '<h4>Correlations</h4><ul>' + report.correlations.map(item => `<li><b>${esc(item.title)}</b> — ${esc(item.detail)}</li>`).join('') + '</ul>' : ''}${report.remediations.length ? '<h4>Remediation priorities</h4><ul>' + report.remediations.map(item => `<li>${mark(item.priority)} ${esc(item.action)} <small>${esc(titleCase(item.trade))} · ${amount.format(item.costLow)}–${amount.format(item.costHigh)}</small></li>`).join('') + '</ul>' : ''}${report.limitations.length ? '<h4>Limitations</h4><ul>' + report.limitations.map(text => `<li>${esc(text)}</li>`).join('') + '</ul>' : ''}`;
}
