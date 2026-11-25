import { cloudSetup } from '../firebase/setup';
import { NativeAppCheckError } from '../firebase/native';
import { CloudWaitExpired, ReportInProgress, RevisionConflict, waitForCloud } from '../firebase/coordination';
import type { DefectRecord, EscalationResult, SitePlan } from '../types';
import { demoReport, maxCloudBatch } from './report';
import { EvidenceHistoryError } from './review';

export { structureDefect } from './device';
export { selectEscalationBatch, type EscalationBatch } from './batch';
export { reportFreshness, type ReportCoverageChange, type ReportFreshness } from './report';

export function getRouteStatus(): { cloudReady: boolean; label: string } {
  const setup = cloudSetup();
  return { cloudReady: setup.kind === 'ready', label: setup.label };
}

export async function escalateInspection(records: DefectRecord[], plan: SitePlan): Promise<EscalationResult> {
  if (!records.length) throw new Error('Capture a defect before creating a report.');
  const ids = new Set<string>();
  for (const record of records) {
    if (record.siteId !== plan.id || !/^[A-Za-z0-9_-]{1,140}$/.test(record.id) || /^__.*__$/.test(record.id) || ids.has(record.id)) {
      throw new Error('The inspection contains a duplicate or invalid defect reference.');
    }
    ids.add(record.id);
  }
  const setup = cloudSetup();
  if (setup.kind === 'incomplete') throw new Error(setup.label + ' Defects remain queued.');
  if (setup.kind === 'demo') {
    return { report: demoReport(records, plan), message: 'Local demo report ready. Pending defects remain queued for Firebase.' };
  }
  if (records.some(record => record.rawNote.length > 8000 || record.measurement.length > 250)) {
    throw new Error('A field note exceeds the cloud report size limit. The complete observation remains saved locally.');
  }
  if (records.length > maxCloudBatch) throw new Error('Select up to ' + maxCloudBatch + ' defects per cloud report.');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('Offline. Defects remain queued for the next escalation.');
  try {
    const { cloudReport } = await waitForCloud('Firebase code loading', import('../firebase/cloud'), 12_000);
    return await cloudReport(records, plan);
  } catch (error) {
    if (error instanceof EvidenceHistoryError || error instanceof ReportInProgress || error instanceof RevisionConflict || error instanceof CloudWaitExpired || error instanceof NativeAppCheckError) throw error;
    // Surface a service error code without including observation text, tokens or model output.
    const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' &&
      /^[a-zA-Z0-9_/-]{1,90}$/.test(error.code) ? ' (' + error.code + ')' : '';
    throw new Error('Cloud escalation incomplete' + code + '. Check the connection and Firebase setup, then retry. Defects remain queued.');
  }
}
