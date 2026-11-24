import { config } from '../config';
import { nativeAttestation } from './native';

type CloudSettings = Pick<typeof config, 'apiKey' | 'projectId' | 'appId' | 'appCheckSiteKey' | 'authDomain' | 'storageBucket' | 'messagingSenderId'>;

export function cloudSetup(settings: CloudSettings = config, native = nativeAttestation()) {
  const projectValues = [settings.apiKey, settings.projectId, settings.appId, settings.appCheckSiteKey, settings.authDomain, settings.storageBucket, settings.messagingSenderId];
  if (projectValues.every(value => !value.trim())) return { kind: 'demo', label: 'Local hybrid demo' } as const;
  if (!settings.apiKey.trim() || !settings.projectId.trim() || !settings.appId.trim()) {
    return { kind: 'incomplete', label: 'Firebase project setup incomplete. Set FIREBASE_API_KEY, FIREBASE_PROJECT_ID and FIREBASE_APP_ID.' } as const;
  }
  if (native) {
    if (!native.appCheckToken) return { kind: 'incomplete', label: 'Native App Check bridge required. Install the current native build before cloud escalation.' } as const;
    return { kind: 'ready', label: 'Firebase configured · native App Check' } as const;
  }
  if (!settings.appCheckSiteKey.trim()) {
    return { kind: 'incomplete', label: 'App Check setup required. Set FIREBASE_APPCHECK_SITE_KEY before cloud escalation.' } as const;
  }
  return { kind: 'ready', label: 'Firebase configured' } as const;
}
