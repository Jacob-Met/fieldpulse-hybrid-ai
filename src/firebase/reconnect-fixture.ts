// Included only by the browser regression's Bun resolver.
import { selectEscalationBatch as selectBatch } from '../ai/batch';
import { demoReport, evidenceRevisions } from '../ai/report';
import { createFieldStore } from '../field/store';
import type { DefectRecord, EscalationResult, SitePlan } from '../types';

export { structureDefect } from '../ai/device';
export function getRouteStatus() { return { cloudReady: true, label: 'Controlled test route' }; }

const attempts: string[][] = [];
const submittedRevisions: Record<string, number>[] = [];
const selections: string[][] = [];
const pending = new Map<number, (accepted: boolean, failure?: string) => void>();

export const fixture = {
  attempts, selections, submittedRevisions,
  async addPoint(record: DefectRecord) {
    const peer = await createFieldStore();
    try { return await peer.addPhotoCallout(record.id, { calloutId: crypto.randomUUID(), expectedRevision: record.revision,
      photoId: record.photoIds[0]!, position: { x: 0.25, y: 0.75 }, text: 'Peer fixture point' }); }
    finally { peer.close(); }
  },
  settle(number: number, accepted: boolean, failure?: string) {
    const finish = pending.get(number);
    if (!finish) throw new Error('No pending fixture request ' + number);
    pending.delete(number);
    finish(accepted, failure);
  },
  async photoBytes(id: string) {
    const store = await createFieldStore();
    try { const photo = await store.getPhoto(id); return photo ? Array.from(new Uint8Array(await photo.arrayBuffer())) : null; }
    finally { store.close(); }
  },
  async snapshot() {
    const store = await createFieldStore();
    try { return await store.getExportSnapshot('mechanical'); }
    finally { store.close(); }
  }
};
declare global { interface Window { reconnectFixture: typeof fixture } }
window.reconnectFixture = fixture;

export function selectEscalationBatch(...args: Parameters<typeof selectBatch>) {
  const batch = selectBatch(...args);
  selections.push(batch?.pendingIds ?? []);
  return batch;
}

export function escalateInspection(records: DefectRecord[], plan: SitePlan): Promise<EscalationResult> {
  const ids = records.map(record => record.id);
  const number = attempts.push(ids);
  submittedRevisions.push(evidenceRevisions(records));
  return new Promise((resolve, reject) => {
    pending.set(number, (accepted, failure) => {
      if (!accepted) { reject(new Error(failure ?? 'Controlled request failure ' + number)); return; }
      const report = { ...demoReport(records, plan), source: 'firebase-cloud' as const, modelLabel: 'Test fixture' };
      resolve({ report, receipt: { userId: 'fixture-user', reportId: report.id, acknowledgedAt: new Date().toISOString(),
        defectIds: ids, revisions: evidenceRevisions(records) }, message: 'Controlled acknowledgment.' });
    });
  });
}
