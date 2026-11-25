# FieldPulse — submission draft

Status: private development preview, not submitted. The target contest/date come from the supplied SPEC; current organizer rules and eligibility have not been independently verified here.

## Pitch

FieldPulse turns a phone or field tablet into a durable inspection register: capture a defect on a drawing in a dead zone, then escalate the evidence for a joined-up engineering review.

Field recording cannot depend on reception. The local path structures an observation with a ready device model or a clearly labeled rules fallback, then commits the raw notes, readings, photos, coordinates and triage together. A save succeeds when that IndexedDB transaction commits. The cloud path handles cross-observation synthesis, priorities and preliminary remediation allowances. Evidence and generated output remain distinguishable through the register and exports.

Built with Bun, strict TypeScript, native DOM/CSS, SVG, IndexedDB, service workers, Capacitor, Firebase AI Logic, App Check, Auth, Remote Config and Firestore Lite. Local native bridges use ML Kit GenAI Prompt and guarded Apple Foundation Models.

## Two-minute demo

| Time | Screen action and narration |
|---|---|
| 0:00–0:15 | Show the mechanical drawing: “An inspection starts with a location and evidence. These are training drawings; every sample record is labeled.” |
| 0:15–0:40 | Enable Dead zone, disconnect the browser, place a pin, record an observation/reading and attach a photo: “Capture stays on this device. The processing route and measured time are visible.” |
| 0:40–0:55 | Save, reload offline and reopen the photo. Place a numbered callout: “The photo remains unchanged. This note records exactly where the inspector looked.” |
| 0:55–1:10 | Toggle layers, zoom and measure a span on the drawing: “The temporary ruler uses the sample drawing's scale. A plan estimate stays separate from the reading taken in the field.” |
| 1:10–1:35 | Reconnect and turn Dead zone off. On a configured installation this requests a cloud batch. Without configuration choose Escalate and say “This is a local demo report; records remain queued.” Only after separate live proof show and describe actual Firebase acknowledgment. |
| 1:35–1:50 | Show the cost schedule and select a source pin: “Findings refer to submitted observations. Costs are planning ranges and the report does not certify compliance.” |
| 1:50–2:00 | Disconnect again and export an evidence ZIP: “The drawing, original photos, photo callouts, register and printable report travel together. The manifest inventories photo and document digests; the report states which revisions it reviewed.” |

## Evidence and claim boundaries

The `media/` screenshots and verification JSON document both requested viewports, actual offline capture/reload, original photo bytes/viewing, drawing layers, keyboard placement, cost totals and exports. Evidence ZIP tests check the directory, CRCs, manifest and original photo hashes while the browser is disconnected. Browser integration tests exercise concurrent storage and revision-aware receipt guards. Model capability doubles and native JavaScript transport stubs are explicitly identified in tests.

The archive manifest also records the exact byte length and SHA-256 of each generated document. Unit tests independently extract those files and compare their bytes with the inventory. The manifest is unsigned: it supports consistency checks, not a claim of authenticated origin or custody.

Human corrections retain the original suggested triage and require a reason. Photo callouts retain normalized coordinates, an inspector note and an operation history alongside the original image. Both use revision checks and stable retry IDs. The cloud prompt identifies photo labels as inspector observations; it receives no image pixels. Portable photo reviews work after extracting the ZIP, subject to the viewer's support for the original image format.

Android's debug project compiled with SDK 36 and the real ML Kit/Firebase native dependencies. Xcode compilation and physical-device runs have not been performed. Do not claim a named Nano generation, measured sub-300 ms native inference, live Firebase success or competition bonus eligibility without separate proof. Android/iOS projects include local model bridges and native App Check token transport; physical-device inference, registered project attestation and server enforcement are separate gates. Local rules latency is measured separately from model performance.

No contest submission, public release, video upload or paid cloud deployment has been performed.
