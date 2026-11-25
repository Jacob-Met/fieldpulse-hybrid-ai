import { severities, trades, triageFields } from '../ai/triage';
import { photoCalloutLimits, triageReviewLimits, type PhotoCalloutInput, type TriageCorrectionInput } from '../types';
import { matchesReportRevisions } from '../firebase/coordination';
import type { CaptureInput, CloudReceipt, DefectRecord, InferenceResult, InspectionReport, SiteId } from '../types';
import { sampleRecords } from './samples';

export interface ExportSnapshot {
  records: DefectRecord[];
  report: InspectionReport | null;
  asOf: string;
}

export interface FieldStore {
  addPhotoCallout(id:string, input:PhotoCalloutInput):Promise<DefectRecord>;
  correctTriage(id:string, input:TriageCorrectionInput):Promise<DefectRecord>;
  getExportSnapshot(siteId: SiteId): Promise<ExportSnapshot>;
  getRecords(): Promise<DefectRecord[]>;
  saveCapture(input: CaptureInput, inference: InferenceResult, captureId?: string): Promise<DefectRecord>;
  queue(ids: string[]): Promise<void>;
  markSynced(receipt: CloudReceipt): Promise<void>;
  recordFailure(ids: string[], message: string): Promise<void>;
  markReviewed(id: string): Promise<void>;
  getPhoto(id: string): Promise<Blob | null>;
  saveReport(report: InspectionReport): Promise<void>;
  getLatestReport(siteId: SiteId): Promise<InspectionReport | null>;
  close(): void;
}

const database = 'fieldpulse-field-log';
const recordTable = 'records';
const reportTable = 'reports';
const photoTable = 'photos';
const metadata = 'metadata';
const counter = 'last-record-number';
const timestamp = () => new Date().toISOString();

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      const records = db.createObjectStore(recordTable, { keyPath: 'id' });
      records.createIndex('number', 'number', { unique: true });
      const reports = db.createObjectStore(reportTable, { keyPath: 'id' });
      reports.createIndex('siteDate', ['siteId', 'createdAt']);
      db.createObjectStore(photoTable);
      const meta = db.createObjectStore(metadata);
      const samples = sampleRecords();
      for (const sample of samples) records.add(sample);
      meta.add(samples.length, counter);
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
}

// The request result can be available before the transaction is durable. Resolve only on complete.
function transact<T>(db: IDBDatabase, stores: string[], mode: IDBTransactionMode,
  work: (tx: IDBTransaction, set: (value: T) => void, fail: (message: string) => void) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode, { durability: mode === 'readwrite' ? 'strict' : 'default' });
    let result: T;
    let reason: Error | undefined;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(reason ?? tx.error ?? new Error('Field storage transaction was interrupted.'));
    const fail = (message: string) => { reason = new Error(message); tx.abort(); };
    try { work(tx, (value) => { result = value; }, fail); }
    catch (error) { fail(error instanceof Error ? error.message : 'Field storage failed.'); }
  });
}

// Databases created before revision-aware sync already contain revision-one records.
function withRevision(record: DefectRecord): DefectRecord {
  record.revision ??= 1;
  return record;
}
type Edit = (record: DefectRecord) => boolean;
function edit(tx: IDBTransaction, ids: string[], change: Edit, fail: (message: string) => void) {
  const records = tx.objectStore(recordTable);
  for (const id of new Set(ids)) {
    const lookup = records.get(id);
    lookup.onsuccess = () => {
      const record = lookup.result as DefectRecord | undefined;
      if (!record) { fail('Field record no longer exists.'); return; }
      try {
        if (change(withRevision(record))) {
          record.updatedAt = timestamp();
          records.put(record);
        }
      } catch (error) { fail(error instanceof Error ? error.message : 'Could not update the field record.'); }
    };
  }
}

const captureConflict='This capture ID already belongs to different field evidence.';
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeCorrection(input:TriageCorrectionInput):TriageCorrectionInput {
  const correctionId=input.correctionId.trim().toLowerCase();
  const reason=input.reason.trim();
  const {severity,trade,expectedRevision}=input;
  if (!uuidPattern.test(correctionId)) throw new Error('A correction ID must be a UUID.');
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision<1) throw new Error('A valid prior revision is required.');
  if (!severities.includes(severity) || !trades.includes(trade)) throw new Error('Choose a valid severity and trade.');
  if (!reason || reason.length>triageReviewLimits.reason) throw new Error('Enter a reason of 1–'+triageReviewLimits.reason+' characters.');
  return {correctionId,expectedRevision,severity,trade,reason};
}

