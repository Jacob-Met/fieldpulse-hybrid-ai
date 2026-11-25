import { planDistance } from "../geometry";
import { expect, test } from 'bun:test';
import { demoReport } from '../ai/report';
import { serializeRecords } from './exports';
import { sampleRecords } from './samples';
import { sitePlans } from './plans';
import { matchesRegisterQuery } from './register-search';

function cells(csv:string) {
  const rows:string[][]=[];
  let row:string[]=[];
  const cell=/"((?:[^"]|"")*)"(,|\r\n)/y;
  cell.lastIndex=csv.startsWith('\uFEFF') ? 1 : 0;
  while (cell.lastIndex<csv.length) {
    const match=cell.exec(csv);
    if (!match) throw new Error('Malformed CSV cell or separator');
    row.push(match[1]!.replace(/""/g,'"'));
    if (match[2]==='\r\n') {rows.push(row);row=[];}
  }
  if (row.length || !rows.length) throw new Error('Incomplete CSV row');
  const header=rows.shift()!;
  return rows.map(values=>{
    expect(values.length).toBe(header.length);
    return Object.fromEntries(header.map((key,index)=>[key,values[index]]));
  });
}

test('the CSV test reader consumes every character after an optional BOM',()=>{
  const header='"first","second"\r\n', data='"A","B"\r\n';
  for (const bom of ['', '\uFEFF']) {
    expect(cells(bom+header+data)).toEqual([{first:'A',second:'B'}]);
    for (const invalid of ['junk'+header+data,header+'"A",junk"B"\r\n',header+data+'junk']) {
      expect(()=>cells(bom+invalid)).toThrow('Malformed CSV cell or separator');
    }
    expect(()=>cells(bom+header+'"A",')).toThrow('Incomplete CSV row');
  }
});

test('register search matches all literal terms across the original observation fields',()=>{
  const record=Object.freeze({...sampleRecords()[0]!,number:8,title:'Drain flange [A+B]',
    rawNote:'Checked. '.repeat(500)+'Corrosion along joint.',measurement:'−2.4 °C ± 0.2'});
  const before=structuredClone(record);
  expect(matchesRegisterQuery(record,'  fp-008\u202ffLAN\u0085ROSION\n−2.4\t°C ±  ')).toBe(true);
  expect(matchesRegisterQuery(record,'FP-009 corrosion')).toBe(false);
  expect(matchesRegisterQuery(record,'[A+B]')).toBe(true);
  expect(matchesRegisterQuery(record,'[A.B]')).toBe(false);
  expect(matchesRegisterQuery(record,'flange .*')).toBe(false);
  expect(matchesRegisterQuery(record,'-2.4')).toBe(false);
  expect(matchesRegisterQuery(record,record.trade)).toBe(false);
  expect(matchesRegisterQuery(record,'')).toBe(true);
  expect(matchesRegisterQuery(record,'\u2002\t\u0085')).toBe(true);
  expect(record).toEqual(before);
});

test('register search bounds trimmed terms to 160 UTF-16 units',()=>{
  const title='🔎'.repeat(79)+'xy';
  const record={...sampleRecords()[0]!,title};
  expect(title.length).toBe(160);
  expect(matchesRegisterQuery(record,'  '+title+'z')).toBe(true);
  expect(matchesRegisterQuery(record,title.slice(0,-1)+'z')).toBe(false);
});
test('site-scoped exports preserve raw evidence, escape active HTML, and neutralize spreadsheet formulas',() => {
  const records=sampleRecords();
  records[0]!.rawNote='=HYPERLINK("x")\n<script>alert(1)</script>';
  const plan=sitePlans[0]!;
  const json=JSON.parse(serializeRecords('json',records,plan,null));
  expect(json.records).toHaveLength(3);
  expect(json.records[0].rawNote).toBe(records[0]!.rawNote);
  const html=serializeRecords('html',records,plan,null);
  expect(html).toContain('&lt;script&gt;');
  expect(html).not.toContain('<script>');
  expect(html).toContain('@media print');
  expect(html).toContain('TRAINING SAMPLE');
  expect(serializeRecords('csv',records,plan,null)).toContain(`"'=HYPERLINK(""x"")`);
});

