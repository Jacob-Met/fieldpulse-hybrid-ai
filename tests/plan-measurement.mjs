import { bounded, trace } from './browser-stage.mjs';
import assert from 'node:assert/strict';

export async function readRegister(page) {
  return page.evaluate(async ()=>{
    const open=indexedDB.open('fieldpulse-field-log');
    const db=await new Promise((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);});
    try {
      const request=db.transaction('records').objectStore('records').getAll();
      return await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    } finally {db.close();}
  });
}

export async function inspectPlanMeasurement(page,mode,{snapshot,switchSite}) {
  const toggle=page.getByRole('button',{name:'Measure plan',exact:true});
  const svg=page.locator('#blueprint > svg');
  const status=page.locator('#measure-status');
  const line=svg.locator('[data-ruler-line]');
  const readLine=()=>line.evaluate(node=>['x1','y1','x2','y2'].map(key=>Number(node.getAttribute(key))));
  async function tapSheet(x,y) {
    await svg.scrollIntoViewIfNeeded();
    const at=await svg.evaluate((node,[x,y])=>{
      const point=new DOMPoint(x,y).matrixTransform(node.getScreenCTM());
      return {x:point.x,y:point.y};
    },[x,y]);
    if(mode==='mobile') await page.touchscreen.tap(at.x,at.y);
    else await page.mouse.click(at.x,at.y);
  }
  const records=await bounded('ruler initial ledger read',()=>readRegister(page));
  const marker=records.find(record=>record.id==='sample-mechanical-1');
  assert.ok(marker);
  const x=marker.position.x*1000,y=marker.position.y*610;
  const box=await toggle.boundingBox();
  assert.ok(box && box.width>=44 && box.height>=44);
  await toggle.click();
  await status.filter({hasText:'Choose a start point'}).waitFor();
  assert.equal(await toggle.getAttribute('aria-pressed'),'true');
  assert.ok(await svg.evaluate(node=>node===document.activeElement));
  await tapSheet(x,y); // First point deliberately coincides with an observation.
  await status.filter({hasText:'Choose an end point'}).waitFor();
  assert.equal(await page.locator('#pin-chooser, #capture-dialog[open], [data-defect-id][aria-pressed="true"]').count(),0);
  await tapSheet(x+389,y);
  await line.waitFor({state:'attached'});
  const coordinates=await readLine();
  const length=Math.hypot(coordinates[2]-coordinates[0],coordinates[3]-coordinates[1]);
  const meters=length*9.6/389;
  assert.ok(Math.abs(meters-9.6)<.10,'Mechanical dimension must span approximately 9.6 m at pointer precision');
  const estimate=await page.locator('#measure-value').innerText();
  assert.equal(estimate,'Plan estimate · '+meters.toFixed(2)+' m');
  assert.match(await status.innerText(),/Sample drawing/);
  await page.locator('#drawing').evaluate(el=>el.scrollIntoView({block:'start'}));
  if(mode==='mobile') {
    const readings=await page.locator('.sheet-foot').evaluate(footer=>{
      const bounds=footer.getBoundingClientRect();
      return ['measure-value','measure-guidance','zoom-reading','sheet-scale'].map(id=>{
        const node=footer.querySelector('#'+id);
        const range=document.createRange();
        range.selectNodeContents(node);
        const lines=[...range.getClientRects()].filter(rect=>rect.width>0 && rect.height>0);
        return {text:node.textContent,size:parseFloat(getComputedStyle(node).fontSize),
          inside:lines.length>0 && lines.every(rect=>rect.left>=bounds.left && rect.right<=bounds.right &&
            rect.top>=bounds.top && rect.bottom<=bounds.bottom),
          top:Math.min(...lines.map(rect=>rect.top)),bottom:Math.max(...lines.map(rect=>rect.bottom))};
      });
    });
    assert.deepEqual(readings.map(row=>row.text),[estimate,'Sample drawing · Choose a new start point.',
      'Zoom 100%','Sheet scale 1:100 · Rev C']);
    assert.ok(readings.every(row=>row.inside && row.size>=11),'All four footer readings fit at a legible size');
    assert.ok(readings[1].bottom<=Math.min(readings[2].top,readings[3].top),
      'Measurement guidance has its own row above zoom and sheet scale');
  }
  await snapshot(page,mode+'-plan-measurement',{browserView:true});
  trace('ruler zoom invariance after screenshot');
  await page.locator('[data-zoom="in"]').click();
  assert.equal(await page.locator('#blueprint').getAttribute('data-zoom'),'140');
  assert.deepEqual(await readLine(),coordinates);
  assert.equal(await page.locator('#measure-value').innerText(),estimate);
  await page.locator('[data-zoom="fit"]').click();
  assert.deepEqual(await readLine(),coordinates);

  trace('ruler keyboard points');
  await svg.press('ArrowRight');await svg.press('Enter');
  await status.filter({hasText:'Choose an end point'}).waitFor();
  assert.equal(await line.count(),0,'A third point starts a new span');
  await svg.press('ArrowDown');await svg.press('Space');
  await line.waitFor({state:'attached'});
  const keyboard=await readLine();
  assert.ok(Math.hypot(keyboard[2]-keyboard[0],keyboard[3]-keyboard[1])>0);
  await svg.press('Escape');
  assert.equal(await toggle.getAttribute('aria-pressed'),'false');
  assert.equal(await svg.locator('[data-ruler-point]').count(),0);

  trace('ruler site and capture reset');
  await toggle.click();await tapSheet(x,y);await switchSite('solar');
  assert.equal(await toggle.getAttribute('aria-pressed'),'false');
  assert.equal(await page.locator('#blueprint [data-ruler-point]').count(),0);
  await switchSite('mechanical');await toggle.click();await tapSheet(x,y);
  await page.getByTestId('new-defect').click();
  await page.locator('#capture-dialog[open]').waitFor();
  assert.equal(await page.locator('#reading').inputValue(),'','Ruler estimates must never populate field measurements');
  assert.equal(await toggle.getAttribute('aria-pressed'),'false');
  await page.keyboard.press('Escape');
  assert.deepEqual(await bounded('ruler final ledger read',()=>readRegister(page)),records,'Ruler interactions preserve every record and revision');
  return {site:'mechanical',knownSpanMeters:9.6,captureMethod:'Chromium Page.captureScreenshot, fromSurface=false, optimizeForSpeed=true',displayedEstimate:estimate,input:mode==='mobile'?'touch':'mouse',keyboard:true,transformInvariant:true,registerPreserved:true};
}
