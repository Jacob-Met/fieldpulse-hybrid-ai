import { expect, test } from 'bun:test';
import { demoReport } from '../src/ai/report';
import { sitePlans } from '../src/field/plans';
import { sampleRecords } from '../src/field/samples';
import { reportAcceptanceFailure } from '../src/operation-notices';
import { reportBody } from '../src/ui/records';

const plan = sitePlans[0]!;
const records = sampleRecords().filter(record => record.siteId === plan.id);
const report = demoReport(records, plan);

test('a legacy report remains visible with an explicit unrecorded snapshot status', () => {
  const { evidenceRevisions, ...legacy } = report;
  const body = reportBody(legacy, records);
  expect(body).toContain('data-freshness="unknown"');
  expect(body).toContain('Evidence revision snapshot was not recorded.');
  expect(body).toContain(report.summary);
  expect(reportBody({ ...report, evidenceRevisions: {} }, records)).toContain('could not be verified');
});

test('a missing observation keeps its original source ID in the retained report', () => {
  const missing = records[0]!;
  const body = reportBody(report, records.slice(1));
  expect(body).toContain('data-freshness="stale"');
  expect(body).toContain('Only in current ledger 0 · Revision differs 0 · Only in saved report 1');
  expect(body).toContain('<span class="unknown-pin">' + missing.id + '</span>');
});

test('acceptance notices distinguish acknowledged cloud output from a generated local report', () => {
  // These inputs exercise wording only. No cloud service or receipt is involved.
  const reason = 'Local transaction interrupted.';
  const cloud = reportAcceptanceFailure(true, reason);
  expect(cloud).toStartWith('Firebase acknowledged this report, but its local save is pending.');
  expect(cloud).toContain(reason);
  expect(cloud).toMatch(/queued/i);
  expect(cloud).toMatch(/retry/i);
  expect(cloud).not.toMatch(/generation failed|escalation failed|report pending\./i);
  const demo = reportAcceptanceFailure(false, reason);
  expect(demo).toStartWith('Report generated but not saved locally.');
  expect(demo).toContain(reason);
  expect(demo).not.toMatch(/Firebase acknowledged/i);
});

test('malformed references keep the saved report readable and expose no inferred difference rows', () => {
  const source = records[0]!;
  const invalid = {
    ...report, correlations: [null, { title: 'Saved correlation', detail: 'Retained detail', defectIds: [source.id, null] }],
    remediations: [null, { ...report.remediations[0], defectIds: [source.id, 7] }]
  } as unknown as typeof report;
  const untouched = structuredClone(invalid);
  const body = reportBody(invalid, records);
  expect(body).toContain('data-freshness="unknown"');
  expect(body).toContain('Saved correlation');
  expect(body).toContain('Source IDs unavailable');
  expect(body).not.toContain('data-coverage-report');
  expect(body).not.toContain('data-source-id');
  expect(invalid).toEqual(untouched);
  expect(reportBody({ ...report, evidenceRevisions: null } as unknown as typeof report, records)).toContain('could not be verified');
});
