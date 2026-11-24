import { expect, test } from 'bun:test';
import { sampleRecords } from '../src/field/samples';
import { detail } from '../src/ui/records';

test('training observations retain fixture provenance and omit a capture API charge', () => {
  const html = detail(sampleRecords()[0]!);
  expect(html).toContain('Training fixture');
  expect(html).not.toContain('capture-api-cost');
});

test('actual local capture routes display the saved model label and fractional measured latency', () => {
  const record = sampleRecords()[0]!;
  for (const source of ['rules','browser-model','native-model'] as const) {
    const html = detail({...record,sample:false,source,modelLabel:'Recorded <route>',latencyMs:0.7});
    expect(html).toContain('data-source="'+source+'"');
    expect(html).toContain('Recorded &lt;route&gt; · 0.7 ms');
    expect(html).toContain('data-testid="capture-api-cost">$0.00 API');
  }
});
