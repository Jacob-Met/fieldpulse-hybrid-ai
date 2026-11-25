import { planDistance } from '../geometry';
import type { Correlation, DefectRecord, InspectionReport, Remediation, SitePlan, Trade } from '../types';
import { hasFields, hasObservedMoisture, readText, severities, trades } from './triage';
import { validatedPhotoCallouts, validatedTriageReview } from './review';

export type EvidenceReport = InspectionReport & { evidenceRevisions: Record<string, number> };
export interface ReportCoverageChange {
  id: string;
  kind: 'ledger-only' | 'revised' | 'report-only';
  reportedRevision: number | null;
  currentRevision: number | null;
}
export type ReportFreshness = { status: 'unknown' } | {
  status: 'current' | 'stale'; added: number; changed: number; removed: number; changes: ReportCoverageChange[]
};

export function evidenceRevisions(records: readonly DefectRecord[]): Record<string, number> {
  return Object.fromEntries(records.map(record => [record.id, defectRevision(record.revision)]));
}

function validReferences(item: unknown, min: number): item is { defectIds: string[] } {
  if (!hasFields(item) || !Array.isArray(item.defectIds) || item.defectIds.length < min) return false;
  const ids = new Set(item.defectIds);
  return ids.size === item.defectIds.length && [...ids].every(id => typeof id === 'string' && id.trim().length > 0);
}

// Compare membership and exact revisions for one site. An item outside a bounded
// report can predate that report, so membership alone establishes no chronology.
export function reportFreshness(report: InspectionReport, records: readonly DefectRecord[]): ReportFreshness {
  const snapshot = report.evidenceRevisions;
  if (!hasFields(snapshot) || !Array.isArray(report.remediations) || !report.remediations.length ||
      !Array.isArray(report.correlations)) return { status: 'unknown' };
  const coverage = new Set<string>();
  for (const item of report.remediations) {
    if (!validReferences(item, 1)) return { status: 'unknown' };
    for (const id of item.defectIds) coverage.add(id);
  }
  for (const item of report.correlations) {
    if (!validReferences(item, 2) || item.defectIds.some(id => !coverage.has(id))) return { status: 'unknown' };
  }
  const keys = Object.keys(snapshot);
  if (keys.length !== coverage.size || keys.some(id => !coverage.has(id) || !Number.isSafeInteger(snapshot[id]) || snapshot[id]! < 1)) {
    return { status: 'unknown' };
  }

  const current = new Map<string, number>();
  for (const record of records) {
    if (record.siteId !== report.siteId) continue;
    const revision = record.revision === undefined ? 1 : record.revision;
    if (typeof record.id !== 'string' || !record.id.trim() || current.has(record.id) ||
        !Number.isSafeInteger(revision) || revision < 1) return { status: 'unknown' };
    current.set(record.id, revision);
  }
  const changes: ReportCoverageChange[] = [];
  for (const id of [...new Set([...keys, ...current.keys()])].sort()) {
    const reportedRevision = Object.hasOwn(snapshot, id) ? snapshot[id]! : null;
    const currentRevision = current.get(id) ?? null;
    if (reportedRevision === currentRevision) continue;
    const kind = reportedRevision === null ? 'ledger-only' : currentRevision === null ? 'report-only' : 'revised';
    changes.push({ id, kind, reportedRevision, currentRevision });
  }
  return { status: changes.length ? 'stale' : 'current', added: changes.filter(row => row.kind === 'ledger-only').length,
    changed: changes.filter(row => row.kind === 'revised').length, removed: changes.filter(row => row.kind === 'report-only').length, changes };
}

export const maxCloudBatch = 24;
export const reportLimits = [
  'Visual field observations require verification by the responsible qualified professional. Code categories identify topics for review only.',
  'USD planning allowances are illustrative. Quantities, access, local rates, shutdowns and concealed conditions require verification before procurement.',
  'No photo pixels were analyzed. Pin proximity on a schematic does not establish a shared cause.'
];

const planningAllowance: Record<Trade, [number, number]> = {
  electrical: [250, 2000], structural: [750, 5000], mechanical: [400, 3000], plumbing: [250, 1800], general: [100, 800]
};

export function demoReport(records: DefectRecord[], plan: SitePlan): EvidenceReport {
  const sorted = [...records].sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity) || a.number - b.number);
  const remediations: Remediation[] = sorted.map(record => {
    const [costLow, costHigh] = planningAllowance[record.trade];
    return { defectIds: [record.id], priority: record.severity, action: record.safetyAction, trade: record.trade, costLow, costHigh };
  });
  const correlations: Correlation[] = [];
  for (const trade of trades) {
    const peers = sorted.filter(r => r.trade === trade);
    if (peers.length >= 2) correlations.push({
      title: 'Joint ' + trade + ' review', detail: 'These observations share a trade. Compare equipment IDs, service history and location before assigning a common cause.',
      defectIds: peers.map(record => record.id)
    });
  }
  const electrical = sorted.filter(r => r.trade === 'electrical');
  const wet = sorted.filter(r => (r.trade === 'plumbing' || r.trade === 'mechanical') && hasObservedMoisture(r.rawNote, r.measurement));
  const adjacent = new Set<string>();
  const radius = 0.16 * Math.min(plan.width, plan.height);
  for (const record of electrical) {
    for (const pipe of wet) {
      const distance = planDistance(plan, record.position, pipe.position);
      if (distance && distance.sheetUnits <= radius) {
        adjacent.add(record.id);
        adjacent.add(pipe.id);
      }
    }
  }
  if (adjacent.size) correlations.push({ title: 'Possible moisture and electrical interface',
    detail: 'Nearby pins warrant a joint location check. Verify actual separation and moisture paths on site.', defectIds: [...adjacent] });
  const first = sorted[0];
  return { id: crypto.randomUUID(), siteId: plan.id, evidenceRevisions: evidenceRevisions(records), createdAt: new Date().toISOString(), source: 'local-demo',
    title: plan.shortName + ' field review',
    summary: records.length + ' observation' + (records.length === 1 ? '' : 's') + ' reviewed using local rules on drawing ' + plan.drawingNumber + '. ' +
      (first ? 'Highest triage priority: ' + first.severity + ' at pin ' + first.number + '.' : 'No observations available.'),
    correlations, remediations, limitations: [...reportLimits, 'Demo allowances represent an initial trade visit and minor remedial work. Major repair or replacement may exceed the range.'],
    modelLabel: 'Local rules · demo report' };
}

