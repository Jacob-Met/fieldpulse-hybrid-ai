import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chromium, type Browser, type Page } from 'playwright';
import type { CaptureInput, CloudReceipt, InferenceResult, InspectionReport, PlanMeasurement, Position } from '../types';
import type * as field from './index';

declare global {
  interface Window {
    field: typeof field;
    pinPosition?: Position;
    pinSelection?: string;
    pinGroups?: string[][];
    measurements: (PlanMeasurement|null)[];
    zoomEvents: (field.ZoomStatus & {announce:boolean})[];
    board: field.Pinboard;
  }
}

let server: ReturnType<typeof Bun.serve>;
let browser: Browser;
async function freshPage(): Promise<Page> {
  const page = await browser.newPage();
  await page.goto(server.url.href);
  await page.waitForFunction(() => Boolean(window.field));
  return page;
}
beforeAll(async () => {
  const bundle = await Bun.build({ entrypoints:[import.meta.dir+'/index.ts'],target:'browser' });
  if (!bundle.success) throw new Error(bundle.logs.join('\n'));
  const script = await bundle.outputs[0]!.text();
  server = Bun.serve({
    hostname:'127.0.0.1',port:0,
    fetch(request) {
      if (new URL(request.url).pathname === '/field.js') return new Response(script,{headers:{'content-type':'application/javascript'}});
      return new Response('<div id="drawing" style="width:650px;height:390px"></div><script type="module">import * as field from "/field.js";window.field=field;</script>',{headers:{'content-type':'text/html'}});
    },
  });
  const modulePath=process.env.FIELDPULSE_CHROMIUM_MODULE;
  const runtime=modulePath ? (await import(modulePath)).default : undefined;
  const executablePath=runtime ? await runtime.executablePath() : Bun.which('chromium') ?? undefined;
  const args=[...(runtime?.args ?? []),'--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'];
  browser=await chromium.launch({executablePath,args});
});
afterAll(async () => { await browser?.close(); await server?.stop(true); });

test('capture commits photo + ledger, survives reopen, and rejected transactions leave no orphan photos',async () => {
  const page=await freshPage();
  const result=await page.evaluate(async () => {
    const input: CaptureInput={siteId:'mechanical',position:{x:.42,y:.67},note:'pump vibration',measurement:'6 mm/s',
      photos:[new File(['photo evidence'],'evidence.jpg',{type:'image/jpeg'})]};
    const inference: InferenceResult={data:{title:'Vibration',severity:'high',trade:'mechanical',codeCategory:'Bearing',
      safetyAction:'Request qualified review.',reasoning:'Observed',confidence:.8},source:'rules',modelLabel:'Local rules',latencyMs:2};
    let store=await window.field.createFieldStore();
    const initial=await store.getRecords();
    const [a,b]=await Promise.all([store.saveCapture(input,inference),store.saveCapture(input,inference)]);
    store.close();
    store=await window.field.createFieldStore();
    const recovered=await store.getPhoto(a.photoIds[0]!);
    const db=await new Promise<IDBDatabase>((res,rej)=>{
      const r=indexedDB.open('fieldpulse-field-log');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);
    });
    // Force a record-number collision after the photo write to test transaction rollback.
    await new Promise<void>((res,rej)=>{
      const tx=db.transaction('metadata','readwrite');tx.objectStore('metadata').put(a.number-1,'last-record-number');
      tx.oncomplete=()=>res();tx.onabort=()=>rej(tx.error);
    });
    const failedId=crypto.randomUUID();
    const rejected=await store.saveCapture(input,inference,failedId).then(()=>false,()=>true);
    const counts=await new Promise<number>((res,rej)=>{
      const query=db.transaction('photos').objectStore('photos').count();query.onsuccess=()=>res(query.result);query.onerror=()=>rej(query.error);
    });
    const records=await store.getRecords();
    const tooMany=await store.saveCapture({...input,photos:Array(5).fill(input.photos[0])},inference).then(()=>false,error=>String(error).includes('four images'));
    const mib=1024*1024;
    const image=new File([new Uint8Array(9*mib)],'nine.jpg',{type:'image/jpeg'});
    const large=new File([new Uint8Array(10*mib+1)],'large.jpg',{type:'image/jpeg'});
    const exceedsLimit=(photos:File[], reason:string)=>store.saveCapture({...input,photos},inference).then(()=>false,error=>String(error).includes(reason));
    const perImage=await exceedsLimit([large],'10 MiB');
    const aggregate=await exceedsLimit([image,image,image],'24 MiB');
    await new Promise<void>((res,rej)=>{
      const tx=db.transaction('metadata','readwrite');
      tx.objectStore('metadata').put(Math.max(a.number,b.number),'last-record-number');
      tx.oncomplete=()=>res();tx.onabort=()=>rej(tx.error);
    });
    const retry=await store.saveCapture(input,inference,failedId);
    db.close();store.close();
    return {retrySameId:retry.id===failedId && retry.number===10,samples:initial.length,allSample:initial.every(r=>r.sample),photo:await recovered?.text(),increment:b.number-a.number,
      rejected,tooMany,perImage,aggregate,counts,records:records.length,firstState:a.syncState};
  });
  expect(result).toEqual({retrySameId:true,samples:7,allSample:true,photo:'photo evidence',increment:1,rejected:true,tooMany:true,perImage:true,aggregate:true,counts:2,records:9,firstState:'LOCAL_ONLY'});
  await page.close();
});

test('demo and partial receipt failures keep a retryable queue, only acknowledged records advance',async () => {
  const page=await freshPage();
  const result=await page.evaluate(async () => {
    const store=await window.field.createFieldStore();
    const [a,b]=(await store.getRecords()).filter(r=>r.siteId==='mechanical');
    const id=a!.id, other=b!.id;
    const at=new Date().toISOString();
    const receipt: CloudReceipt={reportId:'report',userId:'acknowledged-test-user',acknowledgedAt:at,defectIds:[id],revisions:{[id]:1}};
    const report: InspectionReport={id:receipt.reportId,siteId:'mechanical',createdAt:at,source:'local-demo',modelLabel:'Test fixture',
      title:'Review',summary:'Inspection',correlations:[],remediations:[{defectIds:[id],priority:'high',trade:'mechanical',action:'Review',costLow:1,costHigh:2}],limitations:[]};
    const cloud={...report,source:'firebase-cloud' as const,evidenceRevisions:{[id]:1}};
    await store.queue([id,id]);await store.queue([id]);await store.acceptReport({...report,id:'demo-1'});
    const demoRejected=await store.acceptReport(report,receipt).then(()=>false,()=>true);
    await store.recordFailure({[id]:1,'missing-since-request':1},'Network interruption');
    const retained=(await store.getRecords()).find(r=>r.id===id)!;
    const both={...receipt,defectIds:[id,other],revisions:{[id]:1,[other]:1}};
    const uncovered=await store.acceptReport(cloud,both).then(()=>false,()=>true);
    const extra={...cloud,evidenceRevisions:both.revisions,remediations:[{...report.remediations[0]!,defectIds:[id,other]}]};
    const partialRejected=await store.acceptReport(extra,both).then(()=>false,()=>true);
    const afterAbort=(await store.getRecords()).find(r=>r.id===id)!.syncState;
    await store.acceptReport(cloud,receipt);await store.acceptReport(cloud,receipt);await store.queue([id]);await store.recordFailure({[id]:1},'Late failure');
    const final=(await store.getRecords()).find(r=>r.id===id)!;
    const saved=await store.getLatestReport('mechanical');
    store.close();
    return {demoRejected,uncovered,retained:retained.syncState,attempts:retained.attempts,partialRejected,afterAbort,final:final.syncState,error:final.lastError ?? null,saved:saved?.id};
  });
  expect(result).toEqual({demoRejected:true,uncovered:true,retained:'QUEUED_CLOUD',attempts:1,partialRejected:true,afterAbort:'QUEUED_CLOUD',final:'SYNCED_FIRESTORE',error:null,saved:'report'});
  await page.close();
});

test('drawings parse, pin positions round-trip through zoom and drag, and markers select records',async () => {
  const page=await freshPage();
  const count=await page.evaluate(async () => {
    const store=await window.field.createFieldStore();
    const records=await store.getRecords();
    store.close();
    const board=window.field.createPinboard(document.querySelector<HTMLElement>('#drawing')!,{
      onPin:p=>{window.pinPosition=p;},onSelect:id=>{window.pinSelection=id;}
    });
    for (const plan of window.field.sitePlans) {
      const parsed=new DOMParser().parseFromString(plan.svg,'image/svg+xml');
      if (parsed.querySelector('parsererror')) throw new Error(plan.name+' invalid XML');
      board.render(plan,records,null,null);
    }
    board.render(window.field.sitePlans[0]!,records,null,null);
    window.board=board;
    return document.querySelectorAll('[data-pin-id]').length;
  });
  expect(count).toBe(3);
  await page.locator('[data-pin-id="sample-mechanical-3"]').click();
  expect(await page.evaluate(()=>window.pinSelection)).toBe('sample-mechanical-3');
  await page.locator('#drawing svg').focus();
  await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowDown');
  expect(await page.evaluate(()=>window.pinPosition)).toBeUndefined();
  await page.keyboard.press('Enter');
  expect(await page.evaluate(()=>window.pinPosition)).toEqual({x:.51,y:.51});
  await page.evaluate(()=>{delete window.pinPosition;window.board.zoom('in');});
  await page.mouse.move(350,220);await page.mouse.down();await page.mouse.move(320,230,{steps:5});await page.mouse.up();
  expect(await page.evaluate(()=>window.pinPosition)).toBeUndefined();
  const point=await page.evaluate(()=>{
    const matrix=document.querySelector('svg')!.getScreenCTM()!;
    const screen=new DOMPoint(500,300).matrixTransform(matrix);
    return {x:screen.x,y:screen.y};
  });
  await page.mouse.click(point.x,point.y);
  const pin=await page.evaluate(()=>window.pinPosition!);
  expect(pin.x).toBeCloseTo(.5,2);expect(pin.y).toBeCloseTo(300/610,2);
  await page.evaluate(()=>{window.board.zoom('fit');window.board.destroy();});
  expect(await page.locator('#drawing svg').count()).toBe(0);
  await page.close();
});

