import assert from 'node:assert/strict';

export async function correctOffline(page,mode,before,stored,snapshot) {
  const previous=before.record;
  const reason='Electrical lead verified isolation and lockout during the follow-up inspection.';
  const nextSeverity=previous.severity==='critical'?'high':'critical';
  await page.locator('#selected-detail [data-correct]').click();
  const dialog=page.getByRole('dialog',{name:'Correct triage'});
  const severity=dialog.getByLabel('Severity');
  const trade=dialog.getByLabel('Trade');
  const note=dialog.getByLabel('Reason for correction');
  const save=dialog.getByRole('button',{name:'Save correction'});
  await dialog.waitFor();
  assert.equal(await severity.inputValue(),previous.severity);
  assert.equal(await trade.inputValue(),previous.trade);
  await note.fill(reason);
  assert.ok(await save.isDisabled(),'An unchanged classification is invalid');
  await severity.selectOption(nextSeverity);
  await note.fill('   ');
  assert.ok(await save.isDisabled(),'A correction requires a reason');
  await note.fill(reason);
  assert.ok(await save.isEnabled());
  for(const control of [severity,trade,note,save]) {
    const box=await control.boundingBox();
    assert.ok(box && box.width>=44 && box.height>=44);
  }
  await snapshot(page,mode+'-triage-correction');
  await page.evaluate(id=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,...args) {
      const request=Reflect.apply(put,this,[value,...args]);
      if(this.name==='records' && value.id===id && value.triageReview?.changes.length) {
        IDBObjectStore.prototype.put=put;
        const tx=this.transaction;
        request.addEventListener('success',()=>{
          window.__fpAbortedCorrection=structuredClone(value.triageReview.changes.at(-1));
          tx.abort();
        },{once:true});
      }
      return request;
    };
  },previous.id);
  await save.click();
  await dialog.locator('[role=alert]').filter({hasText:/\S/}).waitFor();
  assert.ok(await note.evaluate(node=>node===document.activeElement),'Failure restores keyboard focus to the retained correction reason');
  const attempted=await page.evaluate(()=>window.__fpAbortedCorrection);
  assert.equal(attempted.expectedRevision,previous.revision);
  assert.equal(await severity.inputValue(),nextSeverity);
  assert.equal(await trade.inputValue(),previous.trade);
  assert.equal(await note.inputValue(),reason);
  assert.deepEqual(await stored(page,previous.rawNote),before,'Aborted correction must preserve original record and photo');
  await page.evaluate(()=>{
    const post=BroadcastChannel.prototype.postMessage;
    window.__fpCorrectionNotifyFailures=0;
    BroadcastChannel.prototype.postMessage=function(message) {
      if(this.name==='fieldpulse-records' && message?.kind==='changed') {
        BroadcastChannel.prototype.postMessage=post;
        window.__fpCorrectionNotifyFailures++;
        throw new DOMException('Injected post-commit notification failure.','InvalidStateError');
      }
      return Reflect.apply(post,this,[message]);
    };
  });
  await save.click();
  await dialog.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.__fpCorrectionNotifyFailures),1);
  assert.match(await page.locator('#notice').innerText(),/correction saved locally/i);
  const after=await stored(page,previous.rawNote);
  assert.equal(after.digest,before.digest);
  const corrected=after.record;
  const audit=corrected.triageReview;
  assert.equal(audit.changes.length,1);
  const [change]=audit.changes;
  assert.equal(change.correctionId,attempted.correctionId,'Unchanged failed draft reuses its correction UUID');
  assert.equal(change.expectedRevision,previous.revision);
  assert.equal(change.reason,reason);
  assert.ok(Number.isFinite(Date.parse(change.appliedAt)));
  for(const field of ['severity','trade','codeCategory','safetyAction']) {
    assert.equal(audit.original[field],previous[field]);
    assert.equal(corrected[field],change[field]);
  }
  assert.equal(corrected.severity,nextSeverity);
  assert.equal(corrected.trade,previous.trade);
  assert.equal(corrected.revision,previous.revision+1);
  assert.equal(corrected.reviewed,true);
  assert.equal(corrected.syncState,'QUEUED_CLOUD');
  for(const field of ['id','number','title','rawNote','position','measurement','photoIds','reasoning','confidence','source','modelLabel','latencyMs','createdAt'])
    assert.deepEqual(corrected[field],previous[field],field+' must survive correction');
  const detail=page.locator('#selected-detail');
  assert.ok((await detail.innerText()).includes('Human-corrected triage'));
  await detail.getByText('Original suggestion',{exact:true}).click();
  assert.ok((await detail.innerText()).includes(previous.reasoning));
  await detail.getByText('Correction history (1)',{exact:true}).click();
  assert.ok((await detail.innerText()).includes(reason));
  return corrected;
}
