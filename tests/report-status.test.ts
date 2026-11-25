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
  expect(body).toContain('0 observations outside this report · 0 changed since report · 1 removed from register');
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
