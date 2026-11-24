import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

/** Read standard stored entries from their central-directory offsets. */
function storedEntries(bytes) {
  const end = bytes.lastIndexOf(Buffer.from('504b0506','hex'));
  assert.ok(end >= 0, 'ZIP end-of-central-directory record');
  const count = bytes.readUInt16LE(end+10);
  const directory = bytes.readUInt32LE(end+16);
  let cursor = directory;
  const entries = new Map();
  for (let i=0; i<count; i++) {
    assert.equal(bytes.readUInt32LE(cursor),0x02014b50);
    assert.equal(bytes.readUInt16LE(cursor+10),0,'Evidence entries use stored compression');
    const size = bytes.readUInt32LE(cursor+24);
    assert.equal(bytes.readUInt32LE(cursor+20),size);
    const len = bytes.readUInt16LE(cursor+28);
    const name = bytes.toString('utf8',cursor+46,cursor+46+len);
    const local = bytes.readUInt32LE(cursor+42);
    assert.equal(bytes.readUInt32LE(local),0x04034b50);
    const offset = local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28);
    assert.ok(offset+size<=directory);
    assert.ok(!name.startsWith('/') && !name.split('/').includes('..') && !entries.has(name));
    entries.set(name,bytes.subarray(offset,offset+size));
    cursor += 46+len+bytes.readUInt16LE(cursor+30)+bytes.readUInt16LE(cursor+32);
  }
  assert.equal(cursor,directory+bytes.readUInt32LE(end+12));
  return entries;
}
export async function inspectEvidenceBundle(page, record, photoHash, rawNote) {
  const button=page.getByTestId('evidence-bundle');
  const bounds=await button.boundingBox();
  assert.ok(bounds && bounds.height>=44 && bounds.width>=44);
  const pending=page.waitForEvent('download');
  await button.click();
  const download=await pending;
  assert.match(download.suggestedFilename(),/\.zip$/i);
  const files=storedEntries(await readFile(await download.path()));
  await download.delete();
  const manifest=JSON.parse(files.get('manifest.json').toString('utf8'));
  assert.equal(manifest.schemaVersion,1);
  assert.equal(manifest.siteId,record.siteId);
  const item=manifest.attachments.find(item=>item.recordId===record.id && item.photoId===record.photoIds[0]);
  assert.ok(item?.path.startsWith('photos/'));
  const saved=files.get(item.path);
  assert.equal(item.bytes,saved.byteLength);
  assert.equal(createHash('sha256').update(saved).digest('hex'),photoHash);
  const ledger=JSON.parse(files.get('ledger.json').toString('utf8'));
  assert.ok(ledger.records.some(item=>item.rawNote===rawNote && item.syncState==='QUEUED_CLOUD'));
  assert.equal(ledger.report.source,'local-demo');
  const report=files.get('report.html').toString('utf8');
  assert.ok(report.includes(rawNote) && report.includes('@media print'));
  return {entries:files.size,photoCount:manifest.photoCount,verifiedPhotoSha256:photoHash};
}
