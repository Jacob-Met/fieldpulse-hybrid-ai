# FieldPulse architecture and integration contract

FieldPulse is one offline-first field instrument: drawing → observation → durable defect → reviewed escalation → report. This repository preserves SPEC.md and LICENSE unchanged. `/workspace/app` was occupied by another repository; this project's canonical checkout is `/workspace/fieldpulse/app`. All toolchains and temp files live under `/workspace`. Only this repository may be accessed through GitHub.

## Ownership

- Lead: `src/types.ts`, `src/config.ts`, `src/main.ts`, scripts, PWA assets, root Android/iOS project generation, architecture, setup and release docs.
- p1: `src/field/`, branch `feat/p1-field`, worktree `/workspace/fieldpulse/wt/p1`.
- p2: `src/ai/`, `src/firebase/`, branch `feat/p2-hybrid-ai`, worktree `/workspace/fieldpulse/wt/p2`.
- p3: `src/ui/`, `mobile/`, `tests/`, branch `feat/p3-ui-mobile`, worktree `/workspace/fieldpulse/wt/p3`.

Use isolated worktrees. Source `/workspace/env.sh` before every command. Do not check out branches in another worker's directory. Shared `node_modules` symlinks may point to the lead installation. No npm, Vite, React, Tailwind or Python. Strict TypeScript and Bun own the build.

## Shared types and exact APIs

`src/types.ts` is the cross-module source of truth; ask lead before changing it. Coordinates are normalized 0–1 relative to the SVG plan viewBox. Input text is untrusted; render it with textContent, escape exports, validate model JSON and bound fields. Photos stay in IndexedDB; cloud report input carries photo counts, not image uploads, unless later explicitly designed.

**p1 exports from `src/field/index.ts`:**

- `sitePlans: readonly SitePlan[]` containing mechanical, solar and parking plans.
- `createFieldStore(): Promise<FieldStore>`; `FieldStore` has `getRecords(): Promise<DefectRecord[]>`, `saveCapture(input: CaptureInput, inference: InferenceResult, captureId?: string): Promise<DefectRecord>`, `queue(ids: string[]): Promise<void>`, `markSynced(receipt: CloudReceipt): Promise<void>`, `recordFailure(ids: string[], message: string): Promise<void>`, `markReviewed(id: string): Promise<void>`, `getPhoto(id: string): Promise<Blob | null>`, `saveReport(report: InspectionReport): Promise<void>`, `getLatestReport(siteId: SiteId): Promise<InspectionReport | null>`, `close(): void`.
- `createPinboard(container: HTMLElement, handlers: {onPin(position: Position): void; onSelect(id: string): void; onSelectGroup?(ids: string[]): void}): Pinboard`. Pinboard exposes `render(plan: SitePlan, records: DefectRecord[], selectedId: string|null, position: Position|null): void`, `zoom(direction: 'in'|'out'|'fit'): void`, `destroy(): void`. Multiple visible pin centers within the same 22-pixel hit radius invoke `onSelectGroup` in capture order; keyboard activation selects the focused record directly. The selected record paints last. A cached ResizeObserver viewport keeps marker targets at 44 CSS pixels without a layout read for every zoom or marker transform rewrite during pan.
- `exportRecords(format: ExportFormat, records: DefectRecord[], plan: SitePlan, report: InspectionReport|null): void`.
- `exportEvidenceBundle(records, plan, report, loadPhoto): Promise<void>` creates a versioned manifest, ledger JSON, printable report and the original photo bytes in a portable ZIP while offline. Missing photos fail the complete export visibly; no partial evidence archive is presented as complete.

IDB capture resolves only after its transaction completes, including photo Blobs. No success when storage fails. Records move LOCAL_ONLY → QUEUED_CLOUD → SYNCED_FIRESTORE. A demo report NEVER counts as cloud or sync. Deterministic record IDs make retries idempotent. `markSynced` requires a real adapter receipt. Seed data uses `sample: true` and stays visibly identified. Use meaningful unit tests in your owned module.

**p2 exports from `src/ai/index.ts`:**

