# Firebase setup and live verification

The cold demo needs no Firebase account. Live escalation requires a project you control and can incur provider charges. The published FieldPulse web app uses Enterprise App Check and Gemini 3.5 Flash-Lite. Local builds can still run without Firebase credentials.

## Configure the web app

Create a Firebase web app in the intended project. Enable the Gemini Developer API backend through Firebase AI Logic, Anonymous Authentication and the default Firestore database. Choose a cloud model actually available in that project.

Copy `.env.example` to `.env` and set the web configuration:

| Variable | Purpose |
|---|---|
| `FIREBASE_API_KEY` | Firebase web API key |
| `FIREBASE_PROJECT_ID` | Intended project |
| `FIREBASE_APP_ID` | Registered web app ID |
| `FIREBASE_AUTH_DOMAIN` | Auth domain from web configuration |
| `FIREBASE_STORAGE_BUCKET` | App configuration; images currently remain local |
| `FIREBASE_MESSAGING_SENDER_ID` | App configuration |
| `FIREBASE_APPCHECK_SITE_KEY` | Registered reCAPTCHA Enterprise site key |
| `FIREBASE_AI_MODEL` | Available cloud model; the example is configurable |

Register the deployment hostname with reCAPTCHA and Firebase App Check. Enable App Check enforcement for the intended services after checking valid-client metrics. Configure Auth domains appropriately. Run `bun run build` after changing environment values. These values become public client configuration; never put service-account keys or access tokens into them.

The adapter verifies an App Check token before submitting observations. Fully absent configuration produces local demo output; partial configuration produces a setup error. Firebase AI is loaded on demand for configured capture and report escalation. Dead-zone capture does not initialize App Check, Auth, or Firestore. Remote Config is optional: `fieldpulse_report_model` overrides the cloud model, with a short fetch timeout and local default.

Scheduled token refresh is disabled in the Web App Check SDK. Each configured escalation still requests a valid token within the existing twelve-second deadline before explicit sign-in, Firestore operations or generation. The SDK may return a valid cached token. This avoids retaining the Web App Check refresh schedule after a cloud request; other Firebase/native SDK lifecycle traffic has not been verified on a configured device.

### Loopback debugging

Set `FIELDPULSE_LOCAL_DEBUG=true` for a loopback-only development build. The bundle embeds only the generation flag, never a supplied App Check debug credential. The adapter enables it only on `localhost`, `127.0.0.1` or `[::1]`. Register the locally generated debug token in the intended project's App Check console and keep the token out of Git. The legacy `FIREBASE_APPCHECK_DEBUG_TOKEN` example field is deliberately not serialized as a credential.

A debug build is not production attestation. Capacitor uses native Play Integrity or Apple App Attest/DeviceCheck through a Firebase CustomProvider; it does not use the WebView hostname as proof. See [native provisioning](mobile/APP_CHECK.md). Native requests require matching platform Firebase configuration and app registration, but no web reCAPTCHA site key. Real-device attestation still requires verification.

## Firestore

For a new, dedicated project, review and deploy the supplied `firestore.rules`. Do not deploy them to the shared hackathon project; its deployed rules are managed separately. They allow authenticated users to access only their own `users/{uid}/…` documents. Unauthenticated access and another user's UID are denied. There is no public write rule.

| Path | Purpose |
|---|---|
| `users/{uid}/defects/{id}` | Observation, reading, position, classification, review revision and report ID |
| `users/{uid}/reports/{snapshotId}` | Validated synthesis, correlations, remediation ranges and revision map |
| `users/{uid}/escalations/{snapshotId}` | Temporary generation lease where Web Locks are unavailable |

Photo count is sent; image pixels remain in IndexedDB. Anonymous Auth restores its UID from browser storage where available. Clearing that profile can remove this preview's access to its prior cloud records. Account linking and recovery are not yet implemented.

Firestore Lite is used so an offline client write queue cannot masquerade as a server acknowledgment. Model output must reference the submitted IDs, cover every record and pass range/priority validation. The final transaction checks revisions before writing. Local sync additionally checks the returned receipt against current evidence revisions. Demo output never contains a receipt.

Validated cloud output is saved locally before the Firestore transaction. A failed write can retry after reload without another model generation when its project, user, snapshot, revisions, model and policy still match. This cache holds at most four entries and allows reuse within 24 hours. Expired entries are pruned on subsequent access. Acknowledgment returns before disk deletion finishes, so that cleanup is best effort rather than a physical deletion deadline. The cache stores no credentials or App Check tokens. If disk storage is unavailable, a bounded in-tab copy can support the retry; closing that tab loses this fallback. These recovery cases are covered with real IndexedDB and simulated submission failures, separately from the live service checks below.

## Remaining live proof

Run a two-observation batch in the configured project and confirm a response marked `IN_CLOUD`, the stored report and user-owned defect documents. Observe the receipt returned to the controller during that run; it is not stored as a standalone local artifact. After reload, verify the accepted local report, its revision map and the matching records' sync states. Confirm a disconnected attempt remains queued, the same snapshot reuses its report, and an older delayed revision cannot overwrite a newer review. Confirm missing/invalid App Check and another UID are rejected under deployed enforcement/rules.

Preserve redacted service/network evidence. Do not publish private notes or credentials in demo footage. Local doubles and transaction fixtures do not replace these live checks.

## Primary API references

- [Firebase AI JavaScript API](https://firebase.google.com/docs/reference/js/ai)
- [App Check reCAPTCHA](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider)
- [App Check debug provider](https://firebase.google.com/docs/app-check/web/debug-provider)
- [Anonymous Auth](https://firebase.google.com/docs/auth/web/anonymous-auth)
- [Firestore rules conditions](https://firebase.google.com/docs/firestore/security/rules-conditions)
- [Chrome Prompt API](https://developer.chrome.com/docs/ai/prompt-api)

Imports and signatures were verified against the installed Firebase 12.19.0 declarations. Current service availability must be checked in the intended project.
