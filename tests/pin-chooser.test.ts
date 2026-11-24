import { expect, test } from 'bun:test';
import { sampleRecords } from '../src/field/samples';
import { selectionChooser } from '../src/ui/records';

test('pin choices retain their record IDs and escape field labels and titles', () => {
  const record = { ...sampleRecords()[0]!, id:'east-"A"', title:'Pipe <A> & return' };
  const html = selectionChooser([record, sampleRecords()[1]!]);
  expect(html).toContain('data-source-id="east-&quot;A&quot;"');
  expect(html).toContain('Pipe &lt;A&gt; &amp; return');
  expect(html).toContain('FP-001');
  expect(html).toContain('FP-002');
  expect(html).toContain('severity-medium');
});
