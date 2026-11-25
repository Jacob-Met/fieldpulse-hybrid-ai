import { planDistance } from "../geometry";
import { expect, test } from 'bun:test';
import { demoReport } from '../ai/report';
import { serializeRecords } from './exports';
import { sampleRecords } from './samples';
import { sitePlans } from './plans';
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
  expect(csv.split('\r\n')[0]).toEndWith('"originalSeverity","originalTrade","originalCodeCategory","originalSafetyAction","correctionCount","correctionHistory","photoCalloutCount","photoCallouts"');
  expect(csv).toEndWith('"Initial model recommendation","2","'+JSON.stringify([first,second]).replace(/"/g,'""')+'","1","'+JSON.stringify([point]).replace(/"/g,'""')+'"\r\n');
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
