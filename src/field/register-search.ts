import type { DefectRecord } from '../types';

export function matchesRegisterQuery(record:DefectRecord, query:string):boolean {
  // JavaScript whitespace includes BOM but omits the Unicode NEXT LINE separator.
  const bounded=query.replace(/\u0085/g,' ').trim().slice(0,160);
  if (!bounded) return true;

  const terms=bounded.trimEnd().toLowerCase().split(/\s+/u);
  const number='FP-'+String(record.number).padStart(3,'0');
  const text=[number,record.title,record.rawNote,record.measurement].join('\n').toLowerCase();
  return terms.every(term=>text.includes(term));
}
