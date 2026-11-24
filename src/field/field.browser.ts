import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chromium, type Browser, type Page } from 'playwright';
import type { CaptureInput, CloudReceipt, InferenceResult, InspectionReport, Position } from '../types';
import type * as field from './index';

declare global {
  interface Window {
    field: typeof field;
    pinPosition?: Position;
    pinSelection?: string;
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
  browser = await chromium.launch({ executablePath:Bun.which('chromium') ?? undefined,
    args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required'] });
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
    const rejected=await store.saveCapture(input,inference).then(()=>false,()=>true);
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
    db.close();store.close();
    return {samples:initial.length,allSample:initial.every(r=>r.sample),photo:await recovered?.text(),increment:b.number-a.number,
      rejected,tooMany,perImage,aggregate,counts,records:records.length,firstState:a.syncState};
  });
  expect(result).toEqual({samples:7,allSample:true,photo:'photo evidence',increment:1,rejected:true,tooMany:true,perImage:true,aggregate:true,counts:2,records:9,firstState:'LOCAL_ONLY'});
  await page.close();
});

test('demo and partial receipt failures keep a retryable queue, only acknowledged records advance',async () => {
  const page=await freshPage();
  const result=await page.evaluate(async () => {
    const store=await window.field.createFieldStore();
    const [a,b]=(await store.getRecords()).filter(r=>r.siteId==='mechanical');
    const id=a!.id, other=b!.id;
    const at=new Date().toISOString();
    const receipt: CloudReceipt={reportId:'report',userId:'acknowledged-test-user',acknowledgedAt:at,defectIds:[id]};
    const report: InspectionReport={id:receipt.reportId,siteId:'mechanical',createdAt:at,source:'local-demo',modelLabel:'Test fixture',
      title:'Review',summary:'Inspection',correlations:[],remediations:[],limitations:[]};
    await store.queue([id,id]);await store.queue([id]);await store.saveReport(report);
    const demoRejected=await store.markSynced(receipt).then(()=>false,()=>true);
    await store.recordFailure([id],'Network interruption');
    const retained=(await store.getRecords()).find(r=>r.id===id)!;
    await store.saveReport({...report,source:'firebase-cloud'});
    const partialRejected=await store.markSynced({...receipt,defectIds:[id,other]}).then(()=>false,()=>true);
    const afterAbort=(await store.getRecords()).find(r=>r.id===id)!.syncState;
    await store.markSynced(receipt);await store.markSynced(receipt);await store.queue([id]);await store.recordFailure([id],'Late failure');
    const final=(await store.getRecords()).find(r=>r.id===id)!;
    const saved=await store.getLatestReport('mechanical');
    store.close();
    return {demoRejected,retained:retained.syncState,attempts:retained.attempts,partialRejected,afterAbort,final:final.syncState,error:final.lastError ?? null,saved:saved?.id};
  });
  expect(result).toEqual({demoRejected:true,retained:'QUEUED_CLOUD',attempts:1,partialRejected:true,afterAbort:'QUEUED_CLOUD',final:'SYNCED_FIRESTORE',error:null,saved:'report'});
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
  await page.evaluate(()=>window.board.zoom('in'));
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