test('two independent database connections serialize the record counter and preserve each attachment',async () => {
  const page=await freshPage();
  const result=await page.evaluate(async () => {
    const stores=await Promise.all([window.field.createFieldStore(),window.field.createFieldStore()]);
    const first=(await stores[0]!.getRecords())[0]!;
    const inference:InferenceResult={data:first,source:'rules',modelLabel:'Test fixture',latencyMs:0};
    const captures=await Promise.all(Array.from({length:24},(_,i)=> {
      const text='Simultaneous capture '+i;
      return stores[i%2]!.saveCapture({siteId:'parking',position:{x:.5,y:.5},measurement:'',note:text,
        photos:[new File([text],'attachment.jpg',{type:'image/jpeg'})]},inference);
    }));
    const attachments=await Promise.all(captures.map(async record=>
      (await (await stores[1]!.getPhoto(record.photoIds[0]!))?.text()) === record.rawNote));
    const snapshots=await Promise.all(stores.map(store=>store.getRecords()));
    stores.forEach(store=>store.close());
    return {uniqueIds:new Set(captures.map(r=>r.id)).size,uniqueNumbers:new Set(captures.map(r=>r.number)).size,
      min:Math.min(...captures.map(r=>r.number)),max:Math.max(...captures.map(r=>r.number)),
      sameLedger:JSON.stringify(snapshots[0])===JSON.stringify(snapshots[1]),attachments:attachments.every(Boolean),total:snapshots[0]!.length};
  });
  expect(result).toEqual({uniqueIds:24,uniqueNumbers:24,min:8,max:31,sameLedger:true,attachments:true,total:31});
  await page.close();
});

test('independent drawing layers preserve reference scale, pins and visibility on site changes',async () => {
  const page=await freshPage();
  const outcomes=await page.evaluate(async () => {
    const store=await window.field.createFieldStore();
    const records=await store.getRecords();store.close();
    const surface=document.querySelector<HTMLElement>('#drawing')!;
    const board=window.field.createPinboard(surface,{onPin(){},onSelect(){}});
    const results:boolean[]=[];
    for (const plan of window.field.sitePlans) {
      board.render(plan,records,null,null);
      const bar=surface.querySelector<SVGGraphicsElement>('[data-scale-length]')!;
      // Validate the scale against the displayed dimension, independent of plan metadata.
      const mm=Number(surface.querySelector('.dimtxt')!.textContent!.replace(/\s/g,''));
      const segments=Array.from(bar.querySelectorAll('rect'));
      const measured=segments.reduce((sum,rect)=>sum+rect.width.baseVal.value,0);
      results.push(Math.abs(measured*mm/389-Number(bar.dataset.scaleMeters)*1000)<.01);
      const layerNodes=(which:string)=>Array.from(surface.querySelectorAll<SVGGraphicsElement>('[data-drawing-layer="'+which+'"]'));
      for (const which of ['equipment','services','grid'] as const) {
        const nodes=layerNodes(which);
        board.setLayer(which,false);
        results.push(nodes.length>0 && nodes.every(node=>getComputedStyle(node).display==='none'));
        results.push(getComputedStyle(bar).display!=='none' && surface.querySelectorAll('[data-pin-id]').length>=2);
        board.setLayer(which,true);
        results.push(nodes.every(node=>getComputedStyle(node).display!=='none'));
      }
      board.setLayer('grid',false);
      board.render(window.field.sitePlans.find(p=>p.id!==plan.id)!,records,null,null);
      results.push(layerNodes('grid').every(node=>getComputedStyle(node).display==='none'));
      board.setLayer('grid',true);
    }
    board.destroy();
    return results;
  });
  expect(outcomes.length).toBe(33);
  expect(outcomes.every(Boolean)).toBe(true);
  await page.close();
});

test('a delayed adapter receipt leaves a newer human review queued, including legacy records',async () => {
  const page=await freshPage();
  const result=await page.evaluate(async () => {
    const store=await window.field.createFieldStore();
    const observer=await window.field.createFieldStore();
    const [one,two]=(await store.getRecords()).filter(r=>r.siteId==='solar');
    const id=one!.id,other=two!.id;
    // Simulate the shape actually stored by the first release.
    const db=await new Promise<IDBDatabase>((res,rej)=>{
      const query=indexedDB.open('fieldpulse-field-log');
      query.onsuccess=()=>res(query.result);query.onerror=()=>rej(query.error);
    });
    await new Promise<void>((res,rej)=>{
      const tx=db.transaction('records','readwrite');
      const rows=tx.objectStore('records');
      const query=rows.get(id);
      query.onsuccess=()=>{const legacy=query.result;delete legacy.revision;rows.put(legacy);};
      tx.oncomplete=()=>res();tx.onabort=()=>rej(tx.error);
    });
    db.close();
    const get=async (key:string)=>(await observer.getRecords()).find(r=>r.id===key)!;
    const legacy=(await get(id)).revision;
    await store.queue([id,other]);
    const at=new Date().toISOString();
    const report:InspectionReport={id:'adapter-fixture-1',siteId:'solar',createdAt:at,source:'firebase-cloud',modelLabel:'Fixture',
      title:'Training report',summary:'Revision test',correlations:[],limitations:[],
      remediations:[{defectIds:[id,other],action:'Review',priority:'high',trade:'electrical',costLow:1,costHigh:2}]};
    const original:CloudReceipt={userId:'fixture-user',reportId:report.id,defectIds:[id,other],revisions:{[id]:1,[other]:1},acknowledgedAt:at};
    const marked=await observer.markReviewed(id);
    const future={...original,revisions:{[id]:2,[other]:99}};
    const badRevision=await store.acceptReport({...report,evidenceRevisions:future.revisions},future).then(()=>false,()=>true);
    const snap={...report,evidenceRevisions:original.revisions};
    // The human review produced v2 locally, but this report describes v1. A receipt
    // claiming v2 must not acknowledge either record in this batch.
    const mismatched=await store.acceptReport(snap,{...original,revisions:{[id]:2,[other]:1}})
      .then(()=>false,error=>String(error).includes('saved report snapshot'));
    const untouched=(await get(id)).syncState==='QUEUED_CLOUD' && (await get(other)).syncState==='QUEUED_CLOUD';
    const staleAccepted=await store.acceptReport(snap,original);
    const outstanding=await get(id),acked=await get(other);
    const changed=await observer.markReviewed(other);
    const reviewReplay=await observer.markReviewed(other);
    const requeued=await get(other);
    const laterAccepted=await store.acceptReport(snap,original);
    await store.recordFailure(original.revisions,"Obsolete failure");
    const staleReplay=await get(other);
    const updated={...report,id:'adapter-fixture-2',evidenceRevisions:{[id]:2,[other]:2}};
    const current={...original,reportId:updated.id,revisions:{[id]:2,[other]:2}};
    await store.acceptReport(updated,current);const confirmed=await store.acceptReport(updated,current);
    const latest=await get(id);
    store.close();observer.close();
    return {markResult:marked.reviewed && marked.revision===2 && changed.updatedAt===reviewReplay.updatedAt,
      staleSet:Object.keys(staleAccepted.acceptedRevisions).join()===other && !Object.keys(laterAccepted.acceptedRevisions).length,
      identicalReplay:confirmed.acceptedRevisions[id]===2 && confirmed.acceptedRevisions[other]===2,lateFailures:staleReplay.attempts,
      legacy,badRevision,mismatched,untouched,reviewed:outstanding.reviewed,revision:outstanding.revision,stale:outstanding.syncState,
      unchanged:acked.syncState,reviewUpdated:requeued.syncState,once:requeued.revision,replay:staleReplay.syncState,latest:latest.syncState};
  });
  expect(result).toEqual({markResult:true,staleSet:true,identicalReplay:true,lateFailures:0,legacy:1,badRevision:true,mismatched:true,untouched:true,reviewed:true,revision:2,stale:'QUEUED_CLOUD',unchanged:'SYNCED_FIRESTORE',
    reviewUpdated:'QUEUED_CLOUD',once:2,replay:'QUEUED_CLOUD',latest:'SYNCED_FIRESTORE'});
  await page.close();
});

