import assert from 'node:assert/strict';
import { inspectCsvTextIdentity } from './csv-text-identity.mjs';
import { downloadEvidenceFiles } from './evidence-zip.mjs';

// This isolated browser fixture temporarily withholds one recorded observation.
// The report stays unmodified, and we restore the exact queued record afterward.
async function changeFixture(page,id,restore=null) {
  return page.evaluate(async({id,restore})=>{
    const open=indexedDB.open('fieldpulse-field-log');
    const db=await new Promise((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);});
    try {
      return await new Promise((resolve,reject)=>{
        const tx=db.transaction('records','readwrite');
        const store=tx.objectStore('records');
        let row;
        tx.oncomplete=()=>resolve(row);
        tx.onabort=()=>reject(tx.error??new Error('Coverage fixture could not read the observation to withhold.'));
        if(restore) {
          // add rejects if a concurrent writer has inserted a row. Never overwrite it.
          store.add(restore).onsuccess=()=>{
            const check=store.get(id);
            check.onsuccess=()=>{row=check.result;};
          };
        } else {
          const get=store.get(id);
          get.onsuccess=()=>{
            row=get.result;
            if(!row) {tx.abort();return;}
            store.delete(id);
          };
        }
      });
    } finally {db.close();}
  },{id,restore});
}
async function notifyRegister(page) {
  await page.evaluate(()=>{
    const peer=new BroadcastChannel('fieldpulse-records');
    try {peer.postMessage({kind:'changed'});} finally {peer.close();}
  });
}

async function printedChanges(page,html) {
  return page.evaluate(source=>[...new DOMParser().parseFromString(source,'text/html').querySelectorAll('tr[data-report-relation]')].map(row=>{
    const revision=cell=>cell.textContent==='—'?null:Number(cell.textContent);
    return {id:row.dataset.recordId,kind:row.dataset.reportRelation,reportedRevision:revision(row.cells[2]),currentRevision:revision(row.cells[3])};
  }),html);
}

export async function inspectCoverage(page,mode,{report,ledgerOnly,revised,absentId,ready,snapshot,downloadText}) {
  const panel=page.locator('.coverage-comparison');
  const row=id=>panel.locator('[data-record-id="'+id+'"]');
  const expected=[
    {id:ledgerOnly.id,kind:'ledger-only',reportedRevision:null,currentRevision:ledgerOnly.revision},
    {id:revised.id,kind:'revised',reportedRevision:report.evidenceRevisions[revised.id],currentRevision:revised.revision},
    {id:absentId,kind:'report-only',reportedRevision:report.evidenceRevisions[absentId],currentRevision:null}
  ].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  const labels={'ledger-only':'Only in current ledger',revised:'Revision differs','report-only':'Only in saved report'};
  await panel.locator('summary').click();
  await row(ledgerOnly.id).waitFor();
  let csvTextIdentity;
  const withheld=await changeFixture(page,absentId);
  try {
    await notifyRegister(page);
    await row(absentId).waitFor();
    assert.ok(await panel.evaluate(el=>el.open),'A same-report refresh preserves expansion');
    await page.reload();await ready(page);
    await panel.locator('summary').click();
    assert.equal(await panel.locator('li').count(),3);
    for(const change of expected) {
      const item=row(change.id);
      assert.equal(await item.getAttribute('data-report-relation'),change.kind);
      assert.equal(await item.locator('.coverage-kind').innerText(),labels[change.kind]);
      assert.equal(await item.locator('code').innerText(),change.id);
      assert.deepEqual(await item.locator('dd').allTextContents(),[change.reportedRevision,change.currentRevision].map(value=>String(value??'—')));
      if(change.kind==='report-only') {
        assert.equal(await item.getByRole('button').count(),0);
        assert.equal(await page.locator('#report-body [data-source-id="'+change.id+'"]').count(),0);
        const selection=await page.locator('#selected-detail').innerText();
        const view=await page.locator('#blueprint > svg').getAttribute('viewBox');
        await item.locator('code').click();
        assert.equal(await page.locator('#selected-detail').innerText(),selection);
        assert.equal(await page.locator('#blueprint > svg').getAttribute('viewBox'),view);
        assert.ok(!(await item.innerText()).includes(withheld.title));
      } else {
        const current=change.kind==='ledger-only'?ledgerOnly:revised;
        const button=item.getByRole('button');
        const target=await button.boundingBox();assert.ok(target && target.height>=44 && target.width>=44);
        assert.equal(await button.locator('b').innerText(),'FP-'+String(current.number).padStart(3,'0'));
        assert.ok((await button.innerText()).includes(current.title));
        await button.click();
        assert.equal(await page.locator('#selected-detail h3').innerText(),current.title);
      }
    }
    await panel.evaluate(el=>window.scrollBy(0,el.getBoundingClientRect().top-70));
    await snapshot(page,mode+'-report-comparison');
    const ledger=JSON.parse(await downloadText(page,'json'));
    const coverage={status:'stale',added:1,changed:1,removed:1,changes:expected};
    assert.deepEqual(ledger.reportCoverage,coverage);
    assert.deepEqual(ledger.report,report);
    assert.ok(!ledger.records.some(record=>record.id===absentId));
    const {csv,proof}=await inspectCsvTextIdentity(page,ledger,downloadText);
    csvTextIdentity=proof;
    assert.equal(csv.length,ledger.records.length+1);
    for(const change of expected) {
      const entry=csv.find(entry=>entry.id===change.id);
      assert.equal(entry.rowKind,change.kind==='report-only'?'report-coverage-only':'observation');
      assert.equal(entry.reportRelation,change.kind);
      assert.equal(entry.reportedRecordRevision,String(change.reportedRevision??''));
      assert.equal(entry.recordRevision,String(change.currentRevision??''));
      if(change.kind==='report-only') {
        for(const key of ['title','number','rawNote','createdAt','measurement','severity','photoIds','syncState']) assert.equal(entry[key],'');
      }
    }
    assert.deepEqual(await printedChanges(page,await downloadText(page,'html')),expected);
    const files=await downloadEvidenceFiles(page);
    const zipLedger=JSON.parse(files.get('ledger.json').toString('utf8'));
    assert.deepEqual(zipLedger.reportCoverage,coverage);
    assert.deepEqual(zipLedger.report,report);
    assert.deepEqual(await printedChanges(page,files.get('report.html').toString('utf8')),expected);
  } finally {
    const restored=await changeFixture(page,absentId,withheld);
    assert.deepEqual(restored,withheld,'Restore the exact record captured by the withholding transaction');
    await notifyRegister(page);
  }
  await page.locator('[data-freshness="stale"]').filter({hasText:'Only in saved report 0'}).waitFor();
  assert.ok(await panel.evaluate(el=>el.open));
  return {fixture:'Temporarily absent queued observation in isolated test storage',restoredId:absentId,offlineReload:true,
    csvTextIdentity,differences:expected,comparisonFormats:['screen','json','csv','html','zip'],reportPreserved:true};
}
