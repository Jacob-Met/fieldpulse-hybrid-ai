# FieldPulse release notes

## 1.7.0 — Numbered callouts on original photo evidence

Inspectors can place numbered points on a photo using touch, mouse or keyboard, preview the location, add a short note and save while offline. Coordinates refer to the full oriented image. The original photo bytes remain unchanged. Each saved callout has its own operation UUID, prior record revision and timestamp; the shared revision advances once without marking the observation reviewed. Limits preserve up to eight points per photo and 32 per observation, with explicit messages at capacity.

The gallery retains the active image URL and draft when another tab updates the selected record. A stale draft remains available with its original opening revision, and a failed write retains its operation UUID for an identical retry. Cloud validation preserves the ordered, interleaved callout and triage histories and attributes photo labels to the inspector; no image pixels are sent to the text model. Older records that were already reviewed at revision one remain compatible.

The evidence ZIP adds `photo-review.html`, a portable review sheet with numbered overlays and notes linked to unchanged original files. Its manifest maps callouts to their attachments and retains their SHA-256 digests. JSON, CSV and printable HTML also preserve the complete callout history. Image decoding remains subject to the viewer's support for the original file format.

Validation on the frozen source: strict TypeScript, 61 unit tests with 505 assertions, twelve real field-browser tests with 87 assertions, seven pending-report browser tests with 30 assertions, production build and both requested viewport workflows. Tests verified a conflicting peer review, retained draft and URL, a real aborted record write, same-UUID retry, exactly one saved callout, normalized coordinates, unchanged photo hashes, offline reload and all four exports. Lead and p3 each reviewed all twenty screenshots. There were zero browser errors or horizontal overflow. Photos and historical synced rows in these checks are explicit test fixtures; reports used the labeled local demo route.

Android 1.7.0 (code 1007000) built offline in 47 seconds. Its v2 debug signature, three compiled native bridge methods and all twelve packaged web payload hashes passed verification; source and APK digest are recorded in `media/android-build.json`. Physical-device inference, live Firebase/attestation and iOS compilation remain unverified. Software zoom/layout p95 was 7.3 ms desktop and 1.2 ms mobile, with medians of 0.6 ms and 0.7 ms. Desktop remains above the below-4 ms target; these shared-host results are not hardware performance measurements.

## 1.6.0 — Auditable field triage corrections

Inspectors can correct a saved observation's severity and trade with a required reason. The original suggestion, raw note, location, readings, photos and model provenance remain intact. Each correction records its operation ID, expected revision and commit time in an append-only history. The current classification and safety action change together, the record advances one revision and a previously synced observation returns to the cloud queue. Replaying an identical operation returns the current record; stale or conflicting edits fail without changing evidence.

The correction sheet retains the draft, keyboard focus and operation ID when storage fails. Once the IndexedDB transaction commits, failed cross-tab notification or display refresh cannot report the save as a failure. The detail panel distinguishes the original model assessment from the current human triage, and JSON, CSV, printable HTML and evidence ZIP exports preserve the history. Cloud validation checks the complete audit trail. Firestore writes reject divergent evidence even at an equal revision and require higher revisions to preserve the stored capture and correction ancestry.

Validation on the frozen release source: strict TypeScript, 56 unit tests with 426 assertions, eleven real field-browser tests with 64 assertions, seven pending-report browser tests with 30 assertions, production build and desktop/mobile workflows. Forced transaction rollback retained the draft and retry UUID; a throwing peer notification still produced exactly one committed correction. Both viewports retained original photo hashes and exported the audit in all four formats. Lead and p3 each reviewed all eighteen screenshots. There were zero browser errors or horizontal overflow. Historical synced rows and report/receipt doubles are explicit test fixtures; reports in this run used the labeled local demo route.

Android 1.6.0 (code 1006000) built offline in 1 minute 46 seconds. Its v2 debug signature, all three compiled native bridge methods and all twelve packaged web payload files were verified. The source, timing, APK digest and package checks are recorded in `media/android-build.json`. Physical-device inference, live Firebase/attestation and iOS compilation remain unverified. Software zoom/layout p95 measured 21.3 ms desktop and 2.8 ms mobile, with 0.9 ms medians; desktop exceeds the below-4 ms target. These shared-host software measurements do not establish physical-device performance.

## 1.5.0 — Exact locations and selectable overlaps

When several observations occupy the same drawing touch target, the instrument presents their record numbers, severities and titles for selection. Mouse and touch use the same 22-pixel hit radius. Choosing a record preserves all saved coordinates, paints that pin last and removes the placement crosshair from ordinary selection. Enter or Space on a focused marker still opens that specific record. Mobile drawing touches suppress compatibility clicks so scrolling to the chooser cannot accidentally activate an export control.

Drawing markers now scale from a cached ResizeObserver viewport. Their 44-pixel targets stay constant through zoom, resize and letterboxing, and simple panning no longer rewrites every marker transform. Large cloud batches prioritize pending critical observations, then high, then medium/low in capture order before filling spare capacity with synced context. Previously synced critical context cannot displace an unresolved high or critical observation.

