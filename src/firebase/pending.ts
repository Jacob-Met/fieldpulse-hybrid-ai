import type { DefectRecord, InspectionReport, SiteId } from '../types';
import { defectRevision, readReport, reportLimits } from '../ai/report';
import { hasFields } from '../ai/triage';
import { matchesReportRevisions } from './coordination';

interface Snapshot { projectId: string; uid: string; reportId: string }
export interface PendingRequest extends Snapshot { siteId: SiteId; model: string; policy: string }

const maxEntries = 4;
const lifetimeMs = 24 * 60 * 60 * 1000;
const memory = new Map<string, { savedAt: number; entry: unknown }>();
const key = (snapshot: Snapshot) => JSON.stringify([snapshot.projectId, snapshot.uid, snapshot.reportId]);
const fresh = (stamp: unknown, now: number) => typeof stamp === 'number' && Number.isFinite(stamp) && stamp <= now && now - stamp < lifetimeMs;

function validReport(raw: unknown, request: PendingRequest, records: DefectRecord[]): InspectionReport {
  if (!hasFields(raw) || raw.source !== 'firebase-cloud' || raw.id !== request.reportId || raw.siteId !== request.siteId ||
      raw.modelLabel !== 'Firebase AI Logic · ' + request.model || typeof raw.createdAt !== 'string' || !Number.isFinite(Date.parse(raw.createdAt))) {
    throw new Error('Pending report provenance does not match this request.');
  }
  return { ...readReport(raw, records), id: request.reportId, siteId: request.siteId, source: 'firebase-cloud',
    modelLabel: raw.modelLabel, createdAt: raw.createdAt, limitations: [...reportLimits] };
}

function restore(raw: unknown, request: PendingRequest, records: DefectRecord[], revisions: Record<string, number>, now: number) {
  if (!hasFields(raw) || raw.key !== key(request) || raw.policy !== request.policy ||
      !fresh(raw.savedAt, now) || !matchesReportRevisions(raw.revisions, revisions)) return;
  try { return validReport(raw.report, request, records); } catch { return; }
}

// Serialize eviction and writes across tabs. A blocked upgrade or unavailable IndexedDB must
// never prevent generation, a Firestore transaction, or returning its receipt.
function accessDisk(work: (store: IDBObjectStore) => void): Promise<boolean> {
  return new Promise(resolve => {
    let db: IDBDatabase | undefined;
    let tx: IDBTransaction | undefined;
    let finished = false;
    const timer = setTimeout(() => { try { tx?.abort(); } catch {} finish(false); }, 1000);
    function finish(success: boolean) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      db?.close();
      resolve(success);
    }
    try {
      const open = indexedDB.open('fieldpulse-pending-reports', 1);
      open.onblocked = open.onerror = () => finish(false);
      open.onupgradeneeded = () => {
        if (finished) { open.transaction?.abort(); return; }
        open.result.createObjectStore('reports', { keyPath: 'key' }).createIndex('savedAt', 'savedAt');
      };
      open.onsuccess = () => {
        db = open.result;
        if (finished) { db.close(); return; }
        try {
          tx = db.transaction('reports', 'readwrite');
          tx.onabort = tx.onerror = () => finish(false);
          tx.oncomplete = () => finish(true);
          work(tx.objectStore('reports'));
        } catch { try { tx?.abort(); } catch {} finish(false); }
      };
    } catch { finish(false); }
  });
}

function prune(store: IDBObjectStore, now: number) {
  let retained = 0;
  const cursor = store.index('savedAt').openKeyCursor(null, 'prev');
  cursor.onsuccess = () => {
    const row = cursor.result;
    if (!row) return;
    if (!fresh(row.key, now) || ++retained > maxEntries) store.delete(row.primaryKey);
    row.continue();
  };
}

export async function pendingOrGenerate(request: PendingRequest, records: DefectRecord[], generate: () => Promise<InspectionReport>) {
  const identity = key(request);
  const revisions = Object.fromEntries(records.map(record => [record.id, defectRevision(record.revision)]));
  const now = Date.now();
  for (const [id, row] of memory) if (!fresh(row.savedAt, now)) memory.delete(id);
  let cached: InspectionReport | undefined;
  await accessDisk(store => {
    const read = store.get(identity);
    read.onsuccess = () => {
      cached = restore(read.result, request, records, revisions, now);
      if (read.result && !cached) store.delete(identity);
    };
    prune(store, now);
  });
  cached ??= restore(memory.get(identity)?.entry, request, records, revisions, now);
  if (cached) return cached;

  const report = validReport(await generate(), request, records);
  const savedAt = Date.now();
  // Whitelist the stored report and metadata. Firebase configuration, credentials, source
  // observations and photo blobs are never serialized as cache fields.
  const entry = { key: identity, policy: request.policy, revisions, savedAt, report };
  const persisted = await accessDisk(store => { store.put(entry); prune(store, savedAt); });
  memory.delete(identity);
  if (!persisted) {
    memory.set(identity, { savedAt, entry });
    if (memory.size > maxEntries) memory.delete(memory.keys().next().value!);
  }
  return report;
}

export async function clearAcknowledged(snapshot: Snapshot) {
  const identity = key(snapshot);
  memory.delete(identity);
  await accessDisk(store => store.delete(identity));
}
