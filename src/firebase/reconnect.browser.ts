import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chromium, type Browser, type Page } from 'playwright';
import { resolve } from 'node:path';
import type {} from './reconnect-fixture';

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
beforeAll(async () => {
  const main = resolve(import.meta.dir, '../main.ts');
  const build = await Bun.build({ entrypoints: [main], target: 'browser', define: { 'import.meta.env': '{}' }, plugins: [{
    name: 'controlled-controller-ai',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/ai$/ }, args => {
        if (args.importer === main) return { path: resolve(import.meta.dir, 'reconnect-fixture.ts') };
      });
    }
  }] });
  if (!build.success) throw new Error(build.logs.join('\n'));
  const assets = new Map(build.outputs.map(asset => ['/' + asset.path.split('/').at(-1), asset]));
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === '/') return new Response('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/main.css"><body><div id="app"></div><script type="module" src="/main.js"></script>', { headers: { 'Content-Type': 'text/html' } });
    const asset = assets.get(path);
    return asset ? new Response(asset, { headers: { 'Content-Type': asset.type } }) : new Response(null, { status: 404 });
  } });
  const modulePath = process.env.FIELDPULSE_CHROMIUM_MODULE;
  const runtime = modulePath ? (await import(modulePath)).default : undefined;
  browser = await chromium.launch({ executablePath: runtime ? await runtime.executablePath() : process.env.CHROMIUM_PATH || Bun.which('chromium') || undefined,
    args: runtime?.args ?? [] });
});
afterAll(async () => { await browser?.close(); await server?.stop(true); });

async function scenario(work: (page: Page) => Promise<void>) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    await context.addInitScript(() => localStorage.setItem('fieldpulse.deadZone', 'false'));
    await context.route('**/*', route => new URL(route.request().url()).origin === server.url.origin ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto(server.url.href);
    await page.waitForFunction(() => window.reconnectFixture && document.querySelector<HTMLButtonElement>('[data-testid=new-defect]')?.disabled === false);
    await work(page);
  } finally { await context.close(); }
}

async function connection(page: Page, online: boolean) {
  // Wait until the real event reaches the page, including the controller's synchronous listener.
  await page.evaluate(online => {
    Reflect.set(window, 'fixtureConnectivityEvent', new Promise<void>(resolve => window.addEventListener(online ? 'online' : 'offline', () => resolve(), { once: true })));
  }, online);
  await page.context().setOffline(!online);
  await page.evaluate(() => Reflect.get(window, 'fixtureConnectivityEvent'));
}

const attempts = (page: Page, count: number) => page.waitForFunction(n => window.reconnectFixture.attempts.length === n, count);
const settle = (page: Page, number: number, accepted: boolean) => page.evaluate(([n, ok]) => window.reconnectFixture.settle(n, ok), [number, accepted] as const);
const snapshot = (page: Page) => page.evaluate(() => window.reconnectFixture.snapshot());
const idle = (page: Page) => page.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-testid=new-defect]')?.disabled === false);

test('repeated reconnects during a failed request trigger one retry, and a second failure waits for another reconnect', () => scenario(async page => {
  await page.getByTestId('escalate').click();
  await attempts(page, 1);
  for (let i = 0; i < 2; i++) { await connection(page, false); await connection(page, true); }
  expect(await page.evaluate(() => window.reconnectFixture.attempts.length)).toBe(1);
  await settle(page, 1, false);
  await attempts(page, 2);
  await settle(page, 2, false);
  await idle(page);
  const ledger = await snapshot(page);
  expect(ledger.records.length).toBeGreaterThan(0);
  expect(ledger.records.every(r => r.syncState === 'QUEUED_CLOUD' && r.attempts === 2)).toBe(true);
  expect(await page.evaluate(() => window.reconnectFixture.attempts.length)).toBe(2);
}), 90_000);

test('a receipt on the first request leaves the deferred reconnect with no pending work', () => scenario(async page => {
  await page.getByTestId('escalate').click();
  await attempts(page, 1);
  await connection(page, false); await connection(page, true);
  await settle(page, 1, true);
  await page.waitForFunction(() => window.reconnectFixture.selections.some(ids => ids.length === 0));
  await idle(page);
  const ledger = await snapshot(page);
  expect(ledger.report?.source).toBe('firebase-cloud');
  expect(ledger.records.every(r => r.syncState === 'SYNCED_FIRESTORE')).toBe(true);
  expect(await page.evaluate(() => window.reconnectFixture.attempts.length)).toBe(1);
  expect(await page.locator('#notice').innerText()).toContain('Firebase acknowledged');
}), 90_000);

