import assert from 'node:assert/strict';

async function ledgerKeys(page) {
  return await page.evaluate(async () => {
    const result = request => new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const db = await result(indexedDB.open('fieldpulse-field-log'));
    try {
      const tx = db.transaction(['records','photos','metadata']);
      const [records,photos,counter] = await Promise.all([
        result(tx.objectStore('records').getAllKeys()),
        result(tx.objectStore('photos').getAllKeys()),
        result(tx.objectStore('metadata').get('last-record-number'))
      ]);
      return {records,photos,counter};
    } finally { db.close(); }
  });
}

export async function abortCaptureOnce(page, rawNote, photoHash) {
  const before = await ledgerKeys(page);
  const position = await page.locator('#capture-position').textContent();
  const measurement = await page.locator('#reading').inputValue();
  await page.evaluate(note => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function(value, ...args) {
      const write = Reflect.apply(add, this, [value,...args]);
      if (this.name === 'records' && value?.rawNote === note) {
        IDBObjectStore.prototype.add = add;
        const tx = this.transaction;
        write.addEventListener('success', () => {
          // The record request succeeded. Abort before the transaction can commit.
          window.__fpAbortedCapture = {id:value.id, number:value.number, photos:value.photoIds};
          tx.abort();
        }, {once:true});
      }
      return write;
    };
  }, rawNote);
  await page.getByTestId('save-defect').click();
  await page.waitForFunction(() => window.__fpAbortedCapture &&
    document.querySelector('#capture-dialog')?.open &&
    !document.querySelector('[data-testid="save-defect"]')?.disabled);
  assert.match(await page.locator('#capture-notice').innerText(), /not saved|save failed|could not save/i);
  assert.equal(await page.getByTestId('capture-note').inputValue(),rawNote);
  assert.equal(await page.locator('#reading').inputValue(),measurement);
  assert.equal(await page.locator('#capture-position').textContent(),position);
  const file = await page.locator('#photos').evaluate(async input => {
    if(input.files.length !== 1) return null;
    const original = input.files[0];
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256',await original.arrayBuffer()));
    return {name:original.name, digest:Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')};
  });
  assert.deepEqual(file,{name:'field-observation.png',digest:photoHash});
  assert.deepEqual(await ledgerKeys(page),before);
  return {before, attempt:await page.evaluate(()=>window.__fpAbortedCapture)};
}

export async function confirmCaptureRetry(page, rollback, record) {
  const {attempt,before} = rollback;
  assert.equal(record.id,attempt.id,'Retry must retain the draft capture ID');
  assert.equal(record.number,attempt.number);
  assert.deepEqual(record.photoIds,attempt.photos);
  const after=await ledgerKeys(page);
  assert.deepEqual(after.records,[...before.records,record.id].sort());
  assert.deepEqual(after.photos,[...before.photos,...record.photoIds].sort());
  assert.equal(after.counter,before.counter+1);
  const provenance=page.getByTestId('capture-provenance');
  assert.equal(await provenance.getAttribute('data-source'),record.source);
  assert.equal(await provenance.innerText(),record.modelLabel+' · '+record.latencyMs+' ms');
  assert.equal(await page.getByTestId('capture-api-cost').innerText(),'$0.00 API');
}
