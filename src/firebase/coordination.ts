import { defectRevision, type cloudEvidence } from '../ai/report';
import { hasFields } from '../ai/triage';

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

export class RevisionConflict extends Error {}

function equalEvidenceValue(actual: unknown, expected: unknown): boolean {
  if (actual === expected) return true;
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length && expected.every((value, index) => equalEvidenceValue(actual[index], value));
  }
  if (!hasFields(expected) || !hasFields(actual)) return false;
  const keys = Object.keys(expected);
  return keys.length === Object.keys(actual).length &&
    keys.every(key => Object.hasOwn(actual, key) && equalEvidenceValue(actual[key], expected[key]));
}

// Run against the document read by this same Firestore transaction. The projection ignores
// adapter metadata such as reportId; every canonical evidence field, including an optional
// review's presence and its ordered changes, must match before acknowledging an equal revision.
export function shouldWriteEvidence(stored: unknown, submitted: ReturnType<typeof cloudEvidence>): boolean {
  const revision = defectRevision(submitted.revision);
  if (stored === undefined) return true;
  if (!hasFields(stored)) throw new RevisionConflict('The stored defect evidence could not be verified.');
  const prior = defectRevision(stored.revision);
  if (prior > revision) throw new RevisionConflict('A newer defect revision is already in Firestore. This snapshot was not acknowledged.');
  if (prior < revision) return true;
  const same = Object.hasOwn(stored, 'triageReview') === Object.hasOwn(submitted, 'triageReview') &&
    Object.entries(submitted).every(([key, value]) =>
      key === 'revision' || (Object.hasOwn(stored, key) && equalEvidenceValue(stored[key], value)));
  if (!same) throw new RevisionConflict('Firestore has different evidence at the same defect revision. This snapshot was not acknowledged.');
  return stored.revision === undefined; // Upgrade a verified legacy revision-one document.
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