test('CSV distinguishes signed text from an original apostrophe in observations and report summaries',()=>{
  const plan=sitePlans[0]!, base=sampleRecords()[0]!, report=demoReport([base],plan);
  const signed='-2.4 A, "phase B"\r\nrepeat reading';
  for (const original of [signed,"'"+signed,"'plain text", "''plain text"]) {
    const record={...base,title:original,rawNote:original,measurement:original};
    const snapshot={...report,summary:original};
    const rows=cells(serializeRecords('csv',[record],plan,snapshot,report.createdAt));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({csvTextEncoding:'apostrophe-v1',title:"'"+original,rawNote:"'"+original,measurement:"'"+original,reportSummary:"'"+original});
    const ledger=JSON.parse(serializeRecords('json',[record],plan,snapshot,report.createdAt));
    expect(ledger.records[0]).toEqual(record);
    expect(ledger.report.summary).toBe(original);
  }
});

test('each training site has unique numbered fixtures placed within the drawing',() => {
  const samples=sampleRecords();
  expect(new Set(samples.map(r=>r.number)).size).toBe(samples.length);
  expect(new Set(samples.map(r=>r.id)).size).toBe(samples.length);
  expect(sitePlans.map(p=>p.id)).toEqual(['mechanical','solar','parking']);
  for (const plan of sitePlans) {
    expect(plan.svg).toContain('viewBox="0 0 '+plan.width+' '+plan.height+'"');
    const fixtures=samples.filter(r=>r.siteId===plan.id);
    expect(fixtures.length).toBeGreaterThan(1);
    for (const r of fixtures) {
      expect(r.sample).toBe(true);
      expect(r.syncState).toBe('LOCAL_ONLY');
      expect(r.position.x).toBeGreaterThan(0);
      expect(r.position.y).toBeGreaterThan(0);
      expect(r.position.x).toBeLessThan(1);
      expect(r.position.y).toBeLessThan(1);
    }
  }
});

test('print and CSV exports identify evidence coverage for the exported site ledger',()=>{
  const plan=sitePlans[0]!;
  const site=sampleRecords().filter(r=>r.siteId===plan.id);
  const report=demoReport(site,plan);
  const html=(records=site,snapshot:typeof report|Omit<typeof report,'evidenceRevisions'>=report)=>
    serializeRecords('html',records,plan,snapshot);
  const current=html();
  expect(current).toContain('Local demo report');
  expect(current).toContain('data-coverage="current"');
  expect(current).toContain('Every observation in the exported ledger matches');
  const changed=[{...site[0]!,revision:2},site[1]!,{...site[2]!,id:'added-record'}];
  const stale=html(changed,{...report,source:'firebase-cloud'});
  expect(stale).toContain('Firebase cloud report');
  expect(stale).toContain('data-coverage="stale"');
  expect(stale).toContain('Only in exported ledger</dt><dd>1');
  expect(stale).toContain('Different revision</dt><dd>1');
  expect(stale).toContain('Only in saved report</dt><dd>1');
  expect(stale.indexOf('data-coverage="stale"')).toBeLessThan(stale.indexOf(report.summary));
  const {evidenceRevisions:ignored,...legacy}=report;
  const unknown=html(site,legacy);
  expect(unknown).toContain('data-coverage="unknown"');
  expect(unknown).toContain('lacks a verifiable record');
  expect(unknown).not.toContain('data-coverage="current"');
  expect(html(site,{...report,evidenceRevisions:{}})).toContain('data-coverage="unknown"');
  const asOf='2026-05-01T13:24:15.010Z';
  const csv=serializeRecords('csv',changed,plan,report,asOf);
  expect(csv.split('\r\n')[0]).toContain('"recordRevision","reportSnapshotStatus","reportedRecordRevision","recordInReport","snapshotAsOf"');
  expect(csv).toContain('"2","stale","1","true","'+asOf+'",');
  expect(csv).toContain('"1","stale","","false","'+asOf+'",');
  expect(serializeRecords('csv',site,plan,report,asOf)).toContain('"1","current","1","true","'+asOf+'",');
  expect(serializeRecords('csv',site,plan,legacy,asOf)).toContain('"1","unknown","","","'+asOf+'",');
  expect(serializeRecords('csv',site,plan,{...report,evidenceRevisions:{[site[0]!.id]:7}},asOf)).toContain('"1","unknown","","","'+asOf+'",');
  expect(serializeRecords('csv',site,plan,null,asOf)).toContain('"1","","","","'+asOf+'",');
  expect(JSON.parse(serializeRecords('json',site,plan,report,asOf)).snapshotAsOf).toBe(asOf);
  expect(serializeRecords('html',site,plan,report,asOf)).toContain('<dt>Ledger snapshot as of</dt><dd>'+asOf+'</dd>');
});

