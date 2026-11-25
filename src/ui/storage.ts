import type { AppState, UIActions } from '../types';
import { icon } from './icons';

const protectionLabels = {
  persistent: 'Persistent',
  'best-effort': 'Best effort',
  unknown: 'Status unknown',
  unsupported: 'Persistence API unavailable',
};

function formatBytes(bytes: number | null | undefined) {
  if (bytes == null) return 'Unavailable';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let unit = 0;
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024;
    unit++;
  }
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(bytes) + ' ' + units[unit];
}

export function createStorageDialog(root: HTMLElement, actions: UIActions) {
  const trigger = root.querySelector<HTMLButtonElement>('#open-storage')!;
  trigger.hidden = !actions.onCheckStorage;
  const dialog = document.createElement('dialog');
  dialog.id = 'storage-dialog';
  dialog.setAttribute('aria-labelledby', 'storage-title');
  dialog.innerHTML = `<header class="dialog-head"><div><div class="panel-kicker"><i></i>Local storage</div><h2 id="storage-title">Storage protection</h2></div><button type="button" aria-label="Close storage" autofocus>${icon('cross')}</button></header>
    <div class="dialog-content"><dl class="storage-readings">
      <dt>Local register</dt><dd data-storage="register"></dd>
      <dt>Browser protection</dt><dd data-storage="protection"></dd>
      <dt>Estimated usage</dt><dd data-storage="usage"></dd>
      <dt>Estimated capacity</dt><dd data-storage="capacity"></dd>
    </dl><p>Estimates cover this site’s local data, including cached app files and inspection evidence.</p>
    <p>Persistent storage reduces automatic removal under storage pressure. Clearing site data still removes local inspections.</p>
    <p data-storage="feedback" role="status" aria-live="polite"></p></div>
    <footer class="dialog-foot"><button type="button" class="secondary" data-storage="check">Check status</button><button type="button" class="primary" data-storage="request">Request persistent storage</button></footer>`;
  root.appendChild(dialog);
  const target = (name: string) => dialog.querySelector<HTMLElement>('[data-storage="' + name + '"]')!;
  const register = target('register'), protection = target('protection'), usage = target('usage'), capacity = target('capacity');
  const feedback = target('feedback');
  const check = target('check') as HTMLButtonElement, request = target('request') as HTMLButtonElement;
  const close = dialog.querySelector<HTMLButtonElement>('header button')!;
  const events = new AbortController();
  const options = { signal: events.signal };
  trigger.addEventListener('click', () => dialog.showModal(), options);
  close.addEventListener('click', () => dialog.close(), options);
  dialog.addEventListener('close', () => trigger.focus({ preventScroll: true }), options);
  check.addEventListener('click', () => actions.onCheckStorage?.(), options);
  request.addEventListener('click', () => actions.onProtectStorage?.(), options);

  function render(state: AppState) {
    const status = state.storageProtection;
    register.textContent = state.storageReady ? 'Ready' : 'Not ready';
    protection.textContent = status ? protectionLabels[status.protection] : state.storageChecking ? 'Checking…' : 'Status unknown';
    usage.textContent = formatBytes(status?.usageBytes);
    capacity.textContent = formatBytes(status?.quotaBytes);
    const pending = state.persistenceRequest === 'pending';
    const canRequest = status?.canRequest && actions.onProtectStorage && status.protection !== 'persistent';
    const keepFocus = dialog.open && (document.activeElement === request || document.activeElement === check);
    check.disabled = Boolean(state.storageChecking);
    request.hidden = !canRequest && !pending;
    request.disabled = pending;
    if (keepFocus && (document.activeElement === document.body || document.activeElement === request && (request.disabled || request.hidden))) {
      close.focus({ preventScroll: true });
    }
    const result = state.persistenceRequest;
    const message = pending ? 'Waiting for the browser’s decision…'
      : state.storageChecking ? 'Checking browser storage…'
      : status?.protection === 'persistent' ? ''
      : result === 'not-granted' ? 'The browser did not grant the request.'
      : result === 'unconfirmed' ? 'The browser’s decision is unconfirmed. Check status again.'
      : result === 'unsupported' ? 'This browser cannot request persistent storage.'
      : '';
    if (message !== feedback.textContent) feedback.textContent = message;
  }
  return { render, destroy() { dialog.close(); events.abort(); dialog.remove(); } };
}
