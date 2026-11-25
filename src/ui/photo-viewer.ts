import { photoCalloutLimits, type DefectRecord, type PhotoCalloutInput, type Position, type UIActions } from '../types';
import { esc } from './records';
import { icon } from './icons';

const bounded = (value:number) => Math.round(Math.min(1,Math.max(0,value))*1e6)/1e6;
const coordinates = (point:Position) => 'X '+point.x.toFixed(3)+' / Y '+point.y.toFixed(3);

export function createPhotoViewer(root:HTMLElement, persist:UIActions['onAddPhotoCallout'], notice:()=>string) {
  const modal=document.createElement('dialog');
  modal.className='photo-view';
  modal.setAttribute('aria-labelledby','photo-heading');
  modal.innerHTML=`<header class="photo-head"><div><div class="panel-kicker"><i></i>Photo evidence</div><h2 id="photo-heading"></h2></div>
    <button class="secondary" type="button" data-photo-close>Close</button></header>
    <div class="photo-stage"><div class="photo-frame" aria-label="Place an inspector callout on the original photo" aria-describedby="photo-guide">
      <img alt="" draggable="false"><span class="photo-overlay" aria-hidden="true"></span></div></div>
    <div class="photo-controls"><p id="photo-guide"></p><button type="button" class="secondary" data-add-point>${icon('plus')}Add callout</button></div>
    <form class="photo-draft" hidden><div class="draft-label"><label for="photo-note">Inspector note</label><span data-draft-position></span></div>
      <textarea id="photo-note" maxlength="${photoCalloutLimits.text}" required rows="2"></textarea>
      <p class="photo-error" role="alert"></p><div class="draft-actions"><button class="secondary" type="button" data-cancel-point>Cancel callout</button>
      <button class="primary" type="submit">Save callout</button></div></form>
    <section class="photo-notes" hidden><h3>Inspector callouts</h3><ol></ol></section>`;
  root.append(modal);
  const el=<T extends HTMLElement=HTMLElement>(selector:string)=>modal.querySelector<T>(selector)!;
  const frame=el('.photo-frame'), full=el<HTMLImageElement>('.photo-frame img'), overlay=el('.photo-overlay');
  const form=el<HTMLFormElement>('form'), note=el<HTMLTextAreaElement>('textarea'), error=el('.photo-error');
  const add=el<HTMLButtonElement>('[data-add-point]'), cancel=el<HTMLButtonElement>('[data-cancel-point]');
  const save=el<HTMLButtonElement>('[type=submit]'), closeButton=el<HTMLButtonElement>('[data-photo-close]');
  let record:DefectRecord|null=null, photoId='', origin:HTMLElement|null=null, loaded=false, saving=false;
  let draft:{expectedRevision:number;position:Position}|null=null;
  let attempt:PhotoCalloutInput|null=null;

  function resetDraft() { draft=null; attempt=null; note.value=''; error.textContent=''; }
  function close() {
    modal.close(); resetDraft(); record=null; photoId=''; loaded=false; full.removeAttribute('src');
    if(origin?.isConnected) origin.focus({preventScroll:true});
    origin=null;
  }
  function limitMessage() {
    const all=record?.photoCallouts ?? [];
    if(all.length>=photoCalloutLimits.perRecord) return 'This observation has reached its 32-callout limit.';
    if(all.filter(point=>point.photoId===photoId).length>=photoCalloutLimits.perPhoto) return 'This photo has reached its eight-callout limit.';
    return '';
  }
  function render() {
    if(!record) return;
    const points=(record.photoCallouts ?? []).filter(point=>point.photoId===photoId);
    const limit=limitMessage();
    const placeable=Boolean(persist && loaded && !saving && (!limit || draft));
    frame.tabIndex=placeable?0:-1;
    if(placeable) frame.setAttribute('role','button'); else frame.removeAttribute('role');
    const pin=(point:Position,number:number,preview=false)=>`<span class="photo-pin${preview?' draft-point':''}" style="left:${bounded(point.x)*100}%;top:${bounded(point.y)*100}%">${number}</span>`;
    overlay.innerHTML=points.map((point,index)=>pin(point.position,index+1)).join('')+(draft?pin(draft.position,points.length+1,true):'');
    el('#photo-guide').textContent=limit || (persist?'Tap the photo or use arrow keys to place a callout. Press Enter to write its note.':'Original photo');
    add.hidden=!persist||Boolean(draft)||Boolean(limit);
    add.disabled=!placeable;
    closeButton.disabled=saving;
    form.hidden=!draft; cancel.disabled=saving; note.disabled=saving;
    save.disabled=saving||!draft||!note.value.trim()||Boolean(limit);
    if(draft) el('[data-draft-position]').textContent='Point '+(points.length+1)+' · '+coordinates(draft.position);
    el('.photo-notes').hidden=!points.length;
    el('ol').innerHTML=points.map((point,index)=>`<li><b>${index+1}</b><div>${esc(point.text)}<small>${coordinates(point.position)} · revision ${esc(point.expectedRevision+1)}</small></div></li>`).join('');
  }
  function place(position:Position) {
    if(!record||!persist||!loaded||saving||(!draft&&limitMessage())) return;
    if(draft) draft.position=position;
    else draft={expectedRevision:record.revision??1,position};
    render();
  }
  full.addEventListener('load',()=>{
    if(!record||!full.naturalWidth||!full.naturalHeight) return;
    frame.style.setProperty('--photo-aspect',String(full.naturalWidth/full.naturalHeight));
    loaded=true;render();
  });
  frame.addEventListener('click',event=>{
    const box=full.getBoundingClientRect();
    if(!box.width||!box.height) return;
    place({x:bounded((event.clientX-box.left)/box.width),y:bounded((event.clientY-box.top)/box.height)});
  });
  frame.addEventListener('keydown',event=>{
    const directions:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    const point=draft?.position??{x:.5,y:.5};
    if(event.key==='Enter'||event.key===' ') {
      event.preventDefault();place(point);if(draft) note.focus({preventScroll:true});return;
    }
    const dir=directions[event.key];
    if(dir) {
      event.preventDefault();
      const step=event.shiftKey ? .05 : .01;
      place({x:bounded(point.x+dir[0]*step),y:bounded(point.y+dir[1]*step)});
    }
  });
  add.addEventListener('click',()=>{place({x:.5,y:.5});frame.focus({preventScroll:true});});
  cancel.addEventListener('click',()=>{resetDraft();render();frame.focus({preventScroll:true});});
  note.addEventListener('input',()=>{save.disabled=saving||!note.value.trim()||Boolean(limitMessage());});
  closeButton.addEventListener('click',()=>{if(!saving) close();});
  modal.addEventListener('cancel',event=>{event.preventDefault();if(!saving)close();});
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(!record||!persist||!draft||saving||save.disabled) return;
    const text=note.value.trim(),position=draft.position;
    if(!attempt||attempt.text!==text||attempt.position.x!==position.x||attempt.position.y!==position.y) {
      attempt={calloutId:crypto.randomUUID(),photoId,expectedRevision:draft.expectedRevision,position:{...position},text};
    }
    saving=true;error.textContent='';render();
    let saved=false;
    try {
      saved=await persist(record.id,attempt);
      if(saved) resetDraft(); else error.textContent=notice()||'The callout could not be saved.';
    } catch(cause) { error.textContent=cause instanceof Error?cause.message:'The callout could not be saved.'; }
    finally {
      saving=false;render();
      if(modal.open) (saved?closeButton:note).focus({preventScroll:true});
    }
  });
  function open(next:DefectRecord,id:string,url:string,button:HTMLElement) {
    record=next;photoId=id;origin=button;loaded=false;resetDraft();
    const name='Field photo '+(record.photoIds.indexOf(id)+1)+' of '+record.photoIds.length;
    el('#photo-heading').textContent=name+' · FP-'+String(record.number).padStart(3,'0');
    full.alt=name;full.src=url;
    render();modal.showModal();
  }
  function update(next:DefectRecord) { if(modal.open&&record?.id===next.id) {record=next;render();} }
  return {open,update,close,destroy(){close();modal.remove();}};
}
