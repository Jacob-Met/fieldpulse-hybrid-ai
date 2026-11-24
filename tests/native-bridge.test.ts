import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../mobile/bridge.js', import.meta.url), 'utf8');
type Bridge = { appCheckToken(): Promise<{token: string; expireTimeMillis: number}>; availability(): Promise<string>; generate(prompt: string): Promise<string> };
function run(capacitor?: unknown) {
  const window: { Capacitor?: unknown; FieldPulseNative?: Bridge } = { Capacitor: capacitor };
  runInNewContext(script, { window });
  return window.FieldPulseNative;
}

describe('Capacitor JavaScript adapter with a stub native transport', () => {
  test('leaves browser-only hosts available to the web model router', () => {
    expect(run()).toBeUndefined();
    expect(run({ isNativePlatform: () => false })).toBeUndefined();
  });
  test('passes the prompt to the registered local plugin', async () => {
    const calls: unknown[] = [];
    const bridge = run({ isNativePlatform: () => true, nativePromise: async (plugin: string, method: string, args: unknown) => {
      calls.push([plugin, method, args]);
      return method === 'availability' ? {status:'available'} : {text:'test response'};
    } })!;
    expect(await bridge.availability()).toBe('available');
    expect(await bridge.generate('fixture')).toBe('test response');
    expect(calls).toEqual([['FieldPulseInference','availability',{}], ['FieldPulseInference','generate',{prompt:'fixture'}]]);
  });
  test('passes native App Check token and millisecond expiry through to the custom provider', async () => {
    const expires = Date.now() + 300000;
    const bridge = run({ isNativePlatform: () => true, nativePromise: async (plugin: string, method: string) => {
      expect([plugin,method]).toEqual(['FieldPulseInference','appCheckToken']);
      return {token:'stub-device-token', expireTimeMillis:expires};
    } })!;
    expect(await bridge.appCheckToken()).toEqual({token:'stub-device-token',expireTimeMillis:expires});
  });
  test('rejects expiry, empty tokens and unavailable attestation', async () => {
    for (const result of [{token:'expired',expireTimeMillis:Date.now()-1},{token:' ',expireTimeMillis:Date.now()+30000},{}]) {
      const bridge = run({isNativePlatform:()=>true,nativePromise:async()=>result})!;
      await expect(bridge.appCheckToken()).rejects.toThrow('invalid or expired token');
    }
    const missing = run({isNativePlatform:()=>true,nativePromise:async()=>{throw new Error('Native App Check unavailable.');}})!;
    await expect(missing.appCheckToken()).rejects.toThrow('Native App Check unavailable.');
  });
  test('reports a missing model and rejects a malformed response', async () => {
    const bridge = run({ isNativePlatform: () => true, nativePromise: async () => ({}) })!;
    expect(await bridge.availability()).toBe('unavailable');
    await expect(bridge.generate('fixture')).rejects.toThrow();
    await expect(bridge.generate('')).rejects.toThrow();
  });
});
