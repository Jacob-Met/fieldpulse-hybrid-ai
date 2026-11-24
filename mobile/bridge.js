/* Capacitor injects nativePromise before this bundled application script. */
(() => {
  const cap = window.Capacitor;
  if (!cap?.isNativePlatform?.() || typeof cap.nativePromise !== 'function') return;
  const invoke = (method, args = {}) => cap.nativePromise('FieldPulseInference', method, args);
  window.FieldPulseNative = Object.freeze({
    async availability() {
      try { return (await invoke('availability')).status === 'available' ? 'available' : 'unavailable'; }
      catch { return 'unavailable'; }
    },
    async appCheckToken() {
      const result = await invoke('appCheckToken');
      if (typeof result?.token !== 'string' || !result.token.trim() ||
          !Number.isSafeInteger(result.expireTimeMillis) || result.expireTimeMillis <= Date.now()) {
        throw new Error('Native App Check returned an invalid or expired token.');
      }
      return { token: result.token, expireTimeMillis: result.expireTimeMillis };
    },
    async generate(prompt) {
      if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 24000) throw new Error('Invalid inference prompt.');
      const response = await invoke('generate', {prompt});
      if (typeof response?.text !== 'string' || !response.text.trim()) throw new Error('No on-device response.');
      return response.text;
    }
  });
})();
