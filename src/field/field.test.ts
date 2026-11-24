import { expect, test } from 'bun:test';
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
