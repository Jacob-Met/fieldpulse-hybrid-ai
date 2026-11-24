# FieldPulse release notes

## 1.0.0 — Web preview and native project wiring

Three original engineering plans, normalized pins, pan/zoom, drawing layers and calibrated sample scale bars. Notes, readings and original photos commit atomically. The register supports photo viewing, human review, filters, revision-aware sync states, and JSON/CSV/print-ready HTML export.

Capture detects available browser/native models within a 200 ms budget and labels local rules honestly. Firebase escalation uses the actual installed cloud-only API, validated outputs, bounded preflight, App Check, Auth, Remote Config and Firestore Lite transactions. Snapshot coordination and revision guards retain pending work after errors or late receipts.

Validation: strict TypeScript passed; 23 unit tests and 6 real Chromium field integration tests passed. The production verifier passed at 1920×1080 and 390×844 with ten inspected screenshots, zero console/page errors, no horizontal overflow, and actual offline/reload/photo/export checks. `media/verification.json` records the clean source checkpoint. Rules capture measured 8.9 ms desktop and 8.5 ms mobile; these are not native model timings. Software-rendered zoom/layout p95 was 2.3 ms and 1.4 ms. All JS/CSS, including Firebase chunks, totaled 123,163 gzip bytes.

Capacitor projects and local inference bridges are wired; the installer changed eight files and then zero on repetition. Android SDK/Xcode builds, physical-device inference, live Firebase acknowledgment and production native App Check remain separate validation/integration gates. No public hosting or contest submission was performed.