test('offline export snapshots include another connection’s committed row and photo even when the displayed ledger is stale',async () => {
  const page=await freshPage();
  await page.context().setOffline(true);
  const download=page.waitForEvent('download');
  const expected=await page.evaluate(async () => {
    const reader=await window.field.createFieldStore();
    const writer=await window.field.createFieldStore();
    const site=window.field.sitePlans[0]!;
    const shown=await reader.getExportSnapshot(site.id);
    const sample=shown.records[0]!;
    const report:InspectionReport={id:'second-tab-review',siteId:site.id,createdAt:new Date().toISOString(),source:'local-demo',
      modelLabel:'Fixture',title:'Local inspection review',summary:'Prepared before the new observation',correlations:[],limitations:[],
      evidenceRevisions:Object.fromEntries(shown.records.map(r=>[r.id,r.revision])),
      remediations:shown.records.map(r=>({defectIds:[r.id],priority:r.severity,action:'Review',trade:r.trade,costLow:1,costHigh:3}))};
    await writer.acceptReport(report);
    const photo=new File([new Uint8Array([0,255,128,37,9])],'valve-bracket.png',{type:'image/png'});
    const added=await writer.saveCapture({siteId:site.id,position:sample.position,note:'Seal inspection',measurement:'2 mm',photos:[photo]},
      {data:sample,source:'rules',latencyMs:1,modelLabel:'Test fixture'});
    writer.close();
    const captured=await reader.getExportSnapshot(site.id);
    await window.field.exportEvidenceBundle(captured.records,site,captured.report,id=>reader.getPhoto(id),captured.asOf);
    reader.close();
    return {oldCount:shown.records.length,newCount:captured.records.length,stale:!shown.records.some(r=>r.id===added.id),
      current:captured.records.some(r=>r.id===added.id),oldReport:shown.report?.id ?? null,newReport:captured.report?.id,asOf:captured.asOf,id:added.id};
  });
  expect(expected).toMatchObject({oldCount:3,newCount:4,stale:true,current:true,oldReport:null,newReport:'second-tab-review'});
  const file=await download;
  expect(file.suggestedFilename()).toMatch(/^FieldPulse-M-101-\d{4}-\d{2}-\d{2}-evidence\.zip$/);
  const path=await file.path();
  expect(path).toBeTruthy();
  const buffer=await Bun.file(path!).arrayBuffer();
  expect(new DataView(buffer).getUint32(0,true)).toBe(0x04034b50);
  const unzip=Bun.which('unzip');
  if (unzip) {
    expect(Bun.spawnSync([unzip,'-t',path!]).exitCode).toBe(0);
    const manifest=JSON.parse(Bun.spawnSync([unzip,'-p',path!,'manifest.json']).stdout.toString());
    expect(manifest.snapshotAsOf).toBe(expected.asOf);
    expect(manifest.recordCount).toBe(expected.newCount);
    expect(manifest.attachments[0].recordId).toBe(expected.id);
    const ledger=JSON.parse(Bun.spawnSync([unzip,'-p',path!,'ledger.json']).stdout.toString());
    expect(ledger.snapshotAsOf).toBe(expected.asOf);
    expect(ledger.report.id).toBe(expected.newReport);
    const html=Bun.spawnSync([unzip,'-p',path!,'report.html']).stdout.toString();
    expect(html).toContain(expected.asOf);
    expect(html).toContain('data-coverage="stale"');
    expect(html).toContain('Only in exported ledger</dt><dd>1</dd>');
    expect(manifest.attachments[0].originalName).toBe('valve-bracket.png');
    expect([...Bun.spawnSync([unzip,'-p',path!,manifest.attachments[0].path]).stdout]).toEqual([0,255,128,37,9]);
  }
  await page.close();
});

test('same draft UUID across connections replays its first capture and rejects changed evidence',async () => {
  const page=await freshPage();
  const result=await page.evaluate(async () => {
    const first=await window.field.createFieldStore();
    const second=await window.field.createFieldStore();
    const seed=(await first.getRecords())[0]!;
    const id=crypto.randomUUID();
    const size=300_000;
    const image=(last:number,name='bearing.jpg',type='image/jpeg')=>{
      const bytes=new Uint8Array(size);
      bytes[size-1]=last;
      return new File([bytes],name,{type,lastModified:1});
    };
    const evidence=[image(17),image(23,'guard.png','image/png')];
    const draft:CaptureInput={siteId:'mechanical',position:{x:.321,y:.456},note:'Original observation',measurement:'3 mm',photos:evidence};
    const inference:InferenceResult={data:seed,source:'rules',latencyMs:2,modelLabel:'First model'};
    const retries=await Promise.all(Array.from({length:8},(_,i)=>
      (i%2 ? first : second).saveCapture(draft,inference,i%2 ? id : id.toUpperCase())));
    const stable=retries.every(record=>JSON.stringify(record)===JSON.stringify(retries[0]));
    const original=retries[0]!;
    await second.markReviewed(id);
    const changedInference={...inference,modelLabel:'Retry model',data:{...seed,title:'Alternative classification'}};
    const resumed=await first.saveCapture({...draft,photos:[image(17),image(23,'guard.png','image/png')]},changedInference,id);
    const variants:CaptureInput[]=[
      {...draft,note:'Edited'},{...draft,measurement:'4 mm'},{...draft,siteId:'solar'},{...draft,position:{x:.322,y:.456}},
      {...draft,sample:true},{...draft,photos:evidence.slice(1)},{...draft,photos:[...evidence].reverse()},
      {...draft,photos:[image(17,'renamed.jpg'),evidence[1]!]},{...draft,photos:[image(17,'bearing.jpg','image/png'),evidence[1]!]},
      {...draft,photos:[image(18),evidence[1]!]},{...draft,photos:[evidence[0]!,image(24,'guard.png','image/png')]},
    ];
    const conflicts=await Promise.all(variants.map(v=>first.saveCapture(v,changedInference,id).then(()=>false,error=>String(error).includes('different field evidence'))));
    const invalid=await second.saveCapture(draft,inference,'invalid').then(()=>false,error=>String(error).includes('UUID'));
    const extra=await second.saveCapture({...draft,photos:[]},inference);
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{
      const r=indexedDB.open('fieldpulse-field-log');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
    });
    const count=await new Promise<number>((resolve,reject)=>{
      const r=db.transaction('photos').objectStore('photos').count();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
    });
    const originalBytes=new Uint8Array(await (await first.getPhoto(original.photoIds[0]!))!.arrayBuffer());
    const total=(await first.getRecords()).length;
    db.close();first.close();second.close();
    return {stable,idMatches:original.id===id,replayed:resumed.modelLabel,reviewed:resumed.reviewed,revision:resumed.revision,
      allConflicts:conflicts.every(Boolean),invalid,number:original.number,next:extra.number,count,total,lastByte:originalBytes[size-1]};
  });
  expect(result).toEqual({stable:true,idMatches:true,replayed:'First model',reviewed:true,revision:2,
    allConflicts:true,invalid:true,number:8,next:9,count:2,total:9,lastByte:17});
  await page.close();
});

test('overlapping pin taps use screen distance at each zoom and keyboard activation chooses one record',async () => {
  const page=await freshPage();
  async function setup(groups:boolean,showNearby:boolean) {
    await page.evaluate(async ({groups,showNearby})=>{
      window.board?.destroy();
      const store=await window.field.createFieldStore();
      const site=window.field.sitePlans[0]!;
      const sample=(await store.getRecords()).find(r=>r.siteId===site.id)!;
      store.close();
      window.pinGroups=[];
      delete window.pinPosition;delete window.pinSelection;
      const same=Object.freeze({x:.5,y:.5});
      const ledger=[
        {...sample,id:'newer',number:9,position:same},
        {...sample,id:'other-site',number:1,siteId:'solar' as const,position:same},
        {...sample,id:'older',number:2,position:same},
        {...sample,id:'nearby',number:5,position:Object.freeze({x:.53,y:.5})},
      ];
      const shown=ledger.filter(r=>showNearby || r.id!=='nearby');
      window.board=window.field.createPinboard(document.querySelector<HTMLElement>('#drawing')!,{
        onSelect:id=>{window.pinSelection=id;window.board.render(site,shown,id,null);},
        onPin:p=>{window.pinPosition=p;},
        onSelectGroup:groups ? ids=>window.pinGroups!.push(ids) : undefined,
      });
      window.board.render(site,shown,null,null);
    },{groups,showNearby});
  }
  async function tap(x:number) {
    const point=await page.evaluate(x=>{
      const matrix=document.querySelector<SVGSVGElement>('#drawing svg')!.getScreenCTM()!;
      const p=new DOMPoint(x,305).matrixTransform(matrix);
      return {x:p.x,y:p.y};
    },x);
    await page.mouse.click(point.x,point.y);
  }
  await setup(true,true);
  await tap(500);
  expect(await page.evaluate(()=>window.pinGroups)).toEqual([['older','nearby','newer']]);
  expect(await page.evaluate(()=>window.pinSelection)).toBeUndefined();
  await page.evaluate(()=>window.board.zoom('in'));
  await tap(500);
  expect(await page.evaluate(()=>window.pinGroups?.at(-1))).toEqual(['older','newer']);
  await tap(530);
  expect(await page.evaluate(()=>window.pinSelection)).toBe('nearby');
  expect(await page.evaluate(()=>window.pinPosition)).toBeUndefined();
  for (const [id,key] of [['older','Enter'],['newer','Space']] as const) {
    await page.locator('[data-pin-id="'+id+'"]').focus();
    await page.keyboard.press(key);
    expect(await page.evaluate(()=>window.pinSelection)).toBe(id);
    expect(await page.locator('[data-pin-id]').last().getAttribute('data-pin-id')).toBe(id);
    expect(await page.evaluate(()=>document.activeElement?.getAttribute('data-pin-id'))).toBe(id);
  }
  expect(await page.evaluate(()=>window.pinGroups?.length)).toBe(2);
  expect(await page.locator('[data-pin-id="nearby"]').getAttribute('transform')).toBe('translate(530 305)');
  await setup(true,false);
  await tap(500);
  expect(await page.evaluate(()=>window.pinGroups)).toEqual([['older','newer']]);
  await setup(false,false);
  await tap(500);
  expect(await page.evaluate(()=>window.pinSelection)).toBe('older');
  expect(await page.evaluate(()=>window.pinGroups)).toEqual([]);
  await page.close();
});

