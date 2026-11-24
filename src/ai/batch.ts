import type { DefectRecord, Severity, SiteId } from '../types';
import { maxCloudBatch } from './report';
import { severities } from './triage';

export interface EscalationBatch {
  records: DefectRecord[];
  pendingIds: string[];
  siteTotal: number;
  omitted: number;
}

const pendingTier: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 2 };

function captureOrder(a: DefectRecord, b: DefectRecord): number {
  if (a.number !== b.number) return a.number - b.number;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function selectEscalationBatch(records: readonly DefectRecord[], siteId: SiteId, mode: 'cloud' | 'demo'): EscalationBatch | null {
  const site = records.filter(record => record.siteId === siteId).sort(captureOrder);
  const pending = site.filter(record => record.syncState !== 'SYNCED_FIRESTORE');
  if (!pending.length) return null;

  let selected = site;
  if (mode === 'cloud' && site.length > maxCloudBatch) {
    pending.sort((a, b) => pendingTier[a.severity] - pendingTier[b.severity] || captureOrder(a, b));
    selected = pending.slice(0, maxCloudBatch);
    const spaces = maxCloudBatch - selected.length;
    if (spaces) {
      const context = site.filter(record => record.syncState === 'SYNCED_FIRESTORE');
      context.sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity) || captureOrder(a, b));
      selected.push(...context.slice(0, spaces));
    }
  }
  return { records: selected, pendingIds: selected.filter(record => record.syncState !== 'SYNCED_FIRESTORE').map(record => record.id),
    siteTotal: site.length, omitted: site.length - selected.length };
}
