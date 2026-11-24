// ZIP32, stored entries. Original photos and the archive Blob can share backing storage.
interface Entry { path: string; blob: Blob }
const crcTable=Uint32Array.from({length:256},(_,i)=>{
  let value=i;
  for (let bit=0;bit<8;bit++) value=value&1 ? (value>>>1)^0xedb88320 : value>>>1;
  return value>>>0;
});
async function crc32(blob:Blob):Promise<number> {
  const reader=blob.stream().getReader();
  let crc=0xffffffff;
  try {
    while (true) {
      const chunk=await reader.read();
      if (chunk.done) break;
      for (const byte of chunk.value) crc=(crc>>>8)^crcTable[(crc^byte)&0xff]!;
    }
  } finally { reader.releaseLock(); }
  return (crc^0xffffffff)>>>0;
}

export async function storedZip(entries: Entry[], date:Date):Promise<Blob> {
  // Reserve all-ones sizes, offsets and counts for ZIP64. Never truncate a field.
  const max=0xffffffff;
  if (entries.length>=0xffff) throw new Error('This site has too many files for one evidence ZIP.');
  const encoder=new TextEncoder();
  const local:BlobPart[]=[], central:BlobPart[]=[];
  const year=Math.max(1980,Math.min(2107,date.getUTCFullYear()));
  const day=(year-1980)<<9 | (date.getUTCMonth()+1)<<5 | date.getUTCDate();
  const time=date.getUTCHours()<<11 | date.getUTCMinutes()<<5 | date.getUTCSeconds()>>>1;
  const seen=new Set<string>();
  let offset=0, directorySize=0;
  for (const {path,blob} of entries) {
    // Application-generated path components only. Original user filenames are manifest metadata.
    if (!/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\.[a-z0-9]+$/.test(path) || seen.has(path)) {
      throw new Error('Evidence archive contains an invalid or repeated path.');
    }
    seen.add(path);
    const name=encoder.encode(path);
    const nextOffset=offset+30+name.length+blob.size;
    directorySize+=46+name.length;
    if (name.length>=0xffff || nextOffset+directorySize+22>=max) throw new Error('Site evidence exceeds the 4 GiB ZIP limit.');
    const crc=await crc32(blob);
    // The local and central headers share identical sizes, checksum, timestamp and name length.
    const common=new ArrayBuffer(24), fields=new DataView(common);
    fields.setUint16(0,20,true); // Version needed, 2.0
    fields.setUint16(2,0x0800,true); // Names are UTF-8
    fields.setUint16(6,time,true);
    fields.setUint16(8,day,true);
    fields.setUint32(10,crc,true);
    fields.setUint32(14,blob.size,true);
    fields.setUint32(18,blob.size,true);
    fields.setUint16(22,name.length,true);

    const header=new ArrayBuffer(30), fileHeader=new DataView(header);
    fileHeader.setUint32(0,0x04034b50,true);
    new Uint8Array(header).set(new Uint8Array(common),4);
    local.push(header,name,blob);

    const descriptor=new ArrayBuffer(46), directoryHeader=new DataView(descriptor);
    directoryHeader.setUint32(0,0x02014b50,true);
    directoryHeader.setUint16(4,20,true);
    new Uint8Array(descriptor).set(new Uint8Array(common),6);
    directoryHeader.setUint32(42,offset,true);
    central.push(descriptor,name);
    offset=nextOffset;
  }
  const end=new ArrayBuffer(22), footer=new DataView(end);
  footer.setUint32(0,0x06054b50,true);
  footer.setUint16(8,entries.length,true);
  footer.setUint16(10,entries.length,true);
  footer.setUint32(12,directorySize,true);
  footer.setUint32(16,offset,true);
  return new Blob([...local,...central,end],{type:'application/zip'});
}
