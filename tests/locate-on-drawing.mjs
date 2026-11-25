import { inspectRegisterSearch } from './register-search.mjs';
import assert from 'node:assert/strict';

async function keyboardPlacement(page,drawing,marker,record,records,sheetSize) {
  const cursor=drawing.locator('[data-placement-cursor]');
  const dialog=page.locator('#capture-dialog');
  const position=()=>cursor.evaluate((node,size)=>{
    const {e,f}=node.transform.baseVal.getItem(0).matrix;
    return {x:e/size.width,y:f/size.height};
  },sheetSize);
  const camera=()=>drawing.evaluate((node,size)=>{
    const v=node.viewBox.baseVal;
    return {x:(v.x+v.width/2)/size.width,y:(v.y+v.height/2)/size.height,step:.01*v.width/size.width};
  },sheetSize);
  function near(point,expected) {
    assert.ok(Math.abs(point.x-expected.x)<1e-6 && Math.abs(point.y-expected.y)<1e-6,
      'Placement '+JSON.stringify(point)+' must equal '+JSON.stringify(expected));
  }
  async function cancelAt(expected,key) {
    await page.keyboard.press(key);
    await dialog.waitFor();
    assert.ok(await page.getByTestId('capture-note').evaluate(node=>document.activeElement===node));
    near(await position(),expected);
    assert.equal(await dialog.locator('#capture-position').innerText(),'X '+expected.x.toFixed(3)+' / Y '+expected.y.toFixed(3));
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
  }

  const {step}=await camera();
  assert.ok(step<.01 && Math.abs(record.position.x-.5)>.05);
  const adjacent={x:record.position.x+step,y:record.position.y};
  await page.keyboard.press('ArrowRight');
  assert.ok(await drawing.evaluate(node=>node===document.activeElement));
  near(await position(),adjacent);
  await cancelAt(adjacent,'Enter');

  await page.locator('[data-defect-id="'+record.id+'"]').click();
  await page.getByRole('button',{name:'Locate on drawing'}).click();
  assert.ok(await marker.evaluate(node=>node===document.activeElement));
  await page.keyboard.press('ArrowLeft');
  const abandoned=await position();
  near(abandoned,{x:record.position.x-step,y:record.position.y});
  await page.keyboard.press('Tab');
  const chosenId=await page.evaluate(()=>document.activeElement?.getAttribute('data-pin-id'));
  const chosen=records.find(row=>row.id===chosenId);
  assert.ok(chosen,'Tab must move from the drawing to an observation pin');
  await page.keyboard.press('Enter');
  assert.equal(await dialog.isVisible(),false);
  assert.equal(await page.locator('#selected-detail h3').innerText(),chosen.title);
  assert.equal(await cursor.count(),0);

  // Selection paints the chosen pin last. Reverse-Tab through the remaining
  // visible pins until the sheet itself has focus, just as a keyboard user can.
  const visiblePins=await drawing.locator('[data-pin-id]').count();
  const sheetFocused=()=>drawing.evaluate(node=>node===document.activeElement);
  for(let i=0;i<visiblePins && !await sheetFocused();i++) await page.keyboard.press('Shift+Tab');
  assert.ok(await sheetFocused());
  const center=await camera();
  assert.ok(Math.abs(center.x-abandoned.x)>1e-5 || Math.abs(center.y-abandoned.y)>1e-5);
  await cancelAt(center,'Space');
  return {step,adjacent,canceledDrafts:2,abandonedCursorCleared:true,directSelection:chosenId};
}

export async function inspectLocate(page,mode,record,{downloadText,stored,snapshot,switchSite}) {
  const ledger=()=>downloadText(page,'json').then(JSON.parse);
  const before=await ledger();
  const evidence=await stored(page,record.rawNote);
  const registerSearch=await inspectRegisterSearch(page,mode,record,before.records,{downloadText,switchSite});
  const query=page.getByRole('searchbox',{name:'Search register'});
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
  const sheetSize=await drawing.evaluate(node=>({width:node.viewBox.baseVal.width,height:node.viewBox.baseVal.height}));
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
  await query.fill('not-in-this-observation');
  await severity.selectOption(record.severity);
  await trade.selectOption(record.trade==='general'?'plumbing':'general');
  assert.equal(await marker.count(),0);
  await measure.click();
  await drawing.press('Enter');
  await board.locator('[data-ruler-point="start"]').waitFor();

  // A stale report still links to a current record. Ordinary source selection
  // inspects its details; only the explicit action may change filters or camera.
  const reportPin = page.locator('#report-body').getByRole('button', {
    name: 'Inspect FP-'+String(record.number).padStart(3,'0'), exact: true,
  }).first();
  assert.equal(await reportPin.getAttribute('data-source-id'),record.id);
  await reportPin.click();
  assert.equal(await page.locator('#selected-detail h3').innerText(),record.title);
  assert.equal(await marker.count(),0);
  assert.equal(await viewBox(),cameraBefore);
  assert.equal(await measure.getAttribute('aria-pressed'),'true');
  const hit=await locate.boundingBox();
  assert.ok(hit.width>=44 && hit.height>=44);
  if(mode==='mobile') await locate.tap();
  else {await locate.focus();await locate.press('Enter');}
  assert.equal(await query.inputValue(),'','Locate clears a search that hides the selected observation');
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
  await query.fill('arcing 230');
  await trade.selectOption(record.trade);
  await severity.selectOption(record.severity==='low'?'high':'low');
  await locate.click();
  assert.equal(await query.inputValue(),'arcing 230','Locate preserves a matching search');
  assert.equal(await severity.inputValue(),'all');
  assert.equal(await trade.inputValue(),record.trade);
  assert.equal(await viewBox(),cameraAfter);
  assert.equal(await marker.evaluate(node=>node===document.activeElement),true);

  await page.getByRole('button',{name:'Clear register search'}).click();
  await locate.click();
  const keyboardFollowThrough=await keyboardPlacement(page,drawing,marker,record,before.records,sheetSize);
  const after=await ledger();
  assert.deepEqual(after.records,before.records);
  assert.deepEqual(after.report,before.report);
  assert.deepEqual(await stored(page,record.rawNote),evidence);
  await trade.selectOption('all');
  await layers.locator('summary').click();await grid.check();await layers.locator('summary').click();
  await page.getByRole('button',{name:'Fit drawing'}).click();
  return {id:record.id,position:record.position,registerSearch,keyboardFollowThrough,zoomPercent:Number(zoom),hiddenFiltersClearedIndividually:true,
    completeTargetVisible:true,selectedPinFocused:true,unchangedLedgerRecords:after.records.length,
    unchangedPhotoSha256:evidence.digest,unchangedReportId:after.report.id};
}
