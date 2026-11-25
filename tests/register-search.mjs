import { setOffline } from './browser-stage.mjs';
import assert from 'node:assert/strict';

export async function inspectRegisterSearch(page,mode,record,records,{downloadText,switchSite}) {
  const search=page.getByRole('searchbox',{name:'Search register'});
  const clear=page.getByRole('button',{name:'Clear register search'});
  const severity=page.locator('#severity'),trade=page.locator('#trade');
  async function visible(ids) {
    const expected=[...ids].sort();
    assert.deepEqual(await page.locator('#records [data-defect-id]').evaluateAll(rows=>rows.map(row=>row.dataset.defectId).sort()),expected);
    assert.deepEqual(await page.locator('#blueprint [data-pin-id]').evaluateAll(pins=>pins.map(pin=>pin.dataset.pinId).sort()),expected);
  }
  const deadZone=page.getByTestId('dead-zone');
  const initialMode=await deadZone.getAttribute('aria-pressed');
  // Reloads, exports and CDP captures precede this check. Reapply browser
  // emulation if the renderer reports online while the context is set offline.
  if(await page.evaluate(()=>navigator.onLine)) {
    await setOffline(page.context(),false);
    await setOffline(page.context(),true);
  }
  await page.waitForFunction(()=>!navigator.onLine);
  assert.equal(await page.evaluate(()=>navigator.onLine),false);
  assert.equal(await search.getAttribute('maxlength'),'160');
  if(mode==='mobile') for(const control of [search,clear]) {
    const bounds=await control.boundingBox();
    assert.ok(bounds && bounds.width>=44 && bounds.height>=44);
  }
  const fp='FP-'+String(record.number).padStart(3,'0');
  const query=fp+' Arcing 230 V';
  await search.fill(query);
  await visible([record.id]);
  const sameInput=await search.elementHandle();
  const insertion=query.indexOf('230');
  await search.evaluate((input,index)=>input.setSelectionRange(index,index),insertion);
  await page.keyboard.insertText('under ');
  assert.equal(await search.inputValue(),fp+' Arcing under 230 V');
  assert.deepEqual(await sameInput.evaluate(input=>[input===document.activeElement,input.selectionStart,input.selectionEnd]),
    [true,insertion+6,insertion+6]);
  await visible([record.id]);

  // Exercise IME event handling on the real input, including a same-site rerender.
  await search.evaluate(input=>{
    input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
    input.value='[';
    input.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,data:'['}));
    document.querySelector('#severity').dispatchEvent(new Event('change',{bubbles:true}));
  });
  assert.equal(await search.inputValue(),'[');
  await visible([record.id]);
  await search.dispatchEvent('compositionend',{data:'['});
  await visible([]);
  assert.ok(await page.getByText('No matching defects',{exact:true}).isVisible());
  await clear.click();
  assert.equal(await search.inputValue(),'');
  assert.ok(await sameInput.evaluate(input=>input===document.activeElement));
  await sameInput.dispose();
  await visible(records.map(item=>item.id));

  await search.fill(query);
  await severity.selectOption(record.severity==='low'?'high':'low');
  await visible([]);
  await severity.selectOption(record.severity);
  await trade.selectOption(record.trade==='general'?'electrical':'general');
  await visible([]);
  await trade.selectOption(record.trade);
  await visible([record.id]);
  const full=JSON.parse(await downloadText(page,'json'));
  assert.deepEqual(full.records,records,'Narrowing the register preserves every row in its durable export');
  assert.equal(full.records.length,6);
  assert.equal(await page.evaluate(()=>navigator.onLine),false,'The narrowed ledger was exported offline');
  assert.equal(await deadZone.getAttribute('aria-pressed'),initialMode);
  await switchSite('solar');
  assert.equal(await search.inputValue(),'');
  await switchSite('mechanical');
  await visible(records.map(item=>item.id));
  await page.waitForFunction(()=>!!document.querySelector('#report-body [data-source-id]'));
  return {offline:true,filteredRecordId:record.id,exportedRecords:full.records.length,
    caretAndCompositionPreserved:true,clearRestoredFocus:true,siteReset:true};
}
