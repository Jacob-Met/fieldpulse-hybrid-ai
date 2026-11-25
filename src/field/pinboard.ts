import { planDistance } from '../geometry';
import type { DefectRecord, PlanMeasurement, Position, SitePlan } from '../types';

import { pinColors } from './drawing';
import type { DrawingLayer } from './plans';

export interface ZoomStatus { percent:number; atMin:boolean; atMax:boolean }

export interface Pinboard {
  locate(id:string):boolean;
  setMeasuring(enabled:boolean):void;
  setLayer(layer: DrawingLayer, visible: boolean): void;
  render(plan: SitePlan, records: DefectRecord[], selectedId: string | null, position: Position | null): void;
  zoom(direction: 'in' | 'out' | 'fit'): void;
  destroy(): void;
}
type Handlers = {
  onZoomStatus?(view:ZoomStatus,announce:boolean):void;
  onMeasure?(state:PlanMeasurement|null):void;
  onPin(position: Position): void;
  onSelect(id: string): void;
  onSelectGroup?(ids: string[]): void;
};
// Both the painted SVG target and hit testing use this radius in CSS pixels.
const hitRadius=22;
const cursorRadius=17; // The crosshair has 16 CSS pixel arms plus their stroke.
const minimumZoom=1, maximumZoom=6;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const ns = 'http://www.w3.org/2000/svg';
function element<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>) {
  const el = document.createElementNS(ns, name);
  for (const [key,value] of Object.entries(attrs)) el.setAttribute(key,String(value));
  return el;
}


