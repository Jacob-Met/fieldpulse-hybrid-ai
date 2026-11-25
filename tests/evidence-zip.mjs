import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { inspectExportCancellation } from './export-cancellation.mjs';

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
async function inspectDrawing(page, source, ledger) {
  const parsed=await page.evaluate(xml=>{
    const doc=new DOMParser().parseFromString(xml,'image/svg+xml');
    if(doc.querySelector('parsererror')) throw new Error('Malformed exported SVG');
    const live=document.querySelector('#blueprint > svg');
    const shapes=node=>[...node.querySelectorAll('.fp-sheet path,.fp-sheet rect,.fp-sheet line,.fp-sheet circle,.fp-sheet polyline')].map(shape=>[
      shape.localName,...shape.getAttributeNames().sort().map(name=>[name,shape.getAttribute(name)])
    ]);
    const geometry=shapes(doc);
    const pins=[...doc.querySelectorAll('#defect-pins [data-pin-id]')].map(pin=>({
      id:pin.getAttribute('data-pin-id'),severity:pin.getAttribute('data-severity'),
      x:pin.getAttribute('data-normalized-x'),y:pin.getAttribute('data-normalized-y'),
      transform:pin.getAttribute('transform'),number:pin.querySelector('text')?.textContent
    }));
    return {title:doc.querySelector('title')?.textContent,pins,
      dimensions:[live.viewBox.baseVal.width,live.viewBox.baseVal.height],
      layers:[...doc.querySelectorAll('[data-drawing-layer]')].map(layer=>layer.getAttribute('data-drawing-layer')),
      matchesLiveGeometry:geometry.length>0 && JSON.stringify(geometry)===JSON.stringify(shapes(live))};
  },source);
  assert.ok(parsed.title.includes(ledger.site.drawingNumber));
  assert.deepEqual(new Set(parsed.layers),new Set(['equipment','services','grid']));
  assert.ok(parsed.matchesLiveGeometry);
  assert.equal(parsed.pins.length,ledger.records.length);
  const [width,height]=parsed.dimensions;
  for (const record of ledger.records) {
    const pin=parsed.pins.find(pin=>pin.id===record.id);
    assert.deepEqual(pin,{id:record.id,severity:record.severity,x:String(record.position.x),y:String(record.position.y),
      transform:'translate('+record.position.x*width+' '+record.position.y*height+')',number:String(record.number).padStart(2,'0')});
  }
  return parsed.pins.length;
}
function verifyTimestamp(value,record) {
  assert.equal(new Date(value).toISOString(),value,'Canonical UTC snapshot timestamp');
  assert.ok(Date.parse(value)>=Date.parse(record.createdAt),'Snapshot includes the later capture');
}

export async function downloadEvidenceFiles(page) {
  const button=page.getByTestId('evidence-bundle');
  const bounds=await button.boundingBox();
  assert.ok(bounds && bounds.height>=44 && bounds.width>=44);
  const pending=page.waitForEvent('download');
  await button.click();
  const download=await pending;
  assert.match(download.suggestedFilename(),/\.zip$/i);
  const files=storedEntries(await readFile(await download.path()));
  await download.delete();
  return files;
}

