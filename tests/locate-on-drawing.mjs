import assert from 'node:assert/strict';

export async function inspectLocate(page,mode,record,{downloadText,stored,snapshot}) {
  const ledger=()=>downloadText(page,'json').then(JSON.parse);
  const before=await ledger();
  const evidence=await stored(page,record.rawNote);
  const board=page.locator('#blueprint');
  const drawing=board.locator('svg').first();
  const marker=board.locator('[data-pin-id="'+record.id+'"]');
  const severity=page.locator('#severity'),trade=page.locator('#trade');
  const measure=page.getByRole('button',{name:'Measure plan'});
  const layers=page.locator('.map-layers');
  const grid=layers.locator('[data-layer="grid"]');
  const locate=page.getByRole('button',{name:'Locate on drawing',exact:true});
  const viewBox=()=>drawing.getAttribute('viewBox');

  // Pan away from the observation before hiding it behind one filter.
  await page.getByRole('button',{name:'Fit drawing'}).click();
  for(let i=0;i<3;i++) await page.getByRole('button',{name:'Zoom in'}).click();
  await board.scrollIntoViewIfNeeded();
  const bounds=await board.boundingBox();
  const y=bounds.y+bounds.height/2;
  await page.mouse.move(bounds.x+.88*bounds.width,y);
  await page.mouse.down();
  await page.mouse.move(bounds.x+.12*bounds.width,y,{steps:5});
  await page.mouse.up();
  const fullyOutside=await marker.evaluate(node=>{
    const viewport=node.ownerSVGElement.getBoundingClientRect(),pin=node.getBoundingClientRect();
    return pin.right<viewport.left || pin.left>viewport.right || pin.bottom<viewport.top || pin.top>viewport.bottom;
  });
  assert.ok(fullyOutside,'Pan places the entire target outside the drawing viewport');
  const cameraBefore=await viewBox();
  const zoom=await board.getAttribute('data-zoom');
  await layers.locator('summary').click();await grid.uncheck();await layers.locator('summary').click();
  await severity.selectOption(record.severity);
  await trade.selectOption(record.trade==='general'?'plumbing':'general');
  assert.equal(await marker.count(),0);
  await measure.click();
  await drawing.press('Enter');
  await board.locator('[data-ruler-point="start"]').waitFor();

  // A stale report still links to a current record. Ordinary source selection
  // inspects its details; only the explicit action may change filters or camera.
  await page.locator('#report-body [data-source-id="'+record.id+'"]').first().click();
  assert.equal(await page.locator('#selected-detail h3').innerText(),record.title);
  assert.equal(await marker.count(),0);
  assert.equal(await viewBox(),cameraBefore);
  assert.equal(await measure.getAttribute('aria-pressed'),'true');
  const hit=await locate.boundingBox();
  assert.ok(hit.width>=44 && hit.height>=44);
  if(mode==='mobile') await locate.tap();
  else {await locate.focus();await locate.press('Enter');}
  assert.equal(await severity.inputValue(),record.severity);
  assert.equal(await trade.inputValue(),'all');
  assert.equal(await board.getAttribute('data-zoom'),zoom);
  assert.equal(await grid.isChecked(),false);
  assert.ok(await board.locator('[data-drawing-layer="grid"]').evaluateAll(nodes=>nodes.length>0 && nodes.every(node=>getComputedStyle(node).display==='none')));
  assert.equal(await measure.getAttribute('aria-pressed'),'false');
  assert.equal(await board.locator('[data-plan-ruler],[data-placement-cursor]').count(),0);
  const cameraAfter=await viewBox();
  assert.notEqual(cameraAfter,cameraBefore);
  assert.equal(await board.locator('[data-pin-id]').last().getAttribute('data-pin-id'),record.id);
  const target=await marker.evaluate(node=>{
    const area=node.ownerSVGElement.getBoundingClientRect();
    const pin=node.querySelector('[data-marker-symbol] circle').getBoundingClientRect();
    return {focused:node===document.activeElement,width:pin.width,height:pin.height,
      visible:pin.left>=Math.max(area.left,0)-0.1 && pin.top>=Math.max(area.top,0)-0.1 &&
        pin.right<=Math.min(area.right,innerWidth)+0.1 && pin.bottom<=Math.min(area.bottom,innerHeight)+0.1};
  });
  assert.ok(target.focused && target.visible && target.width>=43.9 && target.height>=43.9);
  assert.equal(await page.locator('dialog[open]').count(),0);
  await snapshot(page,mode+'-located-pin');

  // Reverse the mismatching filter. A second locate must retain the matching
  // trade and must leave an already visible target's camera unchanged.
  await trade.selectOption(record.trade);
  await severity.selectOption(record.severity==='low'?'high':'low');
  await locate.click();
  assert.equal(await severity.inputValue(),'all');
  assert.equal(await trade.inputValue(),record.trade);
  assert.equal(await viewBox(),cameraAfter);
  assert.equal(await marker.evaluate(node=>node===document.activeElement),true);

  const after=await ledger();
  assert.deepEqual(after.records,before.records);
  assert.deepEqual(after.report,before.report);
  assert.deepEqual(await stored(page,record.rawNote),evidence);
  await trade.selectOption('all');
  await layers.locator('summary').click();await grid.check();await layers.locator('summary').click();
  await page.getByRole('button',{name:'Fit drawing'}).click();
  return {id:record.id,position:record.position,zoomPercent:Number(zoom),hiddenFiltersClearedIndividually:true,
    completeTargetVisible:true,selectedPinFocused:true,unchangedLedgerRecords:after.records.length,
    unchangedPhotoSha256:evidence.digest,unchangedReportId:after.report.id};
}
