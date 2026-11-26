const environment = import.meta.env;
export const config = Object.freeze({
  apiKey: environment.FIREBASE_API_KEY ?? '',
  authDomain: environment.FIREBASE_AUTH_DOMAIN ?? '',
  projectId: environment.FIREBASE_PROJECT_ID ?? '',
  storageBucket: environment.FIREBASE_STORAGE_BUCKET ?? '',
  messagingSenderId: environment.FIREBASE_MESSAGING_SENDER_ID ?? '',
  appId: environment.FIREBASE_APP_ID ?? '',
  appCheckSiteKey: environment.FIREBASE_APPCHECK_SITE_KEY ?? '',
  appCheckDebugToken: environment.FIREBASE_APPCHECK_DEBUG_TOKEN ?? '',
  model: environment.FIREBASE_AI_MODEL || 'gemini-3.5-flash-lite'
});
export const hasFirebaseConfig = Boolean(config.apiKey && config.projectId && config.appId);