async function inspectEvidenceBundle(page, photos, expectedReport) {
  const files=await downloadEvidenceFiles(page);
  const manifest=JSON.parse(files.get('manifest.json').toString('utf8'));
  assert.equal(manifest.schemaVersion,1);
  assert.equal(manifest.siteId,expectedReport.siteId);
  assert.equal(manifest.photoCount,photos.length);
  const documentTypes={
    'ledger.json':'application/json',
    'report.html':'text/html',
    'drawing.svg':'image/svg+xml',
    'photo-review.html':'text/html'
  };
  assert.ok(Array.isArray(manifest.documents),'The downloaded ZIP includes its document digest list');
  assert.deepEqual(manifest.documents.map(doc=>doc.path).sort(),Object.keys(documentTypes).sort());
  const verifiedDocuments=manifest.documents.map(doc=>{
    const bytes=files.get(doc.path);
    assert.ok(bytes?.length,'Expected archived content for '+doc.path);
    const sha256=createHash('sha256').update(bytes).digest('hex');
    assert.equal(doc.mediaType,documentTypes[doc.path],doc.path+' media type');
    assert.equal(doc.bytes,bytes.byteLength,doc.path+' byte length');
    assert.equal(doc.sha256,sha256,doc.path+' SHA-256');
    return {path:doc.path,mediaType:doc.mediaType,bytes:bytes.byteLength,sha256};
  });
  const declaredPaths=['manifest.json',...Object.keys(documentTypes),...manifest.attachments.map(item=>item.path)];
  assert.deepEqual([...files.keys()].sort(),declaredPaths.sort(),'Every ZIP entry is accounted for exactly once');
  const ledger=JSON.parse(files.get('ledger.json').toString('utf8'));
  assert.deepEqual(ledger.report,expectedReport);
  assert.equal(ledger.snapshotAsOf,manifest.snapshotAsOf);
  const report=files.get('report.html').toString('utf8');
  assert.equal(manifest.photoReview,'photo-review.html');
  const photoReview=files.get(manifest.photoReview).toString('utf8');
  assert.ok(report.includes('@media print') && report.includes('data-coverage="stale"'));
  assert.ok(report.includes('<dt>Ledger snapshot as of</dt><dd>'+manifest.snapshotAsOf+'</dd>'));
  for(const {record,hash} of photos) {
    verifyTimestamp(manifest.snapshotAsOf,record);
    assert.deepEqual(ledger.records.find(entry=>entry.id===record.id),record);
    assert.ok(report.includes(record.rawNote));
    const item=manifest.attachments.find(item=>item.recordId===record.id && item.photoId===record.photoIds[0]);
    assert.ok(item?.path.startsWith('photos/'));
    assert.equal(item.sha256,hash);
    assert.deepEqual(item.callouts,(record.photoCallouts??[]).filter(point=>point.photoId===item.photoId));
    const review=await page.evaluate(({html,path})=>{
      const doc=new DOMParser().parseFromString(html,'text/html');
      const section=[...doc.querySelectorAll('section')].find(node=>node.querySelector('img')?.getAttribute('src')===path);
      return {original:section?.querySelector('a[download]')?.getAttribute('href'),notes:section?.querySelector('ol')?.textContent,
        markers:[...section.querySelectorAll('[data-callout-id]')].map(marker=>({id:marker.dataset.calloutId,x:Number(marker.dataset.x),y:Number(marker.dataset.y),number:Number(marker.textContent)}))};
    },{html:photoReview,path:item.path});
    assert.equal(review.original,item.path);
    assert.deepEqual(review.markers,item.callouts.map((point,index)=>({id:point.calloutId,x:point.position.x,y:point.position.y,number:index+1})));
    for(const point of item.callouts) assert.ok(review.notes.includes(point.text));
  }
  assert.equal(manifest.attachments.length,manifest.photoCount);
  for(const attachment of manifest.attachments) {
    const original=files.get(attachment.path);
    assert.equal(original.byteLength,attachment.bytes);
    assert.equal(createHash('sha256').update(original).digest('hex'),attachment.sha256);
  }
  assert.equal(manifest.drawing,'drawing.svg');
  const svg=files.get(manifest.drawing).toString('utf8');
  const drawingPins=await inspectDrawing(page,svg,ledger);
  assert.ok(report.includes(svg),'Print report embeds the archived annotated sheet');
  return {entries:files.size,verifiedDocuments,photoCount:manifest.photoCount,verifiedPhotoSha256:photos[0].hash,verifiedPhotoHashes:photos.map(photo=>photo.hash),drawingPins,snapshotAsOf:manifest.snapshotAsOf};
}