test('going offline again before settlement postpones the retry until the next online event', () => scenario(async page => {
  await page.getByTestId('escalate').click();
  await attempts(page, 1);
  await connection(page, false); await connection(page, true); await connection(page, false);
  await settle(page, 1, false); await idle(page);
  expect(await page.evaluate(() => window.reconnectFixture.attempts.length)).toBe(1);
  await connection(page, true); await attempts(page, 2);
  await settle(page, 2, true); await idle(page);
  expect((await snapshot(page)).records.every(r => r.syncState === 'SYNCED_FIRESTORE')).toBe(true);
}), 90_000);

for (const save of [false, true]) {
  test('an open draft defers reconnect until ' + (save ? 'capture commits' : 'cancel'), () => scenario(async page => {
    await connection(page, false);
    await page.getByTestId('new-defect').click();
    await page.getByTestId('capture-note').fill('Reconnect draft fixture');
    await connection(page, true);
    expect(await page.evaluate(() => window.reconnectFixture.attempts.length)).toBe(0);
    if (save) await page.getByTestId('save-defect').click();
    else await page.keyboard.press('Escape');
    await attempts(page, 1);
    const record = (await snapshot(page)).records.find(r => r.rawNote === 'Reconnect draft fixture');
    expect(Boolean(record)).toBe(save);
    if (record) expect(await page.evaluate(() => window.reconnectFixture.attempts[0])).toContain(record.id);
    await settle(page, 1, true); await idle(page);
    expect((await snapshot(page)).records.every(r => r.syncState === 'SYNCED_FIRESTORE')).toBe(true);
  }), 90_000);
}

test('a coalesced reconnect submits the new peer revision after an older receipt, with no failure retry loop', () => scenario(async page => {
  await connection(page, false);
  await page.getByTestId('new-defect').click();
  await page.getByTestId('capture-note').fill('Photo under revision');
  await page.locator('#photos').setInputFiles({ name: 'sample.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/tm8AAAAASUVORK5CYII=', 'base64') });
  await page.getByTestId('save-defect').click();
  await page.locator('#capture-dialog').waitFor({state:'hidden'});
  const record = (await snapshot(page)).records.find(r => r.rawNote === 'Photo under revision')!;
  expect(record.revision).toBe(1);
  await connection(page, true);
  await attempts(page, 1);
  for (let i = 0; i < 2; i++) { await connection(page, false); await connection(page, true); }
  const peer = await page.context().newPage();
  try {
    await peer.goto(server.url.href);
    await peer.waitForFunction(() => Boolean(window.reconnectFixture));
    // A separate writer commits without notifying the originating tab's display.
    const changed = await peer.evaluate(row => window.reconnectFixture.addPoint(row), record);
    expect(changed.revision).toBe(2);
  } finally { await peer.close(); }
  await settle(page, 1, true);
  await attempts(page, 2);
  const submissions = await page.evaluate(() => window.reconnectFixture.submittedRevisions);
  expect(submissions.map(revisions => revisions[record.id])).toEqual([1, 2]);
  const beforeRetry = await snapshot(page);
  expect(beforeRetry.report?.evidenceRevisions?.[record.id]).toBe(1);
  expect(beforeRetry.records.find(row => row.id === record.id)?.syncState).toBe('QUEUED_CLOUD');
  await settle(page, 2, false);
  await idle(page);
  const afterRetry = (await snapshot(page)).records.find(row => row.id === record.id)!;
  expect([afterRetry.revision, afterRetry.attempts, afterRetry.syncState]).toEqual([2, 1, 'QUEUED_CLOUD']);
  expect(await page.evaluate(() => window.reconnectFixture.attempts.length)).toBe(2);
}), 90_000);

