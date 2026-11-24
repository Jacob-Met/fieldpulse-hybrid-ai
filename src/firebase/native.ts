import type { AppCheckToken, CustomProviderOptions } from 'firebase/app-check';
import { CloudWaitExpired, waitForCloud } from './coordination';

export interface NativeAttestation {
  platform?: string;
  appCheckToken?: () => Promise<AppCheckToken>;
}

interface HostRuntime {
  Capacitor?: { isNativePlatform?(): boolean; getPlatform?(): string };
  FieldPulseNative?: { appCheckToken?: () => Promise<AppCheckToken> };
}

export function nativeAttestation(host: HostRuntime | undefined = typeof window === 'undefined' ? undefined : window): NativeAttestation | null {
  const bridge = host?.FieldPulseNative;
  if (!(host?.Capacitor?.isNativePlatform?.() ?? Boolean(bridge))) return null;
  return { platform: host?.Capacitor?.getPlatform?.(), appCheckToken: bridge?.appCheckToken?.bind(bridge) };
}

export class NativeAppCheckError extends Error {}

function nativeAppId(token: AppCheckToken, configuredId: string, platform?: string): string {
  if (!token || typeof token.token !== 'string' || token.token.length > 16_384 ||
      !Number.isSafeInteger(token.expireTimeMillis) || token.expireTimeMillis <= Date.now()) {
    throw new NativeAppCheckError('Native App Check returned an expired or invalid token. Verify the native app registration.');
  }
  // Firebase verifies the signed token. Read its subject only to align the JS SDK's X-Firebase-Appid
  // header with the native registration and to reject accidental cross-project configuration.
  let subject: unknown;
  try {
    const parts = token.token.split('.');
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) throw new Error();
    const payload = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'));
    subject = JSON.parse(payload).sub;
  } catch {
    throw new NativeAppCheckError('Native App Check returned an unreadable token.');
  }
  const native = typeof subject === 'string' ? /^1:(\d+):(android|ios):[a-zA-Z0-9]+$/.exec(subject) : null;
  const configured = /^1:(\d+):(web|android|ios):[a-zA-Z0-9]+$/.exec(configuredId);
  if (!native || !configured || native[1] !== configured[1] || (platform && platform !== native[2]) ||
      (configured[2] !== 'web' && configuredId !== subject)) {
    throw new NativeAppCheckError('Native App Check and FIREBASE_APP_ID must identify matching registrations in the same Firebase project.');
  }
  return native[0];
}

export async function prepareNativeAppCheck(bridge: NativeAttestation, configuredId: string, timeoutMs = 12_000) {
  const transport = bridge.appCheckToken;
  if (!transport) throw new NativeAppCheckError('Install a native build with the FieldPulse App Check bridge.');
  const setup = bridge.platform === 'ios' ? 'Bundle GoogleService-Info.plist and register the iOS attestation provider.' :
    bridge.platform === 'android' ? 'Bundle google-services.json and register Play Integrity for this Android app.' :
      'Bundle the platform Firebase configuration and register its native App Check provider.';
  const fetchToken = async (appId: string) => {
    try {
      const token = await waitForCloud('Native App Check verification', transport(), timeoutMs);
      const registration = nativeAppId(token, appId, bridge.platform);
      return { token, registration };
    } catch (error) {
      if (error instanceof NativeAppCheckError || error instanceof CloudWaitExpired) throw error;
      throw new NativeAppCheckError('Native App Check could not attest this installation. ' + setup);
    }
  };
  const first = await fetchToken(configuredId);
  let initial: AppCheckToken | undefined = first.token;
  const options: CustomProviderOptions = { getToken: async () => {
    if (initial && initial.expireTimeMillis > Date.now()) {
      const token = initial;
      initial = undefined;
      return token;
    }
    initial = undefined;
    return (await fetchToken(first.registration)).token;
  } };
  return { appId: first.registration, options };
}