test('marker sizing stays 44 CSS pixels through first paint, hidden resize, zoom and pan',async()=>{
  const page=await freshPage();
  const initial=await page.evaluate(async()=>{
    const store=await window.field.createFieldStore();
    const sample=(await store.getRecords()).find(r=>r.siteId==='mechanical')!;
    store.close();
    const surface=document.querySelector<HTMLElement>('#drawing')!;
    surface.style.width='820.5px';surface.style.height='282.5px';
    window.board=window.field.createPinboard(surface,{onSelect:id=>{window.pinSelection=id;},onPin:p=>{window.pinPosition=p;}});
    window.board.render(window.field.sitePlans[0]!,[{...sample,id:'sized-pin',position:Object.freeze({x:.58,y:.45})}],null,null);
    // Measure synchronously before ResizeObserver has delivered its initial entry.
    const box=surface.querySelector('circle[fill="transparent"]')!.getBoundingClientRect();
    const observer=new MutationObserver(()=>{});
    observer.observe(surface,{subtree:true,attributes:true,attributeFilter:['viewBox','data-zoom','transform']});
    window.board.zoom('fit');
    const unchangedFitWrites=observer.takeRecords().map(record=>record.attributeName);
    observer.disconnect();
    return {w:box.width,h:box.height,unchangedFitWrites};
  });
  expect(initial.w).toBeCloseTo(44,4);expect(initial.h).toBeCloseTo(44,4);
  expect(initial.unchangedFitWrites).toEqual([]);
  const target=page.locator('[data-pin-id="sized-pin"] circle[fill="transparent"]');
  const measure=()=>target.evaluate(el=>{
    const box=el.getBoundingClientRect();
    const svg=el.closest('svg')!;
    const desired=new DOMPoint(580,274.5).matrixTransform(svg.getScreenCTM()!);
    return {w:box.width,h:box.height,dx:box.x+box.width/2-desired.x,dy:box.y+box.height/2-desired.y};
  });
  async function checkSizeAndPlacement() {
    const box=await measure();
    expect(box.w).toBeCloseTo(44,3);expect(box.h).toBeCloseTo(44,3);
    expect(box.dx).toBeCloseTo(0,3);expect(box.dy).toBeCloseTo(0,3);
  }
  await page.evaluate(async()=>{
    const frame=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
    const surface=document.querySelector<HTMLElement>('#drawing')!;
    surface.style.display='none';await frame();await frame();
    window.board.zoom('in');
    surface.style.width='330.25px';surface.style.height='563.75px';surface.style.display='';
    await frame();await frame();
  });
  await checkSizeAndPlacement();
  await page.evaluate(()=>window.board.zoom('in'));
  await checkSizeAndPlacement();
  const before=await page.locator('#drawing svg').getAttribute('viewBox');
  await page.evaluate(()=>{
    const marker=document.querySelector<SVGGElement>('[data-marker-symbol]')!;
    const observer=new MutationObserver(records=>{if(records.length)marker.dataset.rewritten='true';});
    observer.observe(marker,{attributes:true,attributeFilter:['transform']});
    const surface=document.querySelector<HTMLElement>('#drawing')!;
    observer.observe(surface,{attributes:true,attributeFilter:['data-zoom']});
  });
  await page.mouse.move(150,275);await page.mouse.down();await page.mouse.move(170,280,{steps:6});await page.mouse.up();
  expect(await page.locator('#drawing svg').getAttribute('viewBox')).not.toBe(before);
  await checkSizeAndPlacement();
  expect(await page.locator('[data-marker-symbol]').getAttribute('data-rewritten')).toBeNull();
  expect(await page.locator('[data-pin-id="sized-pin"]').getAttribute('transform')).toBe('translate(580 274.5)');
  await page.close();
});

test('durable human triage corrections preserve evidence, reject concurrent overwrites, and retain replay at the history cap',async()=>{
  const page=await freshPage();
  const result=await page.evaluate(async()=>{
    const a=await window.field.createFieldStore(), b=await window.field.createFieldStore();
    const seed=(await a.getRecords())[0]!;
    const inference:InferenceResult={data:{...seed,title:'Local assessment',severity:'medium',trade:'electrical',
      codeCategory:'Specific model category',safetyAction:'Specific model advice',reasoning:'Original explanation',confidence:.72},
      source:'browser-model',modelLabel:'Model fixture',latencyMs:7};
    const raw={siteId:'mechanical' as const,position:{x:.234,y:.567},note:'Photograph of the observed cover',measurement:'2 mm',
      photos:[new File([new Uint8Array([0,255,7,42])],'original.png',{type:'image/png'})]};
    const created=await a.saveCapture(raw,inference), id=created.id;
    const at=new Date().toISOString(),reportId='correction-fixture';
    const receipt:CloudReceipt={reportId,userId:'fixture',acknowledgedAt:at,defectIds:[id],revisions:{[id]:1}};
    await a.queue([id]);
    const report:InspectionReport={id:reportId,siteId:raw.siteId,createdAt:at,source:'firebase-cloud',modelLabel:'Fixture',title:'Recorded',
      summary:'Fixture',correlations:[],limitations:[],evidenceRevisions:{[id]:1},remediations:[{defectIds:[id],priority:'medium',trade:'electrical',
        action:'Review',costLow:1,costHigh:2}]};
    await a.acceptReport(report,receipt);
    const left={correctionId:crypto.randomUUID(),expectedRevision:1,severity:'high' as const,trade:'structural' as const,reason:'  Site inspection A  '};
    const right={correctionId:crypto.randomUUID(),expectedRevision:1,severity:'low' as const,trade:'plumbing' as const,reason:'  Site inspection B  '};
    const outcomes=await Promise.allSettled([a.correctTriage(id,left),b.correctTriage(id,right)]);
    const read=async()=>(await b.getRecords()).find(r=>r.id===id)!;
    const first=await read();
    const input=first.severity==='high' ? left : right;
    await a.acceptReport(report,receipt);
    const afterOldReceipt=await read();
    const identical={...input,correctionId:input.correctionId.toUpperCase(),reason:input.reason.trim()};
    const initialReplay=await b.correctTriage(id,identical);
    const mismatched=await a.correctTriage(id,{...input,reason:'Different'}).then(()=>false,error=>String(error).includes('another review'));
    const second={correctionId:crypto.randomUUID(),expectedRevision:2,severity:'critical' as const,trade:'electrical' as const,reason:'Identified contact hazard'};
    const badReason=await b.correctTriage(id,{...second,reason:'   '}).then(()=>false,()=>true);
    const longReason=await b.correctTriage(id,{...second,reason:'x'.repeat(501)}).then(()=>false,()=>true);
    const noChange=await b.correctTriage(id,{...second,severity:first.severity,trade:first.trade}).then(()=>false,()=>true);
    // Simulate a real transaction abort after the corrected record is scheduled to be written.
    const put=IDBObjectStore.prototype.put;
    let aborted=false;
    try {
      IDBObjectStore.prototype.put=function(value:unknown,key?:IDBValidKey){
        const request=key===undefined ? put.call(this,value) : put.call(this,value,key);
        if (this.name==='records') this.transaction.abort();
        return request;
      };
      aborted=await a.correctTriage(id,second).then(()=>false,()=>true);
    } finally { IDBObjectStore.prototype.put=put; }
    const rolledBack=JSON.stringify(await read())===JSON.stringify(first);
    let record=await a.correctTriage(id,second);
    const afterLater=await a.correctTriage(id,identical);
    for (let index=2;index<32;index++) {
      record=await a.correctTriage(id,{correctionId:crypto.randomUUID(),expectedRevision:record.revision,
        severity:record.severity==='high'?'medium':'high',trade:record.trade,reason:'Supervisor follow-up '+index});
    }
    const atCap=await b.correctTriage(id,identical);
    const capped=await b.correctTriage(id,{...second,correctionId:crypto.randomUUID(),expectedRevision:atCap.revision,
      severity:'critical',reason:'Further review'}).then(()=>false,error=>String(error).includes('32 corrections'));
    const final=await read();
    const bytes=new Uint8Array(await (await b.getPhoto(final.photoIds[0]!))!.arrayBuffer());
    a.close();b.close();
    return {winnerCount:outcomes.filter(r=>r.status==='fulfilled').length,firstRevision:first.revision,original:first.triageReview?.original,
      normalized:first.triageReview?.changes[0]?.reason===input.reason.trim(),prior:afterOldReceipt.syncState,reviewed:first.reviewed,
      initialReplay:initialReplay.revision,mismatched,badReason,longReason,noChange,aborted,rolledBack,laterReplay:afterLater.revision,
      capReplay:atCap.revision,capped,finalRevision:final.revision,changes:final.triageReview?.changes.length,
      sameOriginal:JSON.stringify(first.triageReview?.original)===JSON.stringify(final.triageReview?.original),
      sameRaw:final.rawNote===raw.note && final.measurement===raw.measurement && final.reasoning===inference.data.reasoning &&
        final.confidence===inference.data.confidence && JSON.stringify(final.position)===JSON.stringify(raw.position) &&
        final.source===inference.source && final.modelLabel===inference.modelLabel && final.latencyMs===inference.latencyMs &&
        final.photoIds[0]===created.photoIds[0],bytes:[...bytes]};
  });
  expect(result).toEqual({winnerCount:1,firstRevision:2,original:{severity:'medium',trade:'electrical',codeCategory:'Specific model category',
    safetyAction:'Specific model advice'},normalized:true,prior:'QUEUED_CLOUD',reviewed:true,initialReplay:2,mismatched:true,
    badReason:true,longReason:true,noChange:true,aborted:true,rolledBack:true,laterReplay:3,capReplay:33,capped:true,
    finalRevision:33,changes:32,sameOriginal:true,sameRaw:true,bytes:[0,255,7,42]});
  await page.close();
});

