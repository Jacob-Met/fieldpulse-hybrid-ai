import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chromium, type Browser } from 'playwright';
import { resolve } from 'node:path';

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
beforeAll(async () => {
  const main = resolve(import.meta.dir, '../main.ts');
  const build = await Bun.build({ entrypoints: [main], target: 'browser', define: { 'import.meta.env': JSON.stringify({
    FIREBASE_API_KEY: 'browser-fixture', FIREBASE_PROJECT_ID: 'fixture-project', FIREBASE_APP_ID: '1:123:web:abc', FIREBASE_APPCHECK_SITE_KEY: 'fixture'
  }) } });
  const assets = new Map(build.outputs.map(asset => ['/' + asset.path.split('/').at(-1), asset]));
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === '/') return new Response('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/main.css"><div id="app"></div><script type="module" src="/main.js"></script>', { headers: { 'Content-Type': 'text/html' } });
    const asset = assets.get(path);
    return asset ? new Response(asset, { headers: { 'Content-Type': asset.type } }) : new Response(null, { status: 404 });
  } });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || Bun.which('chromium') || Bun.which('google-chrome') || undefined });
});
afterAll(async () => { await browser?.close(); await server?.stop(true); });

for (const capability of ['available', 'downloadable', 'vanishes'] as const) {
  test(`configured Dead zone with ${capability} Prompt API keeps evidence local`, async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    try {
      const outgoing: string[] = [];
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin === server.url.origin) return route.continue();
        outgoing.push(url.hostname); return route.abort();
      });
      await context.addInitScript(state => {
        const probe = { created: 0 };
        Reflect.set(window, '__hybridProbe', probe);
        const model = {
          availability: async () => {
            if (state === 'vanishes') Reflect.deleteProperty(window, 'LanguageModel');
            return state === 'downloadable' ? state : 'available';
          },
          create: async () => {
            ++probe.created;
            return { prompt: async () => JSON.stringify({ title: 'Local assessment', severity: 'low', trade: 'electrical', reasoning: 'Observed at the panel.' }), destroy() {} };
          }
        };
        Object.defineProperty(window, 'LanguageModel', { value: model, configurable: true });
      }, capability);
      const page = await context.newPage();
      await page.goto(server.url.href);
      const button = page.getByTestId('escalate');
      const rect = await button.boundingBox();
      expect(rect && rect.y + rect.height).toBeLessThan(844);
      expect(await button.isDisabled()).toBe(true);
      await page.getByTestId('new-defect').click();
      await page.getByTestId('capture-note').fill('Arcing at exposed live conductors.');
      await page.getByTestId('save-defect').click();
      await page.locator('#capture-dialog').waitFor({ state: 'hidden' });
      const label = await page.locator('#hybrid-route-last').innerText();
      expect(label).toContain(capability === 'available' ? 'Firebase AI Logic · on-device' : 'Local rules');
      expect(Number(label.match(/([\d.]+) ms$/)?.[1])).toBeLessThan(200);
      expect(await page.evaluate(() => Reflect.get(window, '__hybridProbe').created)).toBe(capability === 'available' ? 1 : 0);
      expect(await page.locator('#selected-detail').innerText()).toContain('CRITICAL');
      expect(outgoing).toEqual([]);
      await page.getByTestId('dead-zone').click();
      expect(await button.isEnabled()).toBe(true);
      expect(await page.locator('#hybrid-route-state').innerText()).toContain('On-device first');
      expect(outgoing).toEqual([]); // Changing mode is not consent to a batch submission.
    } finally { await context.close(); }
  }, 20_000);
}
