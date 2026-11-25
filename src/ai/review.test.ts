import { expect, test } from 'bun:test';
import { triageReviewLimits, type DefectRecord, type SitePlan, type TriageCorrection } from '../types';
import { cloudEvidence, snapshotId } from './report';
import { triageFields } from './triage';
import { shouldWriteEvidence } from '../firebase/coordination';

const original = { severity: 'low' as const, trade: 'general' as const, codeCategory: 'Finish inspection', safetyAction: 'Schedule a site review.' };
const captured: DefectRecord = {
  ...original, id: 'audit-fixture', number: 1, siteId: 'mechanical', position: { x: 0.1, y: 0.8 },
  rawNote: 'Fixture observation.', title: 'Fixture', measurement: '4 mm', photoIds: ['photo'],
  reasoning: 'Original reasoning.', confidence: 0.65, source: 'rules', latencyMs: 0.4, modelLabel: 'Local rules',
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  syncState: 'QUEUED_CLOUD', attempts: 0, revision: 1, reviewed: false
};
const plan: SitePlan = { id: 'mechanical', name: 'Mechanical', shortName: 'M', drawingNumber: 'M-1', revision: 'B',
  subtitle: '', width: 100, height: 100, scaleLabel: '', area: '', svg: '' };
function correction(expectedRevision: number, high: boolean): TriageCorrection {
  return {
    ...triageFields(high ? 'high' : 'critical', high ? 'mechanical' : 'electrical'),
    correctionId: 'dd66aa55-0000-4000-b000-' + String(expectedRevision).padStart(12, '0'), expectedRevision,
    reason: 'Inspector verified test observation ' + expectedRevision, appliedAt: '2026-01-02T12:30:00.000Z'
  };
}
const first = correction(1, true);
const latest = correction(3, false);
function reviewed(): DefectRecord {
  return { ...captured, ...triageFields(latest.severity, latest.trade), reviewed: true, revision: 4, triageReview: {
    original: { ...original }, changes: [{ ...first }, { ...latest }]
  } };
}

test('untouched evidence keeps the pre-review snapshot; corrected evidence includes the complete ordered audit', async () => {
  expect(Object.hasOwn(cloudEvidence(captured), 'triageReview')).toBe(false);
  expect(await snapshotId([captured], plan)).toBe('4797922fb9d736d284431d65dd0acabcea395e7171c06a134b8292a8cd267619');
  const record = reviewed();
  expect(cloudEvidence(record).triageReview).toEqual(record.triageReview);
  expect(cloudEvidence(record).reasoning).toBe(captured.reasoning);
  const alternate = reviewed();
  alternate.triageReview!.changes[0]!.reason = 'Different first inspector decision.';
  expect(await snapshotId([record], plan)).not.toBe(await snapshotId([alternate], plan));
});

test('malformed or inconsistent audit data cannot be truncated or submitted', () => {
  const invalid: Array<(record: DefectRecord) => void> = [
    record => { record.triageReview!.changes = []; },
    record => { record.triageReview!.original.safetyAction = ''; },
    record => { record.triageReview!.changes[0]!.correctionId = 'wrong'; },
    record => { record.triageReview!.changes[1]!.correctionId = first.correctionId.toUpperCase(); },
    record => { record.triageReview!.changes[0]!.reason = '  '; },
    record => { record.triageReview!.changes[0]!.reason = 'x'.repeat(501); },
    record => { record.triageReview!.changes[0]!.appliedAt = 'never'; },
    record => { record.triageReview!.changes[0]!.appliedAt = '2026-02-30T00:00:00Z'; },
    record => { record.triageReview!.changes[0]!.trade = 'unknown' as typeof latest.trade; },
    record => { record.triageReview!.changes[0]!.severity = 'unknown' as typeof latest.severity; },
    record => { record.triageReview!.changes[0]!.expectedRevision = -1; },
    record => { record.triageReview!.changes[0]!.expectedRevision = 1.5; },
    record => { record.triageReview!.changes.reverse(); },
    record => { record.triageReview!.changes[1]!.expectedRevision = 1; },
    record => { record.triageReview!.changes[1]!.expectedRevision = 4; },
    record => { record.triageReview!.changes[0]!.codeCategory = 'Different category'; },
    record => { record.triageReview!.changes[1]!.safetyAction = 'Mismatched action'; },
    record => { record.reviewed = false; },
    record => { record.trade = 'general'; },
    record => { record.safetyAction = 'Differs from last correction'; }
  ];
  for (const mutate of invalid) {
    const record = reviewed();
    mutate(record);
    expect(() => cloudEvidence(record)).toThrow('Correction history could not be verified.');
  }
});

test('the complete 32-change history fits and a 33rd change fails with the local audit intact', () => {
  const changes = Array.from({ length: triageReviewLimits.changes }, (_, i) => correction(i + 1, i % 2 === 0));
  const record = { ...reviewed(), revision: changes.length + 1, triageReview: { original: { ...original }, changes } };
  expect(cloudEvidence(record).triageReview?.changes).toHaveLength(32);
  changes.push(correction(33, true));
  expect(() => cloudEvidence(record)).toThrow('1–32');
  expect(record.triageReview.changes).toHaveLength(33);
});

