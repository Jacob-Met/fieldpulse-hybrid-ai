import assert from 'node:assert/strict';

export async function inspectZoomFeedback(page,switchSite) {
  const output=page.locator('output[aria-label="Drawing zoom"]');
  const live=page.locator('#zoom-announcement');
  const out=page.getByRole('button',{name:'Zoom out'});
  const zoomIn=page.getByRole('button',{name:'Zoom in'});
  const fit=page.getByRole('button',{name:'Fit drawing'});
  const camera=()=>page.locator('#blueprint > svg').getAttribute('viewBox');
  assert.ok(await output.isVisible());
  assert.equal(await output.getAttribute('aria-live'),'off');
  assert.equal(await live.getAttribute('aria-live'),'polite');
  assert.equal(await output.innerText(),'Zoom 100%');
  assert.equal(await live.textContent(),'');
  assert.equal(await out.getAttribute('aria-disabled'),'true');
  assert.equal(await fit.isEnabled(),true);
  const minimum=await camera();
  await out.focus();await page.keyboard.press('Enter');
  assert.equal(await camera(),minimum);
  assert.equal(await live.textContent(),'');

  await zoomIn.focus();
  for(let i=0;i<6;i++) await page.keyboard.press('Enter');
  assert.equal(await output.innerText(),'Zoom 600%');
  assert.equal(await live.textContent(),'Drawing zoom 600%.');
  assert.equal(await zoomIn.getAttribute('aria-disabled'),'true');
  assert.equal(await out.getAttribute('aria-disabled'),'false');
  assert.ok(await zoomIn.evaluate(node=>node===document.activeElement));
  const maximum=await camera();
  await page.keyboard.press('Space');
  assert.equal(await camera(),maximum);
  assert.ok(await zoomIn.evaluate(node=>node===document.activeElement));
  await fit.click();
  assert.equal(await output.innerText(),'Zoom 100%');
  assert.equal(await live.textContent(),'Drawing zoom 100%.');
  assert.equal(await fit.isEnabled(),true);

  // Dispatch the wheel burst in one browser task. This exposes each visible
  // preview before the settle timer, independent of host scheduling latency.
  const burst=await page.locator('#blueprint').evaluate(node=>{
    const rect=node.getBoundingClientRect();
    const reading=document.querySelector('#zoom-reading'),live=document.querySelector('#zoom-announcement');
    const preview=[];
    for(let i=0;i<3;i++) {
      node.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:-100,
        clientX:rect.x+rect.width/2,clientY:rect.y+rect.height/2}));
      preview.push({reading:reading.value,announcement:live.textContent});
    }
    return preview;
  });
  assert.deepEqual(burst.map(item=>item.reading),['Zoom 115%','Zoom 132%','Zoom 152%']);
  assert.ok(burst.every(item=>item.announcement==='Drawing zoom 100%.'));
  await live.filter({hasText:'Drawing zoom 152%.'}).waitFor({state:'attached'});
  await switchSite('solar');
  assert.equal(await output.innerText(),'Zoom 100%');
  assert.equal(await out.getAttribute('aria-disabled'),'true');
  assert.equal(await zoomIn.getAttribute('aria-disabled'),'false');
  assert.equal(await live.textContent(),'','A new drawing clears the previous drawing’s settled announcement');
  await switchSite('mechanical');
  return {minimumPercent:100,maximumPercent:600,focusRetainedAtLimit:true,fitEnabledAtMinimum:true,
    wheelPreviews:burst.map(item=>item.reading),settledAnnouncement:'Drawing zoom 152%.',quietSiteReset:true};
}
