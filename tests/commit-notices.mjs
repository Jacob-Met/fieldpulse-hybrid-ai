import { bounded, setOffline } from './browser-stage.mjs';
import assert from 'node:assert/strict';
import { downloadEvidenceFiles } from './evidence-zip.mjs';

// Drop the actual peer notification by throwing at the browser API boundary.
export async function failChangeNoticeOnce(page) {
  await page.evaluate(()=>{
    const post=BroadcastChannel.prototype.postMessage;
    window.__fpNotifyFaults=0;
    BroadcastChannel.prototype.postMessage=function(message) {
      if(this.name==='fieldpulse-records' && message?.kind==='changed') {
        BroadcastChannel.prototype.postMessage=post;
        window.__fpNotifyFaults++;
        throw new DOMException('Test peer channel closed after commit.','InvalidStateError');
      }
      return Reflect.apply(post,this,[message]);
    };
  });
}

// Arm read faults at real transaction completion. The earlier snapshot read
// remains untouched, and the test can distinguish each fault by transaction.
export async function faultReportDisplayReads(page,freshRecordId) {
  await page.evaluate(id=>{
    const fixture=window.__fpSavedDemoReport={report:null,queueReadFailures:0,readFailures:0};
    function faultNextRegisterRead(counter) {
      const read=IDBIndex.prototype.getAll;
      IDBIndex.prototype.getAll=function(...args) {
        if(this.name==='number' && this.objectStore.name==='records') {
          IDBIndex.prototype.getAll=read;
          fixture[counter]++;
          throw new DOMException('Test register display read unavailable.','UnknownError');
        }
        return Reflect.apply(read,this,args);
      };
    }
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,...args) {
      const request=Reflect.apply(put,this,[value,...args]);
      const queued=this.name==='records' && value.id===id && value.syncState==='QUEUED_CLOUD';
      const report=this.name==='reports' && value.source==='local-demo';
      if(queued || report) {
        const transaction=this.transaction;
        const complete=transaction.oncomplete;
        transaction.oncomplete=function(event) {
          if(report) fixture.report=structuredClone(value);
          faultNextRegisterRead(report?'readFailures':'queueReadFailures');
          return complete.call(this,event);
        };
        if(report) IDBObjectStore.prototype.put=put;
      }
      return request;
    };
  },freshRecordId);
}

// Hold delivery of one real queue-transaction completion to its caller while
// the other tab reviews that same revision through the normal production UI.
export async function verifyOlderFailure(page,{fresh,unchanged,ready,stored,mode,snapshot,downloadText}) {
  const context=page.context();
  await setOffline(context,false);
  await page.waitForFunction(()=>navigator.onLine);
  await page.evaluate(id=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,...args) {
      const request=Reflect.apply(put,this,[value,...args]);
      if(this.name==='records' && value.id===id && value.syncState==='QUEUED_CLOUD') {
        IDBObjectStore.prototype.put=put;
        const tx=this.transaction;
        const complete=tx.oncomplete;
        tx.oncomplete=function(event) {
          window.__fpResumeQueue=()=>complete.call(this,event);
        };
      }
      return request;
    };
  },fresh.id);
  await page.getByTestId('escalate').click();
  await page.waitForFunction(()=>typeof window.__fpResumeQueue==='function');
  const peer=await bounded('open escalation peer',()=>context.newPage());
  let reviewed;
  try {
    await peer.goto(page.url());await ready(peer);
    await peer.locator('[data-defect-id="'+fresh.id+'"]').click();
    await failChangeNoticeOnce(peer);
    await peer.getByRole('button',{name:'Mark reviewed'}).click();
    await peer.getByRole('button',{name:'Reviewed',exact:true}).waitFor();
    assert.equal(await peer.evaluate(()=>window.__fpNotifyFaults),1);
    assert.match(await peer.locator('#notice').innerText(),/review recorded locally/i);
    reviewed=(await stored(peer,fresh.rawNote)).record;
    assert.equal(reviewed.revision,fresh.revision+1);
    assert.equal(reviewed.reviewed,true);
    assert.equal(reviewed.syncState,'QUEUED_CLOUD');
    assert.equal(reviewed.attempts,fresh.attempts);
  } finally {await bounded('close escalation peer',()=>peer.close());}

  // A demo report needs a new UUID. Fail exactly that attempt after the
  // evidence snapshot was selected and the other tab committed its review.
  const reason='Test local report generation failed for <sample> & retry.';
  await page.evaluate(reason=>{
    const uuid=crypto.randomUUID;
    crypto.randomUUID=function() {
      crypto.randomUUID=uuid;
      throw new Error(reason);
    };
    window.__fpResumeQueue();
    delete window.__fpResumeQueue;
  },reason);
  await page.locator('#notice').filter({hasText:reason}).waitFor();
  const current=(await stored(page,fresh.rawNote)).record;
  assert.deepEqual(current,reviewed,'A previous generation failure cannot change the newly reviewed evidence');
  const same=(await stored(page,unchanged.rawNote)).record;
  assert.equal(same.revision,unchanged.revision);
  assert.equal(same.attempts,unchanged.attempts+1);
  assert.equal(same.lastError,reason);
  const panel=page.locator('#selected-detail');
  await page.locator('[data-defect-id="'+current.id+'"]').click();
  assert.equal(await panel.getByTestId('escalation-failures').innerText(),String(current.attempts));
  assert.equal(await panel.getByTestId('escalation-error').count(),0);
  await page.locator('[data-defect-id="'+same.id+'"]').click();
  assert.equal(await panel.getByTestId('sync-status').innerText(),'Queued for cloud');
  assert.equal(await panel.getByTestId('escalation-failures').innerText(),String(same.attempts));
  assert.equal(await panel.getByTestId('escalation-error').innerText(),reason);
  assert.equal(await panel.getByTestId('escalation-error').locator('*').count(),0);
  await panel.evaluate(el=>el.scrollIntoView({block:'start'}));
  await snapshot(page,mode+'-escalation-history');

  const standalone=await downloadText(page,'html');
  const archive=await downloadEvidenceFiles(page);
  for(const html of [standalone,archive.get('report.html').toString('utf8')]) {
    const rows=await page.evaluate(markup=>[...new DOMParser().parseFromString(markup,'text/html').querySelectorAll('article')].map(article=>
      Object.fromEntries([...article.querySelectorAll('dt')].map(term=>[term.textContent,term.nextElementSibling?.textContent]))
    ),html);
    const matching=id=>rows.find(row=>row['Record ID']===id);
    for(const record of [current,same]) {
      const printed=matching(record.id);
      assert.equal(printed['Recorded escalation failures'],String(record.attempts));
      assert.equal(printed['Last recorded escalation error'],record.lastError);
      assert.equal(printed.Synchronization,record.syncState);
    }
  }
  assert.deepEqual((await stored(page,unchanged.rawNote)).record,same);
  assert.deepEqual((await stored(page,fresh.rawNote)).record,current);
  const escalationHistory={fixture:'Test-only local-demo report generation failure',liveCloudVerified:false,
    recordId:same.id,recordedFailures:same.attempts,lastRecordedError:same.lastError,unchangedRecordRevision:same.revision,
    comparisonFormats:['screen','html','zip']};
  return {escalationHistory,revisionSubmitted:fresh.revision,revisionPreserved:current.revision,unchangedRevisionFailureRecorded:true,reviewNotificationFailures:1};
}
