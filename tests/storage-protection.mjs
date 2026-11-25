import assert from 'node:assert/strict';
import { readRegister } from './plan-measurement.mjs';

// Drive only the production 15-second request deadline. Browser reads and
// automation retain their normal clocks. The host request settles separately.
async function inspectLateGrant(page, dialog, check, request) {
  const feedback = dialog.locator('[data-storage="feedback"]');
  await page.evaluate(() => {
    const f = window.__fpStorageFixture;
    f.lateRequests = 0;
    const realTimeout = window.setTimeout;
    f.restoreClock = () => { window.setTimeout = realTimeout; };
    f.manager.persist = () => {
      f.lateRequests++;
      window.setTimeout = function(callback, delay, ...args) {
        const timer = realTimeout.call(window, callback, delay, ...args);
        if (delay === 15000) {
          f.restoreClock();
          f.advanceRequestDeadline = () => {
            clearTimeout(timer);
            callback(...args);
          };
        }
        return timer;
      };
      return new Promise(resolve => { f.resolveLateGrant = resolve; });
    };
    f.manager.persisted = () => {
      f.hiddenAtFollowUp = document.querySelector('[data-storage="request"]').hidden;
      return new Promise(resolve => { f.releaseFollowUp = resolve; });
    };
  });
  await request.click();
  await page.evaluate(() => window.__fpStorageFixture.advanceRequestDeadline());
  await page.waitForFunction(() => typeof window.__fpStorageFixture.releaseFollowUp === 'function');
  assert.ok(await page.evaluate(() => window.__fpStorageFixture.hiddenAtFollowUp), 'Request is already unavailable when the passive probe starts');
  assert.equal(await request.count(), 0, 'A timed-out host request stays unavailable during the follow-up read');
  assert.ok(await page.getByTestId('new-defect').isEnabled());
  await page.evaluate(() => window.__fpStorageFixture.releaseFollowUp(false));
  await feedback.filter({hasText:'unconfirmed'}).waitFor();
  assert.equal(await request.count(), 0, 'The unsettled browser permission request cannot be started again');
  await page.evaluate(() => {
    const f = window.__fpStorageFixture;
    f.manager.persisted = async () => true;
    f.resolveLateGrant(true);
  });
  await check.click();
  await dialog.locator('[data-storage="protection"]').filter({hasText:/^Persistent$/}).waitFor();
  assert.equal(await feedback.textContent(), '', 'A confirmed status clears the earlier unconfirmed message');
  assert.equal(await request.count(), 0);
  assert.ok(await page.getByTestId('new-defect').isEnabled());
  const calls = await page.evaluate(() => window.__fpStorageFixture.lateRequests);
  assert.equal(calls, 1);
  return {hostRequests:calls, deadlineMilliseconds:15000, captureEnabled:true, confirmedOnManualCheck:true, staleFeedbackCleared:true};
}

