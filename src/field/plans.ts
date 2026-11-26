import { issueStrip } from './drawing';
import type { SiteId, SitePlan } from '../types';

// Drafting geometry uses sheet coordinates. Dimensions refer to the sample layout.
const W = 1000, H = 610;
export type DrawingLayer = 'equipment' | 'services' | 'grid';
const layer = (name: DrawingLayer, content: string) => '<g data-drawing-layer="' + name + '">' + content + '</g>';
// Endpoints 111 and 500 also define the measured dimension on each drawing.
const dimensionSpan = 500 - 111;
const spanMillimeters = { mechanical: 9600, solar: 12000, parking: 15000 };
const dimensionText = (mm:number) => String(mm).replace(/(\d)(\d{3})$/, '$1 $2');
const line = (d: string, cls = '') => '<path class="' + cls + '" d="' + d + '"/>';
const rect = (x: number,y: number,w: number,h: number,cls = '') => '<rect class="' + cls + '" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"/>';
const circle = (x: number,y: number,r: number,cls = '') => '<circle class="' + cls + '" cx="' + x + '" cy="' + y + '" r="' + r + '"/>';
const label = (x: number,y: number,s: string,cls = '',anchor = 'middle') => '<text x="' + x + '" y="' + y + '" class="' + cls + '" text-anchor="' + anchor + '">' + s + '</text>';
const series = (count: number, draw: (i: number) => string) => Array.from({ length: count }, (_, i) => draw(i)).join('');
const group = (x: number,y: number,content: string) => '<g transform="translate(' + x + ' ' + y + ')">' + content + '</g>';
const roomLabel = (x: number,y: number,name: string,tag: string) => label(x,y,name,'zone') + label(x,y+16,tag,'small');
function dimension(x1: number,x2: number,y: number,caption: string) {
  return line('M'+x1+' '+y+'H'+x2+' M'+x1+' '+(y-5)+'v10m-4-1 8-8 M'+x2+' '+(y-5)+'v10m-4-1 8-8','dimension') +
    label((x1+x2)/2, y-6, caption, 'dimtxt');
}
function referenceGrid(xs: number[], ys: number[]) {
  return xs.map((x,i) => line('M'+x+' 72V537','axis') + circle(x,58,10,'datum') + label(x,62,String(i+1),'gridref')).join('') +
    ys.map((y,i) => line('M81 '+y+'H935','axis') + circle(65,y,10,'datum') + label(65,y+4,String.fromCharCode(65+i),'gridref')).join('');
}
const outline = (d: string) => line(d,'wall') + line(d,'wall-core');
const column = (x:number,y:number) => rect(x-5,y-5,10,10,'column');
const xAxes = [111,305,500,695,889];
const grid = layer('grid',referenceGrid(xAxes,[122,312,497]));
function ahu(x:number,y:number,tag:string) {
  return group(x,y,rect(-7,-7,227,100,'service') + rect(0,0,213,86,'equipment') +
    rect(5,5,203,76,'thin') + rect(10,13,31,60,'filter') +
    line('M49 5v76m41-76v76m65-76v76','pipe') +
    series(7,i=>line('M'+(51+i*5)+' 21l5 45','fine')) +
    circle(122,43,23,'fan') + circle(122,43,5,'equipment') +
    [0,90,180,270].map(angle=>'<path d="M124 38q2-15 14-13 5 9-9 16Z" class="blade" transform="rotate('+angle+' 122 43)"/>').join('') +
    line('M165 20h32v46h-32zM165 20l32 46m-32 0 32-46','fine') + label(108,-14,tag,'tag'));
}
function pump(x:number,y:number,num:number) {
  return group(x,y,rect(-28,-34,56,76,'service') + rect(-21,-22,42,55,'plinth') +
    circle(0,-9,13,'fan') + line('M-7-13l15 4-15 4Z','blade') +
    rect(-10,8,20,22,'equipment') + series(5,i=>line('M'+(-7+3.5*i)+' 11v15','fine')) +
    line('M-28-9h15m26 0h15','pipe') + label(0,58,'P-0'+num,'tag'));
}
function valve(x:number,y:number) {
  return group(x,y,line('M-7-4l14 8v-8l-14 8z M0 0v-10m-4 0h8','valve'));
}
function mechanical() {
  return grid + dimension(111,500,91,dimensionText(spanMillimeters.mechanical)) + dimension(500,889,91,dimensionText(spanMillimeters.mechanical)) +
    outline('M111 122H889V497H580 M520 497H111V122') +
    outline('M732 122V293H889 M732 344V497') +
    line('M520 497v-59a59 59 0 0 1 59 59 M732 293h51a51 51 0 0 1-51 51','door') +
    xAxes.map(x=>column(x,122)+column(x,497)).join('') +
    layer('equipment',ahu(174,185,'AHU-01') + ahu(174,351,'AHU-02')) +
    layer('services',
    line('M173 205h-30v211h30 M173 246h-13v127h13','duct') +
    line('M147 220q7 2 10 11m-10 174q7-2 10-12','fine') +
    line('M388 204h43v171h-43 M388 235h17v108h-17','duct') +
    series(6,i=>line('M405 '+(248+i*16)+'h26','fine')) +
    line('M141 463h551V162H473v248h-64m-15-197h78m-78 168h78','supply') +
    line('M141 472h563V150H461v250h-52m-15-178h67m-67 168h67','return') +
    label(551,157,'CHWS / CHWR','pipe-label')) +
    series(3,i=>{
      const x=523+i*65;
      return layer('services',line('M'+x+' 162v42m0 75v29h'+(692-x),'supply') + valve(x,193)) + layer('equipment',pump(x,243,i+1));
    }) +
    layer('equipment',line('M526 364h108v56H526zM534 371h92v41h-92z','equipment') +
    series(10,i=>line('M'+(541+i*8)+' 371v41','fine')) +
    label(580,443,'HX-01','tag') + label(816,150,'SWITCHGEAR','zone') +
    series(3,i=>rect(762+i*37,171,34,69,'equipment') + rect(768+i*37,182,22,14,'thin') + line('M'+(771+i*37)+' 219h16','fine')) +
    label(815,263,'DP-1 · MCC-01','tag') +
    series(2,i=>circle(782+i*62,389,21,'equipment') + circle(782+i*62,389,16,'thin') + line('M'+(779+i*62)+' 389h6m-3-3v6','fine')) +
    roomLabel(815,447,'EXPANSION','VESSELS ET-1 / ET-2')) + roomLabel(279,303,'AIR HANDLING','WEST EQUIPMENT BAY') +
    label(612,337,'HYDRONIC LOOP','zone') + label(550,523,'SERVICE ENTRY','small');
}
function arrayBank(x:number,y:number,rows:number,cols:number) {
  return group(x,y,rect(-4,-4,cols*33+3,rows*41+1,'rack') + series(rows,r=>series(cols,c=>{
    const x=c*33,y=r*41;
    return rect(x,y,29,37,'pv') + line('M'+(x+14.5)+' '+y+'v37 M'+x+' '+(y+12.5)+'h29 M'+x+' '+(y+25)+'h29','cell');
  })));
}
function drain(x:number,y:number) {
  return group(x,y,rect(-7,-7,14,14,'equipment') + line('M-4-4l8 8m-8 0 8-8','fine'));
}
function solar() {
  return grid + dimension(111,500,91,dimensionText(spanMillimeters.solar)) + dimension(500,889,91,dimensionText(spanMillimeters.solar)) +
    outline('M111 122H889V497H111Z') + rect(124,135,752,349,'thin') + rect(146,157,706,307,'service') +
    layer('equipment',arrayBank(162,184,2,8) + arrayBank(162,344,2,8) + arrayBank(470,184,2,8) + arrayBank(470,344,2,8) +
    label(292,173,'STRINGS A1–A2','tag') + label(600,173,'STRINGS B1–B2','tag') +
    label(292,451,'STRINGS A3–A4','tag') + label(600,451,'STRINGS B3–B4','tag')) +
    layer('services',line('M156 279h588v-95h57 M156 281v-10m307 10v-10 M156 432h594V202h51 M463 432v-6','supply') +
    line('M156 289h615v-78h30 M156 289v51 M463 289v51','return')) + label(453,318,'CENTRAL ACCESS WALKWAY','zone') +
    layer('equipment',rect(786,162,62,81,'equipment') + series(9,i=>line('M795 '+(176+i*5)+'h43','fine')) +
    label(817,258,'INV-01','tag')) + rect(786,353,64,72,'equipment') + series(9,i=>line('M792 '+(360+i*7)+'h51','thin')) +
    line('M815 413v-46m-4 6 4-6 4 6','fine') + label(817,445,'ROOF HATCH','tag') +
    layer('services',[[139,149],[860,149],[139,470],[860,470]].map(([x,y])=>drain(x!,y!)).join('')) + label(500,523,'PARAPET / ROOF EDGE','small');
}
function parking() {
  const bays=series(12,i=>{
    const x=159+i*51;
    return line('M'+x+' 140v103m0 140v96','stall') + label(x+25,169,String(i+1).padStart(2,'0'),'bay') +
      (i<10 ? label(x+25,463,String(24-i),'bay') : '');
  });
  return grid + dimension(111,500,91,dimensionText(spanMillimeters.parking)) + dimension(500,889,91,dimensionText(spanMillimeters.parking)) +
    outline('M111 122H889V497H111V366 M111 266V122') + line('M124 136h750v347H124v-99m0-133V136','thin') +
    layer('equipment',bays + line('M771 140v103','stall')) + line('M147 246h599m-599 133h556','service') +
    layer('services',line('M169 310h116m47 0h117m50 0h116m47 0h90','lane') +
    series(3,i=>line('M'+(230+i*203)+' 301l16 9-16 9','lane'))) + line('M490 138v148l10 14-10 18v161','joint') +
    [159,364,567,771].map(x=>rect(x-9,234,18,18,'plinth')+column(x,243)+rect(x-9,373,18,18,'plinth')+column(x,382)).join('') +
    rect(778,140,90,106,'equipment') + series(12,i=>line('M789 '+(147+i*7)+'h66','fine')) +
    line('M820 226v-65m-4 6 4-6 4 6','fine') + label(821,266,'STAIR 02','tag') + rect(747,382,118,97,'hatch') +
    label(805,369,'ACCESS AISLE','tag') + layer('services',drain(735,410) + drain(262,399)) + roomLabel(396,345,'TRAFFIC AISLE','LEVEL P2 / EAST DECK') +
    label(508,219,'EJ-01','tag','start') + label(500,523,'SUSPENDED CONCRETE SLAB','small');
}
const styles = `
  .fp-sheet {fill:none;stroke:#a2b8b8;stroke-width:1.45;stroke-linecap:square;stroke-linejoin:round}
  .fp-sheet text {stroke:none;fill:#97aeaf;font:500 11px ui-monospace,SFMono-Regular,Consolas,monospace;letter-spacing:1px}
  .fp-sheet .axis {stroke:#415354;stroke-width:.8;stroke-dasharray:11 5 2 5}
  .fp-sheet .datum {fill:#1b2729;stroke:#647b7c;stroke-width:1}
  .fp-sheet .gridref {fill:#b8c9c8;font-size:11px;letter-spacing:0}
  .fp-sheet .dimension,.fp-sheet .fine,.fp-sheet .thin,.fp-sheet .cell {stroke:#6f8686;stroke-width:.9}
  .fp-sheet .dimtxt,.fp-sheet .small {fill:#8aa0a0;font-size:10px}
  .fp-sheet .wall {stroke:#bfd0ca;stroke-width:7}
  .fp-sheet .wall-core {stroke:#344449;stroke-width:3}
  .fp-sheet .door {stroke:#849b97;stroke-width:1}
  .fp-sheet .plinth,.fp-sheet .equipment,.fp-sheet .fan {fill:#25383c;stroke:#a6bdbc}
  .fp-sheet .column {fill:#aabcb6;stroke:#d0d9cc}
  .fp-sheet .service {stroke:#6a7f7b;stroke-width:.9;stroke-dasharray:5 5}
  .fp-sheet .blade {stroke:#8ea9a9;fill:#526f72}
  .fp-sheet .filter,.fp-sheet .hatch {fill:url(#fp-hatch);stroke:#7e9998}
  .fp-sheet .tag,.fp-sheet .pipe-label {fill:#bdac87;font-size:10px;letter-spacing:1px}
  .fp-sheet .zone {fill:#c2d1cb;font-size:12px;letter-spacing:2px}
  .fp-sheet .supply,.fp-sheet .valve {stroke:#bdab83;stroke-width:2}
  .fp-sheet .return {stroke:#8aa9a8;stroke-width:1.5;stroke-dasharray:7 3}
  .fp-sheet .pv {fill:#293d42;stroke:#a0b8bb;stroke-width:1.3}
  .fp-sheet .cell {stroke:#68868a;stroke-width:.7}
  .fp-sheet .rack {fill:#1d2a2e;stroke:#839b98}
  .fp-sheet .stall {stroke:#a4b4a7;stroke-width:2}
  .fp-sheet .bay {fill:#7a918c;font-size:12px}
  .fp-sheet .joint {stroke:#bdab83;stroke-dasharray:7 3}
  .fp-sheet .lane {stroke:#a8a187;stroke-width:2}
`;
function scaleBar(metersPerSheetUnit:number, meters:number) {
  const length=meters/metersPerSheetUnit;
  return '<g data-scale-meters="'+meters+'" data-scale-length="'+length+'" transform="translate(105 558)">'+
    rect(0,-2,length/2,4,'column') + rect(length/2,-2,length/2,4,'thin') +
    label(0,18,'0','small') + label(length,18,meters+' m','small') + '</g>';
}
function sheet(site:SiteId,body:string,meters:number) {
  const calibration={basis:'sample-dimension' as const,metersPerSheetUnit:spanMillimeters[site]/1000/dimensionSpan};
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+W+' '+H+'" width="100%" height="100%">'+
    '<defs><pattern id="fp-grid" width="16" height="16" patternUnits="userSpaceOnUse"><path d="M16 0H0V16" fill="none" stroke="#213849" stroke-width=".7"/></pattern>'+
    '<pattern id="fp-grid-major" width="80" height="80" patternUnits="userSpaceOnUse"><rect width="80" height="80" fill="url(#fp-grid)"/><path d="M80 0H0V80" fill="none" stroke="#2e485b" stroke-width=".9"/></pattern>'+
    '<pattern id="fp-hatch" width="6" height="6" patternUnits="userSpaceOnUse"><path d="m-1 1 2-2m-2 8 8-8m-2 8 2-2" stroke="#658082" stroke-width="1"/></pattern></defs>'+
    '<style>'+styles+'</style><rect width="1000" height="610" fill="#112332"/><rect data-drawing-layer="grid" width="1000" height="610" fill="url(#fp-grid-major)"/>'+
    '<g class="fp-sheet">'+body+group(929,64,line('M0-15l-7 22 7-5 7 5Z','blade')+label(0,-23,'N','gridref'))+
    scaleBar(calibration.metersPerSheetUnit,meters)+issueStrip(({mechanical:'M-101',solar:'E-204',parking:'S-302'})[site],({mechanical:'C',solar:'B',parking:'D'})[site])+'</g></svg>';
  return {calibration,svg};
}
export const sitePlans: readonly SitePlan[] = [
  { id:'mechanical', name:'Commercial Mechanical Room', shortName:'Mechanical Room', drawingNumber:'M-101', revision:'C',
    subtitle:'Level 01 · Mechanical services', width:W, height:H, scaleLabel:'1:100', area:'178 m²', ...sheet('mechanical',mechanical(),2) },
  { id:'solar', name:'Rooftop Solar Array', shortName:'Rooftop Solar', drawingNumber:'E-204', revision:'B',
    subtitle:'Roof level · Photovoltaic layout', width:W, height:H, scaleLabel:'1:125', area:'278 m²', ...sheet('solar',solar(),2) },
  { id:'parking', name:'Structural Parking Deck', shortName:'Parking Deck', drawingNumber:'S-302', revision:'D',
    subtitle:'Level P2 · Suspended slab', width:W, height:H, scaleLabel:'1:150', area:'434 m²', ...sheet('parking',parking(),5) },
];