export function createPinboard(container: HTMLElement, handlers: Handlers): Pinboard {
  let svg: SVGSVGElement | null = null, overlay: SVGGElement | null = null;
  let plan: SitePlan | undefined;
  let visibleRecords: DefectRecord[]=[];
  let scale = 1, cx = 0, cy = 0;
  let located:DefectRecord|null=null;
  let lastZoom:ZoomStatus|undefined;
  let gesture:{kind:'wheel'|'pinch';startPercent:number}|null=null;
  let wheelTimer:number|undefined;
  const zoomPercent=()=>Math.round(scale*100);
  function publishZoom(announce:boolean,force=false) {
    if (!handlers.onZoomStatus) return;
    const view={percent:zoomPercent(),atMin:scale===minimumZoom,atMax:scale===maximumZoom};
    if (!force && !announce && lastZoom?.percent===view.percent && lastZoom.atMin===view.atMin && lastZoom.atMax===view.atMax) return;
    lastZoom=view;
    handlers.onZoomStatus({...view},announce);
  }
  function cancelZoomGesture() {
    if (wheelTimer!==undefined) window.clearTimeout(wheelTimer);
    wheelTimer=undefined;
    gesture=null;
  }
  function previewZoom(kind:'wheel'|'pinch',startPercent:number) {
    if (!handlers.onZoomStatus) return;
    if (gesture?.kind!==kind) {cancelZoomGesture();gesture={kind,startPercent};}
    publishZoom(false);
  }
  function settleZoom(kind:'wheel'|'pinch',cancelled=false) {
    if (gesture?.kind!==kind) return;
    const announce=!cancelled && gesture.startPercent!==zoomPercent();
    cancelZoomGesture();
    if (announce) publishZoom(true);
  }
  // The sheet fills this padding-free viewport. Seed once before writing any viewBox.
  let viewport:DOMRectReadOnly=container.getBoundingClientRect();
  let markerUnits=1;
  let draft: Position | null = null;
  let measurement:PlanMeasurement|null=null;
  let ruler:SVGGElement|null=null;
  let keyboardCursor: Position | null = null;
  let cursorEdgeMargin=false;
  const visibility: Record<DrawingLayer, boolean> = { equipment: true, services: true, grid: true };
  function applyLayers() {
    if (!svg) return;
    for (const [layer,visible] of Object.entries(visibility)) {
      for (const part of svg.querySelectorAll<SVGGraphicsElement>('[data-drawing-layer="'+layer+'"]')) {
        part.style.display = visible ? '' : 'none';
      }
    }
  }
  const pointers = new Map<number, Position>();
  let tracking: { start: Position; marker: string | null; moved: boolean } | null = null;
  const lifetime = new AbortController();
  const options = { signal: lifetime.signal };
  const originalTouchAction = container.style.touchAction;
  container.style.touchAction = 'none';
  function toSheet(p: Position, inverse = svg?.getScreenCTM()?.inverse() ?? null) {
    return inverse ? new DOMPoint(p.x,p.y).matrixTransform(inverse) : null;
  }
  function paintRuler() {
    ruler?.remove();
    ruler=null;
    if (!svg || !plan || !measurement) return;
    ruler=element('g',{'data-plan-ruler':'','pointer-events':'none','aria-hidden':'true'});
    const {start,end}=measurement;
    if (start && end) ruler.append(element('line',{'data-ruler-line':'',x1:start.x*plan.width,y1:start.y*plan.height,
      x2:end.x*plan.width,y2:end.y*plan.height,stroke:'#ffbf52','stroke-width':2,'stroke-dasharray':'7 4','vector-effect':'non-scaling-stroke'}));
    for (const [name,point] of [['start',start],['end',end]] as const) {
      if (point) ruler.append(element('circle',{'data-ruler-point':name,cx:point.x*plan.width,cy:point.y*plan.height,
        r:5*markerUnits,stroke:'#ffbf52','stroke-width':2,fill:'#25302e','vector-effect':'non-scaling-stroke'}));
    }
    svg.append(ruler);
  }
  function labelDrawing() {
    if (svg && plan) svg.setAttribute('aria-label',plan.name+(measurement
      ? ' drawing. Measure plan: tap two points, or use arrow keys and Enter. Escape to exit.'
      : ' drawing. Tap to place a pin, or use arrow keys and Enter. Drag to pan when zoomed.'));
  }
  function setMeasuring(enabled:boolean) {
    if (enabled===Boolean(measurement)) return;
    cancelZoomGesture();
    pointers.clear();tracking=null;
    measurement=enabled ? {start:null,end:null,meters:null} : null;
    keyboardCursor=null;
    cursorEdgeMargin=false;
    overlay?.querySelector('[data-placement-cursor]')?.remove();
    if (!measurement && draft) addMarker(draft);
    labelDrawing();paintRuler();
    handlers.onMeasure?.(structuredClone(measurement));
  }
  function updateView(revealCursor=false) {
    if (!plan || !svg) return;
    const w = plan.width / scale, h = plan.height / scale;
    const units=viewport.width>0 && viewport.height>0 ? Math.max(w/viewport.width,h/viewport.height) : null;
    let marginX=0,marginY=0;
    if (revealCursor && keyboardCursor) cursorEdgeMargin=true;
    if ((located || cursorEdgeMargin) && units!==null) {
      const halfX=viewport.width*units/2,halfY=viewport.height*units/2;
      if (revealCursor && keyboardCursor) {
        const x=keyboardCursor.x*plan.width,y=keyboardCursor.y*plan.height;
        const spanX=Math.max(0,halfX-cursorRadius*units),spanY=Math.max(0,halfY-cursorRadius*units);
        cx=clamp(cx,x-spanX,x+spanX);cy=clamp(cy,y-spanY,y+spanY);
        if (located) {
          // Retain the located pin if the camera can show both targets at this zoom.
          const px=located.position.x*plan.width,py=located.position.y*plan.height;
          const pinSpanX=Math.max(0,halfX-hitRadius*units),pinSpanY=Math.max(0,halfY-hitRadius*units);
          const bothX=clamp(cx,px-pinSpanX,px+pinSpanX),bothY=clamp(cy,py-pinSpanY,py+pinSpanY);
          if (bothX>=x-spanX && bothX<=x+spanX && bothY>=y-spanY && bothY<=y+spanY) {cx=bothX;cy=bothY;}
          else located=null;
        }
      } else if (located && !cursorEdgeMargin) {
        const x=located.position.x*plan.width,y=located.position.y*plan.height;
        if (Math.abs(x-cx)+hitRadius*units>halfX || Math.abs(y-cy)+hitRadius*units>halfY) {cx=x;cy=y;}
      }
      // The nominal viewBox may be smaller than the viewport along one axis (xMidYMid meet).
      // Only add sheet-edge space that the existing letterboxing cannot already provide.
      const radius=(located ? hitRadius : cursorRadius)*units;
      marginX=Math.max(0,radius-(halfX-w/2));
      marginY=Math.max(0,radius-(halfY-h/2));
    }
    if ((!located && !cursorEdgeMargin) || units!==null) {
      cx=clamp(cx,w/2-marginX,plan.width-w/2+marginX);
      cy=clamp(cy,h/2-marginY,plan.height-h/2+marginY);
    }
    const viewBox=[cx-w/2,cy-h/2,w,h].join(' ');
    const zoom=String(zoomPercent());
    if (svg.getAttribute('viewBox')!==viewBox) svg.setAttribute('viewBox',viewBox);
    if (container.dataset.zoom!==zoom) container.dataset.zoom=zoom;
    if (units===null || units===markerUnits) return;
    markerUnits=units;
    if (measurement?.start) paintRuler();
    const transform='scale('+units+')';
    for (const wrapper of overlay?.children ?? []) {
      wrapper.firstElementChild?.setAttribute('transform',transform);
    }
  }
  function zoomAt(factor: number, origin?: Position) {
    const next = clamp(scale * factor,minimumZoom,maximumZoom);
    if (next===scale) return false;
    located=null;
    cursorEdgeMargin=false;
    if (origin) {
      cx = origin.x + (cx - origin.x) * scale / next;
      cy = origin.y + (cy - origin.y) * scale / next;
    }
    scale = next;
    updateView();
    return true;
  }
  function fit() { if (plan) { located=null; cursorEdgeMargin=false; scale = 1; cx = plan.width/2; cy = plan.height/2; updateView(); } }
  function addMarker(pos: Position, record?: DefectRecord, selected = false) {
    if (!overlay || !plan) return;
    const wrap = element('g',{transform:'translate('+pos.x*plan.width+' '+pos.y*plan.height+')'});
    const mark = element('g',{'data-marker-symbol':'','font-family':'ui-monospace,monospace',transform:'scale('+markerUnits+')'});
    wrap.append(mark);
    if (record) {
      wrap.setAttribute('data-pin-id',record.id);
      wrap.setAttribute('tabindex','0');
      wrap.setAttribute('role','button');
      wrap.setAttribute('aria-label','Defect '+record.number+', '+record.severity+', '+record.title);
      wrap.style.cursor = 'pointer';
      const title = element('title',{});
      title.textContent = wrap.getAttribute('aria-label');
      mark.append(title, element('circle',{r:hitRadius,fill:'transparent'}));
      if (selected) mark.append(element('circle',{r:18,fill:'none',stroke:'#f6f2dc','stroke-width':1.25,'stroke-dasharray':'5 3'}));
      mark.append(element('circle',{r:12.5,fill:'#172225',stroke:pinColors[record.severity],'stroke-width':2.6}));
      const number = element('text',{y:4.2,'text-anchor':'middle',fill:pinColors[record.severity],'font-weight':'bold','font-size':record.number>=100?9:12});
      number.textContent = String(record.number).padStart(2,'0');
      mark.append(number);
      if (record.reviewed) mark.append(element('path',{d:'M6 9l3 3 6-7',stroke:'#b8e0ad','stroke-width':2.5,fill:'none'}));
    } else {
      wrap.style.pointerEvents='none';
      wrap.setAttribute('data-placement-cursor','');
      mark.append(element('circle',{r:9,fill:'#263232',stroke:'#f8f3de','stroke-width':1.5}),
        element('path',{d:'M-16 0h10m12 0h10M0-16v10m0 12v10',stroke:'#f8f3de','stroke-width':1.7}));
    }
    overlay.append(wrap);
  }
  function clearKeyboardCursor(keepCamera=false) {
    if (!keyboardCursor) return;
    keyboardCursor=null;
    overlay?.querySelector('[data-placement-cursor]')?.remove();
    if (!measurement && draft) addMarker(draft);
    if (!keepCamera) {cursorEdgeMargin=false;updateView();}
  }
  function isInside(p: Position) { return plan && p.x>=0 && p.y>=0 && p.x<=plan.width && p.y<=plan.height; }
  function placePoint(position:Position) {
    if (!measurement || !plan) { handlers.onPin(position); return; }
    keyboardCursor=null;
    overlay?.querySelector('[data-placement-cursor]')?.remove();
    if (measurement.start && !measurement.end) {
      const span=planDistance(plan,measurement.start,position);
      measurement={start:measurement.start,end:{...position},meters:span?.meters ?? null};
    } else measurement={start:{...position},end:null,meters:null};
    paintRuler();
    handlers.onMeasure?.(structuredClone(measurement));
  }
  const xy = (e: PointerEvent): Position => ({x:e.clientX,y:e.clientY});
  const distance = (a:Position,b:Position) => Math.hypot(a.x-b.x,a.y-b.y);
  function pinch() {
    const [a,b] = [...pointers.values()];
    return a && b ? {mid:{x:(a.x+b.x)/2,y:(a.y+b.y)/2},span:distance(a,b)} : null;
  }
  container.addEventListener('pointerdown',e=>{
    if (!svg || e.button!==0 || pointers.size>=2) return;
    cancelZoomGesture();
    // The tap must hit the sheet that was visible on pointerdown. Keep its edge allowance
    // through ordinary renders; a drag or zoom will release it when the camera moves.
    clearKeyboardCursor(true);
    const pos=xy(e);
    const marker = e.target instanceof Element ? e.target.closest('[data-pin-id]') : null;
    if (pointers.size===0) tracking={start:pos,marker:marker?.getAttribute('data-pin-id') ?? null,moved:false};
    else if (tracking) tracking.moved=true;
    pointers.set(e.pointerId,pos);
    container.setPointerCapture(e.pointerId);
  },options);
  container.addEventListener('pointermove',e=>{
    const previous=pointers.get(e.pointerId);
    if (!tracking || !previous) return;
    const current=xy(e);
    const oldPinch=pinch();
    pointers.set(e.pointerId,current);
    if (distance(current,tracking.start)>5) tracking.moved=true;
    if (!tracking.moved) return;
    const nextPinch=pinch();
    const inverse=svg?.getScreenCTM()?.inverse() ?? null;
    const from=toSheet(oldPinch?.mid ?? previous,inverse);
    const to=toSheet(nextPinch?.mid ?? current,inverse);
    if (!from || !to) return;
    located=null;
    cursorEdgeMargin=false;
    cx+=from.x-to.x; cy+=from.y-to.y;
    if (oldPinch && nextPinch && oldPinch.span>0) {
      const before=zoomPercent();
      if (zoomAt(nextPinch.span/oldPinch.span,from)) {previewZoom('pinch',before);return;}
    }
    updateView(); // Panning still moves the camera when a pinch reaches the zoom limit.
  },options);
  function selectAt(point:Position, target:string|null):boolean {
    const matrix=svg?.getScreenCTM();
    if (handlers.onSelectGroup && matrix && plan) {
      const {width,height}=plan;
      const hits=visibleRecords.filter(({position})=>{
        const center=new DOMPoint(position.x*width,position.y*height).matrixTransform(matrix);
        return distance(point,center)<=hitRadius;
      });
      if (hits.length>1) {
        hits.sort((a,b)=>a.number-b.number || a.id.localeCompare(b.id));
        handlers.onSelectGroup(hits.map(r=>r.id));
        return true;
      }
      if (hits.length===1) target=hits[0]!.id;
    }
    if (!target) return false;
    handlers.onSelect(target);
    return true;
  }
  function finish(e: PointerEvent, cancelled: boolean) {
    if (!pointers.delete(e.pointerId)) return;
    if (pointers.size===1) settleZoom('pinch',cancelled);
    const gesture=tracking;
    if (!pointers.size) tracking=null;
    if (cancelled || !gesture || gesture.moved || distance(xy(e),gesture.start)>5) return;
    if (!measurement && selectAt(gesture.start,gesture.marker)) return;
    const world=toSheet(xy(e));
    if (world && plan && isInside(world)) placePoint({x:world.x/plan.width,y:world.y/plan.height});
  }
  container.addEventListener('pointerup',e=>finish(e,false),options);
  container.addEventListener('pointercancel',e=>finish(e,true),options);
  container.addEventListener('lostpointercapture',e=>finish(e,true),options);
  container.addEventListener('wheel',e=>{
    if (!svg || e.deltaY===0) return;
    const origin=toSheet({x:e.clientX,y:e.clientY});
    if (!origin || !isInside(origin)) return;
    e.preventDefault();
    const before=zoomPercent();
    if (zoomAt(e.deltaY<0 ? 1.15 : 1/1.15,origin)) previewZoom('wheel',before);
    if (gesture?.kind==='wheel') {
      window.clearTimeout(wheelTimer);
      wheelTimer=window.setTimeout(()=>settleZoom('wheel'),150);
    }
  },{...options,passive:false});
  container.addEventListener('keydown',e=>{
    if (!plan || !(e.target instanceof Element)) return;
    const id=e.target.closest('[data-pin-id]')?.getAttribute('data-pin-id');
    if (!measurement && id && (e.key==='Enter' || e.key===' ')) {
      e.preventDefault();clearKeyboardCursor();handlers.onSelect(id);return;
    }
    if (e.key==='Escape') {
      if (measurement) {e.preventDefault();setMeasuring(false);} else clearKeyboardCursor();
      return;
    }
    const focusedPoint=id ? visibleRecords.find(record=>record.id===id)?.position : undefined;
    const anchor=measurement ? focusedPoint ?? measurement.end ?? measurement.start : draft;
    const p=keyboardCursor ?? anchor ?? {x:cx/plan.width,y:cy/plan.height};
    const step=(e.shiftKey ? .05 : .01) / scale;
    if (e.key==='Enter' || e.key===' ') { e.preventDefault(); keyboardCursor=null;cursorEdgeMargin=false;placePoint(p);return; }
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    // Arrowing off a pin starts a new placement there. The sheet then owns the cursor and its Enter/Space activation.
    const from=!measurement && focusedPoint ? focusedPoint : p;
    if (!measurement && focusedPoint) svg?.focus({preventScroll:true});
    keyboardCursor={x:clamp(from.x+(e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0),0,1),
      y:clamp(from.y+(e.key==='ArrowUp'?-step:e.key==='ArrowDown'?step:0),0,1)};
    overlay?.querySelector('[data-placement-cursor]')?.remove();
    addMarker(keyboardCursor);
    updateView(true);
  },options);
  const resize=new ResizeObserver(([entry])=>{
    if (!entry) return;
    viewport=entry.contentRect;
    updateView(true);
  });
  resize.observe(container);
  return {
    locate(id) {
      if (!plan || !svg || !overlay) return false;
      const record=visibleRecords.find(record=>record.id===id);
      if (!record || record.siteId!==plan.id || ![record.position.x,record.position.y].every(value=>Number.isFinite(value) && value>=0 && value<=1)) return false;
      const marker=overlay.querySelector<SVGGElement>('[data-pin-id="'+CSS.escape(id)+'"]');
      // Read real dimensions here: ResizeObserver can still hold the last visible size for a newly hidden sheet.
      const bounds=svg.getBoundingClientRect();
      if (!marker || bounds.width<=0 || bounds.height<=0) return false;
      cancelZoomGesture();
      viewport=bounds;
      located=record;
      keyboardCursor=null;
      cursorEdgeMargin=false;
      overlay.querySelector('[data-placement-cursor]')?.remove();
      updateView();
      if (overlay.lastElementChild!==marker) overlay.append(marker);
      marker.focus({preventScroll:true});
      return true;
    },
    setMeasuring,
    render(next,records,selectedId,position) {
      const changedSite=Boolean(plan && plan.id!==next.id && measurement);
      if (plan?.id!==next.id) {
        cancelZoomGesture();
        plan=next;
        if (changedSite) measurement=null;
        pointers.clear();tracking=null;
        keyboardCursor=null;
        const parsed=new DOMParser().parseFromString(next.svg,'image/svg+xml');
        svg=document.importNode(parsed.documentElement,true) as unknown as SVGSVGElement;
        svg.setAttribute('role','group');
        svg.setAttribute('tabindex','0');
        labelDrawing();
        svg.style.cssText='display:block;width:100%;height:100%;background:#1a2629;user-select:none;cursor:crosshair';
        overlay=element('g',{'data-pin-layer':''});
        svg.append(overlay);
        applyLayers();
        container.replaceChildren(svg);
        fit();paintRuler();publishZoom(false,true);
      }
      draft=position;
      const focused=document.activeElement?.getAttribute('data-pin-id');
      overlay?.replaceChildren();
      visibleRecords=records.filter(r=>r.siteId===next.id);
      const locatedId=located?.id;
      if (locatedId) located=visibleRecords.find(record=>record.id===locatedId) ?? null;
      let selected:DefectRecord|undefined;
      for (const record of visibleRecords) {
        if (record.id===selectedId) selected=record;
        else addMarker(record.position,record);
      }
      if (selected) addMarker(selected.position,selected,true);
      const cursor=keyboardCursor ?? (measurement ? null : position);
      if (cursor) addMarker(cursor);
      updateView();
      if (focused) overlay?.querySelector<SVGGElement>('[data-pin-id="'+CSS.escape(focused)+'"]')?.focus({preventScroll:true});
      if (changedSite) handlers.onMeasure?.(null);
    },
    setLayer(layer,visible) { visibility[layer]=visible; applyLayers(); },
    zoom(direction) {
      if (!plan) return;
      cancelZoomGesture();
      const before=zoomPercent();
      if (direction==='fit') fit(); else zoomAt(direction==='in'?1.4:1/1.4);
      publishZoom(before!==zoomPercent());
    },
    destroy() { cancelZoomGesture(); lifetime.abort(); resize.disconnect(); container.replaceChildren(); container.style.touchAction=originalTouchAction; }
  };
}
