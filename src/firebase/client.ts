import { getApps, initializeApp } from 'firebase/app';
import { config } from '../config';
import { nativeAttestation, prepareNativeAppCheck } from './native';
import { cloudSetup } from './setup';

export function firebaseApp(name: string, appId = config.appId) {
  return getApps().find(candidate => candidate.name === name) ?? initializeApp({
    apiKey: config.apiKey, projectId: config.projectId, appId,
    authDomain: config.authDomain, storageBucket: config.storageBucket, messagingSenderId: config.messagingSenderId
  }, name);
}

async function initialize() {
  const native = nativeAttestation();
  const setup = cloudSetup(config, native);
  if (setup.kind !== 'ready') throw new Error(setup.label);
  const attestation = native ? await prepareNativeAppCheck(native, config.appId) : null;
  // Preserve the app name across upgrades to retain the anonymous Auth session.
  const app = firebaseApp('fieldpulse', attestation?.appId);
  if (!attestation && config.appCheckDebugToken === 'true' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
    Reflect.set(globalThis, 'FIREBASE_APPCHECK_DEBUG_TOKEN', true);
  }
  const { initializeAppCheck, CustomProvider, ReCaptchaEnterpriseProvider, getToken } = await import('firebase/app-check');
  const provider = attestation ? new CustomProvider(attestation.options) : new ReCaptchaEnterpriseProvider(config.appCheckSiteKey);
  const appCheck = initializeAppCheck(app, { provider, isTokenAutoRefreshEnabled: false });
  return { app, native: Boolean(attestation), verifyApp: () => getToken(appCheck) };
}

let client: ReturnType<typeof initialize> | undefined;
export function getCloudClient() {
  return client ??= initialize().catch(error => { client = undefined; throw error; });
}