export function csvObjects(text) {
  // FieldPulse quotes every cell, including embedded commas, newlines and double quotes.
  const source=text.replace(/^\uFEFF/,'');
  const rows=[];
  let row=[], offset=0;
  const cells=/"((?:[^"]|"")*)"(,|\r\n)/y;
  while(offset<source.length) {
    cells.lastIndex=offset;
    const match=cells.exec(source);
    assert.ok(match,'Invalid quoted CSV cell at offset '+offset);
    offset=cells.lastIndex;
    row.push(match[1].replaceAll('""','"'));
    if(match[2]!==',') {rows.push(row);row=[];}
  }
  assert.equal(row.length,0,'CSV must end at a complete record');
  assert.ok(rows.length,'CSV header is required');
  const [header,...values]=rows;
  return values.map(cells=>{
    assert.equal(cells.length,header.length);
    return Object.fromEntries(header.map((key,i)=>[key,cells[i]]));
  });
}

export async function inspectTabExports(page,downloadText,photos,report,cancellation) {
  const peer=photos.at(-1).record;
  const corrected=photos[0].record;
  const audit=corrected.triageReview;
  const ledger=JSON.parse(await downloadText(page,'json'));
  assert.deepEqual(ledger.report,report);
  assert.deepEqual(ledger.records.find(row=>row.id===peer.id),peer);
  assert.deepEqual(ledger.records.find(row=>row.id===corrected.id),corrected);
  verifyTimestamp(ledger.snapshotAsOf,peer);
  const csv=csvObjects(await downloadText(page,'csv'));
  const history=csv.find(entry=>entry.id===corrected.id);
  assert.equal(history.originalSeverity,audit.original.severity);
  assert.equal(history.originalTrade,audit.original.trade);
  assert.deepEqual(JSON.parse(history.correctionHistory),audit.changes);
  assert.equal(history.photoCalloutCount,String(corrected.photoCallouts.length));
  assert.deepEqual(JSON.parse(history.photoCallouts),corrected.photoCallouts);
  const row=csv.find(entry=>entry.id===peer.id);
  assert.equal(csv.length,ledger.records.length);
  assert.equal(row.rawNote,peer.rawNote);
  assert.equal(row.photoIds,peer.photoIds.join(' '));
  assert.equal(row.reportSnapshotStatus,'stale');
  assert.equal(row.recordInReport,'false');
  assert.equal(new Set(csv.map(entry=>entry.snapshotAsOf)).size,1);
  verifyTimestamp(row.snapshotAsOf,peer);
  const html=await downloadText(page,'html');
  for(const text of ['Current human triage','Original suggested triage','Human correction history',audit.changes[0].reason])
    assert.ok(html.includes(text),'Printable correction audit includes '+text);
  assert.ok(html.includes('Inspector photo callouts') && html.includes(corrected.photoCallouts[0].text));
  assert.ok(html.includes(peer.rawNote) && html.includes(peer.id));
  assert.ok(html.includes('data-coverage="stale"'));
  const printed=html.match(/<dt>Ledger snapshot as of<\/dt><dd>([^<]+)<\/dd>/)?.[1];
  verifyTimestamp(printed,peer);
  const {evidenceBundle,evidenceExportCancellation}=await inspectExportCancellation(page,{
    ...cancellation,ledger,downloadText,retry:()=>inspectEvidenceBundle(page,photos,report)
  });
  return {evidenceBundle,evidenceExportCancellation,freshExports:{suppressedPeerNotifications:1,olderRegisterVerified:true,formats:['json','csv','html','zip'],
    recordCount:ledger.records.length,peerPhotoSha256:photos.at(-1).hash,
    snapshotAsOf:{json:ledger.snapshotAsOf,csv:row.snapshotAsOf,html:printed,zip:evidenceBundle.snapshotAsOf}}};
}
