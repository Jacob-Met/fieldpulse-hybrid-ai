import assert from 'node:assert/strict';

export async function inspectPhotoCallout(page,mode,initial,{ready,stored,snapshot}) {
  const record=initial.record;
  const modal=page.locator('dialog.photo-view[open]');
  const frame=modal.locator('.photo-frame');
  const image=frame.locator('img');
  const note=modal.getByLabel('Inspector note');
  const save=modal.getByRole('button',{name:'Save callout'});
  const label='Inspect the edge of the marked area on this original field photo.';
  async function openPhoto() {
    await page.locator('[data-defect-id="'+record.id+'"]').click();
    await page.waitForFunction(()=>document.querySelector('.photo-grid img')?.naturalWidth===12);
    await page.locator('.photo-grid img').click();
    await page.waitForFunction(()=>document.querySelector('.photo-view .photo-frame')?.getAttribute('role')==='button');
  }
  async function tapPoint() {
    const box=await image.boundingBox();
    assert.ok(box && box.width>=44 && box.height>=44);
    const x=box.x+box.width*.62,y=box.y+box.height*.32;
    if(mode==='mobile') await page.touchscreen.tap(x,y);else await page.mouse.click(x,y);
    await note.fill(label);
  }
  await openPhoto();
  const url=await image.getAttribute('src');
  await frame.focus();await frame.press('ArrowRight');await frame.press('ArrowDown');await frame.press('Enter');
  assert.ok(await note.evaluate(node=>node===document.activeElement));
  assert.match(await modal.locator('[data-draft-position]').innerText(),/X 0.510 \/ Y 0.510/);
  assert.ok(await save.isDisabled());
  await modal.getByRole('button',{name:'Cancel callout'}).click();
  assert.equal(await modal.locator('.photo-pin').count(),0);
  await tapPoint();
  const preview=await modal.locator('[data-draft-position]').innerText();
  await page.evaluate(()=>{window.__fpPhotoHost=document.querySelector('[data-evidence]');});
  const peer=await page.context().newPage();
  try {
    await peer.goto(page.url());await ready(peer);
    await peer.locator('[data-defect-id="'+record.id+'"]').click();
    await peer.getByRole('button',{name:'Mark reviewed'}).click();
    await peer.getByRole('button',{name:'Reviewed',exact:true}).waitFor();
  } finally {await peer.close();}
  await page.waitForFunction(()=>document.querySelector('[data-evidence]')!==window.__fpPhotoHost && document.querySelector('[data-review]')?.disabled);
  assert.equal(await image.getAttribute('src'),url);
  assert.equal(await note.inputValue(),label);
  assert.equal(await modal.locator('[data-draft-position]').innerText(),preview);
  await save.click();
  await modal.getByRole('alert').filter({hasText:/changed|revision/i}).waitFor();
  assert.ok(await note.evaluate(node=>node===document.activeElement));
  assert.equal(await note.inputValue(),label);
  await modal.getByRole('button',{name:'Close'}).click();
  const before=await stored(page,record.rawNote);
  assert.equal(before.record.revision,record.revision+1);
  assert.equal(before.digest,initial.digest);
  await openPhoto();await tapPoint();
  await page.evaluate(id=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,...args) {
      const req=Reflect.apply(put,this,[value,...args]);
      if(this.name==='records' && value.id===id && value.photoCallouts?.length) {
        IDBObjectStore.prototype.put=put;
        const tx=this.transaction;
        req.addEventListener('success',()=>{window.__fpAbortedCallout=value.photoCallouts.at(-1);tx.abort();},{once:true});
      }
      return req;
    };
  },record.id);
  await save.click();
  await modal.getByRole('alert').filter({hasText:/\S/}).waitFor();
  const attempted=await page.evaluate(()=>window.__fpAbortedCallout);
  assert.ok(attempted?.calloutId);
  assert.equal(attempted.expectedRevision,before.record.revision);
  assert.equal(await note.inputValue(),label);
  assert.ok(await note.evaluate(node=>node===document.activeElement));
  assert.deepEqual(await stored(page,record.rawNote),before);
  await save.click();
  await modal.locator('.photo-notes li').filter({hasText:label}).waitFor();
  await modal.locator('.photo-draft').waitFor({state:'hidden'});
  assert.equal(await image.getAttribute('src'),url);
  assert.equal(await modal.locator('.photo-pin').count(),1);
  const after=await stored(page,record.rawNote);
  const [point]=after.record.photoCallouts;
  assert.equal(after.record.photoCallouts.length,1);
  assert.equal(point.calloutId,attempted.calloutId);
  assert.equal(point.expectedRevision,before.record.revision);
  assert.deepEqual(point.position,attempted.position);
  assert.ok(Math.abs(point.position.x-.62)<.015 && Math.abs(point.position.y-.32)<.015);
  assert.equal(point.photoId,record.photoIds[0]);assert.equal(point.text,label);
  assert.equal(after.record.revision,before.record.revision+1);assert.equal(after.digest,initial.digest);
  for(const key of ['rawNote','measurement','photoIds','position','severity','trade','reviewed','source','modelLabel','latencyMs'])
    assert.deepEqual(after.record[key],before.record[key]);
  await snapshot(page,mode+'-photo-callout');
  await modal.getByRole('button',{name:'Close'}).click();
  await page.reload();await ready(page);await openPhoto();
  assert.equal(await modal.locator('.photo-pin').innerText(),'1');
  assert.ok((await modal.locator('.photo-notes').innerText()).includes(label));
  assert.deepEqual(await stored(page,record.rawNote),after);
  await modal.getByRole('button',{name:'Close'}).click();
  return {callouts:1,position:point.position,stableRetryId:true,staleDraftRetained:true,originalPhotoSha256:after.digest,reloaded:true};
}
