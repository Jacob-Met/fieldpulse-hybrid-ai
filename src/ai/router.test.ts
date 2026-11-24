import { afterEach, describe, expect, test } from 'bun:test';
import type { CaptureInput, DefectRecord, SitePlan } from '../types';
import { escalateInspection, getRouteStatus, structureDefect } from './index';
import { demoReport, readReport, snapshotId } from './report';
import { rulesTriage } from './triage';

const input: CaptureInput = { note: 'Arcing at exposed live conductors.', measurement: '', siteId: 'mechanical', position: { x: 0.3, y: 0.5 }, photos: [] };
const plan: SitePlan = { id: 'mechanical', name: 'Mechanical room', shortName: 'Mechanical', drawingNumber: 'M-01', revision: 'B',
  subtitle: '', width: 100, height: 100, scaleLabel: '', area: '', svg: '' };
function defect(id: string, number: number, note: string): DefectRecord {
  return { ...rulesTriage({ ...input, note }), id, number, rawNote: note, siteId: plan.id, measurement: '', position: { ...input.position }, photoIds: [],
    createdAt: '2026-01-01T10:00:00Z', updatedAt: '2026-01-01T10:00:00Z', source: 'rules', latencyMs: 0.3, modelLabel: 'Local rules',
    syncState: 'QUEUED_CLOUD', reviewed: false, attempts: 0 };
}
const records = [defect('A', 1, input.note), defect('B', 2, 'Water leaking from a valve.')];
const generated = JSON.stringify({ title: 'Observed damage', severity: 'low', trade: 'electrical', reasoning: 'Visible damage at panel.' });
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
function setWindow(value: unknown) { Object.defineProperty(globalThis, 'window', { value, configurable: true }); }
afterEach(() => {
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else Reflect.deleteProperty(globalThis, 'window');
});

describe('only-on-device capture (capability doubles)', () => {
  test('cold capture labels rules and identifies immediate electrical risk', async () => {
    setWindow({});
    const result = await structureDefect(input);
    expect(result.source).toBe('rules');
    expect(result.modelLabel).toBe('Local rules');
    expect(result.data.severity).toBe('critical');
    expect(result.data.trade).toBe('electrical');
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });
  test('a downloadable model is never created', async () => {
    let calls = 0;
    setWindow({ LanguageModel: { availability: async () => 'downloadable', create: () => { calls++; } } });
    expect((await structureDefect(input)).source).toBe('rules');
    expect(calls).toBe(0);
  });
  test('invalid device output gives honest local fallback', async () => {
    setWindow({ FieldPulseNative: { availability: async () => 'available', generate: async () => '{"trade":"engineering"}' } });
    expect((await structureDefect(input)).source).toBe('rules');
  });
  test('ready native generation cannot erase an immediate hazard flag', async () => {
    setWindow({ FieldPulseNative: { availability: async () => 'available', generate: async () => generated } });
    const result = await structureDefect(input);
    expect(result.source).toBe('native-model');
    expect(result.data.severity).toBe('critical');
  });
  test('ready browser generation cleans up its model session', async () => {
    let closed = false;
    setWindow({ LanguageModel: { availability: async () => 'available', create: async () => ({
      prompt: async () => generated, destroy: () => { closed = true; }
    }) } });
    expect((await structureDefect(input)).source).toBe('browser-model');
    expect(closed).toBe(true);
  });
});

describe('preliminary reports', () => {
  test('unconfigured installation never creates a Firebase receipt', async () => {
    // This test must never contact a configured project.
    if (getRouteStatus().cloudReady) return;
    const result = await escalateInspection(records, plan);
    expect(result.report.source).toBe('local-demo');
    expect(result.receipt).toBeUndefined();
    expect(result.report.correlations[0]?.defectIds).toEqual(['A', 'B']);
    expect(records.every(r => r.syncState === 'QUEUED_CLOUD')).toBe(true);
  });
  test('enforces stable user-document identifiers before any cloud access', async () => {
    await expect(escalateInspection([{ ...records[0]!, id: '../outside' }], plan)).rejects.toThrow('invalid defect reference');
    await expect(escalateInspection([records[0]!, records[0]!], plan)).rejects.toThrow('duplicate');
  });
  test('rejects invented references, incomplete coverage and inverted cost ranges', () => {
    const valid = demoReport(records, plan);
    expect(readReport(valid, records).remediations).toHaveLength(2);
    expect(() => readReport({ ...valid, correlations: [{ title: 'Shared', detail: 'Adjacent', defectIds: ['A', 'C'] }] }, records)).toThrow();
    expect(() => readReport({ ...valid, remediations: valid.remediations.slice(1) }, records)).toThrow();
    expect(() => readReport({ ...valid, remediations: valid.remediations.map(r => ({ ...r, costHigh: 1 })) }, records)).toThrow();
  });
  test('report identity survives reorder and queue retries, and changes with evidence', async () => {
    const first = await snapshotId(records, plan);
    expect(await snapshotId([...records].reverse().map(r => ({ ...r, attempts: 8, updatedAt: new Date().toISOString() })), plan)).toBe(first);
    expect(await snapshotId([{ ...records[0]!, rawNote: 'New field evidence' }, records[1]!], plan)).not.toBe(first);
  });
});