test('photo callouts share triage revisions across writers, preserve originals and replay at both limits',async()=>{
  const page=await freshPage();
  const result=await page.evaluate(async()=>{
    const a=await window.field.createFieldStore(), b=await window.field.createFieldStore();
    const inference:InferenceResult={data:{title:'Inspection photo',severity:'medium',trade:'general',codeCategory:'Attachment',
      safetyAction:'Review the attachment',reasoning:'Inspect visually',confidence:.7},source:'rules',latencyMs:1,modelLabel:'Local fixture'};
    const photos=[0,1,2,3].map(i=>new File([new Uint8Array([255,0,i,33])],i+'.png',{type:'image/png'}));
    const draft:CaptureInput={siteId:'parking',position:{x:.3,y:.4},photos,note:'Joint movement',measurement:'2 mm'};
    const created=await a.saveCapture(draft,inference), id=created.id;
    const photoId=created.photoIds[0]!;
    const read=async()=>(await b.getRecords()).find(r=>r.id===id)!;
    const rejected=(promise:Promise<unknown>)=>promise.then(()=>'',err=>String(err));
    const time=new Date().toISOString(), reportId='callout-receipt-fixture';
    const receipt:CloudReceipt={reportId,userId:'fixture',acknowledgedAt:time,defectIds:[id],revisions:{[id]:1}};
    await a.queue([id]);
    const report:InspectionReport={id:reportId,siteId:draft.siteId,createdAt:time,source:'firebase-cloud',modelLabel:'Fixture',title:'Fixture',summary:'Fixture',
      evidenceRevisions:{[id]:1},correlations:[],limitations:[],remediations:[{defectIds:[id],priority:'medium',trade:'general',action:'Review',costLow:1,costHigh:2}]};
    await a.acceptReport(report,receipt);
    const first={calloutId:crypto.randomUUID(),expectedRevision:1,position:{x:0,y:1},text:'  Joint edge  ',photoId};
    const stored=await a.addPhotoCallout(id,first);
    await a.acceptReport(report,receipt);
    const afterReceipt=(await read()).syncState;
    const left={...first,expectedRevision:2,calloutId:crypto.randomUUID(),text:'Surface abrasion',position:{x:.5,y:0}};
    const right={expectedRevision:2,correctionId:crypto.randomUUID(),severity:'critical' as const,trade:'structural' as const,reason:'Reviewed on site'};
    const collisionA=await rejected(b.correctTriage(id,{...right,correctionId:first.calloutId}));
    const raced=await Promise.allSettled([a.addPhotoCallout(id,left),b.correctTriage(id,right)]);
    const beforeRetry=await read();
    // Both independent operations can commit once their authors observe the current evidence revision.
    const afterRace=raced[0]!.status==='fulfilled' ? await b.correctTriage(id,{...right,expectedRevision:3}) :
      await a.addPhotoCallout(id,{...left,expectedRevision:3});
    const collisionB=await rejected(a.addPhotoCallout(id,{...left,calloutId:right.correctionId}));
    const replay={...first,calloutId:first.calloutId.toUpperCase(),text:first.text.trim()};
    const replayAfterTriage=await b.addPhotoCallout(id,replay);
    const conflict=await rejected(a.addPhotoCallout(id,{...first,position:{x:.1,y:1}}));
    const elsewhere=await a.saveCapture(draft,inference);
    const foreign=await rejected(a.addPhotoCallout(id,{...left,photoId:elsewhere.photoIds[0]!,calloutId:crypto.randomUUID(),expectedRevision:4}));
    const proposed={...left,calloutId:crypto.randomUUID(),expectedRevision:4};
    const invalid=await Promise.all([a.addPhotoCallout(id,{...proposed,text:'   '}),a.addPhotoCallout(id,{...proposed,text:'x'.repeat(121)}),
      a.addPhotoCallout(id,{...proposed,position:{x:NaN,y:0}}),a.addPhotoCallout(id,{...proposed,position:{x:0,y:1.01}})].map(rejected));
    const afterInvalid=await read();
    let current=afterInvalid;
    for (const pid of created.photoIds) {
      while ((current.photoCallouts?.filter(point=>point.photoId===pid).length ?? 0)<8) {
        current=await b.addPhotoCallout(id,{...first,photoId:pid,calloutId:crypto.randomUUID(),expectedRevision:current.revision,text:'Point '+current.revision});
      }
      if (pid===photoId) {
        const error=await rejected(a.addPhotoCallout(id,{...proposed,expectedRevision:current.revision}));
        if (!error.includes('8 callouts')) throw new Error('Per-photo limit failed: '+error);
      }
    }
    const limit=await rejected(a.addPhotoCallout(id,{...proposed,expectedRevision:current.revision}));
    const atCap=await a.addPhotoCallout(id,replay);
    const reopened=await window.field.createFieldStore();
    const snapshot=await reopened.getExportSnapshot('parking');
    const durable=snapshot.records.find(r=>r.id===id)!;
    const originalBytes=await Promise.all(durable.photoIds.map(async pid=>[...new Uint8Array(await (await reopened.getPhoto(pid))!.arrayBuffer())]));
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{
      const req=indexedDB.open('fieldpulse-field-log');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
    // Simulate an unavailable original without removing the attachment ID from its observation.
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction('photos','readwrite');tx.objectStore('photos').delete(elsewhere.photoIds[0]!);
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);
    });
    const missing=await rejected(a.addPhotoCallout(elsewhere.id,{...first,photoId:elsewhere.photoIds[0]!}));
    const untouched=(await b.getRecords()).find(r=>r.id===elsewhere.id)!;
    db.close();a.close();b.close();reopened.close();
    return {reviewed:stored.reviewed,afterReceipt,point:stored.photoCallouts?.[0],firstId:first.calloutId,photoId,
      winners:raced.filter(r=>r.status==='fulfilled').length,firstRaceRevision:beforeRetry.revision,bothReview:afterRace.reviewed,
      revisions:[...afterRace.photoCallouts!.map(p=>p.expectedRevision),...afterRace.triageReview!.changes.map(c=>c.expectedRevision)].sort(),
      replayRevision:replayAfterTriage.revision,collisionA,collisionB,conflict,foreign,invalid:invalid.every(Boolean),
      rolledBack:JSON.stringify(afterInvalid)===JSON.stringify(afterRace),limit,replayAtCap:atCap.revision,
      finalRevision:durable.revision,count:durable.photoCallouts?.length,raw:durable.rawNote,originalBytes,missing,untouched:untouched.revision};
  });
  expect(result.reviewed).toBe(false);
  expect(result.afterReceipt).toBe('QUEUED_CLOUD');
  expect(result.point).toMatchObject({calloutId:result.firstId,expectedRevision:1,photoId:result.photoId,position:{x:0,y:1},text:'Joint edge'});
  expect(Number.isFinite(Date.parse(result.point!.appliedAt))).toBe(true);
  expect(result.winners).toBe(1);
  expect(result.firstRaceRevision).toBe(3);
  expect(result.bothReview).toBe(true);
  expect(result.revisions).toEqual([1,2,3]);
  expect(result.replayRevision).toBe(4);
  expect(result.collisionA).toContain('photo callout');
  expect(result.collisionB).toContain('triage correction');
  expect(result.conflict).toContain('another photo note');
  expect(result.foreign).toContain('original photo');
  expect(result.invalid).toBe(true);
  expect(result.rolledBack).toBe(true);
  expect(result.limit).toContain('32 photo callouts');
  expect(result.replayAtCap).toBe(34);
  expect(result.finalRevision).toBe(34);
  expect(result.count).toBe(32);
  expect(result.raw).toBe('Joint movement');
  expect(result.originalBytes).toEqual([0,1,2,3].map(i=>[255,0,i,33]));
  expect(result.missing).toContain('original photo');
  expect(result.untouched).toBe(1);
  await page.close();
});

