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
  expect(csv.split('\r\n')[0]).toEndWith('"recordRevision","reportSnapshotStatus","reportedRecordRevision","recordInReport","snapshotAsOf"');
  expect(csv).toContain('"2","stale","1","true","'+asOf+'"\r\n');
  expect(csv).toContain('"1","stale","","false","'+asOf+'"\r\n');
  expect(serializeRecords('csv',site,plan,report,asOf)).toContain('"1","current","1","true","'+asOf+'"\r\n');
  expect(serializeRecords('csv',site,plan,legacy,asOf)).toContain('"1","unknown","","","'+asOf+'"\r\n');
  expect(serializeRecords('csv',site,plan,{...report,evidenceRevisions:{[site[0]!.id]:7}},asOf)).toContain('"1","unknown","","","'+asOf+'"\r\n');
  expect(serializeRecords('csv',site,plan,null,asOf)).toContain('"1","","","","'+asOf+'"\r\n');
  expect(JSON.parse(serializeRecords('json',site,plan,report,asOf)).snapshotAsOf).toBe(asOf);
  expect(serializeRecords('html',site,plan,report,asOf)).toContain('<dt>Ledger snapshot as of</dt><dd>'+asOf+'</dd>');
});
