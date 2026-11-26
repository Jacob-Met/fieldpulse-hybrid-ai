import type { DefectRecord, Severity, SitePlan } from '../types';

export const pinColors: Record<Severity,string> = {critical:'#f0674c',high:'#ffac49',medium:'#efd292',low:'#c0cebf'};

// XML 1.0 permits fewer characters than field notes and the HTML DOM.
const xml = (value: unknown) => String(value ?? '')
  .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu,'\ufffd')
  .replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]!));

function pin(record:DefectRecord,plan:SitePlan):string {
  const {x,y}=record.position;
  if (![x,y].every(n=>Number.isFinite(n) && n>=0 && n<=1)) throw new Error('Defect #'+record.number+' has invalid sheet coordinates.');
  const color=pinColors[record.severity];
  const number=xml(String(record.number).padStart(2,'0'));
  const title='Defect '+record.number+' · '+record.severity+' · '+record.title;
  return '<g data-pin-id="'+xml(record.id)+'" data-severity="'+xml(record.severity)+'" data-normalized-x="'+x+
    '" data-normalized-y="'+y+'" transform="translate('+x*plan.width+' '+y*plan.height+')"><title>'+xml(title)+'</title>'+
    '<circle r="14" fill="#172225" stroke="'+color+'" stroke-width="2.8"/>'+
    '<text text-anchor="middle" y="4.3" font-weight="bold" font-size="'+(number.length>2?10:13)+'" fill="'+color+'">'+number+'</text></g>';
}

export function inspectionDrawing(records:DefectRecord[],plan:SitePlan):string {
  // The bundled engineering sheet is authored in this application. Keep that geometry in
  // its original coordinate system; the export frame extends outside it even for edge pins.
  const body=plan.svg.slice(plan.svg.indexOf('>')+1,plan.svg.lastIndexOf('</svg>'));
  const pins=records.filter(r=>r.siteId===plan.id).map(r=>pin(r,plan)).join('');
  const width=plan.width+40,height=plan.height+110;
  const legendY=plan.height+37;
  const legend=Object.entries(pinColors).map(([severity,color],i)=>{
    const x=plan.width-420+i*105;
    return '<circle cx="'+x+'" cy="'+(legendY-4)+'" r="5" fill="'+color+'"/><text x="'+(x+12)+'" y="'+legendY+'">'+severity.toUpperCase()+'</text>';
  }).join('');
  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="-20 -56 '+width+' '+height+
    '" role="img" aria-labelledby="fp-export-title" font-family="ui-monospace,monospace">'+
    '<title id="fp-export-title">'+xml(plan.name+' · '+plan.drawingNumber+' · revision '+plan.revision+' · training drawing')+'</title>'+
    '<rect x="-20" y="-56" width="'+width+'" height="'+height+'" fill="#172225"/>'+
    '<text x="0" y="-22" font-size="22" fill="#e4ece5">'+xml(plan.name)+'</text>'+
    '<text x="'+plan.width+'" y="-23" text-anchor="end" font-size="14" fill="#d0ba91">TRAINING DRAWING · '+
    xml(plan.drawingNumber)+' · REV '+xml(plan.revision)+'</text>'+body+'<g id="defect-pins">'+pins+'</g>'+
    '<g fill="#c5d3cd" font-size="13"><text x="0" y="'+legendY+'">PIN NUMBERS MATCH THE OBSERVATION LEDGER</text>'+legend+'</g></svg>';
}

/** Registration and issue strip, shared by the interactive sheet and the evidence plate. */
export function issueStrip(sheet: string, revision: string) {
  return `<g pointer-events="none" fill="#8fb7cc" font-family="monospace" font-size="9"><path d="M20 41V20h42 M938 20h42v21 M20 552v38h42 M938 590h42v-38" stroke="#84acbd" fill="none"/><path d="M335 550h620v39H335z M760 550v39 M860 550v39" fill="#142430" stroke="#527187"/><text x="349" y="565" letter-spacing="1.8">FIELD ENGINEERING   /   COORDINATION SET</text><text x="349" y="581" fill="#c4dfeb">INSPECTION OVERLAY   ·   NOT FOR CONSTRUCTION</text><text x="773" y="566">SHEET</text><text x="773" y="582" font-size="14">${xml(sheet)}</text><text x="874" y="566">ISSUE</text><text x="874" y="582" font-size="14">REV ${xml(revision)}</text><path d="M24 230h22l10 -10 M24 230l10 -6v12z" stroke="#99c3d7" fill="#29465b"/><text x="22" y="249">A–A</text></g>`;
}
