import { defectRevision } from '../ai/report';

export class RevisionConflict extends Error {
  constructor() { super('A newer defect revision is already in Firestore. This snapshot was not acknowledged.'); }
}

// Firestore reads and writes must occur in the same retriable transaction.
export function mayWriteRevision(stored: unknown, incoming: number): boolean {
  const revision = defectRevision(incoming);
  const prior = defectRevision(stored);
  if (prior > revision) throw new RevisionConflict();
  return stored == null || prior < revision;
}

export class ReportInProgress extends Error {
  constructor() { super('This inspection is already being escalated. Refresh after the other review finishes.'); }
}

export async function withReportLock<T>(key: string, work: (needsServerLock: boolean) => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) return work(true);
  // Web Locks span tabs with the same origin. Acquire before Auth to prevent duplicate anonymous sign-ins for this snapshot.
  return locks.request('fieldpulse-report-' + key, { ifAvailable: true }, lock => {
    if (!lock) throw new ReportInProgress();
    return work(false);
  });
}
