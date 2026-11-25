type OriginStorageProvider = Partial<Pick<StorageManager, 'persisted' | 'estimate' | 'persist'>>;

export interface OriginStorageStatus {
  protection: 'persistent' | 'best-effort' | 'unknown' | 'unsupported';
  canRequest: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
}

export type PersistenceRequestResult = 'granted' | 'not-granted' | 'unsupported' | 'unconfirmed';

async function withDeadline<T>(pending: Promise<T>, milliseconds: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<T>(resolve => { timer = setTimeout(() => resolve(fallback), milliseconds); });
  try {
    return await Promise.race([pending, deadline]);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

function bytes(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

async function readProtection(storage: OriginStorageProvider | undefined): Promise<OriginStorageStatus['protection']> {
  if (typeof storage?.persisted !== 'function') return 'unsupported';
  const result = await storage.persisted();
  return result === true ? 'persistent' : result === false ? 'best-effort' : 'unknown';
}

async function readEstimate(storage: OriginStorageProvider | undefined) {
  const estimate = await storage?.estimate?.();
  return { usageBytes: bytes(estimate?.usage), quotaBytes: bytes(estimate?.quota) };
}

export function createOriginStorageAccess(getStorage: () => OriginStorageProvider | undefined) {
  let pendingRequest: Promise<PersistenceRequestResult> | undefined;

  async function readOriginStorage(): Promise<OriginStorageStatus> {
    const noEstimate = { usageBytes: null, quotaBytes: null };
    let storage: OriginStorageProvider | undefined;
    try {
      storage = getStorage();
    } catch {
      return { protection: 'unknown', canRequest: false, ...noEstimate };
    }
    const [protection, estimate] = await Promise.all([
      withDeadline(readProtection(storage), 1500, 'unknown'),
      withDeadline(readEstimate(storage), 1500, noEstimate)
    ]);
    let canRequest = false;
    try { canRequest = !pendingRequest && typeof storage?.persist === 'function'; } catch { /* Access to the method can be restricted. */ }
    return { protection, canRequest, ...estimate };
  }

  function requestOriginPersistence(): Promise<PersistenceRequestResult> {
    if (pendingRequest) return pendingRequest;
    try {
      const storage = getStorage();
      if (typeof storage?.persist !== 'function') return Promise.resolve('unsupported');
      // Invoke in the activation handler itself. A UI timeout cannot cancel the browser's request.
      const requested = storage.persist();
      const result = Promise.resolve(requested).then((granted): PersistenceRequestResult =>
        granted === true ? 'granted' : granted === false ? 'not-granted' : 'unconfirmed'
      ).finally(() => { pendingRequest = undefined; });
      pendingRequest = withDeadline(result, 15_000, 'unconfirmed');
      return pendingRequest;
    } catch {
      return Promise.resolve('unconfirmed');
    }
  }

  return { readOriginStorage, requestOriginPersistence };
}

export const { readOriginStorage, requestOriginPersistence } = createOriginStorageAccess(() => globalThis.navigator?.storage);