function applyCorrection(record:DefectRecord,input:TriageCorrectionInput):boolean {
  if (record.photoCallouts?.some(point=>point.calloutId===input.correctionId)) throw new Error('This operation ID already belongs to a photo callout.');
  const history=record.triageReview?.changes ?? [];
  const prior=history.find(c=>c.correctionId===input.correctionId);
  if (prior) {
    if (prior.expectedRevision!==input.expectedRevision || prior.severity!==input.severity ||
        prior.trade!==input.trade || prior.reason!==input.reason) throw new Error('This correction ID already belongs to another review.');
    return false;
  }
  if (record.revision!==input.expectedRevision) throw new Error('This observation has changed. Reopen the review to see its current revision.');
  if (record.severity===input.severity && record.trade===input.trade) throw new Error('Change the severity or trade, or use Mark reviewed to confirm the current values.');
  if (history.length>=triageReviewLimits.changes) throw new Error('This observation already has '+triageReviewLimits.changes+' corrections. Its full review history is preserved.');
  const original=record.triageReview?.original ?? {
    severity:record.severity,trade:record.trade,codeCategory:record.codeCategory,safetyAction:record.safetyAction,
  };
  const effective=triageFields(input.severity,input.trade);
  record.triageReview={original,changes:[...history,{...input,...effective,appliedAt:timestamp()}]};
  Object.assign(record,effective);
  record.revision++;
  record.reviewed=true;
  if (record.syncState==='SYNCED_FIRESTORE') record.syncState='QUEUED_CLOUD';
  return true;
}

function normalizeCallout(input:PhotoCalloutInput):PhotoCalloutInput {
  const calloutId=input.calloutId.trim().toLowerCase();
  const text=input.text.trim();
  const {expectedRevision,photoId}=input;
  const {x,y}=input.position;
  if (!uuidPattern.test(calloutId)) throw new Error('A photo callout ID must be a UUID.');
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision<1) throw new Error('A valid prior revision is required.');
  if (![x,y].every(n=>Number.isFinite(n) && n>=0 && n<=1)) throw new Error('Place the callout inside the original photograph.');
  if (!text || text.length>photoCalloutLimits.text) throw new Error('Enter a photo note of 1–'+photoCalloutLimits.text+' characters.');
  return {calloutId,expectedRevision,photoId,position:{x,y},text};
}

function applyCallout(record:DefectRecord,input:PhotoCalloutInput,photo:unknown):boolean {
  if (record.triageReview?.changes.some(change=>change.correctionId===input.calloutId)) throw new Error('This operation ID already belongs to a triage correction.');
  const history=record.photoCallouts ?? [];
  const prior=history.find(point=>point.calloutId===input.calloutId);
  if (prior) {
    if (prior.expectedRevision!==input.expectedRevision || prior.photoId!==input.photoId || prior.text!==input.text ||
        prior.position.x!==input.position.x || prior.position.y!==input.position.y) throw new Error('This callout ID already belongs to another photo note.');
    return false;
  }
  if (!record.photoIds.includes(input.photoId) || !(photo instanceof Blob)) throw new Error('This observation must have the original photo before adding a callout.');
  if (input.expectedRevision!==record.revision) throw new Error('This observation has changed. Reopen the photo to see its current revision.');
  if (history.length>=photoCalloutLimits.perRecord) throw new Error('This observation already has '+photoCalloutLimits.perRecord+' photo callouts.');
  if (history.filter(point=>point.photoId===input.photoId).length>=photoCalloutLimits.perPhoto) throw new Error('This photo already has '+photoCalloutLimits.perPhoto+' callouts.');
  record.photoCallouts=[...history,{...input,appliedAt:timestamp()}];
  record.revision++;
  if (record.syncState==='SYNCED_FIRESTORE') record.syncState='QUEUED_CLOUD';
  return true;
}

function matchesDraft(record:DefectRecord, draft:CaptureInput):boolean {
  return record.siteId===draft.siteId && record.rawNote===draft.note && record.measurement===draft.measurement &&
    record.position.x===draft.position.x && record.position.y===draft.position.y &&
    Boolean(record.sample)===Boolean(draft.sample) && record.photoIds.length===draft.photos.length;
}

