import assert from 'node:assert/strict';
import { bounded } from './browser-stage.mjs';

export async function inspectExportCancellation(page, { photoSize, snapshot, mode, ledger, downloadText, retry }) {
  const bundle = page.getByTestId('evidence-bundle');
  const cancel = page.getByRole('button', {name:'Cancel export',exact:true});
  const feedback = page.getByTestId('evidence-progress');
  const capture = page.getByTestId('new-defect');
  const notice = page.locator('#notice');
  async function checkFormats(unavailable) {
    const states = await page.locator('.export-controls button[data-export]').evaluateAll(buttons =>
      buttons.map(button => ({format:button.dataset.export, ariaDisabled:button.getAttribute('aria-disabled'), disabled:button.disabled})));
    assert.deepEqual(states.map(state => state.format), ['json','csv','html']);
    for (const state of states) {
      assert.equal(state.ariaDisabled, String(unavailable), state.format+' availability');
      assert.equal(state.disabled, false, state.format+' retains native keyboard focus');
    }
  }
  const zipDownloads = [];
  const track = download => {
    if (/\.zip$/i.test(download.suggestedFilename())) zipDownloads.push(download.suggestedFilename());
  };
  const assertLedger = actual => {
    assert.deepEqual(actual.records, ledger.records);
    assert.deepEqual(actual.report, ledger.report);
  };
  page.on('download', track);
  try {
    await bounded('hold one read of the original PNG', () => page.evaluate(size => {
      const original = Blob.prototype.arrayBuffer;
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      const fixture = { hits:0, settled:false, release, restore() {
        release();
        if (Blob.prototype.arrayBuffer === read) Blob.prototype.arrayBuffer = original;
      }};
      async function read() {
        if (this.type !== 'image/png' || this.size !== size || fixture.hits) return original.call(this);
        fixture.hits++;
        await gate;
        try { return await original.call(this); }
        finally { fixture.settled = true; }
      }
      window.__fpHeldExportPhoto = fixture;
      Blob.prototype.arrayBuffer = read;
    }, photoSize));
    assert.equal(await cancel.count(), 0);
    await bundle.focus();
    await bundle.press('Enter');
    await page.waitForFunction(() => window.__fpHeldExportPhoto.hits === 1);
    await cancel.waitFor();
    assert.ok(await cancel.isEnabled());
    assert.ok(await bundle.isDisabled() && await capture.isDisabled());
    await checkFormats(true);
    assert.match(await feedback.innerText(), /Preparing evidence ZIP/i);
    const box = await cancel.boundingBox();
    assert.ok(box && box.width >= 44 && box.height >= 44);
    assert.ok(await cancel.evaluate(button => document.activeElement === button));
    await cancel.scrollIntoViewIfNeeded();
    await snapshot(page, mode+'-export-cancel');

    await cancel.press('Enter');
    await cancel.waitFor({state:'hidden'});
    assert.ok(await capture.isEnabled() && await bundle.isEnabled(), 'Cancel releases controls while the photo read is still held');
    await checkFormats(false);
    assert.equal(await feedback.textContent(), '');
    assert.ok(await bundle.evaluate(button => document.activeElement === button));
    assert.match(await notice.innerText(), /cancel/i);
    const settled = await bounded('check original read remains pending', () => page.evaluate(() => window.__fpHeldExportPhoto.settled));
    assert.equal(settled, false);
    assert.equal(zipDownloads.length, 0);

    // A separate completed action supplies the newer notice that a stale ZIP task must preserve.
    assertLedger(JSON.parse(await downloadText(page, 'json')));
    await notice.filter({hasText:'JSON exported'}).waitFor();
    const newerNotice = await notice.innerText();
    const jsonButton = page.locator('[data-export="json"]');
    await jsonButton.focus();
    await bounded('release the cancelled photo read', () => page.evaluate(() => window.__fpHeldExportPhoto.release()));
    await page.waitForFunction(() => window.__fpHeldExportPhoto.settled);
    await bounded('let the cancelled read continuation finish', () => page.evaluate(() =>
      new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
    assert.equal(await notice.innerText(), newerNotice);
    assert.ok(await jsonButton.evaluate(button => document.activeElement === button), 'The old ZIP completion leaves subsequent focus alone');
    assert.ok(await bundle.isEnabled() && await capture.isEnabled());
    assert.equal(await cancel.count(), 0);
    assert.equal(zipDownloads.length, 0);
    const evidenceBundle = await retry();
    assert.equal(zipDownloads.length, 1, 'Only the explicit retry downloads a ZIP');
    assertLedger(JSON.parse(await downloadText(page, 'json')));
    return {evidenceBundle, evidenceExportCancellation:{heldOriginalPhotoBytes:photoSize,heldReads:1,
      cancelledZipDownloads:0,retryZipDownloads:zipDownloads.length,focusReturned:true,
      captureAndExportRestoredBeforeRelease:true,newerNoticePreserved:true,durableRecordsAndReportUnchanged:true}};
  } finally {
    page.off('download', track);
    await bounded('restore the original Blob reader', () => page.evaluate(() => {
      window.__fpHeldExportPhoto?.restore();
      delete window.__fpHeldExportPhoto;
    }));
  }
}