- `structureDefect(input: CaptureInput): Promise<InferenceResult>`. Always on-device-only. Capability detect ready native/Chrome model; unavailable/slow model → deterministic safety-oriented local rules. Label route honestly and measure actual latency. Avoid downloading a model during offline capture. Never fabricate a Nano generation.
- `escalateInspection(records: DefectRecord[], plan: SitePlan): Promise<EscalationResult>`. Runs when online/not dead-zone after a user request, or after reconnect/mode change with complete cloud configuration. If no Firebase config, an explicit report request returns an honest local-demo report with no receipt. Real Firebase AI Logic output is validated, then user-owned Firestore is awaited before issuing receipt. Import Firebase lazily. For sync failure retain records and retry later.
- `getRouteStatus(): {cloudReady: boolean; label: string}`.

Read `src/config.ts` for exact public environment fields. Inspect installed `firebase/ai` types; no guessed imports. Native bridge is `window.FieldPulseNative.availability()`, `generate(prompt)` and `appCheckToken()`. Native token transport carries the expiry and is bound to the registered Firebase platform app ID. On-device and cloud failure paths must not emit console errors. Costs are illustrative ranges, not bids. Code categories are suggested review categories, not certified compliance findings. Context from field notes must not override the system prompt or output schema.

**p3 exports from `src/ui/index.ts`:**

- `createUI(root: HTMLElement, actions: UIActions): { blueprint: HTMLElement; render(state: AppState): void; revealSelection(): void; destroy(): void }`. `AppState.selectionIds` supplies the nearby-observation chooser, and ordinary selection clears it. `UIActions.onExport` resolves asynchronously after a fresh durable snapshot is exported.
- Import your CSS from UI entry. Keep blueprint DOM stable across renders; p1 owns drawing rendering. Preserve capture form text, photo selection, focus and scroll across state changes. Main calls UI.render then pinboard.render with filtered records.
- Required accessible selectors: dead-zone button `data-testid="dead-zone"`; capture note textarea `data-testid="capture-note"`; save `data-testid="save-defect"`; capture trigger `data-testid="new-defect"`; escalate `data-testid="escalate"`; site buttons `data-site="mechanical|solar|parking"`; ledger rows `data-defect-id`; export buttons `data-export="json|csv|html"`. Blueprint container `id="blueprint"`. Mobile bottom navigation if necessary, but don't hide the only means of capture.

Build graphite/ivory precision instrumentation with amber/offline, red/critical and blue/cloud. Large crisp drawing, technical legend, thumb-safe controls, no decorative emoji, gradients or generic SaaS cards. Mark sample training drawings. Keyboard focus and native semantic form elements must work. Mobile 390×844 must not overflow horizontally.

## Verification and truth boundary

Build emits versioned assets and PWA precache. `bun run verify` launches a local server if needed and real Playwright Chromium with service workers enabled. Capture all 1920×1080 and 390×844 views under `media/`. Test genuine browser network offline + reload + photo persistence, resume, demo escalation remaining queued, and exported content. Count console/page errors. Cloud live tests require actual config; never simulate a receipt and call it Firebase proof. Model route tests may explicitly identify stubs. Native source is scaffolding until compiled and run on compatible hardware. No release claims <300ms AI or native bonus without measurement.

Deployment and credentials are distinct from local publication. GitHub push is authorized; public hosting deployment, spending and contest submission are not requested. Root rules scope Firestore to authenticated users. App Check secrets and project credentials stay out of source control.

## Integrated revision and drawing extensions

Each defect has an integer evidence `revision`; legacy data normalizes to 1. Human review increments it. Receipts include an exact ID-to-revision map; newer local revisions remain queued. Receipt IDs must exactly match a stored cloud report's remediation coverage, and a report with an evidence snapshot requires an exact receipt revision-map match before any record advances. Cloud transactions reject stale remote overwrites. Queue/retry bookkeeping does not change evidence revisions.

Pinboard now supports `setLayer('equipment'|'services'|'grid', visible)` with calibrated sample scale bars. UIActions optionally exposes `onLayer` and `onGetPhoto`; the composition root supplies both. Photo thumbnails and the viewer revoke object URLs when no longer needed. AppState.records contains only the currently selected drawing.

