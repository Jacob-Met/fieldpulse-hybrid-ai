import { expect, test } from 'bun:test';
import { cloudSetup } from './setup';
import { nativeAttestation, NativeAppCheckError, prepareNativeAppCheck } from './native';
import { CloudWaitExpired } from './coordination';

const webId = '1:123456:web:abcdef';
const androidId = '1:123456:android:aabbcc';
const iosId = '1:123456:ios:aaccdd';
const empty = { apiKey: '', projectId: '', appId: '', appCheckSiteKey: '', authDomain: '', storageBucket: '', messagingSenderId: '' };
const settings = { ...empty, apiKey: 'fixture', projectId: 'fieldpulse-test', appId: webId };

// Transport doubles only. These payloads carry no signatures accepted by Firebase.
function fixtureToken(sub: string) {
  const token = 'test.' + btoa(JSON.stringify({ sub })).replaceAll('=', '') + '.test';
  return { token, expireTimeMillis: Date.now() + 60_000 };
}

test('native runtime detection keeps no-config demo and browser reCAPTCHA distinct', () => {
  const android = { isNativePlatform: () => true, getPlatform: () => 'android' };
  const ordinaryBrowser = nativeAttestation({});
  const missingBridge = nativeAttestation({ Capacitor: android });
  let attestations = 0;
  const attested = nativeAttestation({ Capacitor: android, FieldPulseNative: {
    appCheckToken: async () => { attestations++; return fixtureToken(androidId); }
  } });
  expect(ordinaryBrowser).toBeNull();
  expect(cloudSetup(empty, attested).kind).toBe('demo');
  expect(cloudSetup(settings, ordinaryBrowser).label).toContain('FIREBASE_APPCHECK_SITE_KEY');
  expect(cloudSetup({ ...settings, appCheckSiteKey: 'site' }, ordinaryBrowser).kind).toBe('ready');
  expect(cloudSetup({ ...settings, appCheckSiteKey: 'site' }, missingBridge).kind).toBe('incomplete');
  expect(cloudSetup(settings, attested).kind).toBe('ready');
  expect(attestations).toBe(0);
});

test('native provider binds app identity and obtains fresh tokens from the bridge', async () => {
  let calls = 0;
  const tokens = [fixtureToken(androidId), fixtureToken(androidId)];
  const provider = await prepareNativeAppCheck({ platform: 'android', appCheckToken: async () => tokens[calls++]! }, webId);
  expect(provider.appId).toBe(androidId);
  expect(await provider.options.getToken()).toBe(tokens[0]!);
  expect(calls).toBe(1);
  expect(await provider.options.getToken()).toBe(tokens[1]!);
  expect(calls).toBe(2);
});

test('native attestation fails closed on missing config, expiry, project or platform mismatch', async () => {
  await expect(prepareNativeAppCheck({ platform: 'ios', appCheckToken: async () => { throw new Error('Missing config'); } }, webId))
    .rejects.toThrow('GoogleService-Info.plist');
  await expect(prepareNativeAppCheck({ platform: 'android', appCheckToken: async () => { throw new Error('Missing config'); } }, webId))
    .rejects.toThrow('google-services.json');
  for (const token of [{ ...fixtureToken(iosId), expireTimeMillis: Date.now() - 1 }, fixtureToken(androidId),
    fixtureToken('1:222:ios:aa'), { token: 'not a JWT', expireTimeMillis: Date.now() + 60_000 }]) {
    await expect(prepareNativeAppCheck({ platform: 'ios', appCheckToken: async () => token }, webId))
      .rejects.toBeInstanceOf(NativeAppCheckError);
  }
  const valid = await prepareNativeAppCheck({ platform: 'ios', appCheckToken: async () => fixtureToken(iosId) }, iosId);
  expect(valid.appId).toBe(iosId);
});

test('a hanging native provider returns a bounded retryable result', async () => {
  await expect(prepareNativeAppCheck({ platform: 'ios', appCheckToken: () => new Promise(() => {}) }, webId, 10))
    .rejects.toBeInstanceOf(CloudWaitExpired);
});
