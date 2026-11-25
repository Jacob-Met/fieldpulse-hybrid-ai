import { createFieldStore, createPinboard, exportRecords, exportEvidenceBundle, withAbortSignal, matchesRegisterQuery, readOriginStorage, requestOriginPersistence, sitePlans, type ExportSnapshot, type OriginStorageStatus, type PersistenceRequestResult } from './field';
import { getRouteStatus, structureDefect, escalateInspection, selectEscalationBatch } from './ai';
import { createUI } from './ui';
import { reportAcceptanceFailure } from './operation-notices';
import type { AppState, DefectRecord, EscalationResult, ReportAcceptance, SiteId, UIActions } from './types';
const root=document.querySelector<HTMLElement>('#app');
if(!root)throw new Error('Missing application root');
const saved=(key:string,fallback:string)=>{try{return localStorage.getItem(key)??fallback;}catch{return fallback;}};
const remember=(key:string,value:string)=>{try{localStorage.setItem(key,value);}catch{/* Records use IndexedDB. */}};
const initialSite=saved('fieldpulse.site','mechanical');
const route=getRouteStatus();
const state:AppState={siteId:sitePlans.some(p=>p.id===initialSite)?initialSite as SiteId:'mechanical',sites:sitePlans,records:[],selectedId:null,selectionIds:[],position:null,deadZone:saved('fieldpulse.deadZone','true')==='true',online:navigator.onLine,busy:false,activity:[],notice:'Opening the local inspection register…',report:null,lastInference:null,filter:'all',tradeFilter:'all',registerQuery:'',storageReady:false,cloudReady:route.cloudReady,routeLabel:route.label,captureOpen:false,planMeasurement:null};
let store:Awaited<ReturnType<typeof createFieldStore>>|null=null;
let allRecords:DefectRecord[]=[];
let refreshSequence=0;
let refreshPending=false;
let reconnectPending=false;
let captureId:string|null=null;
let storageSequence=0;
let storageRead:Promise<void>|null=null;
let evidenceExportController:AbortController|null=null;
const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('fieldpulse-records'):null;
const plan=()=>sitePlans.find(p=>p.id===state.siteId)??sitePlans[0]!;
const matchesView=(record:DefectRecord)=>(state.filter==='all'||record.severity===state.filter)&&(state.tradeFilter==='all'||record.trade===state.tradeFilter)&&matchesRegisterQuery(record,state.registerQuery??'');
function revealRecordFilters(record:DefectRecord){
  let cleared=false;
  if(state.filter!=='all'&&state.filter!==record.severity){state.filter='all';cleared=true;}
  if(state.tradeFilter!=='all'&&state.tradeFilter!==record.trade){state.tradeFilter='all';cleared=true;}
  if(!matchesRegisterQuery(record,state.registerQuery??'')){state.registerQuery='';cleared=true;}
  return cleared;
}
function invalidateStorageRead(){
  ++storageSequence;storageRead=null;state.storageChecking=false;
}
function refreshStorageProtection(){
  if(storageRead)return storageRead;
  const sequence=++storageSequence;
  state.storageChecking=true;
  render();
  storageRead=readOriginStorage().then(status=>{
    if(sequence!==storageSequence)return;
    // An unavailable passive probe does not contradict a grant confirmed in this page.
    const confirmed=state.persistenceRequest==='granted'&&state.storageProtection?.protection==='persistent';
    state.storageProtection=confirmed&&(status.protection==='unknown'||status.protection==='unsupported')?
      {...status,protection:'persistent'}:status;
  }).catch(()=>{
    if(sequence!==storageSequence)return;
    state.storageProtection={protection:'unknown',canRequest:false,usageBytes:null,quotaBytes:null};
  }).finally(()=>{
    if(sequence!==storageSequence)return;
    storageRead=null;state.storageChecking=false;render();
  });
  return storageRead;
}
function protectStorage(){
  if(state.persistenceRequest==='pending')return;
  invalidateStorageRead();
  // Invoke before rendering or awaiting so the host receives this activation.
  const pending=requestOriginPersistence();
  state.persistenceRequest='pending';render();
  const finish=(result:PersistenceRequestResult)=>{
    invalidateStorageRead();state.persistenceRequest=result;
    // A timed-out native request can still be pending. The next probe owns availability.
    if(state.storageProtection)state.storageProtection={...state.storageProtection,canRequest:false};
    if(result==='granted'){
      const prior:OriginStorageStatus=state.storageProtection??{protection:'unknown',canRequest:false,usageBytes:null,quotaBytes:null};
      state.storageProtection={...prior,protection:'persistent'};
    }
    void refreshStorageProtection();
  };
  void pending.then(finish,()=>finish('unconfirmed'));
}
const errorText=(e:unknown)=>e instanceof Error?e.message.slice(0,240):'The operation could not be completed.';
const event=(text:string,kind:'capture'|'sync'|'system'='system')=>{state.activity=[{id:crypto.randomUUID(),at:new Date().toISOString(),text,kind},...state.activity].slice(0,30);};
const changed=()=>channel?.postMessage({kind:'changed'});
async function refresh(){
  if(!store)return;
  const request=++refreshSequence,site=state.siteId;
  const [records,report]=await Promise.all([store.getRecords(),store.getLatestReport(site)]);
  if(request!==refreshSequence||site!==state.siteId)return;
  allRecords=records;state.records=records.filter(r=>r.siteId===site);state.report=report;
}
function showSnapshot(site:SiteId,snapshot:ExportSnapshot){
  if(site!==state.siteId)return;
  ++refreshSequence;
  allRecords=[...allRecords.filter(record=>record.siteId!==site),...snapshot.records];
  state.records=snapshot.records;state.report=snapshot.report;
}
function showRecord(record:DefectRecord){
  ++refreshSequence;
  allRecords=[record,...allRecords.filter(item=>item.id!==record.id)];
  state.records=allRecords.filter(item=>item.siteId===state.siteId);
}
function publishActivity(text:string,kind:'capture'|'sync'|'system'='system'){
  try{event(text,kind);changed();}
  catch{state.notice+=' Other open views may need a refresh.';}
}
async function refreshSaved(message:string){
  try{await refresh();}
  catch{refreshPending=true;state.notice+=' Other register updates could not be refreshed. '+message;}
}
function requestReconnect(){
  if(state.deadZone||!state.online||!state.cloudReady)return;
  reconnectPending=true;drainReconnect();
}
function drainReconnect(){
  if(!reconnectPending)return;
  if(state.deadZone||!state.online||!state.cloudReady){reconnectPending=false;return;}
  if(!store||!state.storageReady||state.busy||state.captureOpen)return;
  // Consume before starting. A failure alone cannot schedule another cloud attempt.
  reconnectPending=false;void escalate(true);
}
function finishOperation(){
  state.busy=false;render();
  if(refreshPending){
    refreshPending=false;
    void refresh().then(render).catch(()=>{refreshPending=true;});
  }
  drainReconnect();
}
function endMeasuring(){
  // Clear controller state first so the board's exit callback cannot trigger a stale render.
  state.planMeasurement=null;
  board.setMeasuring(false);
}
async function escalate(automatic=false){
  if(!store||state.busy)return;
  if(state.deadZone||!state.online){state.notice='Reconnect or turn off dead-zone mode to prepare the inspection report.';render();return;}
  const drawing=plan(),localStore=store;
  const priorNotice=state.notice;
  state.busy=true;
  state.notice=state.cloudReady?'Preparing Firebase engineering review…':'Preparing an illustrative local report. Firebase is not configured.';render();
  try{
    let batch:NonNullable<ReturnType<typeof selectEscalationBatch>>;
    try{
      const snapshot=await localStore.getExportSnapshot(drawing.id);
      showSnapshot(drawing.id,snapshot);
      const selected=selectEscalationBatch(snapshot.records,drawing.id,state.cloudReady?'cloud':'demo');
      if(!selected){state.notice=automatic?priorNotice:'No outstanding defects to escalate for this drawing.';return;}
      batch=selected;
      await localStore.queue(batch.pendingIds);
    }catch(e){state.notice=`Report preparation pending. ${errorText(e)} Local evidence remains available.`;return;}
    const pendingIds=batch.pendingIds,pendingSet=new Set(pendingIds);
    const pendingRevisions=Object.fromEntries(batch.records.filter(record=>pendingSet.has(record.id)).map(record=>[record.id,record.revision??1]));
    try{await refresh();}catch{refreshPending=true;}
    render();
    // Keep this exact evidence snapshot even if another tab reviews a record during generation.
    let result:EscalationResult;
    try{result=await escalateInspection(batch.records,drawing);}
    catch(e){
      const message=errorText(e);
      try{await localStore.recordFailure(pendingRevisions,message);}catch{/* Retain the generation/acknowledgment failure. */}
      try{await refresh();}catch{refreshPending=true;}
      state.notice=`Report pending. ${message} Captures remain stored on this device.`;
      publishActivity('Escalation deferred; local queue retained','sync');
      return;
    }
    let accepted:ReportAcceptance;
    try{accepted=await localStore.acceptReport(result.report,result.receipt);}
    catch(e){
      state.notice=reportAcceptanceFailure(Boolean(result.receipt),errorText(e));
      try{await refresh();}catch{refreshPending=true;}
      publishActivity(result.receipt?'Firebase acknowledged; local report save pending':'Generated report awaiting local save','sync');
      return;
    }
    // Persistence is complete. A failed display read must not recast it as a failed report.
    state.report=accepted.report;
    let refreshed=true;
    try{await refresh();}catch{refreshed=false;refreshPending=true;}
    state.notice=result.message;
    if(result.receipt){
      const current=pendingIds.filter(id=>accepted.acceptedRevisions[id]===pendingRevisions[id]).length;
      state.notice=`Firebase acknowledged a report covering ${batch.records.length} observations. ${current} of ${pendingIds.length} pending revisions accepted locally${current<pendingIds.length?'; newer revisions were skipped':''}.`;
    }
    if(!refreshed)state.notice+=' The displayed register could not be refreshed. The report is saved.';
    if(batch.omitted)state.notice+=` ${batch.omitted} observations are outside this report.`;
    publishActivity(result.receipt?`Report covers ${batch.records.length} observations · ${pendingIds.length} pending records submitted`:`Local report covers ${batch.records.length} observations · ${pendingIds.length} pending records remain queued`,'sync');
  }finally{finishOperation();}
}
const actions:UIActions={
  onSite(id){
    if(state.busy||state.captureOpen||!sitePlans.some(p=>p.id===id))return;
    endMeasuring();
    captureId=null;state.siteId=id;state.selectedId=null;state.selectionIds=[];state.position=null;state.filter='all';state.tradeFilter='all';state.registerQuery='';
    state.records=allRecords.filter(r=>r.siteId===id);state.report=null;state.notice='Tap the drawing to locate a field observation.';
    remember('fieldpulse.site',id);render();void refresh().then(render).catch(e=>{state.notice=errorText(e);render();});
  },
  onToggleDeadZone(){
    if(state.busy){state.notice='Finish the current operation before changing connection mode.';render();return;}
    state.deadZone=!state.deadZone;remember('fieldpulse.deadZone',String(state.deadZone));
    if(state.deadZone)reconnectPending=false;
    state.notice=state.deadZone?'Dead-zone mode. Capture and triage stay on this device.':state.online?'Connection restored. Your records are ready for report review.':'Device is offline. Local capture remains available.';
    event(state.deadZone?'Dead-zone mode enabled':'Connection mode restored');render();
    if(!state.deadZone)requestReconnect();
  },
  async onCapture(draft){
    if(!store||!state.storageReady||state.busy)return;
    if(!draft.note.trim()||draft.note.length>8000){state.notice='Enter an observation of 1–8,000 characters.';render();return;}
    if(!state.position){state.notice='Tap the drawing to choose a position first.';render();return;}
    if(draft.photos.length>4||draft.photos.some(p=>!p.type.startsWith('image/')||p.size>10*1024*1024)||draft.photos.reduce((sum,p)=>sum+p.size,0)>24*1024*1024){state.notice='Use up to 4 images, 10 MiB each and 24 MiB total.';render();return;}
    state.busy=true;state.notice='Structuring the observation on this device…';render();
    try{
      let record:DefectRecord;
      try{
        const input={...draft,note:draft.note.trim(),measurement:draft.measurement.trim().slice(0,200),siteId:state.siteId,position:{...state.position}};
        captureId??=crypto.randomUUID();
        const inference=await structureDefect(input);
        record=await store.saveCapture(input,inference,captureId);
      }catch(e){state.notice=`Not saved. ${errorText(e)} Your draft remains open.`;return;}
      captureId=null;
      // The transaction already committed. Show its result even if a subsequent read fails.
      showRecord(record);
      revealRecordFilters(record);
      state.lastInference={data:record,source:record.source,modelLabel:record.modelLabel,latencyMs:record.latencyMs};
      state.selectedId=record.id;state.selectionIds=[];state.captureOpen=false;state.routeLabel=record.modelLabel;
      state.notice=`FP-${String(record.number).padStart(3,'0')} saved locally. ${record.modelLabel} · ${Math.round(record.latencyMs)} ms. Review the suggested severity.`;
      publishActivity(`FP-${String(record.number).padStart(3,'0')} captured · ${record.severity}`,'capture');
      await refreshSaved('This observation is saved.');
    }finally{finishOperation();}
  },
  onSelect(id){const r=state.records.find(r=>r.id===id);if(!r||state.busy)return;state.selectedId=id;state.selectionIds=[];state.position={...r.position};state.notice=`FP-${String(r.number).padStart(3,'0')} · ${r.codeCategory}`;render();},
  onLocateOnDrawing(id){
    if(!state.storageReady||state.busy||state.captureOpen||document.querySelector('dialog[open]')||state.selectedId!==id)return;
    const record=state.records.find(item=>item.id===id&&item.siteId===state.siteId),point=record?.position;
    if(!record||!point||!Number.isFinite(point.x)||!Number.isFinite(point.y)||point.x<0||point.x>1||point.y<0||point.y>1)return;
    const viewport=ui.blueprint.getBoundingClientRect();
    if(!Number.isFinite(viewport.width)||!Number.isFinite(viewport.height)||viewport.width<=0||viewport.height<=0)return;
    endMeasuring();
    const filtersCleared=revealRecordFilters(record);
    state.selectionIds=[];state.position={...point};
    state.notice=`FP-${String(record.number).padStart(3,'0')} located on the drawing.`+
      (filtersCleared?' Filters that hid this observation were cleared.':'');
    render();ui.revealDrawing();
    if(!board.locate(id)){state.notice='The selected observation could not be located on this drawing.';render();}
  },
  onFilter(value){state.filter=value;state.selectionIds=[];render();},
  onTradeFilter(value){state.tradeFilter=value;state.selectionIds=[];render();},
  onRegisterQuery(value){state.registerQuery=value.slice(0,160);state.selectionIds=[];render();},
  onCheckStorage(){void refreshStorageProtection();},
  onProtectStorage:protectStorage,
  onEscalate(){return escalate();},
  async onExport(format){
    if(!store||state.busy)return;
    const drawing=plan(),localStore=store;
    state.busy=true;state.notice='Reading the current inspection snapshot…';render();
    try{
      const snapshot=await localStore.getExportSnapshot(drawing.id);
      showSnapshot(drawing.id,snapshot);
      exportRecords(format,snapshot.records,drawing,snapshot.report,snapshot.asOf);
      state.notice=`${format==='html'?'Print-ready HTML':format.toUpperCase()} exported with ${snapshot.records.length} records and snapshot provenance.`;
    }catch(e){state.notice=`Export unavailable. ${errorText(e)}`;}
    finally{finishOperation();}
  },
  onNewCapture(){
    if(!state.storageReady||state.busy)return;
    endMeasuring();
    const centered=!state.position;state.position??={x:0.5,y:0.5};state.selectionIds=[];state.captureOpen=true;
    state.notice=centered?'New observation at the drawing center. Close and tap the drawing to use another location.':'New observation at the selected drawing position.';render();
  },
  onCloseCapture(){if(!state.busy){captureId=null;state.captureOpen=false;render();drainReconnect();}},
  async onMarkReviewed(id){
    if(!store||!state.storageReady||state.busy)return;
    state.busy=true;state.notice='Saving the human review on this device…';render();
    try{
      let record:DefectRecord;
      try{record=await store.markReviewed(id);}
      catch(e){state.notice=`Review not saved. ${errorText(e)}`;return;}
      showRecord(record);
      state.notice='Human review recorded locally.';
      publishActivity(`FP-${String(record.number).padStart(3,'0')} human review recorded`);
      await refreshSaved('This review is saved.');
    }finally{finishOperation();}
  },
  async onCorrectTriage(id,correction){
    if(!store||!state.storageReady||state.busy)return false;
    state.busy=true;state.notice='Saving the human triage correction on this device…';render();
    try{
      let record:DefectRecord;
      try{record=await store.correctTriage(id,correction);}
      catch(e){
        state.notice=`Correction not saved. ${errorText(e)} Your review draft remains open.`;
        try{await refresh();}catch{/* Preserve the correction failure and draft. */}
        return false;
      }
      ++refreshSequence;
      allRecords=[record,...allRecords.filter(item=>item.id!==record.id)];
      state.records=allRecords.filter(item=>item.siteId===state.siteId);
      state.selectedId=record.id;state.selectionIds=[];state.position={...record.position};
      revealRecordFilters(record);
      state.notice=`FP-${String(record.number).padStart(3,'0')} correction saved locally. ${record.severity} · ${record.trade} · revision ${record.revision}. Original evidence is preserved.`;
      try{event(`FP-${String(record.number).padStart(3,'0')} human triage · ${record.severity} / ${record.trade}`);changed();}
      catch{state.notice+=' Other open views may need a refresh.';}
      try{await refresh();}catch{refreshPending=true;state.notice+=' Other register updates could not be refreshed. This correction is saved.';}
      return true;
    }finally{finishOperation();}
  },
  async onAddPhotoCallout(id,callout){
    if(!store||!state.storageReady||state.busy)return false;
    state.busy=true;state.notice='Saving the photo callout on this device…';render();
    try{
      let record:DefectRecord;
      try{record=await store.addPhotoCallout(id,callout);}
      catch(e){
        state.notice=`Photo callout not saved. ${errorText(e)} Your photo note remains open.`;
        try{await refresh();}catch{/* Preserve the failed draft and its opening revision. */}
        return false;
      }
      ++refreshSequence;
      allRecords=[record,...allRecords.filter(item=>item.id!==record.id)];
      state.records=allRecords.filter(item=>item.siteId===state.siteId);
      state.selectedId=record.id;state.selectionIds=[];state.position={...record.position};
      state.notice=`FP-${String(record.number).padStart(3,'0')} photo callout saved locally · revision ${record.revision}. Original photo bytes are preserved.`;
      try{event(`FP-${String(record.number).padStart(3,'0')} photo callout recorded`);changed();}
      catch{state.notice+=' Other open views may need a refresh.';}
      try{await refresh();}catch{refreshPending=true;state.notice+=' Other register updates could not be refreshed. This photo callout is saved.';}
      return true;
    }finally{finishOperation();}
  },
  onZoom(direction){board.zoom(direction);},
  onToggleMeasuring(){
    if(state.busy||state.captureOpen)return;
    board.setMeasuring(!state.planMeasurement);
  },
  async onGetPhoto(id){return store?.getPhoto(id) ?? null;},
  onCancelEvidenceBundle(){evidenceExportController?.abort();},
  async onEvidenceBundle(){
    if(!store||state.busy)return;
    const drawing=plan(),localStore=store,controller=new AbortController();
    evidenceExportController=controller;
    state.busy=true;state.evidenceExporting=true;
    state.notice='Packaging the ledger, report and original photo evidence…';render();
    try{
      const snapshot=await withAbortSignal(controller.signal,()=>localStore.getExportSnapshot(drawing.id));
      showSnapshot(drawing.id,snapshot);
      await exportEvidenceBundle(snapshot.records,drawing,snapshot.report,id=>localStore.getPhoto(id),snapshot.asOf,controller.signal);
      state.notice=`Evidence ZIP exported: ${snapshot.records.length} records and ${snapshot.records.reduce((n,r)=>n+r.photoIds.length,0)} original photos.`;
    }catch(e){
      state.notice=controller.signal.aborted
        ? 'Evidence export canceled. Local records and photos are unchanged.'
        : `Evidence export incomplete. ${errorText(e)}`;
    }finally{
      if(evidenceExportController===controller){
        evidenceExportController=null;state.evidenceExporting=false;finishOperation();
      }
    }
  },
  onLayer(layer,visible){board.setLayer(layer,visible);}
};
const ui=createUI(root,actions);
const board=createPinboard(ui.blueprint,{
  onPin(position){if(!state.storageReady||state.busy)return;captureId=null;state.position=position;state.selectedId=null;state.selectionIds=[];state.captureOpen=true;state.notice='Observation located. Record what you can see and measure.';render();},
  onSelect:actions.onSelect,
  onZoomStatus:ui.setZoomStatus,
  onMeasure(measurement){
    if(!measurement&&!state.planMeasurement)return;
    state.planMeasurement=measurement;
    render();
  },
  onSelectGroup(ids){
    if(!state.storageReady||state.busy)return;
    const available=new Set(state.records.filter(matchesView).map(record=>record.id));
    const choices=[...new Set(ids)].filter(id=>available.has(id));
    if(choices.length===1){actions.onSelect(choices[0]!);return;}
    if(choices.length<2)return;
    state.selectionIds=choices;state.selectedId=null;state.position=null;
    state.notice=`Choose one of ${choices.length} observations near this point.`;
    render();ui.revealSelection();
  }
});
function render(){
  ui.render(state);
  const visible=state.records.filter(matchesView);
  board.render(plan(),visible,state.selectedId,state.captureOpen||!state.selectedId?state.position:null);
}
render();
async function initialize(){
  try{store=await createFieldStore();await refresh();state.storageReady=true;state.notice='Training drawings loaded. Tap the plan to log an observation. Sample records are labeled.';event('Local register ready · sample training site');render();drainReconnect();}
  catch(e){state.notice=`Local storage unavailable. ${errorText(e)} Enable site storage before capturing.`;render();}
}
void initialize();
void refreshStorageProtection();
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')void refreshStorageProtection();});
window.addEventListener('pageshow',()=>{void refreshStorageProtection();});
channel?.addEventListener('message',()=>{
  if(state.busy){refreshPending=true;return;}
  void refresh().then(render).catch(()=>{refreshPending=true;});
});
window.addEventListener('online',()=>{state.online=true;state.notice='Device reconnected. Local records are intact.';render();requestReconnect();});
window.addEventListener('offline',()=>{reconnectPending=false;state.online=false;state.notice='Device offline. Captures stay in the local register.';render();});
window.addEventListener('keydown',e=>{
  if(document.querySelector('dialog[open]'))return;
  if(e.target instanceof HTMLElement&&(e.target.matches('input,textarea,select')||e.target.isContentEditable))return;
  if(e.metaKey||e.ctrlKey||e.altKey)return;
  if(e.key==='Escape'&&state.planMeasurement){endMeasuring();render();e.preventDefault();return;}
  if(e.key.toLowerCase()==='o')actions.onToggleDeadZone();
  if(e.key.toLowerCase()==='n')actions.onNewCapture();
  const sites:Record<string,SiteId>={'1':'mechanical','2':'solar','3':'parking'};
  const site=sites[e.key];if(site)actions.onSite(site);
});
if('serviceWorker'in navigator){window.addEventListener('load',()=>{void navigator.serviceWorker.register('./sw.js').catch(()=>{state.notice='Offline page caching is unavailable. Keep this tab open; saved records remain in local storage.';render();});});}