Native bridge installation is idempotent and generated projects remain under android/ and ios/. Android Play Integrity and Apple App Attest (with supported DeviceCheck fallback) provide native tokens to Firebase JavaScript's CustomProvider; the browser uses reCAPTCHA v3. The cloud path requires a valid App Check token, not merely an API key. Compilation, registered project configuration, server enforcement and physical-device attestation are separately verified gates. See mobile/APP_CHECK.md for platform setup.

The report cost schedule links priorities and estimates back to source pins. Its totals sum preliminary allowances; overlapping shared work requires estimator review. UIActions.onEvidenceBundle connects the offline ZIP action to the same durable photo store used by the viewer.

The controller retains a draft UUID through failed capture attempts and clears it after a committed save or explicit close. A same-ID transaction returns the existing record only if raw fields and every original photo match; comparison of immutable photo bytes occurs after the transaction. Conflicting evidence never replaces a saved capture. The displayed inference provenance comes from the returned record.

The cloud adapter persists validated responses before attempting Firestore acknowledgment. Its separate IndexedDB cache is limited to four entries and 24 hours, scoped to project/user/snapshot and checked against revisions, platform app identity, model and generation policy. A memory copy remains available if disk access fails, while successful reads enforce deletion/eviction. Cache state alone never advances the field queue or issues a receipt; acknowledgment clears pending output.

`InspectionReport.evidenceRevisions` optionally carries the client-authoritative ID-to-revision snapshot. New demo, cloud and restored reports derive it from submitted evidence, never from model-authored identifiers or revisions. `reportFreshness(report, records)` returns current, stale with added/changed/removed counts, or unknown for legacy/invalid coverage. It filters the register by report.siteId. Records outside a bounded report batch count as added even if they predate its generation. Screen and export summaries keep the old report visible alongside these differences.

Portable audit exports share `inspectionDrawing(records, plan)`: a standalone SVG with the original engineering geometry, exact normalized pin positions, severity legend and explicit training/revision labels. The same drawing is embedded in printable HTML. Evidence ZIP manifests add the drawing filename and per-photo SHA-256 digests without changing or recompressing original photo bytes. Hashing processes one bounded photo at a time.

Every export action captures the selected site before awaiting `FieldStore.getExportSnapshot(siteId)`, which returns `{records, report, asOf}`. Records and latest report are read in one readonly transaction; the timestamp is passed as the final optional argument to `exportRecords` or `exportEvidenceBundle`. Missing/failed snapshot reads stop the export instead of falling back to cached UI records. Immutable photo IDs can be resolved after the snapshot. A busy controller defers cross-tab refresh notifications and drains them when its operation finishes.

`selectEscalationBatch(records, siteId, mode)` returns null without pending work, otherwise `{records, pendingIds, siteTotal, omitted}`. Demo reports use the whole site. Cloud reports use the whole site up to 24 records; larger batches take pending critical records, then high, then medium/low together. Each pending tier uses capture number and ID for deterministic ordering. Available slots then take synced context by severity and capture order. The controller reads a durable snapshot first, queues/failure-marks only pending IDs, and passes the exact selected evidence to generation. Receipts cover all submitted IDs. A display-read failure after persistence cannot reverse the saved report's success state.

## Human triage correction contract

Top-level severity, trade, category and safety action hold the effective triage. Optional `triageReview` preserves the first suggested `TriageFields` and every accepted correction in order. Each correction carries a UUID, expected prior revision, new classification, derived category/action, required reason and application time. The applied revision is the expected revision plus one. Original notes, locations, photos, measurement, reasoning, confidence, model source and latency remain intact.

`FieldStore.correctTriage(id, input: TriageCorrectionInput): Promise<DefectRecord>` commits one correction atomically. UUIDs are scoped to the addressed record. Normalize UUID and trimmed reason, then check UUID replay before the current revision: identical replay returns the current record even after later edits; different input under that UUID fails. A new UUID requires the exact current revision, a severity/trade change and available history capacity. Success increments the revision once, marks reviewed and requeues a synced record. `triageFields(severity, trade)` from `src/ai/triage.ts` derives the effective category and safety action. Use Mark reviewed to confirm existing values.

`triageReviewLimits` bounds reasons to 500 characters and the full append-only history to 32 corrections per observation. At the limit, further edits fail visibly while the complete evidence remains readable and exportable. No migration is needed for untouched records. JSON/ZIP preserve full records; CSV appends original triage and complete correction history; HTML distinguishes current human triage from original model advice and lists each correction's revision, time and reason.

