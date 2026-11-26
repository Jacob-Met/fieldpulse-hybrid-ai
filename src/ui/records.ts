import { reportFreshness } from '../ai';
import { triageReviewLimits, type DefectRecord, type InspectionReport, type Severity, type TriageFields } from '../types';
import { icon } from './icons';
export const esc = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
export const pad = (n: number) => String(n).padStart(2, '0');
const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const stages = { LOCAL_ONLY: 'Local only', QUEUED_CLOUD: 'Queued for cloud', SYNCED_FIRESTORE: 'Synced to Firestore' };
const amount = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const mark = (severity: Severity) => `<span class="tag severity-${esc(severity)}"><i></i>${esc(severity)}</span>`;
export function selectionChooser(records: DefectRecord[]) {
  const choices = records.map(record => `<li><button type="button" class="pin-choice" data-source-id="${esc(record.id)}"><span class="record-top"><b>FP-${esc(String(record.number).padStart(3,'0'))}</b>${mark(record.severity)}</span><strong>${esc(record.title)}</strong></button></li>`).join('');
  return `<section id="pin-chooser" tabindex="-1" aria-labelledby="chooser-title"><h2 id="chooser-title">Observations near this point</h2><ol class="pin-choices">${choices}</ol></section>`;
}
export function registerRow(record: DefectRecord, selectedId: string | null) {
  return `<button class="record-row" data-defect-id="${esc(record.id)}" aria-pressed="${record.id === selectedId}"><span class="record-top"><b>FP-${String(record.number).padStart(3,'0')}</b>${mark(record.severity)}</span><strong>${esc(record.title)}</strong><span class="record-sub">${esc(titleCase(record.trade))}<span aria-hidden="true">·</span>${record.sample ? 'Sample' : esc(stages[record.syncState])}${record.reviewed ? '<span aria-label="Reviewed">✓</span>' : ''}</span></button>`;
}
function classification(fields: TriageFields) {
  return `<dl class="detail-data"><dt>Severity</dt><dd>${mark(fields.severity)}</dd><dt>Trade</dt><dd>${esc(titleCase(fields.trade))}</dd><dt>Category</dt><dd>${esc(fields.codeCategory)}</dd></dl><p><b>Immediate action</b><br>${esc(fields.safetyAction)}</p>`;
}
function triageAudit(record: DefectRecord) {
  const review = record.triageReview;
  if (!review) return `<h4>Suggested triage</h4>${classification(record)}<p><b>Original assessment</b><br>${esc(record.reasoning)}</p>`;
  const entries = review.changes.map(change => `<li><strong>Revision ${esc(change.expectedRevision + 1)}</strong><time datetime="${esc(change.appliedAt)}">${esc(change.appliedAt)}</time>
    <p>${esc(change.reason)}</p>${classification(change)}</li>`).join('');
  return `<h4>Human-corrected triage</h4>${classification(record)}
    <details class="review-history"><summary>Original suggestion</summary>${classification(review.original)}
    <p><b>Original assessment · ${esc(record.modelLabel)}</b><br>${esc(record.reasoning)}</p></details>
    <details class="review-history"><summary>Correction history (${review.changes.length})</summary><ol>${entries}</ol></details>`;
}
export function detail(record: DefectRecord, canCorrect = false) {
  const localCapture = !record.sample && ['rules', 'browser-model', 'native-model'].includes(record.source);
  const cost = localCapture ? '<dt>Local capture cost</dt><dd data-testid="capture-api-cost">$0.00 API</dd>' : '';
  const sync = '<dt>Sync status</dt><dd data-testid="sync-status">'+esc(stages[record.syncState])+'</dd>'+
    '<dt>Recorded escalation failures</dt><dd data-testid="escalation-failures">'+esc(record.attempts)+'</dd>'+
    (record.lastError ? '<dt class="error-history-label">Last recorded escalation error</dt>'+
      '<dd class="error-history-text" data-testid="escalation-error">'+esc(record.lastError)+'</dd>' : '');
  const limitReached = (record.triageReview?.changes.length ?? 0) >= triageReviewLimits.changes;
  const edit = canCorrect ? `<button type="button" class="secondary" data-correct="${esc(record.id)}" ${limitReached ? 'disabled' : ''}>Correct triage</button>${limitReached ? '<p>Correction history is full.</p>' : ''}` : '';
  return `<div class="detail-head"><span class="panel-kicker"><i></i>Selected defect</span><b>FP-${String(record.number).padStart(3,'0')}</b></div><h3>${esc(record.title)}</h3>
    <p>${esc(record.rawNote)}</p><dl class="detail-data"><dt>Location</dt><dd>X ${record.position.x.toFixed(3)} / Y ${record.position.y.toFixed(3)}</dd>${record.measurement ? `<dt>Reading</dt><dd>${esc(record.measurement)}</dd>` : ''}<dt>Evidence</dt><dd>${record.photoIds.length} photo${record.photoIds.length === 1 ? '' : 's'}${record.photoCallouts?.length ? ' · '+record.photoCallouts.length+' callout'+(record.photoCallouts.length===1?'':'s') : ''}</dd><dt>Initial processing</dt><dd data-testid="capture-provenance" data-source="${esc(record.source)}">${esc(record.modelLabel)} · ${esc(record.latencyMs)} ms</dd>${cost}${sync}</dl>${record.photoIds.length ? '<div class="photo-grid" data-evidence></div>' : ''}${triageAudit(record)}<div class="review-actions"><button class="secondary" data-review="${esc(record.id)}" ${record.reviewed ? 'disabled' : ''}>${icon('check')}${record.reviewed ? 'Reviewed' : 'Mark reviewed'}</button>${edit}</div>`;
}
function sourcePins(ids: unknown, records: Map<string, DefectRecord>, minimum = 1) {
  if (!Array.isArray(ids) || ids.length < minimum || new Set(ids).size !== ids.length ||
      ![...ids].every(id => typeof id === 'string' && id.trim())) return '<span class="unknown-pin">Source IDs unavailable</span>';
  return ids.map(id => {
    const record = records.get(id);
    if (!record) return `<span class="unknown-pin">${esc(id)}</span>`;
    const label = 'FP-' + String(record.number).padStart(3, '0');
    return `<button type="button" class="source-pin" data-source-id="${esc(id)}" aria-label="Inspect ${label}${record.sample ? ', sample record' : ''}">${label}${record.sample ? '<small>Sample</small>' : ''}</button>`;
  }).join(' ');
}
function costSchedule(report: InspectionReport, records: Map<string, DefectRecord>) {
  const items = Array.isArray(report.remediations) ? report.remediations.filter(item => item && typeof item.trade === 'string') : [];
  if (!items.length) return '';
  const rows = items.map(item => `<tr role="row">
    <td role="cell" class="cost-priority">${mark(item.priority)}</td>
    <td role="cell" class="cost-action"><b>${esc(titleCase(item.trade))}</b>${esc(item.action)}</td>
    <td role="cell" class="cost-pins"><span class="mobile-cell-label">Source pins</span><div>${sourcePins(item.defectIds, records)}</div></td>
    <td role="cell" class="cost-number"><span class="mobile-cell-label">Low USD</span>${amount.format(item.costLow)}</td>
    <td role="cell" class="cost-number"><span class="mobile-cell-label">High USD</span>${amount.format(item.costHigh)}</td>
  </tr>`).join('');
  const total = items.reduce((sum,row) => ({ low: sum.low + row.costLow, high: sum.high + row.costHigh }), { low:0, high:0 });
  return `<table role="table" class="cost-schedule" aria-describedby="estimate-note"><caption>Remediation priorities</caption>
    <thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">Priority</th><th role="columnheader" scope="col">Trade / action</th><th role="columnheader" scope="col">Source pins</th><th role="columnheader" scope="col">Low USD</th><th role="columnheader" scope="col">High USD</th></tr></thead>
    <tbody role="rowgroup">${rows}</tbody><tfoot role="rowgroup"><tr role="row"><th role="rowheader" scope="row" colspan="3">Total range</th><td role="cell" class="cost-number"><span class="mobile-cell-label">Low USD</span>${amount.format(total.low)}</td><td role="cell" class="cost-number"><span class="mobile-cell-label">High USD</span>${amount.format(total.high)}</td></tr></tfoot></table>
    <p id="estimate-note">Preliminary USD estimates. The total adds the listed ranges. Shared work may overlap. Confirm quantities and pricing on site.</p>`;
}
function snapshotStatus(report: InspectionReport, records: DefectRecord[]) {
  const state = reportFreshness(report, records);
  let message: string;
  if (state.status === 'current') {
    message = 'Matches current register';
  } else if (state.status === 'stale') {
    const labels = { 'ledger-only':'Only in current ledger', revised:'Revision differs', 'report-only':'Only in saved report' };
    const byId = new Map(records.filter(record => record.siteId === report.siteId).map(record => [record.id,record]));
    const rows = state.changes.map(change => {
      const record = byId.get(change.id);
      const observation = record ? '<button type="button" class="coverage-source" data-source-id="'+esc(record.id)+'"><b>FP-'+
        esc(String(record.number).padStart(3,'0'))+'</b> '+esc(record.title)+'</button>' : '';
      return '<li data-report-relation="'+change.kind+'" data-record-id="'+esc(change.id)+'"><b class="coverage-kind">'+labels[change.kind]+
        '</b>'+observation+'<code>'+esc(change.id)+'</code><dl><dt>Reported revision</dt><dd>'+esc(change.reportedRevision ?? '—')+
        '</dd><dt>Current revision</dt><dd>'+esc(change.currentRevision ?? '—')+'</dd></dl></li>';
    }).join('');
    const counts = 'Only in current ledger '+state.added+' · Revision differs '+state.changed+' · Only in saved report '+state.removed;
    return '<div class="report-snapshot" role="status" data-freshness="stale"><strong>Report differs from current register</strong><span>'+counts+
      '</span></div><details class="coverage-comparison" data-coverage-report="'+esc(report.id)+'"><summary>Compare observations ('+
      state.changes.length+')</summary><ul>'+rows+'</ul></details>';
  } else {
    message = Object.hasOwn(report, 'evidenceRevisions') ? 'Evidence revision snapshot could not be verified.' : 'Evidence revision snapshot was not recorded.';
  }
  return '<div class="report-snapshot" role="status" data-freshness="' + state.status + '">' + message + '</div>';
}
export function reportBody(report: InspectionReport | null, records: DefectRecord[]) {
  if (!report) return '<p class="report-empty"><strong>From pins to priorities</strong><br>Escalate this drawing to compare observations, review possible shared causes and trace each proposed action back to its source pins.</p>';
  const byId = new Map(records.filter(record => record.siteId === report.siteId).map(record => [record.id,record]));
  const correlations = Array.isArray(report.correlations) ? report.correlations.filter(item => item && typeof item === 'object') : [];
  const related = correlations.map(item => `<li><b>${esc(item.title)}</b> — ${esc(item.detail)}<div class="correlation-pins"><span>Source pins</span>${sourcePins(item.defectIds,byId,2)}</div></li>`).join('');
  return `<div class="report-source"><i></i>${report.source === 'local-demo' ? 'Local demo report' : 'Firebase cloud report'} · ${esc(report.modelLabel)}</div>${snapshotStatus(report, records)}<h3>${esc(report.title)}</h3><p>${esc(report.summary)}</p>${related ? '<h4>Correlations</h4><ul>' + related + '</ul>' : ''}${costSchedule(report,byId)}${Array.isArray(report.limitations) && report.limitations.length ? '<h4>Limitations</h4><ul>' + report.limitations.map(text => `<li>${esc(text)}</li>`).join('') + '</ul>' : ''}`;
}