Validation: strict TypeScript; 46 unit tests with 341 assertions; ten real field-browser tests with 63 assertions; seven pending-report browser tests with 30 assertions. The unchanged pending-report suite ran earlier in this wave; the final source passed the unit, field-browser and production workflow gates. Desktop mouse and mobile touch each selected both coincident records, retained their original coordinates, kept the chosen marker on top and produced no unintended download. Offline reload, photos, rollback/retry, stale report coverage, fresh cross-tab exports and the existing local-demo report checks passed with zero browser errors or horizontal overflow. Lead reviewed all sixteen final screenshots; p3 independently reviewed all eight mobile views.

Android 1.5.0 (code 1005000) built offline in 28 seconds. Its v2 debug signature, compiled bridge and all twelve packaged web files were verified against the same source as the browser run. `media/android-build.json` records the source and APK digest. Physical-device inference, live Firebase/attestation and iOS compilation remain unverified. Software zoom/layout p95 measured 1.7 ms desktop and 4.0 ms mobile, with 0.7 ms medians. Mobile is at the boundary of the strict below-4 ms target; these measurements do not establish physical-device performance.

## 1.4.0 — Complete context and fresh exports

Each export now reads the site's observations and latest report in one IndexedDB transaction. JSON, CSV, printable HTML and the evidence ZIP carry that snapshot's timestamp; photo bytes are read afterward from their immutable IDs. A missed cross-tab notification no longer lets an export silently reuse an older on-screen ledger. Notifications received during a busy operation are also deferred and refreshed afterward.

When pending work exists, reports for sites of up to 24 observations include the complete current site, including previously synced context. Larger cloud batches select older pending observations first and fill remaining slots with synced context. Queue and failure bookkeeping affect pending records only; report coverage and receipts include every submitted observation. This preserves the context needed to correlate a new observation with earlier findings.

A display refresh failure after a report and acknowledgment have committed now leaves the report visible and states that it is saved. It does not turn that success into a pending escalation or increment retry failures. The verifier injects this fault after an actual local-demo report transaction completes. Local-model deadline tests use a controlled clock to test the 200 ms boundary and cleanup without confusing host scheduling delay with router behavior; production timing is unchanged.

Validation: strict TypeScript; 44 unit tests with 332 assertions; eight real field-browser tests with 30 assertions; seven pending-report browser tests with 30 assertions. Desktop and mobile each suppress one peer notification, export six fresh records in all four formats, verify both original photo hashes, and retain three unchanged historical records explicitly seeded as synced test fixtures. Fourteen final screenshots were visually reviewed, with zero browser errors or horizontal overflow. The post-report read fault occurred exactly once in each viewport; both queued records and saved report survived. These fixtures do not establish a live Firebase acknowledgment.

Android 1.4.0 (code 1004000) built offline in 39 seconds, with a verified v2 debug signature, compiled native bridge and all twelve web payload files matching the production build. Final source and hashes are recorded in media/. Physical-device inference, live attestation/cloud traffic and iOS compilation remain unverified. Software zoom/layout p95 was 10.8 ms desktop and 6.8 ms mobile, above the 4 ms target; medians were 1.2 ms and 0.9 ms.

## 1.3.0 — Evidence drawings and report coverage

Offline evidence ZIPs now include a standalone annotated SVG with the original plan geometry, normalized pin positions, severity legend and training/revision labels. The printable report embeds the same drawing. Each original photo has a SHA-256 digest in the attachment manifest; its bytes remain unchanged.

New reports preserve the exact observation revisions submitted for review. The screen, printable report and CSV identify current, stale or unverifiable coverage without hiding an older report. New observations and human review remain visibly outside that saved snapshot. Firestore receipts must match the saved snapshot's revisions before any record advances; legacy reports retain their earlier checks.

Phone controls for Dead zone, Log defect, Layers and zoom/fit now meet a 44 × 44 pixel minimum. The production verifier measures all six targets and checks the stale-report state after a genuinely offline reload. ZIP verification parses the SVG and compares its geometry and pins with the live drawing, then checks every original attachment hash.

Validation: strict TypeScript; 42 unit tests with 298 assertions; eight field browser tests with 21 assertions; seven pending-report browser tests with 30 assertions. The final desktop/mobile workflow produced fourteen visually reviewed screenshots with zero console/page errors or horizontal clipping. The field and cache suites ran before the final mobile-only CSS/control-assertion adjustment; their source modules were unchanged afterward. Final build inputs match the recorded source commit; regenerated media were the only tracked changes at the final web run.

Android 1.3.0 (code 1003000) built offline with a verified v2 debug signature and all twelve packaged production web files checked byte for byte. The APK receipt records its source and SHA-256. Physical-device inference, production attestation, live Firebase traffic and iOS compilation remain separate gates. Software zoom/layout p95 measured 27.5 ms desktop and 11 ms mobile in this shared environment, above the 4 ms target; the median was 1.2 ms in both views. These are CPU/software measurements, not hardware model or GPU results.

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
