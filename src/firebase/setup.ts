import { config } from '../config';

type CloudSettings = Pick<typeof config, 'apiKey' | 'projectId' | 'appId' | 'appCheckSiteKey' | 'authDomain' | 'storageBucket' | 'messagingSenderId'>;

export function cloudSetup(settings: CloudSettings = config) {
  const projectValues = [settings.apiKey, settings.projectId, settings.appId, settings.appCheckSiteKey, settings.authDomain, settings.storageBucket, settings.messagingSenderId];
  if (projectValues.every(value => !value.trim())) return { kind: 'demo', label: 'Local hybrid demo' } as const;
  if (!settings.apiKey.trim() || !settings.projectId.trim() || !settings.appId.trim()) {
    return { kind: 'incomplete', label: 'Firebase project setup incomplete. Set FIREBASE_API_KEY, FIREBASE_PROJECT_ID and FIREBASE_APP_ID.' } as const;
  }
  if (!settings.appCheckSiteKey.trim()) {
    return { kind: 'incomplete', label: 'App Check setup required. Set FIREBASE_APPCHECK_SITE_KEY before cloud escalation.' } as const;
  }
  return { kind: 'ready', label: 'Firebase configured' } as const;
}