test('atomic report acceptance rolls back interrupted writes and protects accepted bodies from mutation and conflicting replays',async()=>{
  const page=await freshPage();
  const result=await page.evaluate(async()=>{
    const store=await window.field.createFieldStore(), observer=await window.field.createFieldStore();
    const [one,two]=(await store.getRecords()).filter(r=>r.siteId==='mechanical');
    const id=one!.id, other=two!.id;
    const at='2026-11-25T12:00:00.000Z';
    const revisions={[id]:1,[other]:1};
    const original:InspectionReport={id:'atomic-fixture',siteId:'mechanical',source:'firebase-cloud',title:'Accepted review',
      summary:'Original report',createdAt:at,limitations:['First limitation','Second limitation'],correlations:[],modelLabel:'Adapter fixture',
      evidenceRevisions:revisions,remediations:[{defectIds:[id,other],trade:'general',priority:'medium',action:'Review',costLow:1,costHigh:8}]};
    const receipt:CloudReceipt={userId:'fixture',reportId:original.id,acknowledgedAt:at,defectIds:[id,other],revisions};
    const rejected=(p:Promise<unknown>)=>p.then(()=>false,()=>true);
    const prior={...original,id:'prior',source:'local-demo' as const,createdAt:'2026-11-24T12:00:00.000Z'};
    await store.queue([id,other]);
    const demo=await store.acceptReport(prior);
    const getState=async()=>(await observer.getRecords()).filter(r=>r.id===id||r.id===other).map(r=>r.syncState);
    const before=await getState();
    // Abort on the second record write, after the report and first queued revision have been scheduled.
    const put=IDBObjectStore.prototype.put;
    let writes=0,reportScheduled=false,aborted=false;
    try {
      IDBObjectStore.prototype.put=function(value:unknown,key?:IDBValidKey) {
        const req=key===undefined ? put.call(this,value) : put.call(this,value,key);
        if (this.name==='reports') reportScheduled=true;
        if (this.name==='records' && ++writes===2) this.transaction.abort();
        return req;
      };
      aborted=await rejected(store.acceptReport(original,receipt));
    } finally { IDBObjectStore.prototype.put=put; }
    const rolledBack=await observer.getLatestReport('mechanical');
    const afterAbort=await getState();
    const noReceipt=await rejected(store.acceptReport(original));
    const wrongId=await rejected(store.acceptReport(original,{...receipt,reportId:'elsewhere'}));
    const wrongSite=await rejected(store.acceptReport({...original,siteId:'solar'},receipt));
    const invalidMap=await rejected(store.acceptReport({...original,evidenceRevisions:undefined},receipt));
    const emptyAction=await rejected(store.acceptReport({...original,remediations:[...original.remediations,{...original.remediations[0]!,defectIds:[]}]},receipt));
    const repeated=await rejected(store.acceptReport({...original,remediations:[{...original.remediations[0]!,defectIds:[id,other,id]}]},receipt));
    const missing='unknown-observation';
    const missingRecord=await rejected(store.acceptReport({...original,evidenceRevisions:{[id]:1,[missing]:1},
      remediations:[{...original.remediations[0]!,defectIds:[id,missing]}]}, {...receipt,revisions:{[id]:1,[missing]:1},defectIds:[id,missing]}));
    const mutable=structuredClone(original),ack=structuredClone(receipt);
    const inFlight=store.acceptReport(mutable,ack);
    mutable.summary='Late edit';mutable.remediations[0]!.costHigh=999;mutable.evidenceRevisions![id]=99;
    ack.defectIds.splice(0);ack.revisions[other]=99;
    const accepted=await inFlight;
    const reordered={...original,evidenceRevisions:{[other]:1,[id]:1}};
    const replay=await observer.acceptReport(reordered,receipt);
    const badCost=await rejected(observer.acceptReport({...original,remediations:[{...original.remediations[0]!,costHigh:999}]},receipt));
    const badOrder=await rejected(observer.acceptReport({...original,limitations:[...original.limitations].reverse()},receipt));
    accepted.report.summary='Caller editing returned copy';
    const stable=await observer.getLatestReport('mechanical');

    // Stored, pre-snapshot reports may only gain a verified map with an identical body.
    const legacy={...original,id:'legacy',createdAt:'2026-11-26T12:00:00.000Z'};
    const {evidenceRevisions:unused,...withoutMap}=legacy;
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{
      const req=indexedDB.open('fieldpulse-field-log');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction('reports','readwrite');tx.objectStore('reports').add(withoutMap);
      tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);
    });
    db.close();
    const legacyAck={...receipt,reportId:legacy.id};
    const badEnrichment=await rejected(store.acceptReport({...legacy,title:'Replacement title'},legacyAck));
    const unchanged=await observer.getLatestReport('mechanical');
    const enriched=await store.acceptReport(legacy,legacyAck);
    const persisted=await observer.getLatestReport('mechanical');
    store.close();observer.close();
    return {before,afterAbort,reportScheduled,writes,aborted,rolledBack:rolledBack?.id,demo:Object.keys(demo.acceptedRevisions).length,
      emptyAction,repeated,noReceipt,wrongId,wrongSite,invalidMap,missingRecord,accepted:accepted.acceptedRevisions,replay:replay.acceptedRevisions,id,other,
      badCost,badOrder,stable:stable?.summary,high:stable?.remediations[0]?.costHigh,badEnrichment,legacyUnchanged:unchanged?.evidenceRevisions===undefined,
      enriched:enriched.report.evidenceRevisions,persisted:persisted?.evidenceRevisions};
  });
  expect(result.before).toEqual(['QUEUED_CLOUD','QUEUED_CLOUD']);
  expect(result.afterAbort).toEqual(result.before);
  expect(result.demo).toBe(0);
  expect(result.aborted && result.reportScheduled && result.writes===2).toBe(true);
  expect(result.rolledBack).toBe('prior');
  expect(result.noReceipt && result.wrongId && result.wrongSite && result.invalidMap && result.missingRecord).toBe(true);
  expect(result.emptyAction && result.repeated).toBe(true);
  const exact={[result.id]:1,[result.other]:1};
  expect(result.accepted).toEqual(exact);
  expect(result.replay).toEqual(exact);
  expect(result.badCost && result.badOrder).toBe(true);
  expect(result.stable).toBe('Original report');
  expect(result.high).toBe(8);
  expect(result.badEnrichment && result.legacyUnchanged).toBe(true);
  expect(result.enriched).toEqual(exact);
  expect(result.persisted).toEqual(exact);
  await page.close();
});

test('transient ruler measures across pins and viewport changes, ignoring pan, pinch and cancelled contacts',async()=>{
  const page=await freshPage();
  await page.evaluate(async()=>{
    const field=window.field, plan=field.sitePlans[0]!, host=document.querySelector<HTMLElement>('#drawing')!;
    host.style.cssText='width:1000px;height:610px';
    const store=await field.createFieldStore(),sample=(await store.getRecords())[0]!;store.close();
    const records=['left','right'].map((id,index)=>({...sample,id,number:index+1,siteId:plan.id,position:{x:.3,y:.5}}));
    window.measurements=[];window.pinGroups=[];
    window.board=field.createPinboard(host,{
      onPin:p=>{window.pinPosition=p;},onSelect:id=>{window.pinSelection=id;},onSelectGroup:ids=>window.pinGroups!.push(ids),
      onMeasure:measurement=>{
        window.measurements.push(structuredClone(measurement));
        if (measurement?.start) measurement.start.x=1;
      }
    });
    window.board.render(plan,records,null,null);
  });
  const states=()=>page.evaluate(()=>window.measurements);
  const latest=async()=>(await states()).at(-1);
  const screen=(p:Position)=>page.evaluate(p=>{
    const svg=document.querySelector<SVGSVGElement>('#drawing svg')!;
    const at=new DOMPoint(p.x*1000,p.y*610).matrixTransform(svg.getScreenCTM()!);
    return {x:at.x,y:at.y};
  },p);
  const tap=async(p:Position)=>{const at=await screen(p);await page.mouse.click(at.x,at.y);};
  expect(await states()).toEqual([]);
  await page.evaluate(()=>window.board.setMeasuring(true));
  await tap({x:.31,y:.5}); // Inside both 44px pin targets; take the actual tap, not a pin center.
  expect(await latest()).toEqual({start:{x:.31,y:.5},end:null,meters:null});
  const svg=page.locator('#drawing svg');
  await page.evaluate(()=>window.board.zoom('in'));
  const middle=await screen({x:.5,y:.5});
  await page.mouse.move(middle.x,middle.y);await page.mouse.down();await page.mouse.move(middle.x+25,middle.y+15,{steps:3});await page.mouse.up();
  const devtools=await page.context().newCDPSession(page);
  await devtools.send('Emulation.setTouchEmulationEnabled',{enabled:true});
  const touches=(n:number)=>[{x:middle.x-n,y:middle.y,id:1},{x:middle.x+n,y:middle.y,id:2}];
  await devtools.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:touches(35)});
  await devtools.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:touches(45)});
  await devtools.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await devtools.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...middle,id:1}]});
  await devtools.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
  await devtools.send('Emulation.setTouchEmulationEnabled',{enabled:false});await devtools.detach();
  expect((await states()).length).toBe(2);
  const end={x:.6,y:.5};await tap(end);
  const complete=await latest();
  expect(complete?.start).toEqual({x:.31,y:.5});
  expect(complete?.end?.x).toBeCloseTo(end.x,2);
  expect(complete?.meters).toBeCloseTo(Math.hypot((complete!.end!.x-.31)*1000,(complete!.end!.y-.5)*610)*9.6/389,9);
  await page.evaluate(()=>{
    const host=document.querySelector<HTMLElement>('#drawing')!;host.style.cssText='width:520px;height:680px';
    window.board.render(window.field.sitePlans[0]!,[],null,null);
  });
  expect(await page.locator('[data-ruler-line]').getAttribute('x1')).toBe('310');
  expect(await page.locator('[data-plan-ruler]').getAttribute('pointer-events')).toBe('none');
  expect((await states()).length).toBe(3);
  await svg.focus();await page.keyboard.press('ArrowLeft');await page.keyboard.press('Space');
  const restarted=await latest();expect(restarted?.end).toBeNull();expect(restarted!.start!.x).toBeLessThan(complete!.end!.x);
  await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
  expect((await latest())?.meters).toBeGreaterThan(0);
  expect(await page.evaluate(()=>({capture:window.pinPosition??null,selected:window.pinSelection??null,groups:window.pinGroups}))).toEqual({capture:null,selected:null,groups:[]});
  await page.keyboard.press('Escape');expect(await latest()).toBeNull();expect(await page.locator('[data-plan-ruler]').count()).toBe(0);
  await page.evaluate(()=>{window.board.setMeasuring(true);window.board.render(window.field.sitePlans[1]!,[],null,null);});
  expect(await latest()).toBeNull();expect(await page.locator('[data-plan-ruler]').count()).toBe(0);
  await svg.focus();await page.keyboard.press('Enter');expect(await page.evaluate(()=>window.pinPosition)).toEqual({x:.5,y:.5});
  await page.close();
});

