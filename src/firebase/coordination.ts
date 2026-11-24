import { defectRevision } from '../ai/report';

export class CloudWaitExpired extends Error {
  constructor(stage: string) {
    const recovery = stage === 'App Check verification' ? 'Allow reCAPTCHA to load, then reload and retry.' :
      'Retry this snapshot when the connection is available. An issued request may still finish.';
    super(stage + ' timed out. ' + recovery + ' Local records remain queued.');
  }
}

// Limits how long the caller waits. It never represents cancellation of a Firebase request.
export async function waitForCloud<T>(stage: string, operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new CloudWaitExpired(stage)), timeoutMs);
    });
    return await Promise.race([operation, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function matchesReportRevisions(stored: unknown, expected: Record<string, number>): boolean {
  if (typeof stored !== 'object' || !stored || Array.isArray(stored)) return false;
  const entries = Object.entries(stored);
  return entries.length === Object.keys(expected).length && entries.every(([id, revision]) =>
    Object.hasOwn(expected, id) && Number.isSafeInteger(revision) && revision >= 1 && revision === expected[id]);
}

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
