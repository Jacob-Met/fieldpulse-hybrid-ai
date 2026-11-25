import { expect, test, vi } from 'bun:test';
import { createOriginStorageAccess } from './origin-storage';

test('passive storage reads retain independent capabilities and estimates without requesting persistence', async () => {
  const absent = createOriginStorageAccess(() => undefined);
  expect(await absent.readOriginStorage()).toEqual({ protection: 'unsupported', canRequest: false, usageBytes: null, quotaBytes: null });
  expect(await absent.requestOriginPersistence()).toBe('unsupported');

  let requests = 0;
  const partial = {
    estimate() { expect(this).toBe(partial); return Promise.resolve({ usage: 0, quota: Infinity }); },
    persist() { expect(this).toBe(partial); requests++; return Promise.resolve(false); }
  };
  const access = createOriginStorageAccess(() => partial);
  expect(await access.readOriginStorage()).toEqual({ protection: 'unsupported', canRequest: true, usageBytes: 0, quotaBytes: null });
  expect(requests).toBe(0);
  const prompted = access.requestOriginPersistence();
  expect(requests).toBe(1);
  expect(await prompted).toBe('not-granted');

  const readable = {
    persisted() { expect(this).toBe(readable); return Promise.resolve(false); },
    estimate: async () => ({ usage: -1, quota: 0 })
  };
  expect(await createOriginStorageAccess(() => readable).readOriginStorage()).toEqual({
    protection: 'best-effort', canRequest: false, usageBytes: null, quotaBytes: 0
  });
});

test('blocked storage and rejected probes return only confirmed data', async () => {
  const blocked = createOriginStorageAccess(() => { throw new Error('Access denied'); });
  expect(await blocked.readOriginStorage()).toEqual({ protection: 'unknown', canRequest: false, usageBytes: null, quotaBytes: null });
  expect(await blocked.requestOriginPersistence()).toBe('unconfirmed');
  const partial = createOriginStorageAccess(() => ({
    persisted() { throw new Error('Restricted'); },
    estimate: async () => ({ quota: 8192 }),
    persist: async () => { throw new Error('Restricted'); }
  }));
  expect(await partial.readOriginStorage()).toEqual({ protection: 'unknown', canRequest: true, usageBytes: null, quotaBytes: 8192 });
  expect(await partial.requestOriginPersistence()).toBe('unconfirmed');
  expect(await createOriginStorageAccess(() => ({
    persisted: async () => true,
    estimate: async () => { throw new Error('Estimate blocked'); }
  })).readOriginStorage()).toEqual({ protection: 'persistent', canRequest: false, usageBytes: null, quotaBytes: null });
});

test('passive probes time out independently and ignore late results', async () => {
  vi.useFakeTimers();
  try {
    let rejectEstimate!: (error: Error) => void;
    const slowEstimate = createOriginStorageAccess(() => ({
      persisted: async () => true,
      estimate: () => new Promise<StorageEstimate>((_, reject) => { rejectEstimate = reject; })
    }));
    const slowProtection = createOriginStorageAccess(() => ({
      persisted: () => new Promise<boolean>(() => {}),
      estimate: async () => ({ usage: 12 })
    }));
    const a = slowEstimate.readOriginStorage();
    const b = slowProtection.readOriginStorage();
    // Let all already-resolved probes settle before advancing the clock.
    await createOriginStorageAccess(() => ({})).readOriginStorage();
    vi.advanceTimersByTime(1499);
    expect(vi.getTimerCount()).toBe(2);
    vi.advanceTimersByTime(1);
    expect(await a).toEqual({ protection: 'persistent', canRequest: false, usageBytes: null, quotaBytes: null });
    expect(await b).toEqual({ protection: 'unknown', canRequest: false, usageBytes: 12, quotaBytes: null });
    rejectEstimate(new Error('Late response'));
    expect(vi.getTimerCount()).toBe(0);
  } finally { vi.useRealTimers(); }
});

test('an explicit request keeps its guard past the UI deadline until the browser settles', async () => {
  vi.useFakeTimers();
  try {
    let attempts = 0, granted = false;
    let resolve!: (value: boolean) => void;
    const access = createOriginStorageAccess(() => ({
      persisted: async () => granted,
      persist() {
        attempts++;
        return new Promise<boolean>(done => { resolve = value => { granted = value; done(value); }; });
      }
    }));
    const reading = access.readOriginStorage();
    const first = access.requestOriginPersistence();
    expect(attempts).toBe(1);
    expect((await reading).canRequest).toBe(false);
    expect(access.requestOriginPersistence()).toBe(first);
    vi.advanceTimersByTime(14_999);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(await first).toBe('unconfirmed');
    expect((await access.readOriginStorage()).canRequest).toBe(false);
    expect(access.requestOriginPersistence()).toBe(first);
    expect(attempts).toBe(1);
    resolve(true);
    expect(await access.readOriginStorage()).toMatchObject({ protection: 'persistent', canRequest: true });
    expect(attempts).toBe(1);
    const again = access.requestOriginPersistence();
    expect(attempts).toBe(2);
    resolve(true);
    expect(await again).toBe('granted');
  } finally { vi.useRealTimers(); }
});
