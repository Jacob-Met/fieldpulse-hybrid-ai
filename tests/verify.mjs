import { inspectStorageProtection } from './storage-protection.mjs';
import assert from 'node:assert/strict';
import { beginViewport, bounded, lastStage, setOffline, trace } from './browser-stage.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { inspectZoomFeedback } from './zoom-feedback.mjs';
import { inspectLocate } from './locate-on-drawing.mjs';
import { inspectCoverage } from './coverage-comparison.mjs';
import { inspectTabExports } from './evidence-zip.mjs';
import { abortCaptureOnce, confirmCaptureRetry } from './capture-retry.mjs';
import { inspectPlanMeasurement } from './plan-measurement.mjs';
import { inspectPhotoCallout } from './photo-callout.mjs';
import { failChangeNoticeOnce, faultReportDisplayReads, verifyOlderFailure } from './commit-notices.mjs';
import { correctOffline } from './triage-correction.mjs';

const root = resolve(import.meta.dirname, '..');
const media = resolve(process.env.FP_VERIFY_MEDIA || join(root, 'media'));
await mkdir(media, { recursive: true });
const sizes = { desktop: {width:1920,height:1080}, mobile: {width:390,height:844} };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAwAAAAMCAIAAADZF8uwAAAAKUlEQVQY02N8udKJgRBgIqiCgYGBBULZ9PzAKn2khINYk4a3IkaqhTgA5oUGwUFOCiUAAAAASUVORK5CYII=', 'base64');
const hash = createHash('sha256').update(png).digest('hex');
const secondPhoto = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAHElEQVQI12N8u82RgYGBgYGBhYGBwauTgYGBAQAnbQK911k0bQAAAABJRU5ErkJggg==', 'base64');
const secondHash = createHash('sha256').update(secondPhoto).digest('hex');
let server;
let browser;
const issues = [];
const git = (...args) => spawnSync('git', args, {cwd:root,encoding:'utf8'}).stdout?.trim() || '';
const evidence = { source: {commit:git('rev-parse','HEAD'), tree:git('rev-parse','HEAD^{tree}'), trackedChanges:git('status','--porcelain','--untracked-files=no')}, testedAt:new Date().toISOString(), browser: '', renderer: '', frames: {}, workflows: {}, screenshots: [], screenshotMethods: {}, errors: issues };
async function serve() {
  if (process.env.FP_VERIFY_URL) return process.env.FP_VERIFY_URL;
  const build = spawnSync('bun', ['run', 'build'], {cwd:root,stdio:'inherit'});
  assert.equal(build.status, 0, 'Production build must succeed');
  server = spawn('bun', ['scripts/serve.ts'], {cwd:root,env:{...process.env, PORT:'0'},stdio:['ignore','pipe','inherit']});
  let output = '';
  const ready = new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('exit', code => reject(new Error('Server exited with ' + code)));
    server.stdout.on('data', chunk => {
      output += chunk;
      const url = output.match(/http:\/\/localhost:\d+/);
      if (url) resolve(url[0].replace('localhost','127.0.0.1'));
    });
  });
  return await Promise.race([ready, new Promise((_, reject) => { const t=setTimeout(() => reject(new Error('Server startup timeout')),15000); t.unref(); })]);
}
// Use the browser view for packaged headless Chromium, whose software compositor
// can stall on render-surface captures of either the drawing or an ordinary form.
async function captureBrowserView(page,path,name) {
  const image=await bounded(name+' capture',async()=>{
    trace(name+' CDP attach');
    const session=await page.context().newCDPSession(page);
    try {
      trace(name+' fonts and animation frames');
      await page.evaluate(async()=>{
        await document.fonts.ready;
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      });
      trace(name+' CDP screenshot');
      const {data}=await session.send('Page.captureScreenshot',{format:'png',fromSurface:false,captureBeyondViewport:false,optimizeForSpeed:true});
      const bytes=Buffer.from(data,'base64'), size=page.viewportSize();
      assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
      assert.equal(bytes.readUInt32BE(16),size.width);
      assert.equal(bytes.readUInt32BE(20),size.height);
      return bytes;
    } finally {
      trace(name+' CDP detach');
      await session.detach();
    }
  },60000);
  await writeFile(path,image);
}
async function snapshot(page, name, {browserView=Boolean(process.env.FIELDPULSE_CHROMIUM_MODULE)}={}) {
  const path=join(media,name+'.png');
  if(browserView) await captureBrowserView(page,path,name);
  else await page.screenshot({path,animations:'disabled',timeout:60000});
  evidence.screenshots.push(name + '.png');
  evidence.screenshotMethods[name + '.png']=browserView ? 'Chromium Page.captureScreenshot, fromSurface=false, optimizeForSpeed=true' : 'Playwright page.screenshot';
  const overflow = await bounded(name+' overflow check',()=>page.evaluate(() => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) - innerWidth));
  assert.ok(overflow <= 1, name + ': horizontal clipping ' + overflow + 'px');
}
async function ready(page) {
  await page.waitForFunction(() => !!document.querySelector('#blueprint svg') && document.querySelector('[data-testid="new-defect"]')?.disabled === false);
}
async function drawingPoint(page, x, y) {
  const svg = page.locator('#blueprint > svg');
  await svg.scrollIntoViewIfNeeded();
  return await svg.evaluate((node, [x,y]) => {
    const v = node.viewBox.baseVal;
    const p = new DOMPoint(v.x + v.width*x, v.y + v.height*y).matrixTransform(node.getScreenCTM());
    return {x:p.x,y:p.y};
  },[x,y]);
}
async function place(page, x, y) {
  const at = await drawingPoint(page,x,y);
  await page.mouse.click(at.x, at.y);
  await page.locator('#capture-dialog[open]').waitFor();
}
async function inspectCoincidentPins(page,mode,pair) {
  const [first,second]=pair;
  assert.deepEqual(first.position,second.position,'Fixture records occupy precisely the same drawing point');
  const downloads=[];
  const trackDownload=download=>downloads.push(download.suggestedFilename());
  page.on('download',trackDownload);
  const chooser=page.getByRole('region',{name:'Observations near this point'});
  for(const record of pair) {
    const at=await drawingPoint(page,record.position.x,record.position.y);
    if(mode==='mobile') await page.touchscreen.tap(at.x,at.y);
    else await page.mouse.click(at.x,at.y);
    await chooser.waitFor();
    assert.ok(await chooser.evaluate(node=>node===document.activeElement));
    const options=chooser.locator('[data-source-id]');
    assert.deepEqual(await options.evaluateAll(nodes=>nodes.map(node=>node.dataset.sourceId)),pair.map(rec=>rec.id));
    const option=chooser.locator('[data-source-id="'+record.id+'"]');
    assert.ok((await option.textContent()).includes(record.title));
    assert.ok((await option.textContent()).includes(record.severity));
    const box=await option.boundingBox();
    assert.ok(box && box.width>=44 && box.height>=44);
    assert.equal(await page.getByRole('button',{name:'Return to drawing'}).count(),1);
    if(record===first) await snapshot(page,mode+'-pin-chooser');
    await option.click();
    await chooser.waitFor({state:'hidden'});
    assert.equal(await page.locator('#selected-detail h3').innerText(),record.title);
    assert.equal(await page.locator('[data-defect-id="'+record.id+'"]').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#blueprint [data-placement-cursor]').count(),0);
    assert.equal(await page.locator('#blueprint [data-pin-id]').last().getAttribute('data-pin-id'),record.id);
    await page.getByRole('button',{name:'Locate on drawing'}).click();
    assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('data-pin-id')),record.id);
  }
  const keyboardPin=page.locator('#blueprint [data-pin-id="'+first.id+'"]');
  await keyboardPin.focus();await keyboardPin.press('Enter');
  assert.equal(await chooser.count(),0);
  assert.equal(await page.locator('#selected-detail h3').innerText(),first.title);
  for(const record of pair) assert.deepEqual((await stored(page,record.rawNote)).record.position,record.position);
  page.off('download',trackDownload);
  assert.deepEqual(downloads,[],'Selecting a pin must never activate an export control');
  return {choices:pair.length,hitInput:mode==='mobile'?'touch':'mouse',positionsPreserved:true,keyboardDirect:true,
    selectedPinOnTop:true,selectionWithoutDraftCursor:true,unintendedDownloads:downloads.length};
}
async function stored(page, rawNote) {
  return await bounded('read saved observation and photo',()=>page.evaluate(async key => {
    const result = req => new Promise((res, rej) => { req.onsuccess=()=>res(req.result); req.onerror=()=>rej(req.error); });
    const db = await result(indexedDB.open('fieldpulse-field-log'));
    try {
      const records = await result(db.transaction('records').objectStore('records').getAll());
      const record = records.find(item => item.rawNote === key);
      if (!record) return null;
      const photo = record.photoIds.length ? await result(db.transaction('photos').objectStore('photos').get(record.photoIds[0])) : null;
      const digest = photo instanceof Blob ? Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await photo.arrayBuffer())), b=>b.toString(16).padStart(2,'0')).join('') : null;
      return {record,digest};
    } finally { db.close(); }
  }, rawNote));
}
async function downloadText(page, format) {
  const pending = page.waitForEvent('download');
  await page.locator('[data-export="' + format + '"]').click();
  const download = await pending;
  assert.ok(download.suggestedFilename().endsWith('.' + format));
  const text = await readFile(await download.path(), 'utf8');
  await download.delete();
  return text;
}
async function frameSample(page) {
  const {samples,webglDrawCalls}=await page.evaluate(async () => {
    const samples=[];
    const buttons = ['in','out'].map(dir=>document.querySelector('button[data-zoom="'+dir+'"]'));
    for(let i=0;i<32;i++){
      await new Promise(requestAnimationFrame);
      const start=performance.now();
      buttons[i%2].click();
      const afterClick=performance.now();
      document.querySelector('#blueprint svg').getBoundingClientRect();
      const end=performance.now();
      samples.push({combined:end-start,clickDispatch:afterClick-start,postClickGeometryRead:end-afterClick});
    }
    document.querySelector('button[data-zoom="fit"]').click();
    return {samples,webglDrawCalls:window.__fpDrawCount};
  });
  assert.equal(samples.length,32);
  for(const {combined,clickDispatch,postClickGeometryRead} of samples){
    assert.ok([combined,clickDispatch,postClickGeometryRead].every(ms=>Number.isFinite(ms) && ms>=0));
    assert.ok(Math.abs(clickDispatch+postClickGeometryRead-combined)<1e-9);
  }
  function summarize(key) {
    const sorted=samples.map(sample=>sample[key]).sort((a,b)=>a-b);
    return {medianMs:sorted[16],p95Ms:sorted[30]};
  }
  return {
    samples:samples.length, interaction:'synchronous zoom handler and layout, per animation frame',
    ...summarize('combined'),
    phases:{clickDispatch:summarize('clickDispatch'),postClickGeometryRead:summarize('postClickGeometryRead')},
    timingScope:'Toolbar clicks in software Chromium include host scheduling. Click dispatch includes synchronous work triggered by the handler. The subsequent SVG lookup and geometry read include any remaining forced layout. Each percentile is computed independently. Paint, pointer moves and physical-device frame duration are outside this measurement.',
    webglDrawCalls,gpuMs:null,gpuNote:'SVG rendering has no application GPU timer queries.',
  };
}
async function inspectControls(page, mode) {
  await page.evaluate(()=>window.scrollTo(0,0));
  if (mode === 'desktop') {
    const bounds = await page.locator('.sheet').boundingBox();
    assert.ok(bounds && bounds.y + bounds.height <= 1080, 'The full desktop drawing sheet must be visible');
  }
  if (mode === 'mobile') {
    const targets = page.locator('[data-testid="dead-zone"], [data-testid="new-defect"], #measure-plan, .map-layers summary, .zoom-controls button');
    const sizes = await targets.evaluateAll(nodes => nodes.map(node => {
      const {width,height} = node.getBoundingClientRect();
      return {name:node.getAttribute('aria-label') || node.textContent.trim(),width,height};
    }));
    assert.equal(sizes.length,7);
    for (const {name,width,height} of sizes) {
      assert.ok(width >= 44 && height >= 44, name + ' target is ' + width + ' × ' + height);
    }
  }
  const trigger = page.getByTestId('new-defect');
  await trigger.focus(); await page.keyboard.press('Enter');
  assert.ok(await page.getByTestId('capture-note').evaluate(node => node === document.activeElement));
  await page.keyboard.press('Escape');
  assert.ok(await trigger.evaluate(node => node === document.activeElement));
  const layers = page.locator('.map-layers');
  await layers.locator('summary').click();
  const pinCount = await page.locator('#blueprint [data-pin-id]').count();
  for (const name of ['equipment','services','grid']) {
    const control = layers.locator('[data-layer="'+name+'"]');
    const drawing = page.locator('#blueprint [data-drawing-layer="'+name+'"]');
    assert.ok(await drawing.count() > 0);
    await control.uncheck();
    assert.ok(await drawing.evaluateAll(nodes => nodes.every(node => getComputedStyle(node).display === 'none')));
    assert.equal(await page.locator('#blueprint [data-pin-id]').count(), pinCount);
    await control.check();
    assert.ok(await drawing.evaluateAll(nodes => nodes.every(node => getComputedStyle(node).display !== 'none')));
  }
  await layers.locator('summary').click();
}
async function seedPriorSyncFixture(page) {
  // Only the sample history is seeded. No network request or cloud receipt is involved.
  return await page.evaluate(async () => {
    const open=indexedDB.open('fieldpulse-field-log');
    const db=await new Promise((resolve,reject)=>{open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);});
    try {
      const tx=db.transaction('records','readwrite');
      const records=tx.objectStore('records');
      const read=records.getAll();
      const fixture=[];
      read.onsuccess=()=>{
        for(const record of read.result.filter(r=>r.siteId==='mechanical' && r.sample)) {
          const historical={...record,syncState:'SYNCED_FIRESTORE'};
          fixture.push(historical);
          records.put(historical);
        }
      };
      await new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
      return fixture;
    } finally {db.close();}
  });
}
async function captureInOtherTab(page, note) {
  const peer=await bounded('open capture peer',()=>page.context().newPage());
  try {
    await peer.goto(page.url());
    await ready(peer);
    await failChangeNoticeOnce(peer);
    await peer.getByTestId('new-defect').click();
    await peer.getByTestId('capture-note').fill(note);
    await peer.locator('#photos').setInputFiles({name:'peer-camera.png',mimeType:'image/png',buffer:secondPhoto});
    await peer.getByTestId('save-defect').click();
    await peer.locator('#capture-dialog').waitFor({state:'hidden'});
    assert.equal(await peer.evaluate(()=>window.__fpNotifyFaults),1);
    assert.match(await peer.locator('#notice').innerText(),/saved locally/i);
    assert.doesNotMatch(await peer.locator('#notice').innerText(),/not saved|draft remains open/i);
    const storedPeer=await stored(peer,note);
    assert.equal(storedPeer?.digest,secondHash);
    assert.equal(storedPeer.record.revision,1);
    assert.equal(await peer.locator('[data-defect-id="'+storedPeer.record.id+'"]').count(),1);
    return storedPeer.record;
  } finally {await bounded('close capture peer',()=>peer.close());}
}
async function runWorkflow(browser, url, mode, viewport) {
  const context = await bounded('create browser context',()=>browser.newContext({viewport,deviceScaleFactor:1,serviceWorkers:'allow',acceptDownloads:true,isMobile:mode==='mobile',hasTouch:mode==='mobile'}));
  context.on('console', m => { if(m.type()==='error') issues.push(mode + ' console: ' + m.text()); });
  context.on('weberror', error => issues.push(mode + ' JS: ' + error.error().message));
  await context.addInitScript(() => {
    window.__fpDrawCount=0;
    for (const ctor of [window.WebGLRenderingContext,window.WebGL2RenderingContext]) {
      if (!ctor) continue;
      for (const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']) {
        const fn=ctor.prototype[name];
        if(typeof fn==='function') ctor.prototype[name]=function(...args){ window.__fpDrawCount++; return fn.apply(this,args); };
      }
    }
  });
  const page=await bounded('open workflow page',()=>context.newPage());
  page.setDefaultTimeout(30000);
  await page.goto(url);
  await ready(page);
  await page.evaluate(()=>navigator.serviceWorker.ready);
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  const switchSite=async site=>{
    if(mode==='desktop') await page.locator('[data-site="'+site+'"]').click();
    else await page.locator('#mobile-site').selectOption(site);
    await page.waitForFunction(site=>document.querySelector('#mobile-site')?.value===site && !!document.querySelector('#blueprint svg'),site);
  };
  const storageProtection = await inspectStorageProtection(page,mode,snapshot);
  for(const site of ['mechanical','solar','parking']){
    await switchSite(site);
    await page.evaluate(()=>window.scrollTo(0,0));
    await snapshot(page,mode+'-'+site);
  }
  await switchSite('mechanical');
  await inspectControls(page,mode);
  trace('drawing zoom feedback');
  const zoomFeedback=await inspectZoomFeedback(page,switchSite);
  evidence.frames[mode]=await frameSample(page);
  const planMeasurement=await inspectPlanMeasurement(page,mode,{snapshot,switchSite});
  trace('ruler complete; enter dead zone');
  const toggle=page.getByTestId('dead-zone');
  if(await toggle.getAttribute('aria-pressed')!=='true') await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'),'true');
  await setOffline(context,true);
  await page.waitForFunction(()=>!navigator.onLine);
  const rawNote='Exposed live conductor at the pump enclosure. A technician observed arcing under load.';
  const originalFilters={query:'FP-001',severity:'medium',trade:'mechanical'};
  const readFilters=()=>page.evaluate(()=>({
    query:document.querySelector('#register-query').value,
    severity:document.querySelector('#severity').value,trade:document.querySelector('#trade').value
  }));
  await page.getByRole('searchbox',{name:'Search register'}).fill(originalFilters.query);
  await page.locator('#severity').selectOption(originalFilters.severity);
  await page.locator('#trade').selectOption(originalFilters.trade);
  assert.deepEqual(await readFilters(),originalFilters);
  trace('place first capture');
  await place(page,.364,.428);
  await page.getByTestId('capture-note').fill(rawNote);
  await page.locator('#reading').fill('230 V');
  await page.locator('#photos').setInputFiles({name:'field-observation.png',mimeType:'image/png',buffer:png});
  await snapshot(page,mode+'-capture');
  trace('forced capture rollback');
  const rollback=await abortCaptureOnce(page,rawNote,hash);
  assert.deepEqual(await readFilters(),originalFilters,'An aborted capture leaves its register filters intact');
  await page.evaluate(() => {
    const original=IDBIndex.prototype.getAll;
    window.__fpPostCommitReadFailures=0;
    IDBIndex.prototype.getAll=function(...args) {
      if(this.name==='number' && this.objectStore.name==='records') {
        IDBIndex.prototype.getAll=original;
        window.__fpPostCommitReadFailures++;
        throw new DOMException('Injected register refresh failure after capture commit.','UnknownError');
      }
      return Reflect.apply(original,this,args);
    };
  });
  trace('retry capture commit');
  await page.getByTestId('save-defect').click();
  await page.locator('#capture-dialog').waitFor({state:'hidden'});
  const first=await stored(page,rawNote);
  assert.ok(first?.record && first.record.syncState==='LOCAL_ONLY');
  await confirmCaptureRetry(page,rollback,first.record);
  assert.equal(await page.evaluate(()=>window.__fpPostCommitReadFailures),1);
  assert.equal(first.record.severity,'critical');
  assert.equal(first.record.trade,'electrical');
  const revealedFilters=await readFilters();
  assert.deepEqual(revealedFilters,{query:'',severity:'all',trade:'all'});
  await page.locator('[data-defect-id="'+first.record.id+'"]').waitFor();
  await page.locator('#blueprint [data-pin-id="'+first.record.id+'"]').waitFor();
  const captureFilterReveal={retainedAfterAbort:originalFilters,afterCommit:revealedFilters,
    savedRecordId:first.record.id,rowAndPinVisible:true,displayRefreshFailed:true};
  assert.match(await page.locator('#app').innerText(),/This observation is saved\./);
  assert.doesNotMatch(await page.locator('#app').innerText(),/Not saved\./);
  assert.ok(Math.abs(first.record.position.x-.364)<.01 && Math.abs(first.record.position.y-.428)<.01);
  assert.equal(first.record.measurement,'230 V');assert.equal(first.digest,hash);
  assert.ok(first.record.title && first.record.trade && first.record.severity && first.record.safetyAction && first.record.modelLabel);
  await page.reload();await ready(page);
  assert.deepEqual((await stored(page,rawNote)).record,first.record);
  assert.equal((await stored(page,rawNote)).digest,hash);
  const photoCallout=await inspectPhotoCallout(page,mode,first,{ready,stored,snapshot});
  const annotated=(await stored(page,rawNote)).record;
  assert.equal(annotated.reviewed,true);
  const priorSync=await seedPriorSyncFixture(page);
  assert.equal(priorSync.length,3);
  await page.reload();await ready(page);
  const secondNote='Water leaking from a corroded pipe beside the pump power panel.';
  await page.getByTestId('new-defect').click();
  await page.getByTestId('capture-note').fill(secondNote);
  await page.getByTestId('save-defect').click();
  await page.locator('#capture-dialog').waitFor({state:'hidden'});
  const second=await stored(page,secondNote);assert.ok(second?.record);
  assert.equal(await page.getByTestId('escalate').isDisabled(),true);
  await setOffline(context,false);
  await page.waitForFunction(()=>navigator.onLine);
  await toggle.click();
  await faultReportDisplayReads(page,second.record.id);
  await failChangeNoticeOnce(page);
  await page.getByTestId('escalate').click();
  await page.locator('.report-source').filter({hasText:'Local demo report'}).waitFor();
  await page.locator('[data-freshness="current"]').filter({hasText:'Matches current register'}).waitFor();
  const savedDemo=await page.evaluate(()=>window.__fpSavedDemoReport);
  assert.equal(savedDemo.queueReadFailures,1);
  assert.equal(savedDemo.readFailures,1);
  assert.equal(await page.evaluate(()=>window.__fpNotifyFaults),1);
  const submitted=Object.fromEntries([...priorSync,annotated,second.record].map(record=>[record.id,record.revision]));
  assert.deepEqual(savedDemo.report.evidenceRevisions,submitted,'The failed queue display read must preserve the selected snapshot for generation');
  assert.equal(await page.locator('#report-body h3').innerText(),savedDemo.report.title);
  const warning=await page.locator('#notice').innerText();
  assert.match(warning,/displayed register could not be refreshed\. The report is saved\./i);
  assert.doesNotMatch(warning,/Report pending/i);
  const activity=await page.locator('#activity').innerText();
  assert.match(activity,/Local report covers 5 observations · 2 pending records remain queued/);
  assert.doesNotMatch(activity,/Escalation deferred|Report pending|Report failed/i);
  const queued=await stored(page,rawNote);
  assert.equal(queued.record.syncState,'QUEUED_CLOUD');assert.equal((await stored(page,secondNote)).record.syncState,'QUEUED_CLOUD');
  assert.ok((await page.locator('#report-body').innerText()).includes('Remediation'));
  await page.locator('#report').evaluate(el=>el.scrollIntoView({block:'start'}));
  await snapshot(page,mode+'-report');
  const schedule=page.getByRole('table',{name:'Remediation priorities'});
  await schedule.evaluate(node=>window.scrollBy(0,node.getBoundingClientRect().top-72));
  await snapshot(page,mode+'-cost-schedule');
  const json=JSON.parse(await downloadText(page,'json'));
  assert.deepEqual(json.report,savedDemo.report,'The durable export retains the committed demo report');
  const pendingIds=new Set([first.record.id,second.record.id]);
  const pendingAfter=json.records.filter(record=>record.syncState==='QUEUED_CLOUD');
  assert.deepEqual(new Set(pendingAfter.map(record=>record.id)),pendingIds);
  assert.ok(pendingAfter.every(record=>record.attempts===0 && !record.lastError),'Display failure preserves retry metadata');
  assert.equal(await schedule.locator('tbody tr').count(),json.report.remediations.length);
  const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0});
  for (const [i,field] of ['costLow','costHigh'].entries()) {
    const sum=json.report.remediations.reduce((total,item)=>total+item[field],0);
    assert.ok((await schedule.locator('tfoot td').nth(i).innerText()).includes(usd.format(sum)));
  }
  const sources=new Set(json.report.remediations.flatMap(item=>item.defectIds));
  const links=await schedule.locator('[data-source-id]').evaluateAll(nodes=>nodes.map(n=>n.dataset.sourceId));
  assert.deepEqual(new Set(links),sources);
  assert.match(await page.locator('#estimate-note').innerText(),/overlap/i);
  assert.equal(json.report.source,'local-demo');assert.equal(json.site.id,'mechanical');
  assert.deepEqual(new Set(json.records.map(r=>r.id)),sources);
  for(const historical of priorSync) {
    assert.deepEqual(json.records.find(r=>r.id===historical.id),historical,'Context-only synced fixture is preserved');
    assert.equal(json.report.evidenceRevisions[historical.id],historical.revision);
  }
  assert.ok(json.records.some(r=>r.id===first.record.id && r.rawNote===rawNote && r.syncState==='QUEUED_CLOUD'));
  assert.ok(json.records.some(r=>r.id===second.record.id));
  const csv=await downloadText(page,'csv');assert.ok(csv.includes(rawNote) && csv.includes('QUEUED_CLOUD'));
  const html=await downloadText(page,'html');assert.ok(html.includes(rawNote) && /@media print/.test(html));
  await setOffline(context,true);
  await page.waitForFunction(()=>!navigator.onLine);
  const initialSnapshot=json.report.evidenceRevisions;
  assert.deepEqual(new Set(Object.keys(initialSnapshot)),sources);
  await schedule.locator('[data-source-id="'+first.record.id+'"]').first().click();
  assert.ok((await page.locator('#selected-detail').innerText()).includes(rawNote));
  const corrected=await correctOffline(page,mode,queued,stored,snapshot);
  const stale=page.locator('[data-freshness="stale"]');
  await stale.filter({hasText:'Only in current ledger 0 · Revision differs 1 · Only in saved report 0'}).waitFor();
  const thirdNote='New crack along the west pump base recorded after the engineering review.';
  const originalRows=await page.locator('[data-defect-id]').count();
  const peerRecord=await captureInOtherTab(page,thirdNote);
  assert.equal(await page.locator('[data-defect-id]').count(),originalRows);
  assert.equal(await page.locator('[data-defect-id="'+peerRecord.id+'"]').count(),0);
  assert.match(await stale.innerText(),/Only in current ledger 0/);
  const {evidenceBundle,evidenceExportCancellation,freshExports}=await inspectTabExports(page,downloadText,
    [{record:corrected,hash},{record:peerRecord,hash:secondHash}],json.report,{mode,snapshot,photoSize:png.length});
  const staleCounts='Only in current ledger 1 · Revision differs 1 · Only in saved report 0';
  await page.reload();await ready(page);
  await stale.filter({hasText:staleCounts}).waitFor();
  const after=JSON.parse(await downloadText(page,'json'));
  assert.deepEqual(after.report,json.report,'Retain the original report and its complete source map after offline reload');
  assert.deepEqual(new Set(await schedule.locator('[data-source-id]').evaluateAll(nodes=>nodes.map(node=>node.dataset.sourceId))),sources);
  const third=await stored(page,thirdNote);
  assert.ok(third?.record);
  assert.ok(!Object.hasOwn(initialSnapshot,third.record.id));
  assert.deepEqual((await stored(page,rawNote)),{record:corrected,digest:hash});
  assert.equal(corrected.revision,initialSnapshot[corrected.id]+1);
  await page.locator('#report').evaluate(el=>el.scrollIntoView({block:'start'}));
  await snapshot(page,mode+'-report-stale');
  const exactCoverage=await inspectCoverage(page,mode,{report:json.report,ledgerOnly:peerRecord,revised:corrected,absentId:second.record.id,ready,snapshot,downloadText});
  trace('offline register search and locate');
  const locatedPin=await inspectLocate(page,mode,corrected,{downloadText,stored,snapshot,switchSite});
  const coincidentPins=await inspectCoincidentPins(page,mode,[second.record,third.record]);
  const staleFailure=await verifyOlderFailure(page,{fresh:third.record,unchanged:second.record,ready,stored,mode,snapshot,downloadText});
  const contextFixture={source:'Test-only IndexedDB fixture',historicalSyncState:'SYNCED_FIRESTORE',preservedRows:priorSync.length,reportSource:'local-demo',liveCloudVerified:false};
  const reportCommitFixture={route:savedDemo.report.source,postQueueReadFailures:savedDemo.queueReadFailures,postCommitReadFailures:savedDemo.readFailures,postCommitNotificationFailures:1,queuePreserved:pendingAfter.length,savedWarning:true,falseFailureActivity:false};
  evidence.workflows[mode]={storageProtection,zoomFeedback,captureFilterReveal,locatedPin,exactCoverage,planMeasurement,evidenceBundle,evidenceExportCancellation,photoCallout,freshExports,contextFixture,reportCommitFixture,postCommitCaptureNotificationFailures:1,staleFailure,coincidentPins,triageCorrection:{revision:corrected.revision,originalPhotoVerified:true,retryUUIDPreserved:true,historyEntries:corrected.triageReview.changes.length,exportFormats:["json","csv","html","zip"]},viewport,source:queued.record.source,modelLabel:queued.record.modelLabel,latencyMs:queued.record.latencyMs,position:queued.record.position,photoSha256:queued.digest,reportSource:json.report.source,syncState:queued.record.syncState,verifiedExports:['json','csv','html'],testObservations:3,reportSnapshot:{offlineReload:true,added:1,changed:1,removed:0,sourcePins:sources.size},photoViewer:true,keyboardCapture:true,drawingLayers:3,postCommitRefreshFailurePreservesCapture:true,failedCommitDraftRetained:true,stableCaptureRetry:true,orphanPhotosAfterAbort:0,verifiedLocalCaptureApiCostUSD:0};
  if(!evidence.renderer) evidence.renderer=await page.evaluate(()=>{
    const gl=document.createElement('canvas').getContext('webgl2');
    if(!gl) return 'WebGL2 unavailable';
    const extension=gl.getExtension('WEBGL_debug_renderer_info');
    return gl.getParameter(extension ? extension.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  });
  await bounded('close browser context',()=>context.close());
}
let workflowFailed=false;
try {
  const url=await serve();
  const systemChromium=process.env.CHROMIUM_PATH || '/usr/bin/chromium';
  const packaged=process.env.FIELDPULSE_CHROMIUM_MODULE ? (await import(process.env.FIELDPULSE_CHROMIUM_MODULE)).default : null;
  const executablePath=packaged ? await packaged.executablePath() : await access(systemChromium).then(()=>systemChromium,()=>undefined);
  const args=[...new Set([...(packaged?.args ?? []),'--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'])];
  browser=await chromium.launch({executablePath,headless:true,args});
  evidence.browser=browser.version();
  for(const [mode,viewport] of Object.entries(sizes)) {
    beginViewport(mode);
    try { await runWorkflow(browser,url,mode,viewport); }
    catch(error) {
      const failedStage=lastStage();
      console.error('Production verification failed at '+failedStage+': '+error);
      const page=browser.contexts().flatMap(context=>context.pages()).at(-1);
      if(page) {
        const checks=await Promise.allSettled([
          page.screenshot({path:join(media,'verify-failure-'+mode+'.png'),timeout:5000}),
          bounded('collect failure page state',()=>page.evaluate(()=>({online:navigator.onLine,notice:document.querySelector('#notice')?.textContent,
            mode:document.querySelector('[data-testid="dead-zone"]')?.getAttribute('aria-pressed'),
            escalateDisabled:document.querySelector('[data-testid="escalate"]')?.disabled,
            report:document.querySelector('#report-body')?.textContent,
            captureNodes:[...document.querySelectorAll('[data-testid="capture-note"]')].map(node=>({tag:node.tagName,connected:node.isConnected,disabled:node.disabled,html:node.outerHTML,rect:node.getBoundingClientRect().toJSON()})),
            body:document.body.innerText.slice(-10000)})),5000)
        ]);
        const state=checks[1].status==='fulfilled'?checks[1].value:{captureFailure:String(checks[1].reason)};
        await writeFile(join(media,'verify-failure-'+mode+'.json'),JSON.stringify({error:String(error),failedStage,issues,state},null,2)+'\n');
      }
      throw error;
    }
  }
  assert.deepEqual(issues,[]);
  await writeFile(join(media,'verification.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log(JSON.stringify(evidence,null,2));
} catch(error) {
  workflowFailed=true;
  throw error;
} finally {
  const failures=[];
  if(browser) try {await bounded('close verification browser',()=>browser.close());} catch(error){failures.push(error);}
  if(server && server.exitCode===null) try {
    await bounded('stop local server',()=>{const closed=once(server,'exit');server.kill();return closed;},5000);
  } catch(error){failures.push(error);}
  for(const error of failures) console.error('Verification cleanup failed:',error);
  if(failures.length && !workflowFailed) throw failures[0];
}