test('record detail preserves escalation history through human correction, acknowledgment and reload', () => scenario(async page => {
  const note = 'Pump jacket has an uneven finish.';
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/tm8AAAAASUVORK5CYII=', 'base64');
  const error = 'Controlled refusal <b>fixture</b> & retry';
  const panel = page.locator('#selected-detail');
  const status = panel.getByTestId('sync-status');
  const count = panel.getByTestId('escalation-failures');
  const lastError = panel.getByTestId('escalation-error');

  await page.getByTestId('new-defect').click();
  await page.getByTestId('capture-note').fill(note);
  await page.locator('#photos').setInputFiles({ name: 'evidence.png', mimeType: 'image/png', buffer: bytes });
  await page.getByTestId('save-defect').click();
  await page.locator('#capture-dialog').waitFor({state:'hidden'});
  const original = (await snapshot(page)).records.find(record => record.rawNote === note)!;
  expect(original.revision).toBe(1);
  expect(await count.textContent()).toBe('0');
  expect(await lastError.count()).toBe(0);

  await page.getByTestId('escalate').click(); await attempts(page, 1);
  await page.evaluate(message => window.reconnectFixture.settle(1, false, message), error);
  await idle(page);
  expect(await status.innerText()).toMatch(/queued/i);
  expect(await count.textContent()).toBe('1');
  expect(await lastError.innerText()).toBe(error);
  expect(await lastError.locator('b').count()).toBe(0);

  await panel.locator('[data-correct]').click();
  const dialog = page.getByRole('dialog',{ name:'Correct triage' });
  await dialog.getByLabel('Severity').selectOption(original.severity === 'high' ? 'medium' : 'high');
  await dialog.getByLabel('Reason for correction').fill('Inspector verified the field classification.');
  await dialog.getByRole('button',{name:'Save correction'}).click();
  await dialog.waitFor({state:'hidden'}); await idle(page);
  const corrected = (await snapshot(page)).records.find(record => record.id === original.id)!;
  expect([corrected.revision, corrected.attempts, corrected.lastError]).toEqual([2, 1, error]);
  expect(await page.locator('#notice').innerText()).toContain('correction saved locally');
  expect(await panel.getByText('Last recorded escalation error', {exact:true}).count()).toBe(1);
  expect(await lastError.innerText()).toBe(error);
  expect(await count.textContent()).toBe('1');

  await page.getByTestId('escalate').click(); await attempts(page, 2);
  expect(await page.evaluate(id => window.reconnectFixture.submittedRevisions.map(map => map[id]), original.id)).toEqual([1, 2]);
  await settle(page, 2, true); await idle(page);
  expect(await status.innerText()).toMatch(/firestore/i);
  expect(await count.textContent()).toBe('1');
  expect(await lastError.count()).toBe(0);

  await page.reload();
  await page.locator('[data-defect-id="'+original.id+'"]').click();
  expect(await status.innerText()).toMatch(/firestore/i);
  expect(await count.textContent()).toBe('1');
  expect(await lastError.count()).toBe(0);
  const durable = (await snapshot(page)).records.find(record => record.id === original.id)!;
  expect([durable.syncState,durable.revision,durable.attempts,durable.lastError]).toEqual(['SYNCED_FIRESTORE',2,1,undefined]);
  expect(durable.rawNote).toBe(note);
  expect(durable.photoIds).toEqual(original.photoIds);
  expect(await page.evaluate(id=>window.reconnectFixture.photoBytes(id),durable.photoIds[0]!)).toEqual([...bytes]);
}), 90_000);

test('keyboard ZIP cancellation restores focus across a queued reconnect unless the user moves it', () => scenario(async page => {
  const bundle = page.getByTestId('evidence-bundle');
  const cancel = page.getByRole('button', { name: 'Cancel export', exact: true });
  const query = page.locator('#register-query');

  // The first controlled refusal leaves pending evidence for the second reconnect.
  for (const [index, moveFocus] of [false, true].entries()) {
    const request = index + 1;
    await connection(page, false);
    const held = await page.evaluateHandle(() => {
      const original = Blob.prototype.arrayBuffer;
      let release!: () => void;
      const gate = new Promise<void>(resolve => { release = resolve; });
      const fixture = {
        hit: false,
        restore() {
          if (Blob.prototype.arrayBuffer === read) Blob.prototype.arrayBuffer = original;
          release();
        }
      };
      async function read(this: Blob): Promise<ArrayBuffer> {
        // The evidence builder hashes ledger.json first among its generated documents.
        if (this.type.split(';')[0] === 'application/json' && !fixture.hit) {
          fixture.hit = true;
          await gate;
        }
        return original.call(this);
      }
      Blob.prototype.arrayBuffer = read;
      return fixture;
    });
    try {
      await bundle.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(fixture => fixture.hit, held);
      await page.waitForFunction(() => document.activeElement?.matches('[data-testid=cancel-evidence-export]'));
      await connection(page, true);
      expect(await page.evaluate(() => window.reconnectFixture.attempts.length)).toBe(index);

      await page.keyboard.press('Enter');
      await cancel.waitFor({ state: 'hidden' });
      await attempts(page, request);
      expect(await bundle.isDisabled()).toBe(true);
      if (moveFocus) {
        await query.focus();
        expect(await query.evaluate(input => input === document.activeElement)).toBe(true);
      }
      await settle(page, request, moveFocus);
      await idle(page);
      // Keep the canceled ledger read held until the reconnect has finished.
      const selector = moveFocus ? '#register-query' : '[data-testid=evidence-bundle]';
      await page.waitForFunction(selector => document.activeElement?.matches(selector), selector);
      expect(await bundle.isEnabled()).toBe(true);
    } finally {
      try { await held.evaluate(fixture => fixture.restore()); }
      finally { await held.dispose(); }
    }
  }
  expect(await page.evaluate(() => window.reconnectFixture.attempts.length)).toBe(2);
}), 90_000);
