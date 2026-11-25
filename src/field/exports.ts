import { reportFreshness } from '../ai/report';
import { inspectionDrawing } from './drawing';
import type { DefectRecord, ExportFormat, InspectionReport, PhotoCallout, SitePlan } from '../types';

const advisory = 'Engineering observations and suggested actions require qualified review. Any cost ranges are preliminary estimates.';
export const escapeHTML = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
}[char]!));
function csvCell(value: unknown) {
  let text=String(value ?? '');
  if (typeof value==='string' && /^(?:[\t\r\n]|\s*[=+@-])/.test(text)) text="'"+text;
  return '"'+text.replace(/"/g,'""')+'"';
}
function csv(records: DefectRecord[], plan: SitePlan, report: InspectionReport | null, asOf:string) {
  const status=report ? reportFreshness(report,records).status : '';
  const revisions=report?.evidenceRevisions && status!=='unknown' ? new Map(Object.entries(report.evidenceRevisions)) : undefined;
  const header=['id','number','site','drawing','revision','sample','createdAt','updatedAt','x','y','title','severity','trade','rawNote',
    'measurement','codeCategory','safetyAction','reasoning','reviewed','source','modelLabel','latencyMs','confidence','photoCount',
    'photoIds','syncState','failedAttempts','lastError','reportId','reportSource','reportSummary','relatedCorrelations','relatedRemediations','limitations','recordRevision',
    'reportSnapshotStatus','reportedRecordRevision','recordInReport','snapshotAsOf',
    'originalSeverity','originalTrade','originalCodeCategory','originalSafetyAction','correctionCount','correctionHistory','photoCalloutCount','photoCallouts'];
  const rows=records.map(r=>[r.id,r.number,plan.name,plan.drawingNumber,plan.revision,Boolean(r.sample),r.createdAt,r.updatedAt,
    r.position.x,r.position.y,r.title,r.severity,r.trade,r.rawNote,r.measurement,r.codeCategory,r.safetyAction,r.reasoning,
    r.reviewed,r.source,r.modelLabel,r.latencyMs,r.confidence,r.photoIds.length,r.photoIds.join(' '),r.syncState,r.attempts,r.lastError,
    report?.id,report?.source,report?.summary,report?.correlations.filter(c=>c.defectIds.includes(r.id)).map(c=>c.title+' — '+c.detail).join('\n'),
    report?.remediations.filter(m=>m.defectIds.includes(r.id)).map(m=>m.priority+' · '+m.action+' · estimated '+m.costLow+'–'+m.costHigh).join('\n'),
    [advisory,...(report?.limitations ?? [])].join('\n'),r.revision,status,revisions?.get(r.id),revisions?.has(r.id),asOf,
    r.triageReview?.original.severity ?? r.severity,r.triageReview?.original.trade ?? r.trade,
    r.triageReview?.original.codeCategory ?? r.codeCategory,r.triageReview?.original.safetyAction ?? r.safetyAction,
    r.triageReview?.changes.length ?? 0,JSON.stringify(r.triageReview?.changes ?? []),
    r.photoCallouts?.length ?? 0,JSON.stringify(r.photoCallouts ?? [])]);
  return '\uFEFF'+[header,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}
function coverageNotice(report:InspectionReport,records:DefectRecord[]):string {
  const coverage=reportFreshness(report,records);
  if (coverage.status==='current') {
    return '<div class="coverage" data-coverage="current"><strong>Record revisions match.</strong> Every observation in the exported ledger matches the revision used in this report.</div>';
  }
  if (coverage.status==='unknown') {
    return '<div class="coverage" data-coverage="unknown"><strong>Report coverage is unknown.</strong> The saved report lacks a verifiable record of the observation revisions it used.</div>';
  }
  return '<div class="coverage" data-coverage="stale"><strong>Report coverage differs from this ledger.</strong> '+
    'The findings and estimates below refer to the saved report snapshot.'+
    '<dl><dt>Only in exported ledger</dt><dd>'+coverage.added+'</dd><dt>Different revision</dt><dd>'+coverage.changed+'</dd>'+
    '<dt>Only in saved report</dt><dd>'+coverage.removed+'</dd></dl></div>';
}

export function photoNotes(points:PhotoCallout[]):string {
  const h=escapeHTML;
  return '<ol>'+points.map(point=>'<li><strong>'+h(point.text)+'</strong><br>'+
    'Position ('+h(point.position.x)+', '+h(point.position.y)+') · Revision '+h(point.expectedRevision+1)+' · '+
    h(point.appliedAt)+'<br>Callout ID '+h(point.calloutId)+'</li>').join('')+'</ol>';
}

function photoHistory(record:DefectRecord):string {
  if (!record.photoCallouts?.length) return '';
  const sections=record.photoIds.map((id,index)=>{
    const points=record.photoCallouts!.filter(point=>point.photoId===id);
    return points.length ? '<h5>Photo '+(index+1)+' · '+escapeHTML(id)+'</h5>'+photoNotes(points) : '';
  });
  return '<h4>Inspector photo callouts</h4><p>Positions are measured from the top left of each original photo, on a scale of 0 to 1.</p>'+sections.join('');
}

function printDocument(records: DefectRecord[],plan: SitePlan,report: InspectionReport | null,at: string) {
  const h=escapeHTML;
  const fields=(items: [string, unknown][])=>'<dl>'+items.filter(([,v])=>v!==undefined && v!=='').map(([k,v])=>'<dt>'+h(k)+'</dt><dd>'+h(v)+'</dd>').join('')+'</dl>';
  const numberFor=new Map(records.map(r=>[r.id,'#'+r.number]));
  const refs=(ids:string[])=>ids.map(id=>numberFor.get(id) ?? id).join(', ');
  function reviewHistory(record:DefectRecord) {
    const review=record.triageReview;
    if (!review) return '';
    const original=review.original;
    return '<h4>Original suggested triage</h4>'+fields([
      ['Suggested severity',original.severity],['Suggested trade',original.trade],['Suggested category',original.codeCategory],
      ['Suggested action',original.safetyAction],['Inference reasoning',record.reasoning],['Inference confidence',record.confidence],
    ])+'<h4>Human correction history</h4><ol>'+review.changes.map(change=>'<li><strong>Revision '+h(change.expectedRevision+1)+
      '</strong> · '+h(change.appliedAt)+fields([['Severity',change.severity],['Trade',change.trade],['Category',change.codeCategory],
      ['Action',change.safetyAction],['Reason',change.reason],['Correction ID',change.correctionId]])+'</li>').join('')+'</ol>';
  }
  const observations=records.map(r=>'<article><div class="kicker">#'+h(r.number)+' · '+h(r.severity)+' · '+h(r.trade)+(r.sample?' · TRAINING SAMPLE':'')+
    '</div><h3>'+h(r.title)+'</h3><p class="note">'+h(r.rawNote)+'</p>'+(r.triageReview?'<h4>Current human triage</h4>':'')+fields([
      ['Measurement',r.measurement],['Sheet coordinates',r.position.x.toFixed(4)+', '+r.position.y.toFixed(4)+' (normalized)'],
      ['Review category',r.codeCategory],['Immediate action',r.safetyAction],['Assessment',r.triageReview ? undefined : r.reasoning],
      ['Field review',r.reviewed?'Reviewed':'Pending'],['Synchronization',r.syncState],['Triage source',r.modelLabel],
      ['Local photos',r.photoIds.length],['Recorded at',r.createdAt],['Record ID',r.id],['Record revision',r.revision]])+reviewHistory(r)+photoHistory(r)+'</article>').join('');
  const review=report ? '<section><div class="kicker">'+(report.source==='local-demo'?'Local demo report':'Firebase cloud report')+
    ' · '+h(report.modelLabel)+' · '+h(report.createdAt)+'</div><h2>'+h(report.title)+'</h2>'+coverageNotice(report,records)+'<p>'+h(report.summary)+'</p>'+
    (report.correlations.length ? '<h3>Cross-defect findings</h3><ul>'+report.correlations.map(c=>'<li><strong>'+h(c.title)+'</strong> ('+h(refs(c.defectIds))+') · '+h(c.detail)+'</li>').join('')+'</ul>':'')+
    (report.remediations.length ? '<h3>Remediation estimates</h3><ul>'+report.remediations.map(m=>'<li>'+h(m.priority)+' · '+h(m.trade)+' · '+h(refs(m.defectIds))+'<br>'+h(m.action)+'<br>Estimated range '+h(m.costLow)+'–'+h(m.costHigh)+'</li>').join('')+'</ul>':'')+
    (report.limitations.length ? '<h3>Limitations</h3><ul>'+report.limitations.map(v=>'<li>'+h(v)+'</li>').join('')+'</ul>':'')+'</section>' : '';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>FieldPulse · '+h(plan.drawingNumber)+' inspection report</title><style>'+
    '@page{margin:16mm}*{box-sizing:border-box}body{max-width:800px;margin:32px auto;padding:0 20px;color:#18252a;font:15px/1.52 system-ui,sans-serif;overflow-wrap:anywhere}'+
    'header{border-top:5px solid #243c40;padding-top:16px}h1,h2,h3{line-height:1.2}h1{font-size:30px;margin:.35em 0}h2{font-size:22px}h3{font-size:17px;margin:.35em 0}'+
    '.kicker,dt{font:600 11px/1.5 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.05em}.note,p,dd,li{white-space:pre-wrap}'+
    'dl{display:grid;grid-template-columns:10em 1fr;gap:4px 12px;margin:12px 0}dd{margin:0}article,section,footer{border-top:1px solid #839595;margin-top:18px;padding-top:14px}'+
    '.coverage{margin:12px 0;padding:8px 12px;border-left:3px solid #647a70;break-inside:avoid}.coverage[data-coverage=stale],.coverage[data-coverage=unknown]{border-color:#945c14}.coverage dl{margin:6px 0 0;grid-template-columns:14em 1fr}'+
    'figure{margin:22px 0;break-inside:avoid}figure svg{display:block;width:100%;height:auto}footer{font-size:12px}li{margin:.5em 0}@media print{body{margin:0;max-width:none;padding:0}article,li{break-inside:avoid}h1,h2,h3{break-after:avoid}}</style></head><body>'+
    '<header><div class="kicker">FieldPulse / Field inspection report</div><h1>'+h(plan.name)+'</h1>'+
    fields([['Training drawing',plan.drawingNumber+' / revision '+plan.revision],['Ledger snapshot as of',at],['Observations',records.length]])+'</header>'+
    '<figure>'+inspectionDrawing(records,plan)+'</figure>'+review+'<section><h2>Observation ledger</h2>'+ (observations || '<p>No observations recorded.</p>') +'</section><footer>'+h(advisory)+'</footer></body></html>';
}

export function serializeRecords(format: ExportFormat, records: DefectRecord[], plan: SitePlan, report: InspectionReport | null, at = new Date().toISOString()) {
  const ledger=records.filter(r=>r.siteId===plan.id).sort((a,b)=>a.number-b.number);
  const siteReport=report?.siteId===plan.id ? report : null;
  if (format==='csv') return csv(ledger,plan,siteReport,at);
  if (format==='html') return printDocument(ledger,plan,siteReport,at);
  return JSON.stringify({schemaVersion:1,exportedAt:at,snapshotAsOf:at,site:{id:plan.id,name:plan.name,drawingNumber:plan.drawingNumber,revision:plan.revision},
    coordinateSystem:'Normalized from top-left, 0 to 1',advisory,records:ledger,report:siteReport},null,2);
}

export function exportRecords(format: ExportFormat, records: DefectRecord[], plan: SitePlan, report: InspectionReport | null, at=new Date().toISOString()): void {
  const mime={csv:'text/csv;charset=utf-8',json:'application/json',html:'text/html;charset=utf-8'}[format];
  const blob=new Blob([serializeRecords(format,records,plan,report,at)],{type:mime});
  downloadBlob(blob,'FieldPulse-'+plan.drawingNumber+'-'+at.slice(0,10)+'.'+format);
}

export function downloadBlob(blob:Blob,filename:string) {
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');
  link.href=url;
  link.download=filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60_000);
}
