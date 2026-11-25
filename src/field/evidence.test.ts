import { expect, spyOn, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { demoReport } from '../ai/report';
import { serializeRecords } from './exports';
import { inspectionDrawing } from './drawing';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildEvidenceBundle, exportEvidenceBundle } from './evidence';
import { sitePlans } from './plans';
import { sampleRecords } from './samples';
import { storedZip, withAbortSignal } from './zip';

const at='2026-07-04T12:34:56.000Z';
const plan=sitePlans[0]!;
const unzip=Bun.which('unzip');
function evidence() {
  const records=sampleRecords();
  const a=records[0]!, b=records[1]!;
  const other=records.find(r=>r.siteId!==plan.id)!;
  a.photoIds=['../../sample-photo','evidence/second'];
  b.photoIds=['evidence/third'];
  other.photoIds=['another-site/file'];
  const bytes=new Uint8Array([0,255,31,0,8,14,128,2,252]);
  const photo=new File([bytes],"../../inspect • résumé.png",{type:'image/png'});
  const unknown=new Blob([new Uint8Array([3,2,1])],{type:'application/octet-stream'});
  const files=new Map<string,Blob>([[a.photoIds[0]!,photo],[a.photoIds[1]!,unknown],[b.photoIds[0]!,photo]]);
  return {records,a,b,other,bytes,photo,files};
}

test('ZIP headers encode the standard CRC-32, stored method, size and directory offsets',async () => {
  const zip=await storedZip([{path:'photo.bin',blob:new Blob(['123456789'])}],new Date(at));
  const data=new DataView(await zip.arrayBuffer());
  expect(data.getUint32(0,true)).toBe(0x04034b50);
  expect(data.getUint16(8,true)).toBe(0);
  expect(data.getUint32(14,true)).toBe(0xcbf43926);
  expect(data.getUint32(18,true)).toBe(9);
  const directory=30+'photo.bin'.length+9;
  expect(data.getUint32(directory,true)).toBe(0x02014b50);
  expect(data.getUint32(directory+16,true)).toBe(0xcbf43926);
  const end=zip.size-22;
  expect(data.getUint32(end,true)).toBe(0x06054b50);
  expect(data.getUint32(end+16,true)).toBe(directory);
  expect(data.getUint16(end+10,true)).toBe(1);
});

test('missing evidence rejects the bundle and the ZIP writer rejects unsafe or duplicate paths',async () => {
  const {records,a,files}=evidence();
  files.delete(a.photoIds[1]!);
  await expect(buildEvidenceBundle(records,plan,null,async id=>files.get(id) ?? null,at)).rejects.toThrow('Missing photo 2 for defect #1');
  for (const path of ['../a.bin','/abs.bin','a\\b.bin','a//b.bin']) {
    await expect(storedZip([{path,blob:new Blob()}],new Date(at))).rejects.toThrow('invalid or repeated path');
  }
  const entry={path:'file.bin',blob:new Blob()};
  await expect(storedZip([entry,entry],new Date(at))).rejects.toThrow('invalid or repeated path');
});

test('a final entry that reaches the ZIP32 sentinel rejects before scanning any payload for its CRC',async()=>{
  let scans=0;
  class ObservedBlob extends Blob {
    override stream() { scans++; return super.stream(); }
  }
  const first=new ObservedBlob(['a']);
  const second=new ObservedBlob();
  // Each five-byte filename occurs in both headers. Include both entries and the end record.
  const overhead=2*(30+5+46+5)+22;
  Object.defineProperty(second,'size',{value:0xffffffff-overhead-first.size});
  const entries=[{path:'a.bin',blob:first},{path:'b.bin',blob:second}];
  await expect(storedZip(entries,new Date(at))).rejects.toThrow('4 GiB ZIP limit');
  expect(scans).toBe(0);
});

