// ZIP32, stored entries. Original photos and the archive Blob can share backing storage.
interface Entry { path: string; blob: Blob }

export function checkZipEntryCount(count:number) {
  if (count>=0xffff) throw new Error('This site has too many files for one evidence ZIP.');
}

const encoder=new TextEncoder();
export class Zip32Layout {
  private readonly paths=new Set<string>();
  localBytes=0;
  directoryBytes=0;

  add(path:string,size:number) {
    // Original filenames belong in the manifest. Only archive-generated paths are valid.
    if (!/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\.[a-z0-9]+$/.test(path) || this.paths.has(path)) {
      throw new Error('Evidence archive contains an invalid or repeated path.');
    }
    const name=encoder.encode(path);
    const offset=this.localBytes;
    const nextLocal=offset+30+name.length+size;
    const nextDirectory=this.directoryBytes+46+name.length;
    // Reserve all-ones lengths and offsets for ZIP64, including space for the end record.
    if (name.length>=0xffff || nextLocal+nextDirectory+22>=0xffffffff) throw new Error('Site evidence exceeds the 4 GiB ZIP limit.');
    this.paths.add(path);
    this.localBytes=nextLocal;
    this.directoryBytes=nextDirectory;
    return {name,offset};
  }
}

const crcTable=Uint32Array.from({length:256},(_,i)=>{
  let value=i;
  for (let bit=0;bit<8;bit++) value=value&1 ? (value>>>1)^0xedb88320 : value>>>1;
  return value>>>0;
});
// Guard each asynchronous stage independently so a late provider cannot start the next stage.
export async function withAbortSignal<T>(signal:AbortSignal|undefined,start:()=>PromiseLike<T>):Promise<T> {
  signal?.throwIfAborted();
  if (!signal) return start();
  let onAbort!:()=>void;
  try {
    return await new Promise<T>((resolve,reject)=>{
      onAbort=()=>reject(signal.reason);
      signal.addEventListener('abort',onAbort,{once:true});
      Promise.resolve(start()).then(resolve,reject);
    });
  } finally {
    signal.removeEventListener('abort',onAbort);
  }
}

function crcWorkBudget(signal?:AbortSignal) {
  let bytes=0, steps=0;
  // A task boundary lets input handlers run even when every stream read resolves immediately.
  return (processed:number):Promise<void>|undefined=>{
    signal?.throwIfAborted();
    bytes+=processed;
    steps++; // A block, an empty chunk, or an entire entry ending.
    if (bytes<512*1024 && steps<32) return;
    bytes=0;
    steps=0;
    return withAbortSignal(signal,()=>new Promise<void>(resolve=>setTimeout(resolve,0)));
  };
}

async function crc32(blob:Blob,checkpoint:ReturnType<typeof crcWorkBudget>,signal?:AbortSignal):Promise<number> {
  signal?.throwIfAborted();
  const reader=blob.stream().getReader();
  let crc=0xffffffff, complete=false;
  try {
    while (true) {
      const chunk=await withAbortSignal(signal,()=>reader.read());
      signal?.throwIfAborted();
      if (chunk.done) { complete=true; break; }
      if (chunk.value.length===0) {
        const pause=checkpoint(0);
        if (pause) await pause;
      }
      for (let offset=0;offset<chunk.value.length;) {
        const end=Math.min(offset+64*1024,chunk.value.length);
        for (let i=offset;i<end;i++) crc=(crc>>>8)^crcTable[(crc^chunk.value[i]!)&0xff]!;
        const pause=checkpoint(end-offset);
        offset=end;
        if (pause) { await pause; signal?.throwIfAborted(); }
      }
    }
  } finally {
    // A custom source may never settle cancel(). Release the lock independently.
    if (!complete) void reader.cancel(signal?.reason).catch(()=>{});
    reader.releaseLock();
  }
  const pause=checkpoint(0);
  if (pause) await pause;
  return (crc^0xffffffff)>>>0;
}

export async function storedZip(entries: Entry[], date:Date,signal?:AbortSignal):Promise<Blob> {
  signal?.throwIfAborted();
  checkZipEntryCount(entries.length);
  const layout=new Zip32Layout();
  const planned=entries.map(({path,blob})=>({blob,...layout.add(path,blob.size)}));
  const local:BlobPart[]=[], central:BlobPart[]=[];
  const year=Math.max(1980,Math.min(2107,date.getUTCFullYear()));
  const day=(year-1980)<<9 | (date.getUTCMonth()+1)<<5 | date.getUTCDate();
  const time=date.getUTCHours()<<11 | date.getUTCMinutes()<<5 | date.getUTCSeconds()>>>1;
  const checkpoint=crcWorkBudget(signal);
  for (const {blob,name,offset} of planned) {
    const crc=await crc32(blob,checkpoint,signal);
    signal?.throwIfAborted();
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
  }
  const end=new ArrayBuffer(22), footer=new DataView(end);
  footer.setUint32(0,0x06054b50,true);
  footer.setUint16(8,entries.length,true);
  footer.setUint16(10,entries.length,true);
  footer.setUint32(12,layout.directoryBytes,true);
  footer.setUint32(16,layout.localBytes,true);
  return new Blob([...local,...central,end],{type:'application/zip'});
}