export function readReport(value: unknown, records: DefectRecord[]) {
  if (!hasFields(value)) throw new Error('Report format was invalid.');
  const valid = new Set(records.map(record => record.id));
  function references(value: unknown, min: number): string[] {
    if (!Array.isArray(value) || value.length < min || value.length > valid.size || !value.every(id => typeof id === 'string' && valid.has(id)) || new Set(value).size !== value.length) {
      throw new Error('Report cites an unknown or repeated defect.');
    }
    return value;
  }
  function cost(value: unknown): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100_000_000) throw new Error('Invalid planning allowance.');
    return value;
  }
  if (!Array.isArray(value.correlations) || value.correlations.length > maxCloudBatch || !Array.isArray(value.remediations) ||
      !value.remediations.length || value.remediations.length > maxCloudBatch * 2) throw new Error('Unexpected report length.');
  const correlations: Correlation[] = value.correlations.map((item: unknown) => {
    if (!hasFields(item)) throw new Error('Invalid correlation.');
    return { title: readText(item.title, 140), detail: readText(item.detail, 650), defectIds: references(item.defectIds, 2) };
  });
  const critical = new Set(records.filter(record => record.severity === 'critical').map(record => record.id));
  const covered = new Set<string>();
  const remediations: Remediation[] = value.remediations.map((item: unknown) => {
    if (!hasFields(item)) throw new Error('Invalid remediation.');
    const defectIds = references(item.defectIds, 1);
    const priority = severities.find(s => s === item.priority);
    const trade = trades.find(t => t === item.trade);
    const costLow = cost(item.costLow);
    const costHigh = cost(item.costHigh);
    if (!priority || !trade || costHigh <= costLow) throw new Error('Invalid remediation priority, trade or range.');
    if (priority !== 'critical' && defectIds.some(id => critical.has(id))) throw new Error('Report downgraded a critical observation.');
    defectIds.forEach(id => covered.add(id));
    return { defectIds, priority, trade, costLow, costHigh, action: readText(item.action, 600) };
  }).sort((a, b) => severities.indexOf(a.priority) - severities.indexOf(b.priority));
  if (covered.size !== valid.size) throw new Error('Report does not address every defect.');
  // Model-supplied provenance is ignored. Only the submitted records establish their revisions.
  return { title: readText(value.title, 160), summary: readText(value.summary, 2400), correlations, remediations, evidenceRevisions: evidenceRevisions(records) };
}

export function defectRevision(value: unknown): number {
  const revision = value === undefined ? 1 : value;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) throw new Error('Invalid defect revision.');
  return revision;
}

export function cloudEvidence(record: DefectRecord) {
  const review = validatedTriageReview(record);
  const callouts = validatedPhotoCallouts(record, review);
  return { id: record.id, revision: defectRevision(record.revision), number: record.number, siteId: record.siteId, position: record.position,
    note: record.rawNote, measurement: record.measurement, photoCount: record.photoIds.length,
    severity: record.severity, trade: record.trade, codeCategory: record.codeCategory.slice(0, 160), title: record.title.slice(0, 120),
    reasoning: record.reasoning.slice(0, 650), safetyAction: record.safetyAction.slice(0, 600), confidence: record.confidence,
    modelLabel: record.modelLabel.slice(0, 150), latencyMs: record.latencyMs,
    source: record.source, reviewed: record.reviewed, sample: Boolean(record.sample), createdAt: record.createdAt,
    ...(review ? { triageReview: review } : {}), ...(callouts ? { photoCallouts: callouts } : {}) };
}

// The diagonal validates the complete viewBox and the usable range of its calibration.
export function cloudReportPayload(records: readonly DefectRecord[], plan: SitePlan) {
  const diagonal = planDistance(plan, { x: 0, y: 0 }, { x: 1, y: 1 });
  if (!diagonal) throw new Error('The inspection drawing has invalid sheet dimensions.');
  const scale = plan.calibration;
  const drawingGeometry = {
    status: 'schematic', viewBox: { width: plan.width, height: plan.height },
    ...(scale && diagonal.meters !== null ? { calibration: { basis: scale.basis, metersPerSheetUnit: scale.metersPerSheetUnit } } : {})
  };
  return { site: plan.shortName, drawing: plan.drawingNumber, revision: plan.revision, drawingGeometry, observations: records.map(cloudEvidence) };
}

export async function fingerprint(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function snapshotId(records: DefectRecord[], plan: SitePlan): Promise<string> {
  const data = { version: 3, siteId: plan.id, drawing: plan.drawingNumber, revision: plan.revision,
    records: records.map(cloudEvidence).sort((a, b) => a.id.localeCompare(b.id)) };
  return fingerprint(data);
}
