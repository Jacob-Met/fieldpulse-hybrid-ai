# FieldPulse

**An offline-first inspection console for documenting defects on building plans.** Pin an observation, preserve the original evidence, and turn a drawing’s observations into a source-linked engineering review when connectivity returns.

[Open the live app](https://hamon-fieldpulse.web.app) · [Architecture](ARCHITECTURE.md) · [Apache-2.0 license](LICENSE)

![FieldPulse inspection workspace with plan pins and register](media/desktop-mechanical.png)

## Five-minute walkthrough

1. **Start on the mechanical room drawing.** No sign-in form is required. Leave **Dead zone** on. The **Hybrid AI Route** bar shows that capture stays on-device.
2. **Capture a defect.** Tap a clear point on the drawing or choose **Log defect**. Use a sample note such as “Water observed below chilled-water valve V-03” and attach a non-sensitive sample photo. Save, then check the route bar for the actual triage source and elapsed time. After the first online visit, you can disconnect, reload, and reopen the saved record and photo.
3. **Mark evidence and measure.** Open the photo, choose a point, and save a numbered callout. Close the photo, choose **Measure plan**, and place two endpoints to see the plan estimate. The ruler uses the training drawing’s calibration; it does not establish actual site clearance.
4. **Escalate.** Reconnect, switch **Dead zone** off, and choose **Escalate to Cloud AI** at the top of the workspace. When it finishes, choose **View report**. Review the model source, cited `FP-` observations, prioritized actions, and indicative cost ranges. A later network reconnect can also process queued observations while Dead zone is off.
5. **Take the record with you.** Choose **Evidence ZIP** in the report section. It contains the ledger, annotated drawing, print report, photo review sheet, original photos, and SHA-256 manifest. Export works offline.

The three drawings and preloaded observations are labeled training examples. Triage and reports are preliminary suggestions for qualified review, not compliance determinations, diagnoses, or binding estimates.

## How hybrid routing works

| Workflow | Route | Data handled |
| --- | --- | --- |
| Dead zone or no network | Native Capacitor bridge or Firebase AI Logic `ONLY_ON_DEVICE` on a ready browser model. Direct Chrome Prompt API and fast deterministic rules provide fallbacks. | Notes, readings, and photos stay on the device during capture. No cloud inference or model-download initialization is required. |
| Connected and configured | Prefer the native bridge on supported mobile devices; otherwise use the Firebase AI Logic SDK’s `PREFER_ON_DEVICE`, which can fall back to Gemini in the cloud. Local rules cover unavailable or invalid results. | The model sees a bounded note, reading, site ID, and photo count. Not the photo bytes. |
| Cloud escalation | Firebase AI Logic `ONLY_IN_CLOUD` synthesizes a batch across observations. FieldPulse requires the SDK’s `IN_CLOUD` source, validates citations and report coverage, and waits for Firestore acknowledgment. | The text and structured evidence snapshot includes callout labels, not image pixels. |

Capture records distinguish Firebase `ON_DEVICE` from `IN_CLOUD`, native inference, direct browser inference, and rules. IndexedDB stores the inspection register and original photos; the service worker caches the app shell. Firebase App Check and anonymous Firebase Auth protect the connected submission flow. Clearing site data can remove local records, so export important work.

### Android and iOS

The Capacitor app uses the same drawing, register, and evidence workflow as the web app. On Android, `FieldPulseNative` uses **ML Kit GenAI Prompt API** on supported devices; on iOS 26 and newer, it uses **Apple Foundation Models** when the system language model is available. Unsupported devices can still capture and classify with local rules. Cloud access from the native shells uses Play Integrity or App Attest/DeviceCheck through Firebase App Check. See [native provisioning](mobile/APP_CHECK.md).

## Run locally

Install [Bun](https://bun.sh/), then run:

```sh
bun install --frozen-lockfile
bun run build
bun run start
```

Open `http://localhost:4175`. No Firebase configuration is needed to capture evidence or preview an illustrative report. To enable live inference in your own project, follow [Firebase setup](FIREBASE_SETUP.md). To sync the web build into the Android and iOS projects, run `bun run native:sync` and build with Android Studio or Xcode.

```sh
bun run typecheck
bun test
```

## License

FieldPulse is released under the [Apache License 2.0](LICENSE).
