import { inspectionDrawing } from './drawing';
import type { DefectRecord, InspectionReport, SitePlan } from '../types';
import { downloadBlob, serializeRecords } from './exports';
import { storedZip } from './zip';

type GetPhoto = (id:string)=>Promise<Blob|null>;
const imageExtensions=new Map(Object.entries({
  'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/avif':'avif',
  'image/heic':'heic','image/heif':'heif','image/tiff':'tif','image/bmp':'bmp',
}));
interface Attachment {
  recordId:string; recordNumber:number; photoId:string; path:string; originalName:string|null; mediaType:string; bytes:number; sha256:string;
}
async function photoDigest(photo:Blob):Promise<string> {
  if (photo.size>10*1024*1024) throw new Error('An evidence photo exceeds the 10 MiB per-file limit.');
  const digest=await crypto.subtle.digest('SHA-256',await photo.arrayBuffer());
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}
export async function buildEvidenceBundle(records:DefectRecord[],plan:SitePlan,report:InspectionReport|null,getPhoto:GetPhoto,
  at=new Date().toISOString()):Promise<Blob> {
  const ledger=records.filter(record=>record.siteId===plan.id)
    .map(record=>({...record,photoIds:[...record.photoIds]}))
    .sort((a,b)=>a.number-b.number || a.id.localeCompare(b.id));
  const entries=[
    {path:'ledger.json',blob:new Blob([serializeRecords('json',ledger,plan,report,at)])},
    {path:'report.html',blob:new Blob([serializeRecords('html',ledger,plan,report,at)])},
    {path:'drawing.svg',blob:new Blob([inspectionDrawing(ledger,plan)],{type:'image/svg+xml'})},
  ];
  const attachments:Attachment[]=[];
  for (const [index,record] of ledger.entries()) {
    for (const [photoIndex,id] of record.photoIds.entries()) {
      const photo=await getPhoto(id);
      if (!photo) throw new Error('Missing photo '+(photoIndex+1)+' for defect #'+record.number+'. Evidence ZIP could not be completed.');
      const sha256=await photoDigest(photo);
      const ext=imageExtensions.get(photo.type.toLowerCase()) ?? 'bin';
      const folder='photos/record-'+String(index+1).padStart(4,'0');
      const path=folder+'/photo-'+String(photoIndex+1).padStart(2,'0')+'.'+ext;
      entries.push({path,blob:photo});
      const name='name' in photo && typeof photo.name==='string' ? photo.name : null;
      attachments.push({recordId:record.id,recordNumber:record.number,photoId:id,path,originalName:name,mediaType:photo.type,bytes:photo.size,sha256});
    }
  }
  const manifest={schemaVersion:1,exportedAt:at,snapshotAsOf:at,siteId:plan.id,drawingNumber:plan.drawingNumber,drawingRevision:plan.revision,
    ledger:'ledger.json',printReport:'report.html',drawing:'drawing.svg',recordCount:ledger.length,photoCount:attachments.length,attachments};
  entries.push({path:'manifest.json',blob:new Blob([JSON.stringify(manifest,null,2)])});
  return storedZip(entries,new Date(at));
}

export async function exportEvidenceBundle(records:DefectRecord[],plan:SitePlan,report:InspectionReport|null,getPhoto:GetPhoto,at=new Date().toISOString()):Promise<void> {
  const bundle=await buildEvidenceBundle(records,plan,report,getPhoto,at);
  const drawing=plan.drawingNumber.replace(/[^a-z0-9_-]/gi,'_') || plan.id;
  downloadBlob(bundle,'FieldPulse-'+drawing+'-'+at.slice(0,10)+'-evidence.zip');
}
