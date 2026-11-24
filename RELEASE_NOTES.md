# FieldPulse release notes

## 1.2.0 — Recovery across interrupted saves

Capture drafts retain a UUID through failed save attempts. Concurrent retries preserve one record number and one photo set; conflicting raw fields or photo bytes cannot replace existing evidence. The controller displays the persisted model route and fractional timing, with `$0.00 API` for actual local captures. Training fixtures do not claim a capture charge.

Validated cloud responses awaiting Firestore acknowledgment now survive a reload in a bounded IndexedDB cache. Reuse checks the project, user, snapshot, revisions, model and generation policy. Four-entry eviction and a 24-hour expiry limit retention. A validated memory copy covers disk read failures, while successful disk reads honor another tab's acknowledgment/deletion. A cached report never creates a sync receipt by itself.

Validation: strict TypeScript; 34 unit tests with 213 assertions; eight real Chromium field tests with 21 assertions; seven real IndexedDB report-cache tests with 30 assertions. The desktop and mobile production flows deliberately abort a capture after the record request succeeds, verify exact rollback and intact draft/photo evidence, and retry with the same UUID exactly once. Offline reload, photo hashes, ZIP/JSON/CSV/HTML exports, source pins and totals passed with zero console/page errors or horizontal clipping. All twelve screenshots were visually reviewed.

Android 1.2.0 (code 1002000) built offline with a verified v2 debug signature and twelve packaged web files checked against the production build. The receipt records its SHA-256 and exact source. Physical-device inference, App Check attestation, live cloud traffic and Xcode builds remain separate gates.

Playwright is pinned to 1.65.0, which expects the same Chromium 158 build branch as this environment's serverless binary. Their patch versions differ and the runner retains the standard 30-second action deadline. Headless software timings and local rules latency remain separate from native device performance.

## 1.1.0 — Portable evidence and native attestation

Evidence ZIP exports now package the original photos, a versioned attachment manifest, ledger JSON and print-ready report while disconnected. CRC and extraction tests verify exact photo bytes; missing evidence produces an explicit failure. A structured remediation schedule adds preliminary USD totals and accessible links to its source pins on desktop and mobile.

Android Play Integrity and Apple App Attest/DeviceCheck tokens now reach Firebase JavaScript through a platform-bound CustomProvider. The installer wires the native dependencies and registered app identity checks. The Android debug project compiled against SDK 36 with real ML Kit Prompt and Firebase libraries. Physical-device inference/attestation, Xcode compilation and live Firebase acknowledgment remain unverified.

Capture now displays the committed record immediately. If a subsequent register read fails, it retains the record and reports that the observation is saved. The verifier injects this failure in both viewports.

Validation: strict TypeScript, 32 unit tests (201 assertions), seven actual Chromium field integration tests (20 assertions), and the full production workflow at 1920×1080 and 390×844. Twelve screenshots were visually reviewed. Browser network-offline ZIP export, reload, photo viewing, report source pins/totals and existing exports passed with zero console/page errors or horizontal clipping. Timing and clean source provenance are recorded in `media/verification.json`; model capability doubles and local demo output remain clearly labeled.

## 1.0.0 — Web preview and native project wiring

Three original engineering plans, normalized pins, pan/zoom, drawing layers and calibrated sample scale bars. Notes, readings and original photos commit atomically. The register supports photo viewing, human review, filters, revision-aware sync states, and JSON/CSV/print-ready HTML export.

Capture detects available browser/native models within a 200 ms budget and labels local rules honestly. Firebase escalation uses the actual installed cloud-only API, validated outputs, bounded preflight, App Check, Auth, Remote Config and Firestore Lite transactions. Snapshot coordination and revision guards retain pending work after errors or late receipts.

Validation: strict TypeScript passed; 23 unit tests and 6 real Chromium field integration tests passed. The production verifier passed at 1920×1080 and 390×844 with ten inspected screenshots, zero console/page errors, no horizontal overflow, and actual offline/reload/photo/export checks. `media/verification.json` records the clean source checkpoint. Rules capture measured 8.9 ms desktop and 8.5 ms mobile; these are not native model timings. Software-rendered zoom/layout p95 was 2.3 ms and 1.4 ms. All JS/CSS, including Firebase chunks, totaled 123,163 gzip bytes.

Capacitor projects and local inference bridges are wired; the installer changed eight files and then zero on repetition. Android SDK/Xcode builds, physical-device inference, live Firebase acknowledgment and production native App Check remain separate validation/integration gates. No public hosting or contest submission was performed.
