import { inspectionDrawing } from './drawing';
import type { DefectRecord, InspectionReport, PhotoCallout, SitePlan } from '../types';
import { downloadBlob, escapeHTML, photoNotes, serializeRecords } from './exports';
import { checkZipEntryCount, storedZip, withAbortSignal, Zip32Layout } from './zip';

type GetPhoto = (id:string)=>Promise<Blob|null>;
const imageExtensions=new Map(Object.entries({
  'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/avif':'avif',
  'image/heic':'heic','image/heif':'heif','image/tiff':'tif','image/bmp':'bmp',
}));
interface Attachment {
  recordId:string; recordNumber:number; photoId:string; path:string; originalName:string|null; mediaType:string; bytes:number; sha256:string;
  callouts:PhotoCallout[];
}
function photoReview(attachments:Attachment[],plan:SitePlan,asOf:string):string {
  const h=escapeHTML;
  const figures=attachments.map(file=>{
    const markers=file.callouts.map((point,index)=>{
      const {x,y}=point.position;
      if (![x,y].every(n=>Number.isFinite(n) && n>=0 && n<=1)) throw new Error('A photo callout has invalid image coordinates.');
      return '<span class="marker" aria-hidden="true" data-callout-id="'+h(point.calloutId)+'" data-x="'+x+'" data-y="'+y+
        '" style="left:'+x*100+'%;top:'+y*100+'%">'+(index+1)+'</span>';
    }).join('');
    const label=file.originalName || file.photoId;
    return '<section><h2>Observation #'+h(file.recordNumber)+' · '+h(label)+'</h2><p>Photo ID '+h(file.photoId)+'</p>'+
      '<div class="frame"><img src="'+h(file.path)+'" alt="Original photo for observation '+h(file.recordNumber)+'">'+markers+'</div>'+
      '<p><a download href="'+h(file.path)+'">Save original photo</a></p>'+
      (file.callouts.length ? photoNotes(file.callouts) : '<p>No inspector callouts on this photo.</p>')+'</section>';
  });
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<title>FieldPulse · Photo review</title><style>*{box-sizing:border-box}body{max-width:880px;padding:16px 28px;margin:auto;font:16px/1.5 system-ui,sans-serif;color:#202b30;overflow-wrap:anywhere}'+
    'section{border-top:1px solid #819095;padding:8px 0;margin-top:24px}h2{font-size:20px}'+
    '.frame{display:inline-block;position:relative;max-width:100%;vertical-align:top}.frame img{display:block;max-width:100%;height:auto;image-orientation:from-image}'+
    '.marker{position:absolute;transform:translate(-50%,-50%);display:grid;place-items:center;border-radius:50%;width:24px;height:24px;line-height:1;border:2px solid white;background:#9c310e;color:white;font-weight:bold;box-shadow:0 0 0 1px #182126;print-color-adjust:exact}'+
    'li{margin:.6em 0;white-space:pre-wrap}@media print{.frame{break-inside:avoid}a[download]{display:none}}</style></head><body>'+
    '<header><h1>Inspector photo callouts</h1><p>'+h(plan.name)+' · '+h(plan.drawingNumber)+' / revision '+h(plan.revision)+
    '<br>Ledger snapshot as of '+h(asOf)+'</p><p>Numbers identify inspector notes on each original photograph. Positions are normalized from the top left.</p></header>'+
    (figures.join('') || '<p>No photo evidence recorded.</p>')+'</body></html>';
}

async function sha256Hex(blob:Blob,signal?:AbortSignal):Promise<string> {
  const bytes=await withAbortSignal(signal,()=>blob.arrayBuffer());
  const digest=await withAbortSignal(signal,()=>crypto.subtle.digest('SHA-256',bytes));
  signal?.throwIfAborted();
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}
export async function buildEvidenceBundle(records:DefectRecord[],plan:SitePlan,report:InspectionReport|null,getPhoto:GetPhoto,
  at=new Date().toISOString(),signal?:AbortSignal):Promise<Blob> {
  signal?.throwIfAborted();
  const siteRecords=records.filter(record=>record.siteId===plan.id);
  // Four generated documents and their manifest accompany the original photos.
  checkZipEntryCount(siteRecords.reduce((count,record)=>count+record.photoIds.length,5));
  const ledger=siteRecords
    .map(record=>({...record,photoIds:[...record.photoIds],
      photoCallouts:record.photoCallouts?.map(point=>({...point,position:{...point.position}}))}))
    .sort((a,b)=>a.number-b.number || a.id.localeCompare(b.id));
  const documentEntries=[
    {path:'ledger.json',blob:new Blob([serializeRecords('json',ledger,plan,report,at)],{type:'application/json'})},
    {path:'report.html',blob:new Blob([serializeRecords('html',ledger,plan,report,at)],{type:'text/html'})},
    {path:'drawing.svg',blob:new Blob([inspectionDrawing(ledger,plan)],{type:'image/svg+xml'})},
  ];
  const entries=[...documentEntries];
  const layout=new Zip32Layout();
  for (const {path,blob} of documentEntries) layout.add(path,blob.size);
  // Their paths are known now. The writer checks their final payload sizes before any CRC scan.
  layout.add('photo-review.html',0);
  layout.add('manifest.json',0);
  const attachments:Attachment[]=[];
  for (const [index,record] of ledger.entries()) {
    if (record.photoCallouts?.some(point=>!record.photoIds.includes(point.photoId))) throw new Error('A photo callout references an attachment outside its observation.');
    for (const [photoIndex,id] of record.photoIds.entries()) {
      const photo=await withAbortSignal(signal,()=>getPhoto(id));
      signal?.throwIfAborted();
      if (!photo) throw new Error('Missing photo '+(photoIndex+1)+' for defect #'+record.number+'. Evidence ZIP could not be completed.');
      if (photo.size>10*1024*1024) throw new Error('An evidence photo exceeds the 10 MiB per-file limit.');
      const ext=imageExtensions.get(photo.type.toLowerCase()) ?? 'bin';
      const folder='photos/record-'+String(index+1).padStart(4,'0');
      const path=folder+'/photo-'+String(photoIndex+1).padStart(2,'0')+'.'+ext;
      layout.add(path,photo.size);
      const sha256=await sha256Hex(photo,signal);
      signal?.throwIfAborted();
      entries.push({path,blob:photo});
      const name='name' in photo && typeof photo.name==='string' ? photo.name : null;
      attachments.push({recordId:record.id,recordNumber:record.number,photoId:id,path,originalName:name,mediaType:photo.type,bytes:photo.size,sha256,
        callouts:record.photoCallouts?.filter(point=>point.photoId===id) ?? []});
    }
  }
  const reviewEntry={path:'photo-review.html',blob:new Blob([photoReview(attachments,plan,at)],{type:'text/html'})};
  documentEntries.push(reviewEntry);
  entries.push(reviewEntry);
  const documents=[];
  for (const {path,blob} of documentEntries) {
    // Some Blob implementations append a charset to textual MIME types.
    const [mediaType]=blob.type.split(';');
    documents.push({path,mediaType,bytes:blob.size,sha256:await sha256Hex(blob,signal)});
  }
  const manifest={schemaVersion:1,exportedAt:at,snapshotAsOf:at,siteId:plan.id,drawingNumber:plan.drawingNumber,drawingRevision:plan.revision,
    ledger:'ledger.json',printReport:'report.html',drawing:'drawing.svg',photoReview:'photo-review.html',recordCount:ledger.length,photoCount:attachments.length,attachments,documents};
  entries.push({path:'manifest.json',blob:new Blob([JSON.stringify(manifest,null,2)])});
  return storedZip(entries,new Date(at),signal);
}

export async function exportEvidenceBundle(records:DefectRecord[],plan:SitePlan,report:InspectionReport|null,getPhoto:GetPhoto,at=new Date().toISOString(),signal?:AbortSignal):Promise<void> {
  const bundle=await buildEvidenceBundle(records,plan,report,getPhoto,at,signal);
  signal?.throwIfAborted();
  const drawing=plan.drawingNumber.replace(/[^a-z0-9_-]/gi,'_') || plan.id;
  downloadBlob(bundle,'FieldPulse-'+drawing+'-'+at.slice(0,10)+'-evidence.zip');
}