test('locate preserves fully visible pins and exposes the entire corner target through resize without moving evidence',async()=>{
  const page=await freshPage();
  const result=await page.evaluate(async()=>{
    const plan=window.field.sitePlans[0]!, store=await window.field.createFieldStore();
    const sample=(await store.getRecords()).find(record=>record.siteId===plan.id)!;store.close();
    const row=(id:string,x:number,y:number)=>({...sample,id,position:{x,y}});
    const records=[row('letterboxed',0,.5),row('corner',0,0),row('coincident',0,0),row('opposite',1,1),row('invalid',1.01,.5)];
    const other={...row('other-site',.3,.2),siteId:'solar' as const};
    const original=JSON.stringify(records);
    const host=document.querySelector<HTMLElement>('#drawing')!;
    host.style.cssText='width:1100px;height:310px';
    let selected='',captureCount=0,groupCount=0;
    const board=window.field.createPinboard(host,{onPin:()=>{captureCount++;},onSelect:id=>{selected=id;},onSelectGroup:()=>{groupCount++;}});
    board.render(plan,records,'letterboxed',null);
    const svg=host.querySelector('svg')!;
    const settled=()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())));
    const view=()=>svg.getAttribute('viewBox');
    const focused=()=>document.activeElement?.getAttribute('data-pin-id');
    function target(id:string) {
      const marker=host.querySelector<SVGGElement>('[data-pin-id="'+id+'"]')!;
      const box=marker.querySelector('circle[fill="transparent"]')!.getBoundingClientRect(),bounds=svg.getBoundingClientRect();
      return {inside:box.left>=bounds.left-.02 && box.right<=bounds.right+.02 && box.top>=bounds.top-.02 && box.bottom<=bounds.bottom+.02,
        width:box.width,height:box.height,position:marker.getAttribute('transform')};
    }
    await settled();
    const initial=view(),insideLetterbox=target('letterboxed').inside;
    const kept=board.locate('letterboxed') && initial===view();
    board.zoom('in');board.zoom('in');board.zoom('in');board.setLayer('services',false);
    const zoom=host.dataset.zoom;
    // Only matches already supplied by the controller's filters may be located.
    board.render(plan,[records[0]!,records[4]!,other],null,null);
    svg.focus();svg.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));
    const beforeInvalid=view(),cursor=svg.querySelector('[data-placement-cursor]');
    const invalid=['corner','invalid','other-site','absent'].map(id=>board.locate(id));
    host.style.display='none';
    const hidden=board.locate('letterboxed');host.style.display='';
    const invalidUnchanged=beforeInvalid===view() && cursor!==null && svg.querySelector('[data-placement-cursor]')===cursor;
    board.render(plan,records,'corner',null);
    const initiallyOffscreen=!target('corner').inside;
    const located=board.locate('corner');
    const wide=target('corner');
    const cursorCleared=!svg.querySelector('[data-placement-cursor]');
    const last=svg.querySelector('[data-pin-layer]')!.lastElementChild?.getAttribute('data-pin-id');
    const hasFocus=focused()==='corner';
    const locatedView=view();
    board.render(plan,records,'corner',null);
    const sameRender=focused()==='corner' && locatedView===view();
    host.style.cssText='width:350px;height:660px';
    await settled();
    const tall=target('corner');
    board.render(plan,records,'opposite',null);
    board.locate('opposite');
    const opposite=target('opposite');
    (document.activeElement as Element).dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    const unchangedZoom=zoom===host.dataset.zoom;
    const servicesHidden=[...svg.querySelectorAll<SVGGraphicsElement>('[data-drawing-layer="services"]')].every(el=>el.style.display==='none');
    const box=svg.getBoundingClientRect();
    svg.dispatchEvent(new WheelEvent('wheel',{deltaY:1,clientX:box.left+box.width/2,clientY:box.top+box.height/2,bubbles:true,cancelable:true}));
    const v=svg.viewBox.baseVal;
    const manualCleared=v.x>=-.001 && v.y>=-.001 && v.x+v.width<=plan.width+.001 && v.y+v.height<=plan.height+.001;
    board.zoom('fit');
    const fitted=view()==='0 0 '+plan.width+' '+plan.height;
    board.render(window.field.sitePlans[1]!,[other],other.id,null);
    const switched=board.locate('corner');
    const evidenceUnchanged=JSON.stringify(records)===original;
    board.destroy();
    return {insideLetterbox,kept,invalid,hidden,invalidUnchanged,initiallyOffscreen,located,wide,tall,opposite,cursorCleared,last,hasFocus,sameRender,
      selected,unchangedZoom,servicesHidden,manualCleared,fitted,switched,evidenceUnchanged,captureCount,groupCount};
  });
  expect(result.insideLetterbox && result.kept).toBe(true);
  expect(result.invalid).toEqual([false,false,false,false]);
  expect(result.hidden).toBe(false);
  expect(result.invalidUnchanged && result.initiallyOffscreen && result.located).toBe(true);
  for (const [target,position] of [[result.wide,'translate(0 0)'],[result.tall,'translate(0 0)'],[result.opposite,'translate(1000 610)']] as const) {
    expect(target.inside).toBe(true);
    expect(target.width).toBeCloseTo(44,2);expect(target.height).toBeCloseTo(44,2);
    expect(target.position).toBe(position);
  }
  expect(result.cursorCleared && result.hasFocus && result.sameRender).toBe(true);
  expect(result.last).toBe('corner');expect(result.selected).toBe('opposite');
  expect(result.unchangedZoom && result.servicesHidden && result.manualCleared && result.fitted).toBe(true);
  expect(result.switched).toBe(false);expect(result.evidenceUnchanged).toBe(true);
  expect([result.captureCount,result.groupCount]).toEqual([0,0]);
  await page.close();
});

test('keyboard placement starts at the located pin and commits the visible cursor instead of selecting that pin',async()=>{
  const page=await freshPage();
  const initial=await page.evaluate(async()=>{
    const store=await window.field.createFieldStore(),plan=window.field.sitePlans[0]!;
    const record=(await store.getRecords()).find(r=>r.siteId===plan.id && r.position.x<.9 && r.position.x!==.5)!;
    store.close();
    window.pinGroups=[];
    window.board=window.field.createPinboard(document.querySelector('#drawing')!,{
      onPin:p=>{window.pinPosition=p;},onSelect:id=>{window.pinSelection=id;window.board.render(plan,[record],id,null);},onSelectGroup:ids=>window.pinGroups!.push(ids),
    });
    window.board.render(plan,[record],record.id,null);
    window.board.zoom('in');window.board.zoom('in');
    return {id:record.id,position:record.position,revision:record.revision,located:window.board.locate(record.id)};
  });
  expect(initial.located).toBe(true);
  await page.keyboard.press('ArrowRight');
  const cursor=await page.evaluate(()=>{
    const svg=document.querySelector('#drawing svg')!;
    const marker=svg.querySelector<SVGGElement>('[data-placement-cursor]')!;
    const {e,f}=marker.transform.baseVal.getItem(0)!.matrix;
    return {focused:document.activeElement===svg,x:e/1000,y:f/610};
  });
  expect(cursor.focused).toBe(true);
  expect(cursor.x).toBeCloseTo(initial.position.x+.01/(1.4*1.4),6);
  expect(cursor.y).toBeCloseTo(initial.position.y,6);
  await page.keyboard.press('Enter');
  const captured=await page.evaluate(()=>({p:window.pinPosition,selected:window.pinSelection??null,groups:window.pinGroups}));
  expect(captured.p!.x).toBeCloseTo(cursor.x,6);expect(captured.p!.y).toBeCloseTo(cursor.y,6);
  expect(captured.selected).toBeNull();expect(captured.groups).toEqual([]);

  await page.evaluate(id=>{window.pinPosition=undefined;window.board.locate(id);},initial.id);
  await page.keyboard.press('ArrowUp');await page.keyboard.press('Escape');
  expect(await page.locator('[data-placement-cursor]').count()).toBe(0);
  expect(await page.evaluate(()=>window.pinPosition)).toBeUndefined();
  await page.locator('[data-pin-id="'+initial.id+'"]').focus();await page.keyboard.press('Space');
  expect(await page.evaluate(()=>window.pinSelection)).toBe(initial.id);
  // Tabbing away from the sheet abandons placement when the user activates the pin.
  await page.keyboard.press('ArrowLeft');
  expect(await page.locator('[data-placement-cursor]').count()).toBe(1);
  await page.keyboard.press('Tab');
  expect(await page.evaluate(()=>document.activeElement?.getAttribute('data-pin-id'))).toBe(initial.id);
  await page.keyboard.press('Enter');
  expect(await page.locator('[data-placement-cursor]').count()).toBe(0);
  expect(await page.evaluate(()=>window.pinPosition)).toBeUndefined();
  await page.keyboard.press('Shift+Tab');
  const center=await page.evaluate(()=>{
    const svg=document.querySelector<SVGSVGElement>('#drawing svg')!,v=svg.viewBox.baseVal;
    return {focused:svg===document.activeElement,x:(v.x+v.width/2)/1000,y:(v.y+v.height/2)/610};
  });
  expect(center.focused).toBe(true);
  await page.keyboard.press('Space');
  const reset=await page.evaluate(()=>window.pinPosition);
  expect(reset!.x).toBeCloseTo(center.x,6);expect(reset!.y).toBeCloseTo(center.y,6);
  const durable=await page.evaluate(async id=>{
    const store=await window.field.createFieldStore(),record=(await store.getRecords()).find(r=>r.id===id)!;
    store.close();return {position:record.position,revision:record.revision};
  },initial.id);
  expect(durable).toEqual({position:initial.position,revision:initial.revision});
  await page.close();
});

