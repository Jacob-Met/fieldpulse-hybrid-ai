import { afterEach, describe, expect, test, vi } from 'bun:test';
import type { CaptureInput, DefectRecord, SitePlan } from '../types';
import { escalateInspection, getRouteStatus, reportFreshness, selectEscalationBatch, structureDefect } from './index';
import { planDistance } from '../geometry';
import { cloudEvidence, cloudReportPayload, demoReport, readReport, snapshotId } from './report';
import { fieldEvidence, rulesTriage } from './triage';
import { cloudSetup } from '../firebase/setup';
import { clearAcknowledged, pendingOrGenerate } from '../firebase/pending';
import { CloudWaitExpired, confirmReport, equalEvidenceValue, matchesReportRevisions, shouldWriteEvidence, waitForCloud } from '../firebase/coordination';

const input: CaptureInput = { note: 'Arcing at exposed live conductors.', measurement: '', siteId: 'mechanical', position: { x: 0.3, y: 0.5 }, photos: [] };
const plan: SitePlan = { id: 'mechanical', name: 'Mechanical room', shortName: 'Mechanical', drawingNumber: 'M-01', revision: 'B',
  subtitle: '', width: 100, height: 100, scaleLabel: '', area: '', svg: '' };
function defect(id: string, number: number, note: string): DefectRecord {
  return { ...rulesTriage({ ...input, note }), id, number, rawNote: note, siteId: plan.id, measurement: '', position: { ...input.position }, photoIds: [],
    createdAt: '2026-01-01T10:00:00Z', updatedAt: '2026-01-01T10:00:00Z', source: 'rules', latencyMs: 0.3, modelLabel: 'Local rules',
    syncState: 'QUEUED_CLOUD', reviewed: false, attempts: 0, revision: 1 };
}
const records = [defect('A', 1, input.note), defect('B', 2, 'Water leaking from a valve.')];
const generated = JSON.stringify({ title: 'Observed damage', severity: 'low', trade: 'electrical', reasoning: 'Visible damage at panel.' });
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
function setWindow(value: unknown) { Object.defineProperty(globalThis, 'window', { value, configurable: true }); }
afterEach(() => {
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
  else Reflect.deleteProperty(globalThis, 'window');
});