async function matchesPhoto(stored:Blob, supplied:File):Promise<boolean> {
  if (stored.size!==supplied.size || stored.type!==supplied.type || !('name' in stored) || stored.name!==supplied.name) return false;
  // Compare immutable Blob slices after the DB transaction completes, so large retries do not block other captures.
  const chunk=256*1024;
  for (let start=0;start<stored.size;start+=chunk) {
    const [a,b]=await Promise.all([stored,supplied].map(blob=>blob.slice(start,start+chunk).arrayBuffer()));
    const left=new Uint8Array(a!), right=new Uint8Array(b!);
    for (let i=0;i<left.length;i++) if (left[i]!==right[i]) return false;
  }
  return true;
}

function readRecords(tx:IDBTransaction, receive:(records:DefectRecord[])=>void) {
  const query=tx.objectStore(recordTable).index('number').getAll();
  query.onsuccess=()=>receive(query.result.reverse().map(withRevision));
}

function readLatestReport(tx:IDBTransaction, siteId:SiteId, receive:(report:InspectionReport|null)=>void) {
  const range=IDBKeyRange.bound([siteId,''],[siteId,'\uffff']);
  const query=tx.objectStore(reportTable).index('siteDate').openCursor(range,'prev');
  query.onsuccess=()=>receive(query.result?.value ?? null);
}

