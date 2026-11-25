import assert from 'node:assert/strict';
import { bounded } from './browser-stage.mjs';
import { readRegister } from './plan-measurement.mjs';
import { csvObjects } from './evidence-zip.mjs';

async function changeFixtureRows(page, rows, remove) {
  return bounded('CSV text fixture ' + (remove ? 'cleanup' : 'setup'), () => page.evaluate(async ({rows, remove}) => {
    const open = indexedDB.open('fieldpulse-field-log');
    const db = await new Promise((resolve,reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      await new Promise((resolve,reject) => {
        const tx = db.transaction('records', 'readwrite');
        const records = tx.objectStore('records');
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error ?? new Error('CSV fixture changed before restoration'));
        for (const row of rows) {
          if (!remove) {
            records.add(row);
            continue;
          }
          const get = records.get(row.id);
          get.onsuccess = () => {
            // Preserve a concurrent change, including a missing row. A failure
            // rolls back both deletes and remains visible in the test result.
            if (JSON.stringify(get.result) !== JSON.stringify(row)) tx.abort();
            else records.delete(row.id);
          };
        }
      });
    } finally { db.close(); }
  }, {rows, remove}));
}

export async function inspectCsvTextIdentity(page, ledger, downloadText) {
  const template = ledger.records.find(record => record.sample && !record.photoIds.length);
  assert.ok(template);
  const originals = await bounded('read original CSV fixture register', () => readRegister(page));
  const firstNumber = Math.max(...originals.map(record => record.number)) + 1;
  const raw = ['-2.4 A', "'-2.4 A"];
  const rows = raw.map((measurement, index) => ({
    ...template, id:crypto.randomUUID(), number:firstNumber+index, measurement,
  }));
  await changeFixtureRows(page, rows, false);
  try {
    const csv = csvObjects(await downloadText(page, 'csv'));
    const json = JSON.parse(await downloadText(page, 'json'));
    const encoded = rows.map(row => csv.find(entry => entry.id === row.id)?.measurement);
    assert.deepEqual(encoded, ["'-2.4 A", "''-2.4 A"]);
    assert.deepEqual(rows.map(row => json.records.find(entry => entry.id === row.id)?.measurement), raw);
    assert.deepEqual(json.report, ledger.report);
    assert.ok(csv.some(entry => entry.rowKind === 'report-coverage-only'));
    assert.ok(csv.every(entry => entry.csvTextEncoding === 'apostrophe-v1'));
    return {
      csv:csv.filter(entry => !rows.some(row => entry.id === row.id)),
      proof:{encoding:'apostrophe-v1', raw, encoded, rowKinds:['observation','report-coverage-only'], exactLedgerRestored:true},
    };
  } finally {
    await changeFixtureRows(page, rows, true);
    assert.deepEqual(await bounded('compare restored CSV fixture register', () => readRegister(page)), originals);
    const restored = JSON.parse(await downloadText(page, 'json'));
    assert.deepEqual(restored.records, ledger.records);
    assert.deepEqual(restored.report, ledger.report);
    assert.deepEqual(restored.reportCoverage, ledger.reportCoverage);
  }
}