test('equal revisions compare actual evidence before a receipt, including audit presence, contents and order', () => {
  const local = cloudEvidence(reviewed());
  const reordered: Record<string, unknown> = Object.fromEntries(Object.entries(local).reverse());
  reordered.position = { y: local.position.y, x: local.position.x };
  reordered.triageReview = { changes: local.triageReview!.changes.map(change => Object.fromEntries(Object.entries(change).reverse())),
    original: Object.fromEntries(Object.entries(local.triageReview!.original).reverse()) };
  expect(shouldWriteEvidence({ ...reordered, reportId: 'previous-report' }, local)).toBe(false);
  const alternate = reviewed();
  alternate.triageReview!.changes[0]!.reason = 'Different valid evidence.';
  for (const different of [
    cloudEvidence(alternate), { ...local, note: 'Edited field observation.' }, { ...local, position: { x: 0.5, y: local.position.y } },
    { ...local, triageReview: { ...local.triageReview!, changes: [...local.triageReview!.changes].reverse() } },
    { ...cloudEvidence(captured), revision: local.revision }
  ]) expect(() => shouldWriteEvidence(different, local)).toThrow('different evidence at the same defect revision');
  const withoutReview = { ...local };
  delete withoutReview.triageReview;
  expect(() => shouldWriteEvidence(local, withoutReview)).toThrow('different evidence at the same defect revision');
});

test('missing remote legacy revision upgrades only when the ordinary evidence actually agrees', () => {
  const submitted = cloudEvidence(captured);
  const { revision: _old, ...legacy } = submitted;
  expect(shouldWriteEvidence({ ...legacy, reportId: 'old-report' }, submitted)).toBe(true);
  expect(() => shouldWriteEvidence({ ...legacy, measurement: '99 mm' }, submitted)).toThrow('different evidence at the same defect revision');
  expect(() => shouldWriteEvidence({ ...legacy, revision: null }, submitted)).toThrow('Invalid defect revision');
  expect(shouldWriteEvidence(legacy, cloudEvidence(reviewed()))).toBe(true);
});

test('a newer revision preserves the committed correction prefix and its original evidence', () => {
  const remote = cloudEvidence({
    ...captured, ...triageFields(first.severity, first.trade), reviewed: true, revision: 2,
    triageReview: { original, changes: [first] }
  });
  const local = cloudEvidence(reviewed());
  expect(shouldWriteEvidence({ ...remote, reportId: 'earlier-report' }, local)).toBe(true);
  expect(shouldWriteEvidence(remote, { ...remote, revision: 3 })).toBe(true);
  expect(() => shouldWriteEvidence(remote, { ...remote, revision: 3, trade: 'general' })).toThrow('different evidence at an earlier defect revision');
  const alternate = reviewed();
  alternate.triageReview!.changes[0]!.reason = 'Another inspector supplied a different reason.';
  const changedOriginal = reviewed();
  changedOriginal.triageReview!.original.codeCategory = 'Different original category';
  for (const candidate of [cloudEvidence(alternate), cloudEvidence(changedOriginal),
    { ...cloudEvidence(captured), revision: 5 }, { ...local, note: 'Changed original observation' }]) {
    expect(() => shouldWriteEvidence(remote, candidate)).toThrow('different evidence at an earlier defect revision');
  }
});

test('a malformed or divergent Firestore audit cannot be overwritten by a later revision', () => {
  const local = cloudEvidence(reviewed());
  const effective = triageFields(first.severity, first.trade);
  const prefix = { original, changes: [first] };
  const remote = { ...local, ...effective, revision: 2, triageReview: prefix };
  for (const candidate of [
    { ...remote, triageReview: null }, { ...remote, triageReview: { ...prefix, changes: [] } },
    { ...remote, triageReview: { ...prefix, changes: [{ ...first, reason: '' }] } },
    { ...remote, triageReview: { ...prefix, changes: [{ ...first, externalAuditField: 'retained' }] } },
    { ...remote, revision: 1 }, { ...remote, reviewed: false },
    { ...remote, safetyAction: 'Conflicts with latest stored correction' },
    { ...local, trade: 'general' }
  ]) {
    expect(() => shouldWriteEvidence(candidate, { ...local, revision: 5 })).toThrow('different evidence at an earlier defect revision');
  }
  // The second correction was based on revision 3. A committed revision 4 with only the
  // first correction has already advanced along a different history.
  expect(() => shouldWriteEvidence({ ...remote, revision: 4 }, { ...local, revision: 5 })).toThrow('different evidence at an earlier defect revision');
});

test('newer review revisions preserve immutable capture evidence and the first correction base', () => {
  const originalEvidence = cloudEvidence(captured);
  const corrected = cloudEvidence(reviewed());
  expect(shouldWriteEvidence(originalEvidence, corrected)).toBe(true);
  expect(shouldWriteEvidence(originalEvidence, { ...originalEvidence, reviewed: true, revision: 2 })).toBe(true);
  for (const candidate of [
    { ...originalEvidence, note: 'Different captured observation' },
    { ...originalEvidence, position: { x: 0.8, y: 0.1 } },
    { ...originalEvidence, modelLabel: 'Different capture model' },
    { ...originalEvidence, trade: 'mechanical' }, { ...originalEvidence, revision: 2, reviewed: true }
  ]) expect(() => shouldWriteEvidence(candidate, corrected)).toThrow('different evidence at an earlier defect revision');
});
