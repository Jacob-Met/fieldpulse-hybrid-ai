import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildEvidenceBundle } from './evidence';
import { sitePlans } from './plans';
import { sampleRecords } from './samples';
import { storedZip } from './zip';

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

test.skipIf(!unzip)('Info-ZIP checks every CRC, restores original bytes, and reads the ledger/manifest/report',async () => {
  const {records,a,b,other,bytes,photo,files}=evidence();
  const retrieved:string[]=[];
  const zip=await buildEvidenceBundle(records,plan,null,async id=>{retrieved.push(id);return files.get(id) ?? null;},at);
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
    expect(ledger.records.map((r:{id:string})=>r.id)).not.toContain(other.id);
    expect(ledger.records.find((r:{id:string})=>r.id===a.id).photoIds).toEqual(a.photoIds);
    expect(manifest).toMatchObject({schemaVersion:1,recordCount:3,photoCount:3,siteId:plan.id,ledger:'ledger.json',printReport:'report.html'});
    expect(manifest.attachments[0]).toEqual({recordId:a.id,recordNumber:a.number,photoId:a.photoIds[0],path:'photos/record-0001/photo-01.png',originalName:photo.name,mediaType:photo.type,bytes:bytes.length});
    expect(manifest.attachments[1].originalName).toBeNull();
    expect(listing).toEqual(['ledger.json','report.html','photos/record-0001/photo-01.png','photos/record-0001/photo-02.bin','photos/record-0002/photo-01.png','manifest.json']);
    expect([...extract(manifest.attachments[0].path)]).toEqual([...bytes]);
    expect([...extract(manifest.attachments[1].path)]).toEqual([3,2,1]);
    expect([...extract(manifest.attachments[2].path)]).toEqual([...bytes]);
    expect(extract('report.html').toString()).toContain('@media print');
  } finally { await rm(dir,{recursive:true,force:true}); }
});