test('oversized site evidence stops before hashing the crossing photo or looking up another original',async()=>{
  const base=sampleRecords()[0]!;
  let lookups=0,hashReads=0;
  const photo=new Blob(['x'],{type:'image/png'});
  Object.defineProperty(photo,'size',{value:10*1024*1024});
  photo.arrayBuffer=async()=>{hashReads++;return new ArrayBuffer(1);};
  const load=async()=>{lookups++;return photo;};
  const tooMany={...base,photoIds:new Array<string>(0xffff-5)};
  await expect(buildEvidenceBundle([tooMany],plan,null,load,at)).rejects.toThrow('too many files');
  expect(lookups).toBe(0);

  // Two reported 10 MiB photos per capture; each digest reads only one fixture byte.
  const records=Array.from({length:206},(_,i)=>({...base,id:'capture-'+i,number:i+1,photoIds:[i+'/1',i+'/2']}));
  await expect(buildEvidenceBundle(records,plan,null,load,at)).rejects.toThrow('4 GiB ZIP limit');
  expect(lookups).toBe(410);
  expect(hashReads).toBe(409);
});

test.skipIf(!unzip)('Info-ZIP restores original photos and verifies all document digests against extracted bytes',async () => {
  const {records,a,b,other,bytes,photo,files}=evidence();
  a.syncState='QUEUED_CLOUD';a.attempts=3;a.lastError='Adapter <x> & unconfirmed response';
  b.syncState='SYNCED_FIRESTORE';b.attempts=2;
  a.title='Seal <failure> & bearing\u0000 status';
  a.position={x:.123456,y:.786543};
  const point={calloutId:'04dfdf62-37d0-4bc4-83b5-89ec2dd58380',photoId:a.photoIds[0]!,expectedRevision:1,position:{x:0,y:1},text:'<gap> & "edge"',appliedAt:at};
  const second={...point,calloutId:'2fcbde5b-b49c-4643-b7ae-02b73e6c5098',expectedRevision:2,position:{x:.625,y:.125},text:'Corner'};
  const third={...point,calloutId:'49bca9a3-96cf-47c5-b16c-cb04a935fc8c',expectedRevision:3,photoId:a.photoIds[1]!,text:'Second photo'};
  a.photoCallouts=[point,second,third];a.revision=4;
  const retrieved:string[]=[];
  const historicalOnly={...b,id:'former-attachment-record',revision:2};
  const report=demoReport([{...a,revision:1},b,historicalOnly],plan);
  const pending=buildEvidenceBundle(records,plan,report,async id=>{retrieved.push(id);return files.get(id) ?? null;},at);
  // A caller can continue editing local state while the bundle retrieves stored Blobs.
  a.photoCallouts[0]={...point,position:{x:.9,y:.5},text:'Later edit'};
  const zip=await pending;
  expect(zip.type).toBe('application/zip');
  expect(retrieved).toEqual([...a.photoIds,...b.photoIds]);
  const dir=await mkdtemp(join(tmpdir(),'fieldpulse-zip-'));
  const path=join(dir,'evidence.zip');
  try {
    await Bun.write(path,zip);
    const verify=Bun.spawnSync([unzip!,'-t',path]);
    expect(verify.exitCode).toBe(0);
    const listing=Bun.spawnSync([unzip!,'-Z1',path]).stdout.toString().trim().split('\n');
    const extract=(name:string)=>{
      const file=Bun.spawnSync([unzip!,'-p',path,name]);
      expect(file.exitCode).toBe(0);
      return file.stdout;
    };
    const manifest=JSON.parse(extract('manifest.json').toString());
    const ledger=JSON.parse(extract('ledger.json').toString());
    expect(ledger.schemaVersion).toBe(1);
    expect(ledger.exportedAt).toBe(at);
    expect(ledger.snapshotAsOf).toBe(at);
    expect(manifest.snapshotAsOf).toBe(at);
    expect(ledger.records.map((r:{id:string})=>r.id)).not.toContain(other.id);
    expect(ledger.records.find((r:{id:string})=>r.id===a.id).photoIds).toEqual(a.photoIds);
    expect(manifest).toMatchObject({schemaVersion:1,recordCount:3,photoCount:3,siteId:plan.id,ledger:'ledger.json',printReport:'report.html',drawing:'drawing.svg',photoReview:'photo-review.html'});
    const documentTypes={'ledger.json':'application/json','report.html':'text/html','drawing.svg':'image/svg+xml','photo-review.html':'text/html'};
    const extractedDocuments=Object.entries(documentTypes).map(([path,mediaType])=>{
      const contents=extract(path);
      return {path,mediaType,bytes:contents.byteLength,sha256:createHash('sha256').update(contents).digest('hex')};
    });
    expect(manifest.documents).toEqual(extractedDocuments);
    expect(manifest.attachments[0]).toEqual({callouts:[point,second],recordId:a.id,recordNumber:a.number,photoId:a.photoIds[0],path:'photos/record-0001/photo-01.png',originalName:photo.name,mediaType:photo.type,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});
    expect(manifest.attachments[1].originalName).toBeNull();
    expect(listing).toEqual(['ledger.json','report.html','drawing.svg','photos/record-0001/photo-01.png','photos/record-0001/photo-02.bin','photos/record-0002/photo-01.png','photo-review.html','manifest.json']);
    expect([...extract(manifest.attachments[0].path)]).toEqual([...bytes]);
    expect([...extract(manifest.attachments[1].path)]).toEqual([3,2,1]);
    expect([...extract(manifest.attachments[2].path)]).toEqual([...bytes]);
    for (const item of manifest.attachments) {
      expect(createHash('sha256').update(extract(item.path)).digest('hex')).toBe(item.sha256);
    }
    const svg=extract(manifest.drawing).toString();
    expect(svg).toContain('TRAINING DRAWING · M-101 · REV C');
    expect(svg).toContain('<g data-pin-id="'+a.id+'" data-severity="'+a.severity+'" data-normalized-x="'+a.position.x+
      '" data-normalized-y="'+a.position.y+'" transform="translate('+a.position.x*plan.width+' '+a.position.y*plan.height+')">');
    expect(svg).toContain('Seal &lt;failure&gt; &amp; bearing\ufffd status');
    expect(svg.match(/data-pin-id=/g)?.length).toBe(3);
    expect(svg).not.toContain(other.id);
    const reportHTML=extract('report.html').toString();
    expect(ledger.reportCoverage.changes).toContainEqual({id:historicalOnly.id,kind:'report-only',reportedRevision:2,currentRevision:null});
    expect(ledger.reportCoverage.changes).toContainEqual({id:a.id,kind:'revised',reportedRevision:1,currentRevision:4});
    expect(reportHTML).toContain('data-report-relation="report-only" data-record-id="'+historicalOnly.id+'"');
    expect(reportHTML).toContain('data-report-relation="revised" data-record-id="'+a.id+'"');
    expect(ledger.records[0].photoCallouts).toEqual([point,second,third]);
    expect(manifest.attachments.map((file:{callouts:unknown[]})=>file.callouts)).toEqual([[point,second],[third],[]]);
    const photoReview=extract(manifest.photoReview).toString();
    expect(photoReview).toContain('src="photos/record-0001/photo-01.png"');
    expect(photoReview).toContain('data-callout-id="'+point.calloutId+'" data-x="0" data-y="1" style="left:0%;top:100%">1</span>');
    expect(photoReview).toContain('data-callout-id="'+second.calloutId+'" data-x="0.625" data-y="0.125" style="left:62.5%;top:12.5%">2</span>');
    expect(photoReview).toContain('data-callout-id="'+third.calloutId+'" data-x="0" data-y="1" style="left:0%;top:100%">1</span>');
    expect(photoReview).toContain('Revision 4 · '+at);
    expect(photoReview).toContain('&lt;gap&gt; &amp; &quot;edge&quot;');
    expect(photoReview).not.toContain('<gap>');
    expect(photoReview).not.toMatch(/(?:src|href)="(?:https?:|blob:|data:|\/|\.\.)/);
    expect(reportHTML).toContain('Inspector photo callouts');
    expect(reportHTML).toContain('Position (0.625, 0.125) · Revision 3 · '+at);
    expect(reportHTML).toContain('<dt>Recorded escalation failures</dt><dd>3</dd><dt>Last recorded escalation error</dt><dd>Adapter &lt;x&gt; &amp; unconfirmed response</dd>');
    expect(reportHTML).toContain('<dt>Synchronization</dt><dd>SYNCED_FIRESTORE</dd><dt>Recorded escalation failures</dt><dd>2</dd><dt>Triage source</dt>');
    expect(reportHTML).toContain('@media print');
    expect(reportHTML).toContain(svg);
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('drawings preserve their engineering geometry and pin placement at both sheet edges across all sites',()=>{
  const sample=sampleRecords()[0]!;
  for (const plan of sitePlans) {
    const atOrigin={...sample,siteId:plan.id,id:'first"><script> &',title:'A & B',position:{x:0,y:0}};
    const atFarCorner={...sample,siteId:plan.id,id:'second',number:99,severity:'critical' as const,position:{x:1,y:1}};
    const svg=inspectionDrawing([atOrigin,atFarCorner],plan);
    expect(svg).toContain('data-pin-id="first&quot;&gt;&lt;script&gt; &amp;"');
    expect(svg).toContain('data-normalized-y="0" transform="translate(0 0)"');
    expect(svg).toContain('data-normalized-y="1" transform="translate('+plan.width+' '+plan.height+')"');
    expect(svg).toContain('99</text>');
    expect(svg).toContain('TRAINING DRAWING · '+plan.drawingNumber+' · REV '+plan.revision);
    expect(svg).toContain('data-drawing-layer="equipment"');
    expect(svg).toContain('data-drawing-layer="services"');
    expect(svg).not.toContain('<script');
    expect(svg).not.toMatch(/(?:href|src)\s*=/i);
    expect(()=>inspectionDrawing([{...atOrigin,position:{x:NaN,y:0}}],plan)).toThrow('invalid sheet coordinates');
  }
});

test('over-limit attachments reject before the evidence digest reads their contents',async()=>{
  const records=sampleRecords();
  records[0]!.photoIds=['oversize'];
  const large=new Blob([new Uint8Array(10*1024*1024+1)]);
  large.arrayBuffer=()=>{ throw new Error('Oversized file unexpectedly materialized'); };
  await expect(buildEvidenceBundle(records,plan,null,async()=>large,at)).rejects.toThrow('10 MiB');
});

test('malformed stored report references retain raw JSON and readable unlinked findings in print, CSV and ZIP',async()=>{
  const {records,files}=evidence(),site=records.filter(r=>r.siteId===plan.id);
  const base=demoReport(site,plan);
  const damagedAction={...base.remediations[0]!,action:'Retained inspection action',defectIds:null};
  const badFinding={title:'Retained finding',detail:'Inspect on site',defectIds:[site[0]!.id,7]};
  const malformed={...base,remediations:[damagedAction,null],correlations:[badFinding,null]};
  const report=malformed as unknown as typeof base;
  const html=serializeRecords('html',site,plan,report,at);
  expect(html).toContain('data-coverage="unknown"');
  expect(html).toContain('Retained inspection action');
  expect(html).toContain('Retained finding');
  expect(html).toContain('Observation references unavailable');
  expect(html).not.toContain('data-report-relation=');
  const csv=serializeRecords('csv',site,plan,report,at);
  expect(csv).not.toContain('Retained inspection action');
  expect(csv).not.toContain('Retained finding');
  expect(csv).not.toContain('report-coverage-only');
  expect(csv).toContain('"unknown","","",');
  const ledger=JSON.parse(serializeRecords('json',site,plan,report,at));
  expect(ledger.report).toEqual(malformed);
  expect(ledger.reportCoverage).toEqual({status:'unknown'});
  for (const collections of [{remediations:null,correlations:'bad'}, {remediations:{},correlations:[false]}]) {
    const damaged={...base,...collections} as unknown as typeof base;
    expect(serializeRecords('csv',site,plan,damaged,at)).toContain('"unknown","","",');
    expect(serializeRecords('html',site,plan,damaged,at)).toContain('data-coverage="unknown"');
  }
  const bundle=await buildEvidenceBundle(site,plan,report,async id=>files.get(id) ?? null,at);
  expect(bundle.size).toBeGreaterThan(0);
  if (!unzip) return;
  const folder=await mkdtemp(join(tmpdir(),'fieldpulse-legacy-'));
  try {
    const archive=join(folder,'evidence.zip');await Bun.write(archive,bundle);
    const restored=Bun.spawnSync([unzip,'-p',archive,'ledger.json']);
    expect(restored.exitCode).toBe(0);
    expect(JSON.parse(restored.stdout.toString()).report).toEqual(malformed);
    const printed=Bun.spawnSync([unzip,'-p',archive,'report.html']);
    expect(printed.exitCode).toBe(0);
    expect(printed.stdout.toString()).toBe(html);
  } finally {await rm(folder,{recursive:true,force:true});}
});

test('print and archived reports list every original photo in capture order with notes under the matching ID',async()=>{
  const {a,b,photo}=evidence();
  a.photoIds=['z<first>','a&"second"'];
  a.photoCallouts=[{calloutId:'b5905249-0e62-4ae7-87e8-1223ade79aa1',photoId:a.photoIds[1]!,expectedRevision:1,
    appliedAt:at,position:{x:.4,y:.8},text:'Note on <second> only'}];
  a.revision=2;
  b.photoIds=[];
  const ledger=[a,b];
  const html=serializeRecords('html',ledger,plan,null,at);
  const first='<h5>Photo 1 · z&lt;first&gt;</h5>',second='<h5>Photo 2 · a&amp;&quot;second&quot;</h5>';
  expect(html).toContain(first+second+'<ol><li><strong>Note on &lt;second&gt; only</strong>');
  expect(html).not.toContain('z<first>');
  expect(html.match(/<h4>Original photos<\/h4>/g)).toHaveLength(1);
  expect(html).not.toContain('<img');
  const unannotated=serializeRecords('html',[{...a,photoCallouts:undefined}],plan,null,at);
  expect(unannotated).toContain('<h4>Original photos</h4>'+first+second);
  expect(unannotated).not.toContain('Inspector photo callouts');

  const fetched:string[]=[];
  const zip=await buildEvidenceBundle(ledger,plan,null,async id=>{fetched.push(id);return photo;},at);
  expect(fetched).toEqual(a.photoIds);
  if (!unzip) return;
  const folder=await mkdtemp(join(tmpdir(),'fieldpulse-photo-index-'));
  try {
    const archive=join(folder,'evidence.zip');await Bun.write(archive,zip);
    const printed=Bun.spawnSync([unzip,'-p',archive,'report.html']);
    expect(printed.exitCode).toBe(0);
    expect(printed.stdout.toString()).toBe(html);
    const manifest=Bun.spawnSync([unzip,'-p',archive,'manifest.json']);
    expect(manifest.exitCode).toBe(0);
    expect(JSON.parse(manifest.stdout.toString()).attachments.map((file:{photoId:string})=>file.photoId)).toEqual(a.photoIds);
  } finally {await rm(folder,{recursive:true,force:true});}
});

test('ambiguous duplicate photo membership rejects print and ZIP before reading bytes and preserves the raw ledger',async()=>{
  const {a,photo}=evidence();
  const id='same-original';
  a.photoIds=[id,id];
  a.photoCallouts=[{calloutId:'b5905249-0e62-4ae7-87e8-1223ade79aa1',photoId:id,expectedRevision:1,
    appliedAt:at,position:{x:.4,y:.8},text:'One note'}];
  const error='Observation #'+a.number+' lists a duplicate original photo ID. Attachment numbering is ambiguous.';
  expect(()=>serializeRecords('html',[a],plan,null,at)).toThrow(error);
  const fetched:string[]=[];
  await expect(buildEvidenceBundle([a],plan,null,async id=>{fetched.push(id);return photo;},at)).rejects.toThrow(error);
  expect(fetched).toEqual([]);
  const raw=JSON.parse(serializeRecords('json',[a],plan,null,at));
  expect(raw.records[0].photoIds).toEqual([id,id]);
  expect(raw.records[0].photoCallouts).toEqual(a.photoCallouts);
});

function deferred<T>() {
  let resolve!:(value:T)=>void, reject!:(reason:unknown)=>void;
  const promise=new Promise<T>((yes,no)=>{ resolve=yes; reject=no; });
  return {promise,resolve,reject};
}

test('aborted exports skip unstarted work and promptly abandon a held lookup without a download',async()=>{
  const {records,files}=evidence(), controller=new AbortController();
  const pending=deferred<Blob|null>();
  const lookups:string[]=[];
  const result=exportEvidenceBundle(records,plan,null,id=>{
    lookups.push(id);
    return pending.promise;
  },at,controller.signal);
  expect(lookups).toHaveLength(1);
  controller.abort();
  await expect(result).rejects.toBe(controller.signal.reason);
  pending.reject(new Error('Late lookup failure'));
  await expect(withAbortSignal(controller.signal,async()=>{ throw new Error('Unexpected snapshot lookup'); })).rejects.toBe(controller.signal.reason);
  await expect(buildEvidenceBundle(records,plan,null,async id=>{ lookups.push(id); return files.get(id) ?? null; },at,controller.signal)).rejects.toBe(controller.signal.reason);
  expect(lookups).toHaveLength(1);
});

test('cancelling during materialization or hashing never starts a later photo or hash',async()=>{
  for (const stage of ['buffer','digest'] as const) {
    const {records,files,photo}=evidence(), controller=new AbortController();
    const started=deferred<void>(), pending=deferred<ArrayBuffer>();
    const digest=spyOn(crypto.subtle,'digest');
    let lookups=0;
    try {
      if (stage==='buffer') Object.defineProperty(photo,'arrayBuffer',{value:()=>{ started.resolve(); return pending.promise; }});
      else digest.mockImplementationOnce(()=>{ started.resolve(); return pending.promise; });
      const result=buildEvidenceBundle(records,plan,null,async id=>{ lookups++; return files.get(id) ?? null; },at,controller.signal);
      await started.promise;
      controller.abort();
      await expect(result).rejects.toBe(controller.signal.reason);
      pending.reject(new Error('Late '+stage+' failure'));
      await Promise.resolve();
      expect(lookups).toBe(1);
      expect(digest).toHaveBeenCalledTimes(stage==='buffer'?0:1);
    } finally { digest.mockRestore(); }
  }
});

test('abandoning a blocked CRC read releases its lock before the source finishes cancelling',async()=>{
  const controller=new AbortController(), reading=deferred<void>(), cleanup=deferred<void>();
  let cancellations=0;
  const stream=new ReadableStream<Uint8Array>({
    pull(){ reading.resolve(); },
    cancel(){ cancellations++; return cleanup.promise; },
  });
  const blob=new Blob(['x']);
  Object.defineProperty(blob,'stream',{value:()=>stream});
  const result=storedZip([{path:'first.bin',blob}],new Date(at),controller.signal);
  await reading.promise;
  controller.abort();
  await expect(result).rejects.toBe(controller.signal.reason);
  expect(cancellations).toBe(1);
  expect(stream.locked).toBe(false);
  cleanup.reject(new Error('Late source cancellation failure'));
});

test('ready CRC streams yield to a cancellation task within large chunks and across short entries',async()=>{
  for (const large of [false,true]) {
    const controller=new AbortController();
    const bytes=new Uint8Array(large?2*1024*1024:1), blob=new Blob([bytes]);
    let opened=0, byteReads=0;
    // Only numeric indexing by the CRC loop counts. Blob and stream metadata stay ordinary.
    const chunk=large ? new Proxy(bytes,{
      get(target,key) {
        if (typeof key==='string' && /^(0|[1-9]\d*)$/.test(key)) byteReads++;
        return Reflect.get(target,key,target);
      },
    }) : bytes;
    Object.defineProperty(blob,'stream',{value:()=>{
      opened++;
      return new ReadableStream<Uint8Array>({start(source){ source.enqueue(chunk); source.close(); }});
    }});
    const entries=Array.from({length:large?2:100},(_,i)=>({path:'item-'+i+'.bin',blob}));
    const reason=new DOMException('Stop scanning evidence','AbortError');
    const timer=setTimeout(()=>controller.abort(reason),0);
    try {
      const result=storedZip(entries,new Date(at),controller.signal);
      await expect(result).rejects.toBe(reason);
      expect(controller.signal.aborted).toBe(true);
      expect(opened).toBeGreaterThan(0);
      expect(opened).toBeLessThan(entries.length);
      if (large) {
        expect(opened).toBe(1);
        expect(byteReads).toBeGreaterThan(0);
        expect(byteReads).toBeLessThan(bytes.length);
      }
    } finally { clearTimeout(timer); }
  }
});