async function captureAtDeadline(started: Promise<void>) {
  vi.useFakeTimers({ now: 0 });
  try {
    const monotonic = vi.spyOn(performance, 'now').mockImplementation(() => Date.now());
    try {
      const pending = structureDefect(input);
      await started;
      vi.advanceTimersByTime(179);
      expect(vi.getTimerCount()).toBe(1);
      vi.advanceTimersByTime(1);
      expect(vi.getTimerCount()).toBe(0);
      const result = await pending;
      expect(result.latencyMs).toBe(180);
      return result;
    } finally { monotonic.mockRestore(); }
  } finally { vi.useRealTimers(); }
}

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
  test('unavailable native and browser capabilities never generate', async () => {
    const unavailable = async () => 'unavailable';
    let calls = 0;
    setWindow({ FieldPulseNative: { availability: unavailable, generate: () => calls++ },
      LanguageModel: { availability: unavailable, create: () => calls++ } });
    expect((await structureDefect(input)).source).toBe('rules');
    expect(calls).toBe(0);
  });
  test('slow browser inference aborts, releases the session and returns an honest fallback', async () => {
    let markStarted!: () => void;
    const started = new Promise<void>(resolve => { markStarted = resolve; });
    let aborted = false;
    let closed = false;
    setWindow({ LanguageModel: { availability: async () => 'available', create: async () => ({
      prompt: (_: string, { signal }: { signal: AbortSignal }) => new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); }, { once: true });
        markStarted();
      }), destroy: () => { closed = true; }
    }) } });
    const result = await captureAtDeadline(started);
    expect(result.source).toBe('rules');
    expect(aborted).toBe(true);
    expect(closed).toBe(true);
  });
  test('timed-out native work cannot overlap subsequent generations', async () => {
    let calls = 0;
    let finish!: (value: string) => void;
    let markStarted!: () => void;
    const started = new Promise<void>(resolve => { markStarted = resolve; });
    const hanging = new Promise<string>(resolve => { finish = resolve; });
    setWindow({ FieldPulseNative: { availability: async () => 'available', generate: () => { calls++; markStarted(); return hanging; } } });
    try {
      const first = await captureAtDeadline(started);
      expect(first.source).toBe('rules');
      expect((await structureDefect(input)).source).toBe('rules');
      expect(calls).toBe(1);
    } finally { finish(generated); }
    await hanging;
    expect((await structureDefect(input)).source).toBe('native-model');
    expect(calls).toBe(2);
  });
  test('a terminal No in the note cannot negate an observation in the separate reading', () => {
    const measurement = 'Arcing observed; clamp reading −2.4 A ± 0.2 A';
    for (const note of ['Panel label legible? No', 'Panel label legible? No.']) {
      const draft = { ...input, note, measurement };
      expect(rulesTriage(draft).severity).toBe('critical');
      expect(fieldEvidence(draft).measurement).toBe(measurement);
    }
    const negated = { ...input, note: 'Panel label legible? No', measurement: 'No arcing observed; clamp reading −2.4 A ± 0.2 A' };
    expect(rulesTriage(negated).severity).toBe('low');
    expect(rulesTriage({ ...input, note: 'Arcing', measurement: 'Not observed at the second panel' }).severity).toBe('critical');
    expect(rulesTriage({ ...input, note: 'Arcing not observed at the second panel', measurement: '' }).severity).toBe('medium');
  });
  test('explicit line breaks end hazard negation in notes and readings', () => {
    for (const field of ['note', 'measurement'] as const) {
      const draft = { ...input, note: '', measurement: '' };
      const severity = (value: string) => rulesTriage({ ...draft, [field]: value }).severity;
      expect(severity('No arcing. Sparking observed')).toBe('critical');
      expect(severity('No arcing or sparking observed')).toBe('medium');
      for (const separator of ['\n', '\r\n']) {
        const multiline = { ...draft, [field]: ['No arcing', 'Sparking observed'].join(separator) };
        const result = rulesTriage(multiline);
        expect(result.severity).toBe('critical');
        expect(fieldEvidence(multiline)[field]).toBe('No arcing Sparking observed');
        if (field === 'note') expect(result.title).toBe('No arcing Sparking observed');
      }
    }
  });
  test('hazard checks reach the end of accepted notes without enlarging model evidence', () => {
    const prefix = 'Panel label legible. '.repeat(150);
    const severity = (note: string) => rulesTriage({ ...input, note }).severity;
    const tail = 'Arcing observed';
    const note = prefix + tail;
    expect(severity(note)).toBe('critical');
    expect(severity(prefix + 'No arcing or sparking observed')).toBe('low');
    expect(fieldEvidence({ ...input, note }).note).toBe(prefix.slice(0, 3000));
    expect(rulesTriage({ ...input, note }).title).toBe('Panel label legible');

    // UTF-16 input length is also used by the capture controller. Long whitespace
    // used to hide this final independent observation even after normalization.
    const finalLine = '\r\nSparking';
    const opening = '🔎 Panel label legible.';
    const negation = 'No arcing';
    const limitNote = opening.padEnd(8000 - negation.length - finalLine.length, ' ') + negation + finalLine;
    expect(limitNote.length).toBe(8000);
    expect(severity(limitNote)).toBe('critical');
    expect(fieldEvidence({ ...input, note: limitNote }).note).toBe(opening);

    const hazard = 'Arcing';
    const measurement = '−2.4 A ± 0.2 A;'.padEnd(200 - hazard.length, ' ') + hazard;
    expect(rulesTriage({ ...input, note: 'Panel label legible? No', measurement }).severity).toBe('critical');
  });
  test('priority observations use a trade beyond the projection only when the original trade is general', () => {
    const prefix = 'Location checked. '.repeat(180);
    const classify = (note: string) => rulesTriage({ ...input, note });
    const electrical = 'Arcing at the electrical panel.';
    expect(classify(prefix + electrical)).toMatchObject({
      severity: 'critical', trade: 'electrical', codeCategory: 'Electrical protection and enclosures'
    });
    expect(classify(prefix + 'Unguarded belt drive.')).toMatchObject({ severity: 'high', trade: 'mechanical' });
    expect(classify(prefix + 'No arcing at the panel.')).toMatchObject({ severity: 'medium', trade: 'general' });
    expect(classify('Pipe inspected. ' + prefix + electrical)).toMatchObject({ severity: 'critical', trade: 'plumbing' });

    const atLimit = 'Unguarded assembly. '.padEnd(8000 - 'belt'.length, ' ') + 'belt';
    expect(classify(atLimit)).toMatchObject({ severity: 'high', trade: 'mechanical' });
    expect(classify(atLimit.slice(0, -4).padEnd(8000, ' ') + 'belt')).toMatchObject({ severity: 'high', trade: 'general' });
  });
  test('explicitly negated hazards preserve independent observations and missing guards', () => {
    const severity = (note: string) => rulesTriage({ ...input, note }).severity;
    expect(severity('No arcing or sparking observed at panel.')).toBe('medium');
    expect(severity('No signs of gas odor. Arcing was not observed.')).toBe('medium');
    expect(severity('No arcing, but sparking at the second panel.')).toBe('critical');
    expect(severity('No guard on belt drive.')).toBe('high');
    expect(severity('No sparking. Exposed live terminals at the enclosure.')).toBe('critical');
  });
  test('hung or throwing availability probes fall back locally without a network call', async () => {
    const originalFetch = globalThis.fetch;
    let requests = 0;
    const blockedFetch = Object.assign(async () => { requests++; throw new Error('Unexpected network'); }, originalFetch);
    globalThis.fetch = blockedFetch;
    try {
      setWindow({ FieldPulseNative: { availability: () => new Promise(() => {}) } });
      expect((await structureDefect(input)).source).toBe('rules');
      setWindow({ LanguageModel: { availability: () => { throw new Error('Blocked by policy'); } } });
      expect((await structureDefect(input)).source).toBe('rules');
      expect(requests).toBe(0);
    } finally { globalThis.fetch = originalFetch; }
  });
  for (const kind of ['native', 'browser'] as const) {
    test(kind + ' skips its unresolved availability check until settlement and never generates for an expired capture', async () => {
      let finish!: (status: string) => void;
      const stalled = new Promise<string>(resolve => { finish = resolve; });
      const probe = vi.fn(async () => 'available').mockImplementationOnce(() => stalled);
      const generate = vi.fn(async () => generated);
      const provider = kind === 'native'
        ? { FieldPulseNative: { availability: probe, generate } }
        : { LanguageModel: { availability: probe, create: async () => ({ prompt: generate, destroy() {} }) } };
      setWindow(provider);
      expect((await captureAtDeadline(Promise.resolve())).source).toBe('rules');
      vi.useFakeTimers();
      try {
        // These captures finish with no clock advance, while the original probe remains unresolved.
        for (const result of await Promise.all([structureDefect(input), structureDefect(input)])) expect(result.source).toBe('rules');
        expect(probe).toHaveBeenCalledTimes(1);
        finish('available');
        await stalled;
        const fresh = await structureDefect(input);
        expect(fresh.source).toBe(kind === 'native' ? 'native-model' : 'browser-model');
        expect(probe).toHaveBeenCalledTimes(2);
        expect(generate).toHaveBeenCalledTimes(1);
      } finally { vi.useRealTimers(); }
    });
  }
  test('a stalled bridge permits a browser model or replacement bridge; late unavailability cannot start a browser probe', async () => {
    let release!: () => void;
    const stalled = new Promise<string>(resolve => { release = () => resolve('unavailable'); });
    const native = { availability: vi.fn(() => stalled), generate: vi.fn(async () => generated) };
    const browser = { availability: vi.fn(async () => 'available'), create: async () => ({ prompt: async () => generated, destroy() {} }) };
    setWindow({ FieldPulseNative: native, LanguageModel: browser });
    expect((await captureAtDeadline(Promise.resolve())).source).toBe('rules');
    expect((await structureDefect(input)).source).toBe('browser-model');
    expect(native.availability).toHaveBeenCalledTimes(1);
    const replacement = { availability: vi.fn(async () => 'available'), generate: vi.fn(async () => generated) };
    setWindow({ FieldPulseNative: replacement, LanguageModel: browser });
    expect((await structureDefect(input)).source).toBe('native-model');
    release();
    await stalled;
    await structureDefect(input);
    expect(native.generate).not.toHaveBeenCalled();
    expect(browser.availability).toHaveBeenCalledTimes(1);
    expect(replacement.generate).toHaveBeenCalledTimes(2);
  });
  test('a rejected probe is released for the next capture', async () => {
    const availability = vi.fn(async () => 'available').mockRejectedValueOnce(new Error('Temporary capability failure'));
    setWindow({ FieldPulseNative: { availability, generate: async () => generated } });
    expect((await structureDefect(input)).source).toBe('rules');
    expect((await structureDefect(input)).source).toBe('native-model');
    expect(availability).toHaveBeenCalledTimes(2);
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
  test('App Check and complete project settings gate live escalation', () => {
    const empty = { apiKey: '', projectId: '', appId: '', appCheckSiteKey: '', authDomain: '', storageBucket: '', messagingSenderId: '' };
    const project = { ...empty, apiKey: 'key', projectId: 'test-project', appId: 'test-app' };
    expect(cloudSetup(empty).kind).toBe('demo');
    expect(cloudSetup({ ...empty, projectId: 'partial' }).kind).toBe('incomplete');
    expect(cloudSetup(project).label).toContain('FIREBASE_APPCHECK_SITE_KEY');
    expect(cloudSetup({ ...project, appCheckSiteKey: 'test-site-key' }).kind).toBe('ready');
  });
  test('unconfigured installation never creates a Firebase receipt', async () => {
    // This test must never contact a configured project.
    if (getRouteStatus().label !== 'Local hybrid demo') return;
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    let databaseAccess = 0;
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, get() { databaseAccess++; throw new Error('Unexpected database access'); } });
    const result = await escalateInspection(records, plan).finally(() => {
      if (descriptor) Object.defineProperty(globalThis, 'indexedDB', descriptor);
      else Reflect.deleteProperty(globalThis, 'indexedDB');
    });
    expect(databaseAccess).toBe(0);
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
    expect(() => readReport({ ...valid, remediations: valid.remediations.map(r => ({ ...r, priority: 'low' })) }, records)).toThrow('critical');
    expect(() => readReport({ ...valid, correlations: [{ title: 'Shared', detail: 'Adjacent', defectIds: ['A', 'C'] }] }, records)).toThrow();
    expect(() => readReport({ ...valid, remediations: valid.remediations.slice(1) }, records)).toThrow();
    expect(() => readReport({ ...valid, remediations: valid.remediations.map(r => ({ ...r, costHigh: 1 })) }, records)).toThrow();
  });
  test('a hanging preflight times out and cannot start a subsequent generation', async () => {
    let started = false;
    let unblock!: () => void;
    const token = new Promise<void>(resolve => { unblock = resolve; });
    const operation = async () => {
      await waitForCloud('App Check verification', token, 10);
      started = true;
    };
    await expect(operation()).rejects.toBeInstanceOf(CloudWaitExpired);
    unblock();
    await token;
    expect(started).toBe(false);
    await expect(waitForCloud('Auth restoration', new Promise<never>(() => {}), 10)).rejects.toThrow('timed out');
  });
  test('a confirmed Firestore commit returns its receipt while pending-cache deletion stalls or fails', async () => {
    const report = { ...demoReport(records, plan), source: 'firebase-cloud' as const };
    const receipt = { userId: 'fixture-user', reportId: report.id, defectIds: ['A','B'], revisions: { A: 1, B: 1 } };
    let commit!: () => void, cleanupStarted!: () => void, rejectCleanup!: (error: Error) => void;
    const committed = new Promise<void>(resolve => { commit = resolve; });
    const started = new Promise<void>(resolve => { cleanupStarted = resolve; });
    const cleanup = vi.fn(() => {
      cleanupStarted();
      return new Promise<void>((_, reject) => { rejectCleanup = reject; });
    });
    vi.useFakeTimers({ now: 0 });
    try {
      const waiting = waitForCloud('Cloud report acknowledgment', confirmReport(committed, report, receipt, cleanup), 10);
      vi.advanceTimersByTime(9);
      expect(cleanup).not.toHaveBeenCalled();
      commit();
      await started;
      await Promise.resolve();
      vi.advanceTimersByTime(1);
      const result = await waiting;
      expect(result.receipt).toEqual({ ...receipt, acknowledgedAt: new Date(9).toISOString() });
      expect(result.report).toBe(report);
      expect(cleanup).toHaveBeenCalledTimes(1);
      rejectCleanup(new Error('Cache unavailable after commit'));
      await Promise.resolve();
      const aborted = vi.fn(async () => {});
      await expect(confirmReport(Promise.reject(new Error('Firestore refused commit')), report, receipt, aborted)).rejects.toThrow('Firestore refused commit');
      expect(aborted).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
  test('a replay cannot replace a stored limitation with a sparse array slot', () => {
    const original = { limitations: ['Requires field verification.'] };
    const changed = { limitations: new Array<string>(1) };
    expect(equalEvidenceValue(original, structuredClone(changed))).toBe(false);
    expect(equalEvidenceValue(changed, original)).toBe(false);
  });
  test('moisture correlations cite only nearby pins with affirmative field evidence', () => {
    const panel = defect('panel', 1, 'Panel label legible.');
    const pump = defect('pump', 2, 'No leaking observed at the pump.');
    const pipe = defect('pipe', 3, 'Dusty water pipe label.');
    const distant = { ...panel, id:'remote-panel', position:{x:.99,y:.99} };
    const correlate = (rawNote: string, measurement = '') => demoReport([panel, { ...pump, rawNote, measurement }, pipe, distant], plan)
      .correlations.filter(group => group.title === 'Possible moisture and electrical interface');
    expect(correlate(pump.rawNote)).toEqual([]);
    const expected = [['panel', 'pump']];
    const refs = (note: string, measurement = '') => correlate(note, measurement).map(group => group.defectIds);
    expect(refs('Water leaking from the pump.')).toEqual(expected);
    expect(refs('No standing water here, but condensate is dripping at the pump.')).toEqual(expected);
    expect(refs('No standing water.\r\nWater seeping from pump.')).toEqual(expected);
    expect(refs('Check the pump for standing water.', '18 mm standing water')).toEqual(expected);
    expect(refs('Pump inspection.', '2.4 mm standing water')).toEqual(expected);
    expect(refs('Pump inspection.', 'Possible 2.4 mm standing water')).toEqual([]);
    expect(refs('Standing water sensor is dry.')).toEqual([]);
    expect(refs('Standing water alarm label replaced.')).toEqual([]);
    expect(refs('Standing water beneath the pump.')).toEqual(expected);
    expect(refs('Standing water beside the sensor.')).toEqual(expected);
    for (const note of ['No evidence of standing water.', 'Standing water was not observed.', 'Standing water isn’t present.',
      'Possible water leaking from the pump.', 'Is water leaking from the pump?', 'Water pipe leak detector label.']) {
      expect(refs(note)).toEqual([]);
    }
    expect(refs('Pump ready. Water', 'leaking from the pump.')).toEqual([]);
  });
  test('sheet-space proximity treats equal horizontal and vertical offsets alike on a rectangular drawing', () => {
    const sheet = { ...plan, width: 1000, height: 610 };
    const panel = { ...records[0]!, trade: 'electrical' as const, position: { x: 0, y: 0 } };
    function nearby(dx: number, dy: number) {
      const pipe = { ...records[1]!, trade: 'plumbing' as const, position: { x: dx / sheet.width, y: dy / sheet.height } };
      return demoReport([panel, pipe], sheet).correlations.map(group => group.defectIds);
    }
    // The shorter sheet dimension sets a 97.6-unit radius. The old normalized rule
    // incorrectly included the horizontal 100-unit offset only.
    expect(nearby(100, 0)).toEqual([]);
    expect(nearby(0, 100)).toEqual([]);
    expect(nearby(90, 0)).toEqual([['A', 'B']]);
    expect(nearby(0, 90)).toEqual([['A', 'B']]);
    expect(nearby(75, 75)).toEqual([]);
  });
  test('cloud input carries validated schematic geometry once and preserves drawing-revision snapshot identity', async () => {
    const sheet = { ...plan, width: 1000, height: 610 };
    const calibrated = { ...sheet, calibration: { basis: 'sample-dimension' as const, metersPerSheetUnit: 9.6 / 389 } };
    const start = { x: 111 / 1000, y: 91 / 610 }, end = { x: 500 / 1000, y: 91 / 610 };
    expect(planDistance(calibrated, start, end)?.meters).toBeCloseTo(9.6, 9);
    const one = cloudReportPayload(records.slice(0, 1), calibrated);
    const several = cloudReportPayload(records, calibrated);
    expect(several.drawingGeometry).toEqual({ status: 'schematic', viewBox: { width: 1000, height: 610 }, calibration: calibrated.calibration });
    expect(one.drawingGeometry).toEqual(several.drawingGeometry);
    expect(Object.keys(several).sort()).toEqual(['drawing', 'drawingGeometry', 'observations', 'revision', 'site']);
    expect(several.observations).toEqual(records.map(cloudEvidence));
    for (const scale of [undefined, { ...calibrated.calibration, metersPerSheetUnit: NaN },
      { ...calibrated.calibration, metersPerSheetUnit: -1 }, { ...calibrated.calibration, basis: 'survey' as 'sample-dimension' }]) {
      const uncalibrated = { ...sheet, calibration: scale };
      expect(cloudReportPayload(records, uncalibrated).drawingGeometry.calibration).toBeUndefined();
      expect(planDistance(uncalibrated, start, end)?.meters).toBeNull();
    }
    expect(() => cloudReportPayload(records, { ...sheet, width: Infinity })).toThrow('invalid sheet dimensions');
    expect(await snapshotId(records, sheet)).toBe(await snapshotId(records, calibrated));
    expect(await snapshotId(records, calibrated)).not.toBe(await snapshotId(records, { ...calibrated, revision: 'C' }));
  });
  test('a saved report is reusable only with exactly the submitted revision map', () => {
    const expected = { A: 1, B: 2 };
    expect(matchesReportRevisions({ B: 2, A: 1 }, expected)).toBe(true);
    for (const invalid of [null, undefined, [], { A: 1 }, { A: 1, B: 2, C: 1 }, { A: 1, C: 2 },
      { A: 1, B: 1 }, { A: 1.25, B: 2 }, { A: 0, B: 2 }, { A: '1', B: 2 }]) {
      expect(matchesReportRevisions(invalid, expected)).toBe(false);
    }
  });
  test('a new capture includes synced site context and its acknowledged snapshot has no pending retry', async () => {
    const original = records.map(record => ({ ...record, syncState: 'SYNCED_FIRESTORE' as const }));
    const fresh = { ...defect('C', 3, 'Cracked flange'), syncState: 'LOCAL_ONLY' as const };
    const other = { ...fresh, siteId: 'solar' as const, id: 'other-site' };
    const register = [other, fresh, ...original];
    for (const mode of ['cloud', 'demo'] as const) {
      const batch = selectEscalationBatch(register, plan.id, mode)!;
      expect(batch.records.map(record => record.id)).toEqual(['A', 'B', 'C']);
      expect(batch.pendingIds).toEqual(['C']);
      expect([batch.siteTotal, batch.omitted]).toEqual([3, 0]);
      const report = demoReport(batch.records, plan);
      expect(reportFreshness(report, register).status).toBe('current');
      // The actual transaction uses these coverage and revision checks before issuing its receipt.
      expect(readReport(report, batch.records).evidenceRevisions).toEqual({ A: 1, B: 1, C: 1 });
      expect(batch.records.filter(record => shouldWriteEvidence(record.syncState === 'SYNCED_FIRESTORE' ? cloudEvidence(record) : undefined, cloudEvidence(record)))
        .map(record => record.id)).toEqual(['C']);
      expect(await snapshotId(batch.records, plan)).toBe(await snapshotId(batch.records.map(record => ({ ...record, syncState: 'QUEUED_CLOUD', attempts: 2 })), plan));
      expect(selectEscalationBatch([...original, { ...fresh, syncState: 'SYNCED_FIRESTORE' }, other], plan.id, mode)).toBeNull();
    }
  });
  test('large sites order pending medium and low together by capture number and ID before adding synced context', () => {
    const waiting: DefectRecord[] = Array.from({ length: 26 }, (_, i) => ({
      ...defect('p-' + String(i).padStart(2, '0'), i + 1, 'Check labeling'), severity: i % 2 ? 'medium' : 'low'
    }));
    const ordered = selectEscalationBatch([...waiting].reverse(), plan.id, 'cloud')!;
    expect(ordered.pendingIds).toEqual(waiting.slice(0, 24).map(record => record.id));
    expect(ordered.omitted).toBe(2);
    const tied = [{ ...waiting[1]!, number: 1 }, waiting[0]!, ...waiting.slice(2)];
    expect(selectEscalationBatch(tied, plan.id, 'cloud')!.pendingIds).toEqual(ordered.pendingIds);

    const context = waiting.slice(0, 24).map(record => ({ ...record, severity: 'low' as const, syncState: 'SYNCED_FIRESTORE' as const }));
    const critical = { ...context[23]!, severity: 'critical' as const };
    const mixed = [...context.slice(0, 23), critical, ...waiting.slice(24)].reverse();
    const selected = selectEscalationBatch(mixed, plan.id, 'cloud')!;
    expect(selected.pendingIds).toEqual(['p-24', 'p-25']);
    expect(selected.records.map(record => record.id)).toEqual(['p-24', 'p-25', 'p-23', ...context.slice(0, 21).map(record => record.id)]);
    expect(selected.siteTotal).toBe(26);
    expect(selected.omitted).toBe(2);
    expect(selectEscalationBatch([...mixed].reverse(), plan.id, 'cloud')).toEqual(selected);
    expect(reportFreshness(demoReport(selected.records, plan), mixed)).toEqual({ status: 'stale', added: 2, changed: 0, removed: 0, changes: [
      { id: 'p-21', kind: 'ledger-only', reportedRevision: null, currentRevision: 1 },
      { id: 'p-22', kind: 'ledger-only', reportedRevision: null, currentRevision: 1 }
    ] });
    expect(selectEscalationBatch(mixed, plan.id, 'demo')!.records).toHaveLength(26);
  });
  test('new pending critical and high hazards precede an older low backlog and all synced context', () => {
    const lows: DefectRecord[] = Array.from({ length: 24 }, (_, i) => ({ ...defect('low-' + i, i + 1, 'Paint scuff'), severity: 'low' }));
    const high = { ...defect('high', 25, 'Missing guard'), severity: 'high' as const };
    const critical = { ...defect('critical', 26, 'Active arcing'), severity: 'critical' as const };
    const synced = { ...critical, id: 'synced-critical', number: 0, syncState: 'SYNCED_FIRESTORE' as const };
    const site = [synced, ...lows, high, critical];
    const expected = [critical.id, high.id, ...lows.slice(0, 22).map(record => record.id)];
    const batch = selectEscalationBatch(site, plan.id, 'cloud')!;
    expect(batch.pendingIds).toEqual(expected);
    expect(batch.records.map(record => record.id)).toEqual(expected);
    expect([batch.siteTotal, batch.omitted]).toEqual([27, 3]);
    expect(selectEscalationBatch([...site].reverse(), plan.id, 'cloud')).toEqual(batch);
  });
  test('freshness compares submitted revisions with all current records on the report site', () => {
    const report = demoReport(records, plan);
    expect(report.evidenceRevisions).toEqual({ A: 1, B: 1 });
    const unrelated = { ...records[0]!, siteId: 'solar' as const, revision: 9 };
    expect(reportFreshness(report, [unrelated, ...records].reverse()))
      .toEqual({ status: 'current', added: 0, changed: 0, removed: 0, changes: [] });
    expect(reportFreshness(report, records.map(record => ({ ...record, attempts: 3, updatedAt: 'later' }))))
      .toEqual({ status: 'current', added: 0, changed: 0, removed: 0, changes: [] });
    expect(reportFreshness(report, [unrelated, { ...records[1]!, reviewed: true, revision: 2 }, { ...records[0]!, id: 'new' }]))
      .toEqual({ status: 'stale', added: 1, changed: 1, removed: 1, changes: [
        { id: 'A', kind: 'report-only', reportedRevision: 1, currentRevision: null },
        { id: 'B', kind: 'revised', reportedRevision: 1, currentRevision: 2 },
        { id: 'new', kind: 'ledger-only', reportedRevision: null, currentRevision: 1 }
      ] });
    expect(reportFreshness(demoReport([records[0]!], plan), records))
      .toEqual({ status: 'stale', added: 1, changed: 0, removed: 0, changes: [
        { id: 'B', kind: 'ledger-only', reportedRevision: null, currentRevision: 1 }
      ] });
  });
  test('legacy or incomplete provenance is unknown and model-authored maps cannot supply freshness', () => {
    const { evidenceRevisions: _old, ...legacy } = demoReport(records, plan);
    expect(reportFreshness(legacy, records)).toEqual({ status: 'unknown' });
    for (const map of [{ A: 1 }, { A: 1, C: 1 }, { A: 0, B: 1 }, { A: 1, B: 1, C: 1 }]) {
      expect(reportFreshness({ ...legacy, evidenceRevisions: map as Record<string, number> }, records)).toEqual({ status: 'unknown' });
    }
    const submitted = [{ ...records[0]!, revision: 4 }, records[1]!];
    expect(readReport({ ...legacy, evidenceRevisions: { bogus: 99 } }, submitted).evidenceRevisions).toEqual({ A: 4, B: 1 });
  });
  test('coverage differences are ordered by ID regardless of report or register order', () => {
    const [a, b] = records as [DefectRecord, DefectRecord];
    const report = demoReport([{ ...b, revision: 4 }, a], plan);
    const current = [{ ...b, revision: 2 }, { ...a, id: 'C' }, { ...a, revision: 3 }];
    const result = reportFreshness(report, current);
    expect(result).toEqual({ status: 'stale', added: 1, changed: 2, removed: 0, changes: [
      { id: 'A', kind: 'revised', reportedRevision: 1, currentRevision: 3 },
      { id: 'B', kind: 'revised', reportedRevision: 4, currentRevision: 2 },
      { id: 'C', kind: 'ledger-only', reportedRevision: null, currentRevision: 1 }
    ] });
    expect(reportFreshness({ ...report, remediations: [...report.remediations].reverse(), evidenceRevisions: { A: 1, B: 4 } },
      [...current].reverse())).toEqual(result);
    const duplicateElsewhere = { ...a, siteId: 'solar' as const, revision: NaN };
    expect(reportFreshness(report, [...current, duplicateElsewhere, duplicateElsewhere])).toEqual(result);
  });
  test('ambiguous evidence yields unknown without partial rows', () => {
    const report = demoReport(records, plan);
    const action = report.remediations[0]!;
    for (const malformed of [
      { remediations: [], evidenceRevisions: {} }, { remediations: null }, { remediations: [null] },
      { remediations: [action, { ...action, defectIds: [] }] },
      { remediations: [{ ...action, defectIds: ['A', 'A', 'B'] }] }, { correlations: [null] },
      { correlations: [{ defectIds: ['A', 'foreign'] }] }, { evidenceRevisions: [] },
      { evidenceRevisions: null }, { evidenceRevisions: { A: 1, B: Number.MAX_SAFE_INTEGER + 1 } }
    ]) expect(reportFreshness({ ...report, ...malformed } as typeof report, records)).toEqual({ status: 'unknown' });
    for (const invalid of [...[0, NaN, null, 1.2].map(revision => ({ ...records[0]!, revision })), { ...records[0]!, id: ' ' }]) {
      expect(reportFreshness(report, [invalid as DefectRecord])).toEqual({ status: 'unknown' });
    }
    expect(reportFreshness(report, [...records, records[0]!])).toEqual({ status: 'unknown' });
  });
  test('new and restored pending reports carry the same client-authored evidence snapshot', async () => {
    const request = { projectId: 'fixture-project', uid: 'fixture-uid', reportId: 'freshness-test', siteId: plan.id, model: 'test', policy: 'v1' };
    const submitted = [{ ...records[0]!, revision: 3 }, records[1]!];
    let calls = 0;
    const generate = async () => {
      calls++;
      return { ...demoReport(submitted, plan), id: request.reportId, modelLabel: 'Firebase AI Logic · test', source: 'firebase-cloud' as const,
        evidenceRevisions: { forged: 100 } };
    };
    try {
      const first = await pendingOrGenerate(request, submitted, generate);
      const second = await pendingOrGenerate(request, submitted, generate);
      expect(calls).toBe(1);
      expect(reportFreshness(first, submitted).status).toBe('current');
      expect(reportFreshness(second, records)).toEqual({ status: 'stale', added: 0, changed: 1, removed: 0, changes: [
        { id: 'A', kind: 'revised', reportedRevision: 3, currentRevision: 1 }
      ] });
    } finally { await clearAcknowledged(request); }
  });
  test('cloud snapshots retain review revisions and refuse an older remote write', async () => {
    const original = records[0]!;
    expect(cloudEvidence(original).revision).toBe(1);
    expect(cloudEvidence({ ...original, revision: 2 }).revision).toBe(2);
    expect(await snapshotId([original], plan)).not.toBe(await snapshotId([{ ...original, revision: 2 }], plan));
    const evidence = cloudEvidence(original);
    expect(shouldWriteEvidence(undefined, evidence)).toBe(true);
    expect(shouldWriteEvidence(evidence, evidence)).toBe(false);
    expect(shouldWriteEvidence(evidence, { ...evidence, revision: 2 })).toBe(true);
    expect(() => shouldWriteEvidence({ ...evidence, revision: 3 }, evidence)).toThrow('newer defect revision');
    expect(() => shouldWriteEvidence({ ...evidence, revision: '3' }, evidence)).toThrow('Invalid defect revision');
    expect(() => shouldWriteEvidence(evidence, { ...evidence, revision: 0 })).toThrow('Invalid defect revision');
  });
  test('report identity survives reorder and queue retries, and changes with evidence', async () => {
    const first = await snapshotId(records, plan);
    expect(await snapshotId([...records].reverse().map(r => ({ ...r, attempts: 8, updatedAt: new Date().toISOString() })), plan)).toBe(first);
    expect(await snapshotId([{ ...records[0]!, rawNote: 'New field evidence' }, records[1]!], plan)).not.toBe(first);
    const long = 'a'.repeat(3300);
    expect(await snapshotId([{ ...records[0]!, rawNote: long + 'A' }], plan))
      .not.toBe(await snapshotId([{ ...records[0]!, rawNote: long + 'B' }], plan));
  });
});
