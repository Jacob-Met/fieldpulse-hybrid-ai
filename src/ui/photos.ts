import type { DefectRecord, UIActions } from '../types';
import { createPhotoViewer } from './photo-viewer';

export function createPhotoGallery(root:HTMLElement, actions:UIActions, notice:()=>string) {
  const viewer=createPhotoViewer(root,actions.onAddPhotoCallout,notice);
  let generation=0;
  let record:DefectRecord|undefined;
  let ids:string[]=[];
  let host:HTMLElement|null=null;
  const urls:string[]=[];
  const buttons:HTMLButtonElement[]=[];
  function clear() {
    generation++; viewer.close();
    for(const url of urls) URL.revokeObjectURL(url);
    urls.length=0;buttons.length=0;ids=[];record=undefined;host=null;
  }
  function render(next:HTMLElement|null, selected:DefectRecord|undefined) {
    if(!next||!selected||!actions.onGetPhoto) {if(record) clear();return;}
    const unchanged=selected.id===record?.id && ids.length===selected.photoIds.length && ids.every((id,i)=>id===selected.photoIds[i]);
    if(unchanged) {
      record=selected;
      if(host!==next) {next.replaceChildren(...buttons);host=next;}
      viewer.update(selected);
      return;
    }
    clear();record=selected;ids=[...selected.photoIds];host=next;
    const request=generation;
    for(const [index,id] of ids.entries()) {
      const button=document.createElement('button');
      button.type='button';button.disabled=true;button.textContent='Loading photo '+(index+1);
      buttons.push(button);next.append(button);
      void actions.onGetPhoto(id).then(blob=>{
        if(request!==generation) return;
        if(!blob) throw new Error('Photo unavailable');
        const url=URL.createObjectURL(blob);
        urls.push(url);
        const img=document.createElement('img');
        img.alt='Field photo '+(index+1)+' of '+ids.length;img.src=url;
        img.addEventListener('error',()=>{button.disabled=true;button.textContent='Image unavailable';});
        button.replaceChildren(img);button.disabled=false;
        button.addEventListener('click',()=>{if(record) viewer.open(record,id,url,button);});
      }).catch(()=>{if(request===generation)button.textContent='Photo unavailable';});
    }
  }
  return {render,destroy(){clear();viewer.destroy();}};
}
