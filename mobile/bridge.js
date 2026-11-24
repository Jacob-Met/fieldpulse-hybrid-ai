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
    async generate(prompt) {
      if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 24000) throw new Error('Invalid inference prompt.');
      const response = await invoke('generate', {prompt});
      if (typeof response?.text !== 'string' || !response.text.trim()) throw new Error('No on-device response.');
      return response.text;
    }
  });
})();