test('human correction exports preserve the original suggestion and ordered reasons with their revisions',()=>{
  const plan=sitePlans[0]!;
  const record=sampleRecords()[0]!;
  const original={severity:record.severity,trade:record.trade,codeCategory:'Specific original category',safetyAction:'Initial model recommendation'};
  const first={correctionId:'497ba982-1cc9-4fb2-869f-326163594fb1',expectedRevision:1,severity:'high' as const,trade:'structural' as const,
    codeCategory:'Structural review',safetyAction:'Restrict access',reason:'Inspected the bracket',appliedAt:'2026-11-24T12:01:00.000Z'};
  const second={...first,correctionId:'a615537b-0ab8-40ca-8868-91b38bbe852a',expectedRevision:2,severity:'critical' as const,
    reason:'Observed <movement> & deformation',appliedAt:'2026-11-24T12:09:00.000Z'};
  const point={calloutId:'93f38699-b1a4-447c-8a82-dbc73a46bdf0',expectedRevision:3,photoId:'photo-1',position:{x:.5,y:1},
    text:'Edge of <cover>',appliedAt:'2026-11-24T12:10:00.000Z'};
  const corrected={...record,photoIds:['photo-1'],photoCallouts:[point],severity:second.severity,trade:second.trade,codeCategory:second.codeCategory,safetyAction:second.safetyAction,
    revision:4,reviewed:true,triageReview:{original,changes:[first,second]}};
  const printed=serializeRecords('html',[corrected],plan,null);
  expect(printed).toContain('Current human triage');
  expect(printed).toContain('Original suggested triage');
  expect(printed).toContain('Initial model recommendation');
  expect(printed).toContain('Inference reasoning');
  expect(printed).toContain('Inference confidence');
  expect(printed.indexOf('Revision 2</strong>')).toBeLessThan(printed.indexOf('Revision 3</strong>'));
  expect(printed).toContain(second.appliedAt);
  expect(printed).toContain('Observed &lt;movement&gt; &amp; deformation');
  const csv=serializeRecords('csv',[corrected],plan,null);
  expect(csv.split('\r\n')[0]).toEndWith('"originalSeverity","originalTrade","originalCodeCategory","originalSafetyAction","correctionCount","correctionHistory","photoCalloutCount","photoCallouts","rowKind","reportRelation","csvTextEncoding"');
  expect(csv).toEndWith('"Initial model recommendation","2","'+JSON.stringify([first,second]).replace(/"/g,'""')+'","1","'+JSON.stringify([point]).replace(/"/g,'""')+'","observation","","apostrophe-v1"\r\n');
  expect(JSON.parse(serializeRecords('json',[corrected],plan,null)).records[0].triageReview).toEqual(corrected.triageReview);
});

test('each drawing measures its own dimension, scale bar and diagonal in sheet space',()=>{
  for (const [index,plan] of sitePlans.entries()) {
    const expected=[9.6,12,15][index]!;
    const start={x:111/plan.width,y:91/plan.height};
    expect(planDistance(plan,start,{...start,x:500/plan.width})?.meters).toBeCloseTo(expected,10);
    expect(planDistance(plan,start,{...start,y:480/plan.height})?.meters).toBeCloseTo(expected,10);
    expect(planDistance(plan,start,{x:500/plan.width,y:480/plan.height})?.meters).toBeCloseTo(Math.SQRT2*expected,10);
    expect(planDistance(plan,start,start)).toEqual({sheetUnits:0,meters:0});
    const scale=plan.svg.match(/data-scale-meters="([\d.]+)" data-scale-length="([\d.]+)"/)!;
    expect(Number(scale[2])*plan.calibration!.metersPerSheetUnit).toBeCloseTo(Number(scale[1]),10);
    expect(planDistance({...plan,calibration:undefined},start,{x:500/plan.width,y:start.y})).toEqual({sheetUnits:389,meters:null});
  }
});

