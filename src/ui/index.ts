import { matchesRegisterQuery, type ZoomStatus } from '../field';
import type { AppState, ExportFormat, SiteId, UIActions } from '../types';
import { icon } from './icons';
import { createStorageDialog } from './storage';
import { createCorrectionEditor } from './corrections';
import { createPhotoGallery } from './photos';
import { layout } from './layout';
import { esc, pad, registerRow, detail, reportBody, selectionChooser } from './records';
import './styles.css';

const siteNames: Record<SiteId, string> = { mechanical: 'Mechanical room', solar: 'Rooftop solar array', parking: 'Parking deck' };
export function createUI(root: HTMLElement, actions: UIActions) {
  root.innerHTML = layout;
  const el = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  el<HTMLDetailsElement>('.map-layers').hidden = !actions.onLayer;

  const zoomReading = el<HTMLOutputElement>('#zoom-reading');
  const zoomAnnouncement = el('#zoom-announcement');
  const zoomOut = el<HTMLButtonElement>('[data-zoom="out"]');
  const zoomIn = el<HTMLButtonElement>('[data-zoom="in"]');
  function setZoomStatus(view: ZoomStatus, announce: boolean) {
    const reading = 'Zoom ' + view.percent + '%';
    if (zoomReading.value !== reading) zoomReading.value = reading;
    zoomOut.setAttribute('aria-disabled', String(view.atMin));
    zoomIn.setAttribute('aria-disabled', String(view.atMax));
    if (announce) zoomAnnouncement.textContent = 'Drawing zoom ' + view.percent + '%.';
  }
  const measure = el<HTMLButtonElement>('#measure-plan');
  measure.hidden = !actions.onToggleMeasuring;
  const formatButtons = root.querySelectorAll<HTMLButtonElement>('.export-controls button[data-export]');
  const bundle = el<HTMLButtonElement>('[data-testid="evidence-bundle"]');
  bundle.hidden = !actions.onEvidenceBundle;
  const cancelBundle = el<HTMLButtonElement>('[data-testid="cancel-evidence-export"]');
  const bundleStatus = el('[data-testid="evidence-progress"]');
  let bundleRun: symbol | null = null;
  let focusCancel = false;
  let restoreBundleFocus = false;
  let focusRestoreQueued = false;
  function syncBundleControls() {
    const preparing = Boolean(state?.evidenceExporting);
    const showCancel = preparing && Boolean(actions.onCancelEvidenceBundle);
    if (!showCancel && document.activeElement === cancelBundle) restoreBundleFocus = true;
    bundle.disabled = Boolean(bundleRun || preparing || !state?.storageReady || state.busy);
    cancelBundle.hidden = !showCancel;
    const feedback = preparing ? 'Preparing evidence ZIP…' : '';
    if (bundleStatus.textContent !== feedback) bundleStatus.textContent = feedback;
    if (showCancel && focusCancel) {
      focusCancel = false;
      if (document.activeElement === bundle || document.activeElement === document.body) {
        cancelBundle.focus({preventScroll:true});
      }
    }
    if (restoreBundleFocus && !bundle.disabled && !focusRestoreQueued) {
      focusRestoreQueued = true;
      queueMicrotask(() => {
        focusRestoreQueued = false;
        if (!restoreBundleFocus) return;
        const canRestore = document.activeElement === cancelBundle || document.activeElement === document.body;
        if (canRestore && bundle.disabled) return; // Reconnect can start during the same render cycle.
        restoreBundleFocus = false;
        if (canRestore && bundle.isConnected) bundle.focus({preventScroll:true});
      });
    }
  }
  const blueprint = el('#blueprint');
  // The drawing interprets touch through pointer events. A compatibility click after
  // revealing the chooser can otherwise activate a control that scrolled beneath the tap.
  const drawingTouchStart = (event: TouchEvent) => event.preventDefault();
  blueprint.addEventListener('touchstart', drawingTouchStart, { passive: false });
  const dialog = el<HTMLDialogElement>('#capture-dialog');
  const form = el<HTMLFormElement>('#capture-form');
  const note = el<HTMLTextAreaElement>('#capture-note');
  const reading = el<HTMLInputElement>('#reading');
  const photos = el<HTMLInputElement>('#photos');
  const newDefect = el<HTMLButtonElement>('[data-testid="new-defect"]');
  const save = el<HTMLButtonElement>('[data-testid="save-defect"]');
  const escalate = el<HTMLButtonElement>('[data-testid="escalate"]');
  const query = el<HTMLInputElement>('#register-query');
  const clearQuery = el<HTMLButtonElement>('#clear-query');
  el('.register-search').hidden = !actions.onRegisterQuery;
  let composingQuery = false;
  function publishQuery() {
    if (!composingQuery && query.value !== (state?.registerQuery ?? '')) actions.onRegisterQuery?.(query.value);
  }
  const queryEvents = new AbortController();
  const queryListener = {signal:queryEvents.signal};
  query.addEventListener('compositionstart', () => { composingQuery = true; }, queryListener);
  query.addEventListener('compositionend', () => { composingQuery = false; publishQuery(); }, queryListener);
  query.addEventListener('input', publishQuery, queryListener);
  const severity = el<HTMLSelectElement>('#severity');
  const trade = el<HTMLSelectElement>('#trade');
  const mobileSite = el<HTMLSelectElement>('#mobile-site');
  let state: AppState | undefined;
  const storageDialog = createStorageDialog(root, actions);
  const gallery = createPhotoGallery(root, actions, () => state?.notice ?? '');
  const editor = createCorrectionEditor(root, actions.onCorrectTriage, () => state?.notice ?? '');
  let siteId: SiteId | undefined;
  let coverageReportId: string | undefined;
  let coverageExpanded = false;
  let submitPending = false;
  let section = 'workspace';
  let previousFocus: HTMLElement | null = null;
  const content = new Map<string, string>();
  const html = (selector: string, markup: string) => {
    if (content.get(selector) === markup) return;
    content.set(selector, markup);
    const node = el(selector);
    const focused = node.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    const key = focused?.dataset.defectId || focused?.dataset.site;
    node.innerHTML = markup;
    if (key) Array.from(node.querySelectorAll<HTMLElement>('[data-site],[data-defect-id]')).find(item => item.dataset.defectId === key || item.dataset.site === key)?.focus({ preventScroll: true });
  };
  const txt = (selector: string, value: string) => { const node = el(selector); if (node.textContent !== value) node.textContent = value; };
  const navState = () => root.querySelectorAll<HTMLElement>('[data-section]').forEach(link => link.setAttribute('aria-current', link.dataset.section === section ? 'page' : 'false'));
  const goSection = (id: string) => {
    section = id === 'drawing' ? 'workspace' : id; navState(); el('#' + id).focus({ preventScroll: true });
    el('#' + id).scrollIntoView({ block: 'start' });
  };
  const revealDrawing = () => goSection('drawing');
  const revealSelection = () => {
    const chooser = root.querySelector<HTMLElement>('#pin-chooser');
    if (chooser) {
      chooser.focus({ preventScroll: true });
      chooser.scrollIntoView({ block: 'start' });
    }
  };
  const click = (event: MouseEvent) => {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (!button || button.disabled) return;
    if (button === clearQuery) {
      composingQuery = false;
      query.value = '';
      publishQuery();
      query.focus({preventScroll:true});
      return;
    }
    const d = button.dataset;
    if (d.section) goSection(d.section);
    if (d.site) { actions.onSite(d.site as SiteId); goSection('workspace'); }
    if (d.testid === 'dead-zone') actions.onToggleDeadZone();
    if (d.testid === 'new-defect') actions.onNewCapture();
    if (d.testid === 'escalate') void actions.onEscalate();
    if (button === measure) {
      actions.onToggleMeasuring?.();
      if (state?.planMeasurement) blueprint.querySelector<SVGSVGElement>('svg')?.focus({ preventScroll: true });
    }
    if (d.zoom && button.getAttribute('aria-disabled') !== 'true') actions.onZoom(d.zoom as 'in' | 'out' | 'fit');
    const recordId = d.defectId ?? d.sourceId;
    if (recordId) {
      actions.onSelect(recordId);
      const panel = el('#selected-detail');
      if (d.sourceId) panel.focus({ preventScroll: true });
      panel.scrollIntoView({ block: 'nearest' });
    }
    if (button === bundle && actions.onEvidenceBundle && !bundleRun) {
      const run = Symbol();
      bundleRun = run;
      focusCancel = document.activeElement === bundle;
      bundle.disabled = true;
      void actions.onEvidenceBundle().catch(() => {
        if (bundleRun === run) txt('#notice', 'Evidence export failed. Your field records remain on this device.');
      }).finally(() => {
        if (bundleRun !== run) return;
        bundleRun = null;
        focusCancel = false;
        syncBundleControls();
      });
    }
    if (button === cancelBundle && state?.evidenceExporting && actions.onCancelEvidenceBundle) {
      bundleRun = null;
      focusCancel = false;
      actions.onCancelEvidenceBundle();
    }
    if (d.correct && !state?.busy) {
      const record = state?.records.find(item => item.id === d.correct);
      if (record) editor.open(record);
    }
    if (d.locate) actions.onLocateOnDrawing?.(d.locate);
    if (d.review) void actions.onMarkReviewed(d.review);
    if (d.export && button.getAttribute('aria-disabled') !== 'true') actions.onExport(d.export as ExportFormat);
    if (d.close !== undefined) actions.onCloseCapture();
  };
  const change = (event: Event) => {
    if (event.target instanceof HTMLInputElement && event.target.dataset.layer) actions.onLayer?.(event.target.dataset.layer as 'equipment' | 'services' | 'grid', event.target.checked);
    if (event.target === severity) actions.onFilter(severity.value as AppState['filter']);
    if (event.target === trade) actions.onTradeFilter(trade.value as AppState['tradeFilter']);
    if (event.target === mobileSite) actions.onSite(mobileSite.value as SiteId);
  };
  const input = () => note.setCustomValidity('');
  const submit = async (event: SubmitEvent) => {
    event.preventDefault();
    if (submitPending || !state || state.busy) return;
    if (!note.value.trim()) { note.setCustomValidity('Enter a field observation.'); note.reportValidity(); return; }
    submitPending = true;
    save.disabled = true;
    try {
      await actions.onCapture({ note: note.value.trim(), measurement: reading.value.trim(), photos: Array.from(photos.files ?? []) });
      if (!state.captureOpen) form.reset();
    } finally { submitPending = false; save.disabled = state.busy || !state.storageReady; }
  };
  const cancel = (event: Event) => { event.preventDefault(); if (!state?.busy) actions.onCloseCapture(); };
  root.addEventListener('click', click);
  root.addEventListener('change', change);
  note.addEventListener('input', input);
  dialog.addEventListener('cancel', cancel);
  form.addEventListener('submit', submit);
  function render(next: AppState) {
    state = next;
    storageDialog.render(next);
    const plan = next.sites.find(site => site.id === next.siteId);
    if (!plan) return;
    if (siteId && siteId !== plan.id) {
      form.reset();
      composingQuery = false;
      zoomAnnouncement.textContent = '';
    }
    siteId = plan.id;
    const all = next.records.filter(item => item.siteId === plan.id);
    const text = next.registerQuery ?? '';
    if (!composingQuery && query.value !== text) query.value = text;
    clearQuery.disabled = !query.value;
    const filtered = all.filter(item => (next.filter === 'all' || item.severity === next.filter) &&
      (next.tradeFilter === 'all' || item.trade === next.tradeFilter) && matchesRegisterQuery(item, text));
    const selected = all.find(item => item.id === next.selectedId);
    const offline = next.deadZone || !next.online;
    el('[data-testid="dead-zone"]').setAttribute('aria-pressed', String(next.deadZone));
    el<HTMLButtonElement>('[data-testid="dead-zone"]').disabled = next.busy;
    txt('#connection', next.deadZone ? 'Dead zone active' : next.online ? 'Network online' : 'Network offline');
    el('#connection').classList.toggle('offline', offline);
    txt('#route-label', next.routeLabel || (next.cloudReady ? 'Firebase configured' : 'Local hybrid demo'));
    txt('#mobile-route', next.cloudReady ? 'Firebase configured' : 'Local hybrid demo');
    txt('#store-label', next.storageReady ? 'Local storage ready' : 'Local storage unavailable');
    html('#site-list', next.sites.map(site => `<button class="site-link" data-site="${site.id}" aria-pressed="${site.id === next.siteId}">${icon(site.id)}<span>${esc(siteNames[site.id])}<small>${esc(site.drawingNumber)}</small></span></button>`).join(''));
    html('#mobile-site', next.sites.map(site => `<option value="${site.id}">${esc(siteNames[site.id])} · ${esc(site.drawingNumber)}</option>`).join(''));
    mobileSite.value = plan.id;
    navState();
    txt('#metric-total', pad(all.length)); txt('#metric-critical', pad(all.filter(item => item.severity === 'critical').length));
    txt('#metric-pending', pad(all.filter(item => item.syncState !== 'SYNCED_FIRESTORE').length)); txt('#metric-review', pad(all.filter(item => item.reviewed).length));
    txt('#sheet-name', plan.name); txt('#sheet-num', plan.drawingNumber); txt('#sheet-subtitle', plan.subtitle); txt('#sheet-scale', `Sheet scale ${plan.scaleLabel} · Rev ${plan.revision}`);
    const ruler = next.planMeasurement;
    measure.disabled = next.busy || next.captureOpen || !next.storageReady;
    measure.setAttribute('aria-pressed', String(Boolean(ruler)));
    el('#drawing-hint').hidden = Boolean(ruler);
    el('#measure-status').hidden = !ruler;
    if (ruler) {
      const result = ruler.end && ruler.meters !== null && Number.isFinite(ruler.meters) ? ruler.meters.toFixed(2) + ' m' : '';
      txt('#measure-value', result ? 'Plan estimate · ' + result : 'Plan estimate');
      const instruction = !ruler.start ? 'Choose a start point.' : !ruler.end ? 'Choose an end point.' : result ? 'Choose a new start point.' : 'Scale unavailable.';
      txt('#measure-guidance', 'Sample drawing · ' + instruction);
      blueprint.setAttribute('aria-describedby', 'measure-status');
    } else blueprint.removeAttribute('aria-describedby');
    txt('#record-count', pad(filtered.length)); severity.value = next.filter; trade.value = next.tradeFilter;
    html('#records', filtered.length ? filtered.map(item => registerRow(item, next.selectedId)).join('') : `<div class="empty"><b>No matching defects</b><p>${text ? 'Try another search or change the filters.' : 'Log an observation or change the filters.'}</p></div>`);
    txt('#list-foot', `${filtered.length} of ${all.length} defects on this drawing`);
    const nearby = filtered.filter(record => next.selectionIds.includes(record.id)).sort((a,b) => a.number-b.number || a.id.localeCompare(b.id));
    const chooser = nearby.length > 1 ? selectionChooser(nearby) : '';
    const returnToDrawing = `<button type="button" class="secondary return-drawing" data-section="drawing">${icon('plan')}Return to drawing</button>`;
    const locate = selected && actions.onLocateOnDrawing
      ? '<button type="button" class="secondary return-drawing" data-locate="'+esc(selected.id)+'"'+
        (next.busy || !next.storageReady || next.captureOpen ? ' disabled' : '')+'>'+icon('pin')+'Locate on drawing</button>'
      : returnToDrawing;
    const empty = '<div class="panel-kicker"><i></i> Record detail</div><h2>Selected defect</h2><p>Select a numbered pin or register entry to inspect the observation and its triage.</p>';
    html('#selected-detail', selected ? detail(selected, Boolean(actions.onCorrectTriage)) + locate : (chooser || empty) + returnToDrawing);
    gallery.render(root.querySelector('[data-evidence]'), selected);
    const oldComparison = root.querySelector<HTMLDetailsElement>('.coverage-comparison');
    if (coverageReportId !== next.report?.id) coverageExpanded = false;
    else if (oldComparison) coverageExpanded = oldComparison.open;
    coverageReportId = next.report?.id;
    html('#report-body', reportBody(next.report, all));
    const comparison = root.querySelector<HTMLDetailsElement>('.coverage-comparison');
    if (comparison && coverageExpanded) comparison.open = true;
    html('#activity', next.activity.slice(0, 4).map(item => `<li><time>${esc(new Date(item.at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}))}</time><span>${esc(item.text)}</span></li>`).join('') || '<li>No activity yet.</li>');
    txt('#notice', next.notice); txt('#capture-notice', next.notice);
    txt('#capture-site', `${plan.shortName} · ${plan.drawingNumber}`); txt('#capture-position', next.position ? `X ${next.position.x.toFixed(3)} / Y ${next.position.y.toFixed(3)}` : 'Place a pin on the drawing');
    newDefect.disabled = !next.storageReady || next.busy; save.disabled = submitPending || next.busy || !next.storageReady;
    for (const button of formatButtons) button.setAttribute('aria-disabled', String(!next.storageReady || next.busy));
    syncBundleControls();
    escalate.disabled = offline || next.busy || !all.length;
    escalate.title = offline ? 'Reconnect to escalate' : 'Escalate drawing defects';
    root.querySelectorAll<HTMLButtonElement>('[data-close]').forEach(button => { button.disabled = next.busy; });
    if (next.captureOpen && !dialog.open) { previousFocus = document.activeElement as HTMLElement; dialog.showModal(); note.focus({ preventScroll: true }); }
    if (!next.captureOpen && dialog.open) { dialog.close(); (previousFocus?.isConnected ? previousFocus : newDefect)?.focus({ preventScroll: true }); }
  }
  return { blueprint, render, revealSelection, revealDrawing, setZoomStatus, destroy() { queryEvents.abort(); blueprint.removeEventListener('touchstart', drawingTouchStart); storageDialog.destroy(); editor.destroy(); gallery.destroy(); root.removeEventListener('click', click); root.removeEventListener('change', change); note.removeEventListener('input', input); form.removeEventListener('submit', submit); dialog.removeEventListener('cancel', cancel); dialog.close(); root.replaceChildren(); } };
}
