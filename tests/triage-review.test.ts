import { expect, test } from 'bun:test';
import { sampleRecords } from '../src/field/samples';
import { detail } from '../src/ui/records';
import type { TriageCorrection } from '../src/types';

test('corrected detail labels effective triage and preserves initial advice and every escaped reason', () => {
  const record=sampleRecords()[0]!;
  const original={severity:record.severity,trade:record.trade,codeCategory:record.codeCategory,safetyAction:record.safetyAction};
  const change:TriageCorrection={correctionId:crypto.randomUUID(),expectedRevision:1,appliedAt:record.createdAt,
    severity:'high',trade:'plumbing',codeCategory:'Mechanical systems',safetyAction:'Review plumbing joint.',reason:'Joint <A> leaks.'};
  const later={...change,correctionId:crypto.randomUUID(),expectedRevision:2,severity:'critical' as const,reason:'Confirmed at both valves.'};
  const html=detail({...record,severity:later.severity,trade:later.trade,codeCategory:later.codeCategory,safetyAction:later.safetyAction,
    triageReview:{original,changes:[change,later]}},true);
  for(const label of ['Human-corrected triage','Original suggestion','Correction history (2)','Revision 2','Revision 3',
    'Joint &lt;A&gt; leaks.',later.reason,record.reasoning,original.safetyAction,change.safetyAction]) expect(html).toContain(label);
  expect(html).toContain('data-correct=');
  expect(detail(record)).not.toContain('data-correct=');
});
