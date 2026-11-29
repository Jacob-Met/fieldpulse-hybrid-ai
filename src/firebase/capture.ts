import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode, InferenceSource, Schema } from 'firebase/ai';
import { textCapabilities, triageInstructions, triageSchema } from '../ai/device';
import { severities, trades } from '../ai/triage';
import { config } from '../config';
import { firebaseApp, getCloudClient } from './client';

export async function firebaseTriage(evidence: string, preferDevice: boolean, signal: AbortSignal) {
  // Offline capture must not initialize App Check, Auth or Firestore. Use an
  // unconnected app and a non-network URL so a missing Chrome adapter cannot
  // silently turn ONLY_ON_DEVICE into a cloud request.
  const app = preferDevice ? (await getCloudClient()).app : firebaseApp('fieldpulse-device');
  signal.throwIfAborted();
  if (preferDevice ? navigator.onLine === false : !window.LanguageModel) return;
  const promptOptions = { signal, responseConstraint: triageSchema };
  const model = getGenerativeModel(getAI(app, { backend: new GoogleAIBackend() }), {
    mode: preferDevice ? InferenceMode.PREFER_ON_DEVICE : InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: {
      createOptions: { ...textCapabilities, signal, initialPrompts: [{ role: 'system', content: [{ type: 'text', value: triageInstructions }] }] },
      promptOptions
    },
    inCloudParams: {
      model: config.model, systemInstruction: triageInstructions,
      generationConfig: {
        responseMimeType: 'application/json', temperature: 0.1, maxOutputTokens: 768,
        responseSchema: Schema.object({ properties: {
          title: Schema.string(), severity: Schema.enumString({ enum: severities }),
          trade: Schema.enumString({ enum: trades }), reasoning: Schema.string()
        } })
      }
    }
  }, preferDevice ? { timeout: 6_000 } : { baseUrl: 'about:blank' });
  const { response } = await model.generateContent(evidence);
  signal.throwIfAborted();
  if (response.inferenceSource === InferenceSource.ON_DEVICE) {
    return { text: response.text(), source: 'firebase-on-device', modelLabel: 'Firebase AI Logic · on-device' } as const;
  }
  if (preferDevice && response.inferenceSource === InferenceSource.IN_CLOUD) {
    return { text: response.text(), source: 'firebase-cloud', modelLabel: 'Firebase AI Logic · ' + config.model } as const;
  }
}
