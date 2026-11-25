import { triageReviewLimits, type DefectRecord, type TriageCorrectionInput, type UIActions } from '../types';
import { icon } from './icons';

export function createCorrectionEditor(root: HTMLElement, persist: UIActions['onCorrectTriage'], getNotice: () => string) {
  const dialog = document.createElement('dialog');
  dialog.id = 'correction-dialog';
  dialog.setAttribute('aria-labelledby','correction-heading');
  const options = (values: string[]) => values.map(value => `<option value="${value}">${value[0]!.toUpperCase() + value.slice(1)}</option>`).join('');
  dialog.innerHTML = `<form><header class="dialog-head"><div><div class="panel-kicker"><i></i>Field review</div><h2 id="correction-heading">Correct triage</h2></div>
    <button type="button" data-dismiss aria-label="Close correction">${icon('cross')}</button></header><div class="dialog-content">
    <div class="capture-location">${icon('pin')}<div><strong data-record-title></strong><span data-revision></span></div></div>
    <div class="correction-fields"><label>Severity<select name="severity">${options(['critical','high','medium','low'])}</select></label>
    <label>Trade<select name="trade">${options(['mechanical','electrical','structural','plumbing','general'])}</select></label></div>
    <label for="correction-reason">Reason for correction <span>Required · 1–${triageReviewLimits.reason} characters</span></label>
    <textarea id="correction-reason" name="reason" rows="3" maxlength="${triageReviewLimits.reason}" required></textarea>
    <p class="correction-error" role="alert"></p></div><footer class="dialog-foot"><button class="secondary" type="button" data-dismiss>Cancel</button>
    <button class="primary" type="submit">Save correction</button></footer></form>`;
  root.append(dialog);
  const form = dialog.querySelector('form')!;
  const severity = form.elements.namedItem('severity') as HTMLSelectElement;
  const trade = form.elements.namedItem('trade') as HTMLSelectElement;
  const reason = form.elements.namedItem('reason') as HTMLTextAreaElement;
  const save = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const error = form.querySelector('.correction-error')!;
  let base: Pick<DefectRecord,'id'|'revision'|'severity'|'trade'> | null = null;
  let lastAttempt: TriageCorrectionInput | null = null;
  let saving = false;

  function sync() {
    const changed = base && (severity.value !== base.severity || trade.value !== base.trade);
    const length = reason.value.trim().length;
    save.disabled = saving || !changed || !length || length > triageReviewLimits.reason;
    for (const control of form.querySelectorAll<HTMLInputElement>('select,textarea,[data-dismiss]')) control.disabled = saving;
  }
  function close() {
    dialog.close();
    base = null;
    lastAttempt = null;
    const target = root.querySelector<HTMLElement>('#selected-detail [data-correct]:enabled') ?? root.querySelector<HTMLElement>('#selected-detail');
    target?.focus({preventScroll:true});
  }
  form.addEventListener('input',sync);
  form.addEventListener('change',sync);
  form.addEventListener('click',event => { if (!saving && (event.target as Element).closest('[data-dismiss]')) close(); });
  dialog.addEventListener('cancel',event => { event.preventDefault(); if (!saving) close(); });
  form.addEventListener('submit',async event => {
    event.preventDefault();
    if (!base || !persist || save.disabled || saving) return;
    const note = reason.value.trim();
    if (!lastAttempt || lastAttempt.severity !== severity.value || lastAttempt.trade !== trade.value || lastAttempt.reason !== note) {
      lastAttempt = {correctionId:crypto.randomUUID(),expectedRevision:base.revision,
        severity:severity.value as DefectRecord['severity'],trade:trade.value as DefectRecord['trade'],reason:note};
    }
    saving = true;
    error.textContent = '';
    sync();
    try {
      if (await persist(base.id,lastAttempt)) close();
      else error.textContent = getNotice() || 'The correction could not be saved. Your entries are retained.';
    } catch (cause) {
      error.textContent = cause instanceof Error ? cause.message : 'The correction could not be saved. Your entries are retained.';
    } finally {
      saving = false;
      sync();
      if (dialog.open) reason.focus({preventScroll:true});
    }
  });
  function open(record: DefectRecord) {
    if (!persist || dialog.open) return;
    base = {id:record.id,revision:record.revision ?? 1,severity:record.severity,trade:record.trade};
    lastAttempt = null;
    severity.value = record.severity;
    trade.value = record.trade;
    reason.value = '';
    error.textContent = '';
    form.querySelector('[data-record-title]')!.textContent = record.title;
    form.querySelector('[data-revision]')!.textContent = 'FP-' + String(record.number).padStart(3,'0') + ' · revision ' + base.revision;
    sync();
    dialog.showModal();
    severity.focus({preventScroll:true});
  }
  return {open,destroy() { dialog.close(); dialog.remove(); }};
}
