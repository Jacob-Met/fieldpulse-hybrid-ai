import { photoCalloutLimits, triageReviewLimits, type DefectRecord, type PhotoCallout, type TriageCorrection, type TriageFields, type TriageReview } from '../types';
import { hasFields, severities, trades, triageFields } from './triage';

export class EvidenceHistoryError extends Error {}

export class TriageReviewError extends EvidenceHistoryError {
  constructor(detail: string) {
    super('Correction history could not be verified. ' + detail + ' Local evidence remains available to export.');
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function boundedText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && value.trim().length > 0;
}

function fields(raw: unknown): TriageFields {
  if (!hasFields(raw)) throw new TriageReviewError('A triage classification is missing.');
  const severity = severities.find(value => value === raw.severity);
  const trade = trades.find(value => value === raw.trade);
  if (!severity || !trade || !boundedText(raw.codeCategory, 160) || !boundedText(raw.safetyAction, 600)) {
    throw new TriageReviewError('A severity, trade, category or safety action is invalid.');
  }
  return { severity, trade, codeCategory: raw.codeCategory, safetyAction: raw.safetyAction };
}

function validTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 40 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
      !Number.isFinite(Date.parse(value))) return false;
  // Date.parse normalizes some nonexistent calendar dates (for example, 30 February).
  const day = value.slice(0, 10);
  return new Date(day + 'T00:00:00Z').toISOString().slice(0, 10) === day;
}

// Copy every contracted audit field; never repair, shorten or silently skip a bad change.
export function validatedTriageReview(record: DefectRecord): TriageReview | undefined {
  const raw: unknown = record.triageReview;
  if (raw === undefined) return;
  if (!hasFields(raw) || !Array.isArray(raw.changes) || !raw.changes.length || raw.changes.length > triageReviewLimits.changes) {
    throw new TriageReviewError('The complete history must contain 1–' + triageReviewLimits.changes + ' changes.');
  }
  if (record.reviewed !== true || !Number.isSafeInteger(record.revision)) throw new TriageReviewError('The reviewed record revision is invalid.');
  const original = fields(raw.original);
  let previous = original;
  let lastApplied = 1;
  const ids = new Set<string>();
  const changes: TriageCorrection[] = [];
  for (const item of raw.changes as unknown[]) {
    if (!hasFields(item) || typeof item.correctionId !== 'string' || !uuid.test(item.correctionId) || ids.has(item.correctionId.toLowerCase())) {
      throw new TriageReviewError('Correction IDs must be unique UUIDs.');
    }
    const { expectedRevision, reason, appliedAt } = item;
    if (typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) ||
        expectedRevision < lastApplied || expectedRevision >= record.revision) {
      throw new TriageReviewError('Correction revisions must increase within the captured record revision.');
    }
    if (!boundedText(reason, triageReviewLimits.reason) || reason !== reason.trim() || !validTimestamp(appliedAt)) {
      throw new TriageReviewError('A correction reason or application timestamp is invalid.');
    }
    const next = fields(item);
    const derived = triageFields(next.severity, next.trade);
    if ((next.severity === previous.severity && next.trade === previous.trade) ||
        next.safetyAction !== derived.safetyAction || next.codeCategory !== derived.codeCategory) {
      throw new TriageReviewError('A correction does not match its recorded classification.');
    }
    changes.push({ correctionId: item.correctionId, expectedRevision, ...next, reason, appliedAt });
    ids.add(item.correctionId.toLowerCase());
    previous = next;
    lastApplied = expectedRevision + 1;
  }
  if (record.severity !== previous.severity || record.trade !== previous.trade ||
      record.codeCategory !== previous.codeCategory || record.safetyAction !== previous.safetyAction) {
    throw new TriageReviewError('The current triage differs from the last correction.');
  }
  return { original, changes };
}

class PhotoCalloutError extends EvidenceHistoryError {
  constructor(detail: string) {
    super('Photo callouts could not be verified. ' + detail + ' Local evidence remains available to export.');
  }
}

function imageCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

export function validatedPhotoCallouts(record: DefectRecord, review: TriageReview | undefined): PhotoCallout[] | undefined {
  const raw: unknown = record.photoCallouts;
  if (raw === undefined) return;
  if (!Array.isArray(raw) || !raw.length || raw.length > photoCalloutLimits.perRecord || !Number.isSafeInteger(record.revision)) {
    throw new PhotoCalloutError('The complete callout history must contain 1–' + photoCalloutLimits.perRecord + ' entries at a valid revision.');
  }
  if (typeof record.reviewed !== 'boolean' || !Array.isArray(record.photoIds) ||
      !record.photoIds.every(id => typeof id === 'string' && id.length > 0) || new Set(record.photoIds).size !== record.photoIds.length) {
    throw new PhotoCalloutError('The observation must have a valid review status and an unambiguous list of original photo IDs.');
  }
  const changes = review?.changes ?? [];
  const operationIds = new Set(changes.map(change => change.correctionId.toLowerCase()));
  const correctionRevisions = new Set(changes.map(change => change.expectedRevision));
  const counts = new Map<string, number>();
  const callouts: PhotoCallout[] = [];
  let priorRevision = 0;
  for (const item of raw as unknown[]) {
    if (!hasFields(item)) throw new PhotoCalloutError('A callout is missing its fields.');
    const { calloutId, expectedRevision, photoId, position, text, appliedAt } = item;
    if (typeof calloutId !== 'string' || !uuid.test(calloutId) || operationIds.has(calloutId.toLowerCase())) {
      throw new PhotoCalloutError('Every operation must have a unique UUID across corrections and callouts.');
    }
    if (typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision <= priorRevision ||
        expectedRevision >= record.revision || correctionRevisions.has(expectedRevision)) {
      throw new PhotoCalloutError('Callout revisions must increase and cannot overlap corrections.');
    }
    if (typeof photoId !== 'string' || !photoId || !record.photoIds.includes(photoId) || !hasFields(position) ||
        !imageCoordinate(position.x) || !imageCoordinate(position.y)) {
      throw new PhotoCalloutError('The point must lie on an original photo belonging to the observation.');
    }
    if (!boundedText(text, photoCalloutLimits.text) || text !== text.trim() || !validTimestamp(appliedAt)) {
      throw new PhotoCalloutError('A callout label or application time is invalid.');
    }
    const count = (counts.get(photoId) ?? 0) + 1;
    if (count > photoCalloutLimits.perPhoto) throw new PhotoCalloutError('A photo exceeds its limit of ' + photoCalloutLimits.perPhoto + ' callouts.');
    counts.set(photoId, count);
    operationIds.add(calloutId.toLowerCase());
    priorRevision = expectedRevision;
    callouts.push({ calloutId, expectedRevision, photoId, position: { x: position.x, y: position.y }, text, appliedAt });
  }
  if (!review && record.reviewed && callouts.length === record.revision - 1) {
    throw new PhotoCalloutError('A photo callout cannot mark the observation reviewed.');
  }
  return callouts;
}