// Replace this page's origin-storage methods only. The real browser permission
// prompt is never invoked; IndexedDB, the controller and the dialog remain real.
export async function inspectStorageProtection(page, mode, snapshot) {
  const records = await readRegister(page);
  const trigger = page.getByRole('button', {name:'Storage', exact:true});
  const capture = page.getByTestId('new-defect');
  const dialog = page.getByRole('dialog', {name:'Storage protection'});
  const check = dialog.getByRole('button', {name:'Check status'});
  const request = dialog.getByRole('button', {name:'Request persistent storage'});
  const field = key => dialog.locator('[data-storage="'+key+'"]');
  await page.evaluate(() => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'storage');
    const f = window.__fpStorageFixture = {
      reads: 0, requests: 0,
      restore() {
        f.restoreClock?.();
        if (original) Object.defineProperty(navigator, 'storage', original);
        else delete navigator.storage;
        delete window.__fpStorageFixture;
      }
    };
    f.manager = {
      estimate: async () => ({usage:4*1024*1024, quota:64*1024*1024}),
      persisted: async () => { f.reads++; return false; },
      persist: () => { f.requests++; return new Promise(resolve => { f.grant = resolve; }); },
    };
    Object.defineProperty(navigator, 'storage', {configurable:true, value:f.manager});
  });
  try {
    const [brand, storage, zone] = await Promise.all([page.locator('.identity'), trigger, page.getByTestId('dead-zone')].map(node => node.boundingBox()));
    assert.ok(storage.width >= 44 && storage.height >= 44);
    assert.ok(brand.x + brand.width <= storage.x && storage.x + storage.width <= zone.x && zone.x + zone.width <= page.viewportSize().width);
    await trigger.click();
    await check.click();
    await page.waitForFunction(() => window.__fpStorageFixture.reads > 0 && !document.querySelector('[data-storage="check"]').disabled);
    assert.equal(await field('register').innerText(), 'Ready');
    assert.equal(await field('protection').innerText(), 'Best effort');
    assert.equal(await field('usage').innerText(), '4 MiB');
    assert.equal(await field('capacity').innerText(), '64 MiB');
    assert.equal(await page.evaluate(() => window.__fpStorageFixture.requests), 0);
    for (const control of [check, request, dialog.getByRole('button',{name:'Close storage'})]) {
      const box = await control.boundingBox();
      assert.ok(box && box.width >= 44 && box.height >= 44 && box.x >= 0 && box.x + box.width <= page.viewportSize().width);
    }
    await snapshot(page, mode+'-storage-protection');
    await request.click();
    const race = await page.evaluate(async () => {
      const f = window.__fpStorageFixture;
      const before = f.reads;
      let held, observeNewRead, timeout;
      const postGrant = new Promise((resolve, reject) => {
        observeNewRead = resolve;
        timeout = setTimeout(() => reject(new Error('Missing post-grant storage read')), 5000);
      });
      f.manager.persisted = () => {
        f.reads++;
        if (!held) return new Promise(resolve => { held = resolve; });
        observeNewRead();
        return Promise.reject(new Error('Controlled unavailable post-grant probe'));
      };
      window.dispatchEvent(new Event('pageshow'));
      window.dispatchEvent(new Event('pageshow'));
      const duringRequest = f.reads - before;
      const captureEnabled = !document.querySelector('[data-testid="new-defect"]').disabled;
      f.grant(true);
      // Settle the newest read and release the old result within the same
      // browser task, independent of automation request or host latency.
      try { await postGrant; } finally { clearTimeout(timeout); }
      held(false);
      return {duringRequest, captureEnabled, requests:f.requests, totalReads:f.reads-before};
    });
    assert.deepEqual(race, {duringRequest:1, captureEnabled:true, requests:1, totalReads:2});
    await page.waitForFunction(() => !document.querySelector('[data-storage="check"]').disabled &&
      document.querySelector('[data-storage="protection"]').textContent === 'Persistent');
    assert.equal(await request.count(), 0);
    await page.evaluate(() => {
      const f = window.__fpStorageFixture;
      f.manager.persisted = async () => false;
      f.manager.estimate = async () => ({usage:0});
    });
    await check.click();
    await field('protection').filter({hasText:/^Best effort$/}).waitFor();
    assert.equal(await field('usage').innerText(), '0 B');
    assert.equal(await field('capacity').innerText(), 'Unavailable');
    const lateGrant = await inspectLateGrant(page, dialog, check, request);
    await page.evaluate(() => {
      const manager = window.__fpStorageFixture.manager;
      delete manager.persisted;
      delete manager.persist;
      delete manager.estimate;
    });
    await check.click();
    await field('protection').filter({hasText:/^Persistence API unavailable$/}).waitFor();
    assert.equal(await field('usage').innerText(), 'Unavailable');
    assert.equal(await field('capacity').innerText(), 'Unavailable');
    assert.equal(await field('register').innerText(), 'Ready');
    assert.equal(await request.count(), 0);
    assert.equal(await page.evaluate(() => window.__fpStorageFixture.requests), 1);
    await dialog.press('Escape');
    await dialog.waitFor({state:'hidden'});
    assert.ok(await trigger.evaluate(button => button === document.activeElement));
    assert.ok(await capture.isEnabled());
    assert.deepEqual(await readRegister(page), records);
    return {controlledStorageAPI:true, realPermissionRequested:false, explicitRequests:1 + lateGrant.hostRequests, grantedRaceRequests:1, lateGrant,
      coalescedPassiveReads:1, confirmedGrantPreserved:true, newerBestEffortObserved:true,
      missingEstimatesUnavailable:true, zeroUsagePreserved:true, registerUnchanged:true, captureEnabled:true};
  } finally {
    await page.evaluate(() => {
      window.__fpStorageFixture.restore();
      window.dispatchEvent(new Event('pageshow'));
    });
  }
}