export async function createFieldStore(): Promise<FieldStore> {
  const db = await openDatabase();
  return {
    getRecords: () => transact(db, [recordTable], 'readonly', readRecords),
    getExportSnapshot: siteId=>transact(db,[recordTable,reportTable],'readonly',(tx,set)=>{
      const snapshot: ExportSnapshot={records:[],report:null,asOf:''};
      readRecords(tx,records=>{
        // Stamp the actual read, after any older write transaction in the queue.
        snapshot.asOf=timestamp();
        snapshot.records=records.filter(record=>record.siteId===siteId);
      });
      readLatestReport(tx,siteId,report=>{snapshot.report=report;});
      set(snapshot); // transact resolves only after both reads complete successfully.
    }),
    async saveCapture(draft: CaptureInput, inference: InferenceResult, captureId?:string) {
      const input={...draft,position:{...draft.position},photos:[...draft.photos]};
      const { x, y } = input.position;
      if (![x, y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) throw new Error('Place the pin inside the drawing.');
      if (!input.note.trim()) throw new Error('Enter an observation before saving.');
      if (input.photos.length > 4 || input.photos.some(photo => photo.size > 10 * 1024 * 1024)) throw new Error('Attach up to four images, each no larger than 10 MiB.');
      if (input.photos.reduce((bytes, photo) => bytes + photo.size, 0) > 24 * 1024 * 1024) throw new Error('Combined photo size must be at most 24 MiB.');
      const id=(captureId ?? crypto.randomUUID()).toLowerCase();
      if (!uuidPattern.test(id)) throw new Error('A capture ID must be a UUID.');
      const createdAt = timestamp();
      const photoIds = input.photos.map((_, i) => id + '/photo-' + (i + 1));
      const result=await transact<{record:DefectRecord; stored?:Blob[]}>(db,[recordTable,photoTable,metadata],'readwrite',(tx,set,fail)=>{
        const records=tx.objectStore(recordTable);
        const photos=tx.objectStore(photoTable);
        const lookup=records.get(id);
        lookup.onsuccess=()=>{
          const existing=lookup.result as DefectRecord|undefined;
          if (existing) {
            if (!matchesDraft(existing,input)) { fail(captureConflict); return; }
            const stored:Blob[]=[];
            existing.photoIds.forEach((photoId,index)=>{
              const read=photos.get(photoId);
              read.onsuccess=()=>{
                if (!(read.result instanceof Blob)) { fail('The original capture attachment is unavailable.'); return; }
                stored[index]=read.result;
              };
            });
            set({record:withRevision(existing),stored});
            return;
          }
          input.photos.forEach((file, i) => photos.add(file, photoIds[i]!));
          const meta = tx.objectStore(metadata);
          const previous = meta.get(counter);
          previous.onsuccess = () => {
            const number = Number(previous.result ?? 0) + 1;
            const record: DefectRecord = {
              ...inference.data, id, number, siteId: input.siteId, rawNote: input.note, measurement: input.measurement,
              position: { x, y }, photoIds, createdAt, updatedAt: createdAt, source: inference.source,
              modelLabel: inference.modelLabel, latencyMs: inference.latencyMs, reviewed: false,
              syncState: 'LOCAL_ONLY', attempts: 0, revision: 1, sample: input.sample === true,
            };
            records.add(record);
            meta.put(number, counter);
            set({record});
          };
        };
      });
      if (result.stored) {
        for (const [i,supplied] of input.photos.entries()) {
          if (!await matchesPhoto(result.stored[i]!,supplied)) throw new Error(captureConflict);
        }
      }
      return result.record;
    },
    queue: ids => transact(db, [recordTable], 'readwrite', (tx, _set, fail) => {
      edit(tx, ids, record => {
        if (record.syncState !== 'LOCAL_ONLY') return false;
        record.syncState = 'QUEUED_CLOUD';
        return true;
      }, fail);
    }),
    markSynced: receipt => transact(db, [recordTable, reportTable], 'readwrite', (tx, _set, fail) => {
      if (!receipt.userId.trim() || !receipt.reportId.trim() || !Number.isFinite(Date.parse(receipt.acknowledgedAt)) || !receipt.defectIds.length) {
        fail('A complete Firestore acknowledgment is required.'); return;
      }
      const ids=new Set(receipt.defectIds);
      if (ids.size!==receipt.defectIds.length || Object.keys(receipt.revisions).length!==ids.size ||
          receipt.defectIds.some(id=>!Object.hasOwn(receipt.revisions,id) || !Number.isSafeInteger(receipt.revisions[id]) || receipt.revisions[id]!<1)) {
        fail('Receipt must identify the acknowledged revision for every defect.'); return;
      }
      const lookup = tx.objectStore(reportTable).get(receipt.reportId);
      lookup.onsuccess = () => {
        const report: InspectionReport | undefined = lookup.result;
        if (report?.source !== 'firebase-cloud') { fail('Cloud report acknowledgment does not match a stored Firebase report.'); return; }
        if (report.evidenceRevisions!==undefined && !matchesReportRevisions(report.evidenceRevisions,receipt.revisions)) {
          fail('Receipt revisions do not match the saved report snapshot.'); return;
        }
        const covered=new Set(report.remediations.flatMap(item=>item.defectIds));
        if (covered.size!==ids.size || receipt.defectIds.some(id=>!covered.has(id))) {
          fail('Receipt does not match the defects covered by the acknowledged report.'); return;
        }
        edit(tx, receipt.defectIds, record => {
          if (record.siteId !== report.siteId || record.syncState === 'LOCAL_ONLY') throw new Error('Receipt does not match the queued records.');
          const acknowledged=receipt.revisions[record.id]!;
          if (acknowledged>record.revision) throw new Error('Receipt cites an unknown defect revision.');
          if (acknowledged<record.revision || record.syncState==='SYNCED_FIRESTORE') return false;
          record.syncState = 'SYNCED_FIRESTORE';
          delete record.lastError;
          return true;
        }, fail);
      };
    }),
    recordFailure: (ids, message) => transact(db, [recordTable], 'readwrite', (tx, _set, fail) => {
      edit(tx, ids, record => {
        if (record.syncState !== 'QUEUED_CLOUD') return false;
        record.lastError = message.slice(0, 500);
        record.attempts++;
        return true;
      }, fail);
    }),
    async addPhotoCallout(id,input) {
      const callout=normalizeCallout(input);
      return transact<DefectRecord>(db,[recordTable,photoTable],'readwrite',(tx,set,fail)=>{
        const original=tx.objectStore(photoTable).get(callout.photoId);
        original.onsuccess=()=>edit(tx,[id],record=>{
          const changed=applyCallout(record,callout,original.result);
          set(record);
          return changed;
        },fail);
      });
    },
    async correctTriage(id,input) {
      const correction=normalizeCorrection(input);
      return transact<DefectRecord>(db,[recordTable],'readwrite',(tx,set,fail)=>{
        edit(tx,[id],record=>{
          const changed=applyCorrection(record,correction);
          set(record);
          return changed;
        },fail);
      });
    },
    markReviewed: id => transact(db, [recordTable], 'readwrite', (tx, _set, fail) => {
      edit(tx, [id], record => {
        if (record.reviewed) return false;
        record.reviewed = true;
        record.revision++;
        if (record.syncState==='SYNCED_FIRESTORE') record.syncState='QUEUED_CLOUD';
        return true;
      }, fail);
    }),
    getPhoto: id => transact(db, [photoTable], 'readonly', (tx, set) => {
      const query = tx.objectStore(photoTable).get(id);
      query.onsuccess = () => set(query.result ?? null);
    }),
    saveReport: report => transact(db, [reportTable], 'readwrite', tx => { tx.objectStore(reportTable).put(report); }),
    getLatestReport: siteId => transact(db, [reportTable], 'readonly', (tx,set) => readLatestReport(tx,siteId,set)),
    close: () => db.close(),
  };
}