test('zoom feedback reports exact limits, preserves fit navigation and coalesces wheel announcements',async()=>{
  const page=await freshPage();
  const result=await page.evaluate(async()=>{
    const host=document.querySelector<HTMLElement>('#drawing')!,plan=window.field.sitePlans[0]!;
    const store=await window.field.createFieldStore(),sample=(await store.getRecords())[0]!;store.close();
    const corner={...sample,id:'corner',siteId:plan.id,position:{x:0,y:0}};
    const events:(field.ZoomStatus & {announce:boolean})[]=[];
    const board=window.field.createPinboard(host,{onPin(){},onSelect(){},onZoomStatus(view,announce){
      events.push({...view,announce});
      view.percent=-1; // A UI-owned callback copy cannot corrupt deduplication.
    }});
    const beforeRender=events.length;
    board.render(plan,[corner],corner.id,null);
    const take=()=>events.splice(0);
    const initial=take();
    board.render(plan,[corner],corner.id,null);board.setLayer('grid',false);board.locate(corner.id);
    const svg=host.querySelector('svg')!;
    const locatedView=svg.getAttribute('viewBox');
    board.zoom('out');
    const clampedView=svg.getAttribute('viewBox');
    board.zoom('fit');const restoredView=svg.getAttribute('viewBox');
    const silent=take();
    board.zoom('in');board.zoom('fit');const button=take();
    for (let i=0;i<9;i++) board.zoom('in');
    const toMax=take();board.zoom('in');const noMax=take();board.zoom('fit');take();
    const wheel=()=>{
      const target=host.querySelector('svg')!,box=target.getBoundingClientRect();
      target.dispatchEvent(new WheelEvent('wheel',{deltaY:-1,clientX:box.left+box.width/2,clientY:box.top+box.height/2,bubbles:true,cancelable:true}));
    };
    const afterWheel=()=>new Promise(resolve=>setTimeout(resolve,225));
    wheel();wheel();wheel();
    const preview=take();await afterWheel();const settled=take();
    wheel();board.zoom('fit');await afterWheel();const interrupted=take();
    wheel();board.render(window.field.sitePlans[1]!,[],null,null);await afterWheel();const switched=take();
    wheel();take();board.destroy();await afterWheel();const destroyed=take();
    return {beforeRender,initial,locatedView,clampedView,restoredView,silent,button,toMax,noMax,preview,settled,interrupted,switched,destroyed};
  });
  const status=(percent:number,announce:boolean)=>({percent,atMin:percent===100,atMax:percent===600,announce});
  expect(result.beforeRender).toBe(0);
  expect(result.initial).toEqual([status(100,false)]);
  expect(result.locatedView).not.toBe(result.restoredView);
  expect(result.clampedView).toBe(result.locatedView);
  expect(result.restoredView).toBe('0 0 1000 610');
  expect(result.silent).toEqual([]);
  expect(result.button).toEqual([status(140,true),status(100,true)]);
  expect(result.toMax).toEqual([140,196,274,384,538,600].map(value=>status(value,true)));
  expect(result.noMax).toEqual([]);
  expect(result.preview).toEqual([115,132,152].map(value=>status(value,false)));
  expect(result.settled).toEqual([status(152,true)]);
  expect(result.interrupted).toEqual([status(175,false),status(100,true)]);
  expect(result.switched).toEqual([status(115,false),status(100,false)]);
  expect(result.destroyed).toEqual([]);
  await page.close();
});

test('pinch zoom previews silently and announces once when the second contact lifts',async()=>{
  const page=await freshPage();
  await page.evaluate(()=>{
    const host=document.querySelector<HTMLElement>('#drawing')!;
    window.zoomEvents=[];
    window.board=window.field.createPinboard(host,{onPin(){},onSelect(){},onZoomStatus(view,announce){window.zoomEvents.push({...view,announce});}});
    window.board.render(window.field.sitePlans[0]!,[],null,null);
    window.zoomEvents=[];
  });
  const devtools=await page.context().newCDPSession(page);
  const events=()=>page.evaluate(()=>window.zoomEvents);
  const set=(span:number)=>[{x:290-span,y:180,id:1},{x:290+span,y:180,id:2}];
  try {
    await devtools.send('Emulation.setTouchEmulationEnabled',{enabled:true});
    await devtools.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:set(45)});
    await devtools.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:set(60)});
    await devtools.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:set(75)});
    await page.waitForFunction(()=>window.zoomEvents.some(event=>event.percent>100));
    const preview=await events();
    expect(preview.length).toBeGreaterThan(0);
    expect(preview.every(event=>!event.announce)).toBe(true);
    expect(preview.at(-1)!.percent).toBeGreaterThan(100);
    await devtools.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    const completed=await events();
    // Chromium may deliver the last coalesced pointermove immediately before pointerup.
    const finalPreview=completed.filter(event=>!event.announce).at(-1)!;
    expect(finalPreview.percent).toBe(167);
    expect(completed.filter(event=>event.announce)).toEqual([{...finalPreview,announce:true}]);
    await devtools.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:285,y:180,id:1}]});
    await devtools.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:245,y:175,id:1}]});
    await devtools.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    expect(await events()).toEqual(completed);
    await devtools.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:set(50)});
    await devtools.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:set(65)});
    await devtools.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
    expect((await events()).filter(event=>event.announce)).toHaveLength(1);
    await page.evaluate(()=>{window.board.zoom('fit');window.zoomEvents=[];});
    // 301 / 300 rounds to 100%, but the exact scale is greater than the minimum.
    await devtools.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:set(150)});
    await devtools.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:set(180)});
    await devtools.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:139,y:180,id:1},{x:440,y:180,id:2}]});
    await devtools.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    expect((await events()).at(-1)).toEqual({percent:100,atMin:false,atMax:false,announce:false});
    expect((await events()).filter(event=>event.announce)).toHaveLength(0);
  } finally {await devtools.detach();await page.close();}
});

test('keyboard crosshairs stay visible at the same sheet position across rotation, hidden resize and travel to the edge',async()=>{
  const page=await freshPage();
  for (const measuring of [false,true]) {
    const result=await page.evaluate(async measuring=>{
      const host=document.querySelector<HTMLElement>('#drawing')!;
      window.board?.destroy();
      host.style.cssText='width:1000px;height:305px';
      const field=window.field,plan=field.sitePlans[0]!;
      const store=await field.createFieldStore(),sample=(await store.getRecords()).find(r=>r.siteId===plan.id)!;
      store.close();
      const record={...sample,position:{x:.5,y:.5}};
      window.pinPosition=undefined;window.measurements=[];
      const board=window.board=field.createPinboard(host,{onPin:p=>{window.pinPosition=p;},onSelect:()=>{},
        onMeasure:m=>window.measurements.push(m)});
      board.render(plan,[record],record.id,null);board.zoom('in');board.zoom('in');
      const svg=host.querySelector('svg')!;
      const key=(key:string,shiftKey=false)=>document.activeElement!.dispatchEvent(new KeyboardEvent('keydown',{key,shiftKey,bubbles:true,cancelable:true}));
      if (measuring) {
        board.setMeasuring(true);svg.focus();key('Enter');key('ArrowDown');key('Enter');
      } else board.locate(record.id);
      const originalMeasurement=JSON.stringify(window.measurements);
      const frame=()=>new Promise<void>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())));
      const cursor=()=>{
        const marker=svg.querySelector<SVGGElement>('[data-placement-cursor]')!;
        const {e,f}=marker.transform.baseVal.getItem(0)!.matrix;
        const point=new DOMPoint(e,f).matrixTransform(svg.getScreenCTM()!);
        const box=svg.getBoundingClientRect();
        return {position:{x:e/plan.width,y:f/plan.height},right:box.right-point.x,
          nearestEdge:Math.min(point.x-box.left,box.right-point.x,point.y-box.top,box.bottom-point.y)};
      };
      const initialView=svg.getAttribute('viewBox');
      for(let i=0;i<12;i++) key('ArrowRight',true);
      const wide=cursor(),wideUnmoved=svg.getAttribute('viewBox')===initialView;
      const initialY=svg.viewBox.baseVal.y;
      host.style.cssText='width:500px;height:610px';await frame();
      const tall=cursor(),focused=document.activeElement===svg,verticalPan=svg.viewBox.baseVal.y-initialY;
      const other=document.createElement('button');document.body.append(other);other.focus();
      host.style.cssText='display:none';await frame();
      host.style.cssText='width:400px;height:610px';await frame();
      const revealed=cursor(),focusStayedOutside=document.activeElement===other;
      other.remove();svg.focus();
      key('Enter');
      const committed=measuring ? window.measurements.at(-1)!.start : window.pinPosition;
      const measurementPreserved=JSON.stringify(measuring ? window.measurements.slice(0,-1) : window.measurements)===originalMeasurement;
      for(let i=0;i<50;i++) key('ArrowRight',true);
      board.render(plan,[record],record.id,null);
      const edge=cursor(),zoom=host.dataset.zoom;
      return {wide,wideUnmoved,tall,focused,verticalPan,revealed,focusStayedOutside,committed,measurementPreserved,edge,zoom};
    },measuring);
    expect(result.wideUnmoved && result.focused && result.focusStayedOutside && result.measurementPreserved).toBe(true);
    expect(result.wide.position.x).toBeCloseTo(.5+12*.05/1.96,6);
    expect(result.tall.position).toEqual(result.wide.position);
    expect(result.revealed.position).toEqual(result.wide.position);
    expect(result.tall.right).toBeCloseTo(17,3);expect(result.verticalPan).toBe(0);
    expect(result.revealed.nearestEdge).toBeGreaterThanOrEqual(16.99);
    expect(result.committed!.x).toBeCloseTo(result.wide.position.x,7);
    expect(result.committed!.y).toBeCloseTo(result.wide.position.y,7);
    expect(result.edge.position.x).toBe(1);expect(result.edge.nearestEdge).toBeGreaterThanOrEqual(16.99);
    expect(result.zoom).toBe('196');
    // Tap just inside the displayed sheet edge and allow an ordinary render while held.
    const tap=await page.evaluate(edge=>{
      const svg=document.querySelector<SVGSVGElement>('#drawing svg')!,matrix=svg.getScreenCTM()!;
      const center=new DOMPoint(edge.x*1000,edge.y*610).matrixTransform(matrix);
      const x=Math.floor(center.x)-2,y=Math.round(center.y);
      const expected=new DOMPoint(x,y).matrixTransform(matrix.inverse());
      return {x,y,expected:{x:expected.x/1000,y:expected.y/610},view:svg.getAttribute('viewBox')};
    },result.edge.position);
    await page.mouse.move(tap.x,tap.y);await page.mouse.down();
    await page.evaluate(()=>window.board.render(window.field.sitePlans[0]!,[],null,null));
    expect(await page.locator('#drawing svg').getAttribute('viewBox')).toBe(tap.view);
    await page.mouse.up();
    const placed=await page.evaluate(ruler=>ruler ? window.measurements.at(-1)?.end : window.pinPosition,measuring);
    expect(placed!.x).toBeCloseTo(tap.expected.x,7);expect(placed!.y).toBeCloseTo(tap.expected.y,7);
  }
  await page.close();
});