test('coverage exports name the exact observation and both revisions without inventing missing evidence',()=>{
  const plan=sitePlans[0]!;
  const [one,two,three]=sampleRecords().filter(row=>row.siteId===plan.id);
  const removedId='=former"<observation>';
  const former={...three!,id:removedId,revision:4,title:'Past title unavailable in revision map'};
  const revised={...one!,title:'Example <component> & cover',revision:7};
  const report=demoReport([one!,two!,former],plan);
  const current=[revised,two!,{...three!,id:'outside-batch',revision:3}];
  const json=JSON.parse(serializeRecords('json',current,plan,report));
  const differences=[
    {id:removedId,kind:'report-only',reportedRevision:4,currentRevision:null},
    {id:revised.id,kind:'revised',reportedRevision:1,currentRevision:7},
    {id:'outside-batch',kind:'ledger-only',reportedRevision:null,currentRevision:3},
  ];
  expect(json.reportCoverage.changes).toEqual(differences.sort((a,b)=>a.id<b.id?-1:1));
  expect(json.records.map((row:{id:string})=>row.id)).not.toContain(removedId);
  const html=serializeRecords('html',current,plan,report);
  expect(html).toContain('A saved report can cover a subset');
  expect(html).toContain('data-record-id="=former&quot;&lt;observation&gt;"><td>Only in saved report</td><td>=former&quot;&lt;observation&gt;</td><td>4</td><td>—</td>');
  expect(html).toContain('data-record-id="'+revised.id+'"><td>Different revision</td><td>#'+revised.number+' · Example &lt;component&gt; &amp; cover<br>'+revised.id+'</td><td>1</td><td>7</td>');
  expect(html).not.toContain(former.title);
  const rows=cells(serializeRecords('csv',current,plan,report));
  expect(rows).toHaveLength(current.length+1);
  expect(rows.slice(0,-1).map(row=>[row.rowKind,row.reportRelation])).toEqual([
    ['observation','revised'],['observation','matching-revision'],['observation','ledger-only']]);
  const absent=rows.at(-1)!;
  expect(absent).toMatchObject({rowKind:'report-coverage-only',reportRelation:'report-only',csvTextEncoding:'apostrophe-v1',id:"'"+removedId,reportedRecordRevision:'4',
    recordInReport:'true',reportSnapshotStatus:'stale',reportId:report.id});
  for (const key of ['recordRevision','number','title','severity','rawNote','reviewed','measurement','createdAt','x','y','photoIds','syncState','failedAttempts','lastError','correctionCount','photoCalloutCount']) {
    expect(absent[key]).toBe('');
  }
  const {evidenceRevisions:ignored,...legacy}=report;
  expect(JSON.parse(serializeRecords('json',current,plan,legacy)).reportCoverage).toEqual({status:'unknown'});
  expect(JSON.parse(serializeRecords('json',current,plan,null)).reportCoverage).toBeNull();
  expect(serializeRecords('html',current,plan,legacy)).not.toContain('data-report-relation=');
  expect(cells(serializeRecords('csv',current,plan,legacy)).map(row=>[row.rowKind,row.reportRelation,row.reportedRecordRevision]))
    .toEqual(current.map(()=>['observation','','']));
});

test('print exports show persisted escalation failures across revisions and successful acknowledgments',()=>{
  const plan=sitePlans[0]!, [one,two,three]=sampleRecords().filter(r=>r.siteId===plan.id);
  const suffix='X'.repeat(430);
  const failed={...one!,syncState:'QUEUED_CLOUD' as const,attempts:3,lastError:'Adapter <tag> & "quoted"\n'+suffix,revision:5};
  const success={...two!,syncState:'SYNCED_FIRESTORE' as const,attempts:2};
  const records=[failed,success,three!];
  const html=serializeRecords('html',records,plan,null);
  const count='<dt>Recorded escalation failures</dt><dd>';
  const error='<dt>Last recorded escalation error</dt><dd>';
  expect(html).toContain('<dt>Synchronization</dt><dd>QUEUED_CLOUD</dd>'+count+'3</dd>'+error+'Adapter &lt;tag&gt; &amp; &quot;quoted&quot;\n'+suffix+'</dd>');
  expect(html).toContain('<dt>Synchronization</dt><dd>SYNCED_FIRESTORE</dd>'+count+'2</dd><dt>Triage source</dt>');
  expect(html).toContain(count+'0</dd>');
  expect(html.split(error)).toHaveLength(2);
  expect(html).not.toContain('<tag>');
  expect(html).toContain('overflow-wrap:anywhere');
  const ledger=JSON.parse(serializeRecords('json',records,plan,null));
  expect(ledger.records[0].lastError).toBe(failed.lastError);
  expect(ledger.records[1].attempts).toBe(2);
  const csv=serializeRecords('csv',records,plan,null);
  expect(csv).toContain('"syncState","failedAttempts","lastError"');
  expect(csv).toContain('"QUEUED_CLOUD","3","Adapter <tag> & ""quoted""\n'+suffix+'"');
  expect(csv).toContain('"SYNCED_FIRESTORE","2",""');
});