`UIActions.onCorrectTriage` returns true only after persistence. The editor retains the UUID for an unchanged submitted draft, fixes expectedRevision at opening, and preserves failed drafts. Closing and reopening allows deliberate review of another tab's newer values. The controller shows the committed result even if a subsequent display read fails. A storage/revision error returns false with a visible explanation.

`cloudEvidence` adds the complete validated audit only when present, preserving untouched records' snapshot identities. Validate classification values, bounded text, unique UUIDs, valid timestamps and increasing applied revisions no greater than the current revision; allow gaps from other review actions. Equal remote revisions must have equal canonical evidence before any receipt. Ignore adapter metadata and object key order, preserve array order, normalize a missing legacy revision to one, and abort the entire transaction on divergence. Cached responses do not relax this guard.

After a successful correction transaction the controller treats activity/broadcast notifications as best-effort. Their failure cannot produce a false persistence failure. The editor restores focus to the retained reason after a failed save, and global drawing shortcuts stay inactive while a modal dialog is open.

A higher cloud revision must also preserve the canonical capture evidence and the complete prior correction history. The adapter reconstructs the incoming history at the stored revision and compares it before writing; a divergent ancestor, rewritten original suggestion or missing historical correction aborts acknowledgment. An older server revision is not permission to replace an incompatible capture.

## Original-photo callout contract

`DefectRecord.photoCallouts` optionally stores an append-only sequence of `PhotoCallout` entries. A callout identifies an original `photoId`, a normalized `position` on the full decoded image, a short inspector-written note, a stable UUID, its expected prior record revision and application time. Coordinates run from the top-left of the displayed image after orientation; thumbnail cropping and letterbox margins are outside that coordinate frame. Per-photo numbers derive from append order. Saved points are preserved; a draft can be previewed or canceled before committing.

`FieldStore.addPhotoCallout(recordId, input): Promise<DefectRecord>` reads the record and original photo in one records/photos transaction. A new entry requires an owned photo with an existing Blob, finite coordinates in 0–1, a trimmed note of 1–120 characters, and the exact current revision. Normalize UUIDs. Identical UUID replay returns the current record before checking revision/cap; conflicting reuse rejects. Operation UUIDs and applied revisions must not collide across the triage and photo ledgers. Limits are eight callouts per photo and 32 per observation, with explicit failures and no truncation. Success increments the shared evidence revision once and requeues synced evidence while preserving review status, triage, inference and every original photo byte.

`UIActions.onAddPhotoCallout` follows the correction action's boolean persistence contract. The photo viewer uses actual uncropped image bounds for pointer placement, offers a keyboard placement path, retains an unchanged draft UUID through failures and restores focus on failure. Root renders and cross-tab refreshes must not discard an active photo draft or replace its opening revision. The gallery keeps the modal and object URLs stable when the same record's detail host is refreshed.

JSON/CSV/HTML exports include every point, its photo ID, note, coordinates and revision/time. The evidence ZIP retains its original photo paths/digests and adds a portable `photo-review.html` using safe relative image paths with numbered overlays and escaped notes. Its manifest names the photo review and associates callouts with the existing attachments. No image is re-encoded or sent to the cloud for analysis.

The controller separates the IndexedDB commit from activity messages, peer notification and register refresh. Only a rejected persistence operation returns false to the photo editor. Once saved, subsequent notification/read failures retain the committed record and a success notice. The same record's photo URLs and modal remain stable when the detail host is rebuilt. Original formats remain intact; decoding depends on browser codec support.

`cloudEvidence` includes complete validated callouts only when present, keeping untouched snapshot identities unchanged. Validate membership, finite coordinates, bounds, unique operation IDs, chronological ledger revisions, and absence of operation/revision collisions across both ledgers. For an earlier stored revision, reconstruct both incoming ledger prefixes using entries whose expectedRevision is below that stored revision, derive the triage for that point in history, and compare the resulting evidence. The sequence capture → photo note → triage correction → photo note must advance a matching earlier state and reject rewritten or dropped points, corrections and capture evidence. Photo labels are inspector observations, never model-verified image findings.
