import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type { DefectRecord, InspectionReport } from '../types';
import type * as cache from './pending';

declare global { interface Window { pendingFixture: typeof cache } }

const request: cache.PendingRequest = {
  projectId: 'fixture-project', uid: 'inspector-A', reportId: 'snapshot-01', siteId: 'parking', model: 'test-double', policy: 'fixture-policy'
};
const record: DefectRecord = { id: 'defect-1', number: 1, siteId: 'parking', position: { x: 0.5, y: 0.5 }, rawNote: 'fixture observation',
  title: 'Finish damage', severity: 'low', trade: 'general', codeCategory: 'Finish', safetyAction: 'Schedule review.', reasoning: 'Fixture',
  confidence: 0.5, measurement: '', photoIds: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', syncState: 'QUEUED_CLOUD',
  source: 'rules', latencyMs: 1, modelLabel: 'Local rules', reviewed: false, attempts: 0, revision: 1 };

let server: ReturnType<typeof Bun.serve>;
let browser: Browser;
beforeAll(async () => {
  const build = await Bun.build({ entrypoints: [import.meta.dir + '/pending.ts'], target: 'browser' });
  if (!build.success) throw Error(build.logs.join('\n'));
  const js = await build.outputs[0]!.text();
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req) {
    if (new URL(req.url).pathname === '/pending.js') return new Response(js, { headers: { 'Content-Type': 'text/javascript' } });
    return new Response('<script type=module>import * as cache from "/pending.js";window.pendingFixture=cache;</script>', { headers: { 'Content-Type': 'text/html' } });
  } });
  const path = process.env.FIELDPULSE_CHROMIUM_MODULE;
  const runtime = path ? (await import(path)).default : undefined;
  browser = await chromium.launch({ executablePath: runtime ? await runtime.executablePath() : process.env.CHROMIUM_PATH || Bun.which('chromium') || undefined,
    args: [...(runtime?.args ?? []), '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
});
afterAll(async () => { await browser?.close(); await server?.stop(true); });

async function tab(context?: BrowserContext) {
  const page = context ? await context.newPage() : await browser.newPage();
  await page.goto(server.url.href);
  await page.waitForFunction(() => Boolean(window.pendingFixture));
  return page;
}

async function generate(page: Page, overrides: Partial<cache.PendingRequest> = {}, revision = 1, failCommit = false) {
  return page.evaluate(async ({ request, record, failCommit }) => {
    let calls = 0;
    await window.pendingFixture.pendingOrGenerate(request, [record], async (): Promise<InspectionReport> => {
      calls++;
      return { id: request.reportId, siteId: request.siteId, createdAt: new Date().toISOString(), title: 'Fixture report', summary: 'Isolated test data.',
        source: 'firebase-cloud', modelLabel: 'Firebase AI Logic · ' + request.model, correlations: [], limitations: [],
        remediations: [{ defectIds: [record.id], priority: 'low', trade: 'general', action: 'Review fixture.', costLow: 10, costHigh: 25 }] };
    });
    // Exercise the boundary after generation but before a transaction can acknowledge it.
    if (failCommit) throw new Error('Fixture transaction rejected.');
    return calls;
  }, { request: { ...request, ...overrides }, record: { ...record, revision }, failCommit });
}

test('failed write survives page reload, retries without a generation, and acknowledgment clears the pending result', async () => {
  const page = await tab();
  await expect(generate(page, {}, 1, true)).rejects.toThrow('Fixture transaction rejected.');
  await page.reload();
  await page.waitForFunction(() => Boolean(window.pendingFixture));
  expect(await generate(page)).toBe(0);
  await page.evaluate(scope => window.pendingFixture.clearAcknowledged(scope), request);
  await page.reload();
  await page.waitForFunction(() => Boolean(window.pendingFixture));
  expect(await generate(page)).toBe(1);
  await page.close();
});

test('project/UID isolation, revision, model and request policy are all checked on reuse', async () => {
  const page = await tab();
  expect(await generate(page)).toBe(1);
  expect(await generate(page, { uid: 'inspector-B' })).toBe(1);
  expect(await generate(page, { projectId: 'second-project' })).toBe(1);
  expect(await generate(page)).toBe(0);
  expect(await generate(page, {}, 2)).toBe(1);
  expect(await generate(page, { model: 'other-model' }, 2)).toBe(1);
  expect(await generate(page, { model: 'other-model', policy: 'new-prompt' }, 2)).toBe(1);
  expect(await generate(page, { model: 'other-model', policy: 'new-prompt' }, 2)).toBe(0);
  await page.close();
});

test('corrupted stored references are rejected before reuse and no outgoing evidence or credentials are cache fields', async () => {
  const page = await tab();
  expect(await generate(page)).toBe(1);
  const keys = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('fieldpulse-pending-reports');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      return await new Promise<string[]>((resolve, reject) => {
        const tx = db.transaction('reports', 'readwrite');
        const store = tx.objectStore('reports');
        const read = store.openCursor();
        let fields: string[] = [];
        read.onsuccess = () => {
          const cursor = read.result!;
          const row = cursor.value;
          fields = Object.keys(row).sort();
          row.report.remediations[0].defectIds = ['unknown-reference'];
          cursor.update(row);
        };
        tx.oncomplete = () => resolve(fields);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  });
  expect(keys).toEqual(['key', 'policy', 'report', 'revisions', 'savedAt']);
  expect(await generate(page)).toBe(1);
  await page.close();
});

test('four-entry eviction and 24-hour expiry apply in real IndexedDB', async () => {
  const page = await tab();
  const start = Date.UTC(2026, 0, 1);
  for (let i = 0; i < 5; i++) {
    await page.clock.setFixedTime(start + i * 60_000);
    expect(await generate(page, { reportId: 'sample-' + i })).toBe(1);
  }
  expect(await generate(page, { reportId: 'sample-1' })).toBe(0);
  expect(await generate(page, { reportId: 'sample-0' })).toBe(1);
  await page.clock.setFixedTime(start + 25 * 60 * 60_000);
  expect(await generate(page, { reportId: 'sample-4' })).toBe(1);
  await page.close();
});

test('a successful cache write and failed submit can retry when IndexedDB subsequently becomes unavailable', async () => {
  const page = await tab();
  await expect(generate(page, {}, 1, true)).rejects.toThrow('Fixture transaction rejected.');
  const count = await page.evaluate(async () => {
    return new Promise<number>((resolve, reject) => {
      const open = indexedDB.open('fieldpulse-pending-reports');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const lookup = db.transaction('reports').objectStore('reports').count();
        lookup.onsuccess = () => { db.close(); resolve(lookup.result); };
        lookup.onerror = () => { db.close(); reject(lookup.error); };
      };
    });
  });
  expect(count).toBe(1);
  await page.evaluate(() => Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Denied', 'SecurityError'); } }));
  expect(await generate(page)).toBe(0);
  await page.close();
});

test('an acknowledged deletion from another tab wins over a retained in-tab copy', async () => {
  const context = await browser.newContext();
  try {
    const page = await tab(context);
    expect(await generate(page)).toBe(1);
    const other = await tab(context);
    await other.evaluate(scope => window.pendingFixture.clearAcknowledged(scope), request);
    expect(await generate(page)).toBe(1);
  } finally { await context.close(); }
});

test('blocked device storage still allows generation, in-tab retry and acknowledgment cleanup', async () => {
  const page = await tab();
  await page.evaluate(() => Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Denied', 'SecurityError'); } }));
  expect(await generate(page)).toBe(1);
  expect(await generate(page)).toBe(0);
  await page.evaluate(scope => window.pendingFixture.clearAcknowledged(scope), request);
  expect(await generate(page)).toBe(1);
  await page.close();
});
