# FieldPulse

An offline-first inspection instrument: locate a defect on a drawing, capture evidence without a connection, then prepare an engineering review when back online.

![Mechanical drawing and inspection register](media/desktop-mechanical.png)

## Run

```sh
bun install --frozen-lockfile
bun run build
bun run start
```

Open `http://localhost:4175`. No API credentials are needed for the local demo. In this workspace, source `/workspace/env.sh` first; the isolated checkout is `/workspace/fieldpulse/app`. The existing `/workspace/app` project was left in place.

## Field workflow

1. Select Commercial Mechanical Room, Rooftop Solar Array or Structural Parking Deck. These original schematic training drawings include seven explicitly labeled sample records.
2. Leave **Dead zone** active. Tap the plan, record an observation and reading, and attach up to four images: 10 MiB each, 24 MiB combined.
3. Save. Success waits for the IndexedDB transaction containing the record and every photo Blob. After the application shell is cached, reload offline to reopen your observations and original photos.
4. Select a pin or register entry to review the evidence and suggested triage. When several pins share a touch target, choose the observation by number, severity and title; its original location stays unchanged. Use **Mark reviewed** to confirm the classification, or **Correct triage** to change severity or trade with a required reason. Original evidence and the first suggested assessment remain available alongside the correction history.
   Open a photo to add numbered callouts with short inspection notes. Points use the full original image frame; saving a point preserves the original image and the observation's review status. Preview or cancel a draft before saving it. Saved callouts remain in the evidence history.
5. Reconnect, then turn **Dead zone** off to request the current drawing's next cloud batch on a configured installation. Later reconnects also start a batch while that mode is off; **Escalate** starts one manually. A reconnect during an active operation or open capture draft is retained until that work settles. Repeated events coalesce into one follow-up attempt, and a failure alone does not cause a retry loop. Every attempt reads fresh local evidence. Without configuration, choose **Escalate** for an honest local demo report; records remain queued.
6. Export JSON, CSV or print-ready HTML, or choose **Evidence ZIP** to include the original photo bytes. Each export reads a fresh database snapshot and records its timestamp, including observations another tab saved while this screen was busy. The ZIP contains the versioned ledger, an annotated SVG drawing, a print report, a photo review sheet with numbered callouts and a manifest mapping photo IDs and original filenames to safe archive paths and SHA-256 digests. The manifest also inventories the exact byte lengths and digests of all four generated documents. Open `photo-review.html` after extracting the archive to read the notes over the original images without a connection. A missing attachment rejects the export visibly. All four exports work offline.

CSV rows labeled `csvTextEncoding = apostrophe-v1` preserve text identity with a leading ASCII apostrophe escape. The prefix applies to text beginning with an apostrophe, tab or line break, and to text whose first non-whitespace character is ASCII `=`, `+`, `@` or `-`. An original leading apostrophe is doubled. For example, the reading `-2.4 A` becomes `'-2.4 A`, and the literal text `'-2.4 A` becomes `''-2.4 A`. After parsing CSV quoting, remove exactly one leading apostrophe from a text field to recover its original value. Numeric fields keep their existing representation. Apply this convention only when the row carries the marker. Older unmarked CSV files can contain ambiguous text; JSON preserves the original values directly.

Compare an extracted file's byte length and SHA-256 with its manifest entry to check consistency. The manifest is unsigned and travels inside the archive; matching digests establish agreement with that manifest, not authorship or custody.

Printed observations identify every attached photo in capture order, including photos without callouts. Each photo's inspection notes appear beneath its original ID, which can be matched to the evidence ZIP manifest. If an observation lists the same original ID twice, print and ZIP export stop with an observation-specific error before reading photo bytes. JSON keeps the raw membership available for inspection.

Evidence ZIP checks the archive's file-count limit before looking up originals. As each photo is loaded, it checks the known archive size before hashing that photo. The complete generated documents and attachments are checked again before archive checksum reads. An export that exceeds the existing ZIP32 limits stops visibly; it does not deliver a partial bundle.

The cancellation work on this draft branch is pending runtime verification. During ZIP preparation, **Cancel export** is intended to return capture and export controls without waiting for a stalled original-photo read. Cancellation leaves stored observations, reports and photos unchanged and produces no partial ZIP. Preparing the generated documents is synchronous; cancellation takes effect when that work yields. The Cancel action applies before the browser download begins. An explicit retry starts from a new durable snapshot.

Use **Search register** to narrow the current drawing by FP number, equipment tag, note or reading. Every whitespace-separated fragment must appear in those fields; matching ignores case and treats punctuation literally. The same results appear as drawing pins and combine with the severity and trade filters. **Clear** removes the text filter, and changing drawings resets it. Search works offline and keeps saved observations intact. Exports and inspection reports use the complete durable site snapshot. **Locate on drawing** clears only filters that hide the selected observation; a successful capture or correction likewise reveals its saved record.

Open **Storage** to check local register readiness, browser persistence and estimated storage usage for this origin, including the cached app. **Check status** reads the browser's current capabilities. **Request persistent storage** is an explicit action where supported; opening the app or capturing an observation never requests that permission. A slow or unavailable status check leaves capture and export available whenever the local database is ready. Persistence reduces automatic storage-pressure eviction. Clearing site data still removes local records, so keep exported copies of important inspections. A request without a confirmed result can be checked again after the browser responds.

Drag to pan, pinch or scroll to zoom, and toggle equipment, services and grid layers. Pin hit targets stay 44 pixels across as you zoom; choosing an overlapping observation brings its marker to the front without moving any evidence. Scale bars are calibrated to the sample geometry, not a surveyed real site. `1`–`3` switch drawings, `O` toggles dead-zone mode, `N` opens capture. Focus the drawing, move with arrows and press Enter to place a pin. A focused record pin opens that specific observation with Enter or Space.

The drawing footer shows the current zoom from 100% to 600%, separately from the sheet's nominal scale. On phones, the zoom and labeled sheet scale/revision share a separate row below the drawing or ruler guidance. Zoom controls retain keyboard focus at either limit; Fit remains available to recenter the drawing even at 100%. Wheel and pinch update the percentage during movement and announce the final value when the gesture settles. Changing drawings resets the view quietly.

Choose **Measure plan** and place two endpoints with touch, mouse or arrow keys plus Enter/Space. The ruler uses the same calibration as the drawing's dimension line and scale bar. Its **Plan estimate** survives pan, zoom and same-drawing refreshes; a third endpoint starts another span. Escape, exiting the tool, changing the drawing or opening capture clears it. Ruler points are temporary and never change an observation, report revision or captured field reading. A distance on these schematic training drawings does not establish actual clearance, routing or elevation on site.

Choose **Locate on drawing** in a selected observation's detail panel to reveal and focus its exact pin. The action keeps the current zoom and layer choices, and clears only filters that hide that observation. It exits the temporary ruler. A pin already fully visible stays in place; an off-screen pin is brought into view. Pins at the sheet edge receive temporary camera space for their complete touch target. Fit, manual camera movement or a drawing change clears that space. Locating a pin never moves its stored coordinates or changes its evidence.

To log a nearby observation with a keyboard, focus a pin and use an arrow key. The temporary crosshair begins one zoom-adjusted step from that pin, and focus moves to the drawing. Enter or Space opens capture at the crosshair; Escape cancels it. Activating a pin directly selects its existing observation and clears any abandoned placement. These drawing actions leave existing evidence and coordinates unchanged.

Arrow-key movement keeps the crosshair in view, including at a drawing edge. Rotating the viewport or revealing the same drawing after hiding it keeps the pending point visible at the same coordinates and zoom. The same behavior applies to keyboard ruler points; resizing preserves completed ruler endpoints and does not take focus from another control.

## Implementation and proof

| Path | Implementation | Evidence here |
|---|---|---|
| Offline capture | TypeScript, IndexedDB, original photo Blobs, service-worker cache | Actual Chromium offline/reload and concurrent-store tests |
| Local structuring | Ready browser/native model within a 200 ms budget; explicitly labeled local rules fallback | Rules measured in Chromium; model branches tested with declared capability doubles |
| Cloud report | `firebase/ai`, `InferenceMode.ONLY_IN_CLOUD`, schema-validated Gemini output | Typechecked; live inference requires project configuration |
| Cloud sync | Auth, web/native App Check, Remote Config, Firestore Lite transactions and revision receipts | State/adapter/transport guards tested; live service write unverified |
| Android bridge | Capacitor + ML Kit GenAI Prompt + Play Integrity | Real SDK 36 debug compile; physical-device inference/attestation unverified |
| iOS bridge | Capacitor + guarded Apple Foundation Models | Generated project/source wired; Xcode/device build not run |

The app never labels rules as Gemini Nano or guesses a model generation. A model must already be available; offline capture does not download one. Photo pixels are retained as evidence and are not analyzed by the current text model. Code categories identify review topics, and cost ranges are preliminary USD planning allowances.

The local demo's moisture/electrical suggestion uses explicit liquid-condition phrases in mechanical or plumbing observations and readings. Nearby plumbing equipment alone does not establish moisture. Its phrase rules exclude questions, tentative wording and negated conditions; notes and readings are checked separately. The resulting source pins still require a joint location check on site.

If a provider's availability check stalls, later captures skip that unresolved check and can try another local provider or use the labeled rules fallback immediately. A late result cannot start generation for a capture that has already expired. Once the check settles, a fresh capture can probe that provider again; replacing the provider also permits a new check. This bounds repeated capability work without caching model readiness.

## Durable queue

`LOCAL_ONLY → QUEUED_CLOUD → SYNCED_FIRESTORE`

Only an acknowledged Firestore transaction can issue a receipt. Demo output, a model response alone, failed writes and stale revisions cannot mark current evidence synced. Human review increments the revision; a late receipt cannot change a newer revision or its synchronization state. Repeated acknowledgments are idempotent.

The report and its matching local acknowledgment commit in one IndexedDB transaction. An interrupted local write leaves the previous report and queue intact; a retry can recover an acknowledged cloud snapshot. An existing report ID cannot be reused for different findings or costs. An older report cannot change the synchronization state of newer local evidence. Failure bookkeeping also checks the submitted revisions, so a late generation error cannot attach itself to a newer review.

Save confirmations follow the durable transaction. A failed peer notification or display refresh cannot turn a committed capture, review or report into an apparent failed save. If Firebase acknowledges a report but the local acceptance fails, the interface states that distinction and retains the local queue. Generation errors and local acceptance errors have separate messages.

A triage correction commits its classification, reason and audit entry together. It derives an appropriate category and safety action, marks the record reviewed, increments its revision once and requeues previously synced evidence. The raw note, measurement, drawing position, photo bytes and initial model provenance stay intact. An unchanged retry uses the same correction UUID; a conflicting edit in another tab requires reopening the editor to review the latest revision. Failed drafts remain open. The full history is retained in JSON, CSV, printable HTML and the evidence ZIP. Each observation supports 32 corrections with reasons of 1–500 characters; reaching the limit preserves the complete history for reading and export.

Photo callouts commit a normalized image coordinate and a note of 1–120 characters under a stable operation UUID. Each photo supports eight callouts, with 32 per observation. The full history remains readable and exportable at the limit. Callouts increment the observation revision, preserve its reviewed status and requeue previously synced evidence. Concurrent edits use the same revision guard as triage corrections. A failed save retains the active photo note; reopen the photo after a conflicting edit to review the latest record. No image is reencoded or marked up destructively.

Cloud transactions compare the submitted evidence as well as its revision. Equal revisions with different content are rejected. Newer revisions must preserve the earlier submitted capture and every prior correction and photo callout in order, including when those operations are interleaved. A conflicting history remains queued for review instead of silently overwriting the server record.

Each new report records the submitted observation revisions. The interface and exports compare that snapshot with the current drawing's register. Expand the coverage comparison to see each ID that appears only in the current ledger, has a different revision, or appears only in the saved report. Current observations link back to their evidence; the comparison shows both revision numbers when available. A bounded cloud batch can cover only part of the register, so a ledger-only observation may have existed before the report. Older reports without verifiable snapshot metadata show unknown coverage. The comparison does not infer earlier field values or why a revision changed.

JSON includes the same comparison as `reportCoverage`, and printable HTML lists every differing ID. CSV preserves the current observation rows and appends explicit `report-coverage-only` rows for IDs missing from the ledger, with current evidence fields blank. The appended `rowKind` and `reportRelation` columns distinguish those rows from observations. The evidence ZIP includes both the ledger JSON and printable comparison.

Each capture draft keeps one UUID through failed save attempts. The store serializes identical retries, returns the original record and refuses conflicting evidence for an existing UUID. Confirmations use the persisted record's model label and timing.

Selected observations show their current sync status and recorded escalation failure count. This count belongs to the observation across revisions and remains after successful synchronization. A labelled last error can refer to an earlier revision; it has no inferred timestamp. Matching cloud acceptance clears that error. The printable report and evidence ZIP carry the same history, while JSON and CSV retain the underlying fields.

Cloud batches contain at most 24 records. With pending work, a site of up to 24 records is submitted in full, preserving previously synced observations as engineering context. Larger sites take pending critical observations first, then high, then medium and low together, with capture order within each tier. Synced context fills remaining slots; coverage identifies omitted observations. Queue and failure bookkeeping apply only to pending work. Content-addressed report IDs, cross-tab coordination and a server lease fallback prevent overlapping snapshot generation. Committed reports can be reused after a lost local receipt. Validated responses awaiting Firestore acknowledgment are cached in IndexedDB, with at most four entries eligible for reuse within 24 hours. Expiry is checked on access; deletion after acknowledgment is best effort. After reload, a retry rechecks the project, user, snapshot, revisions, model and generation settings before reusing one. A bounded in-tab copy covers temporary storage failures; a successful disk read remains authoritative for deletion and eviction. Only a successful Firestore transaction issues a receipt. The original observations remain available throughout.

Browser eviction or profile deletion can remove local storage. Export before clearing site data. Anonymous cloud identity also depends on the browser profile; account recovery and cross-device account linking are not implemented in this preview.

## Verify

```sh
bunx tsc --noEmit
bun test
bun run build
bun run verify
bun test --timeout 30000 ./src/field/field.browser.ts
bun test --timeout 30000 ./src/firebase/pending.browser.ts
bun test ./src/firebase/reconnect.browser.ts
```

The verifier starts a disposable production server and writes screenshots plus `media/verification.json`. It tests 1920×1080 and 390×844, actual offline capture/reload, original photo bytes and decoding, keyboard placement, three layers, reconnect, queued demo output, all four exports, itemized cost totals/source pins, console/page errors and horizontal clipping. It measures the primary mobile controls and correction form against a 44 × 44 pixel minimum. Injected transaction aborts retain capture and correction drafts; retries preserve their UUIDs. Post-commit read and notification failures check that saved evidence keeps an accurate success notice. The evidence ZIP is independently parsed; every photo hash, exported drawing geometry, pin coordinate and correction audit is checked. New observations and review changes retain the original report snapshot and show stale coverage after offline reload. Separate field browser tests cover simultaneous writers, the correction-history limit and delayed revision receipts. Fixture receipts are explicitly test data, not live Firebase proof.

The reconnect browser suite builds the actual controller with a test-only AI adapter. Held responses and receipt fixtures check coalesced retries, an offline transition before settlement, draft save/cancel, an already-synced snapshot and a newer photo-callout revision written in another tab. These checks make no live Firebase calls.

Install a browser with `bunx playwright install chromium`. The standard download is blocked here, and system Chromium cannot create its process socket. A working alternative was installed with Bun outside the project. Reproduce this workspace's actual Chromium 158 tests with:

```sh
. /workspace/env.sh
export FIELDPULSE_CHROMIUM_MODULE=/workspace/toolchains/fieldpulse-browser/node_modules/@sparticuz/chromium/build/index.js
bun run verify
bun test --timeout 30000 ./src/field/field.browser.ts
```

These runs use SwiftShader software rendering. The verifier measures 32 alternating toolbar zoom clicks, each followed by an SVG geometry read. It records the combined duration and separates synchronous click dispatch from the subsequent SVG lookup and geometry read. Both phases include host scheduling; handlers can perform layout before returning. Each phase's median and p95 is calculated independently, so those summaries cannot be added. The 4 ms target applies to the combined p95. These samples exclude paint completion, pointer gestures and physical-device frame timing. Measured rules latency does not establish native model timing. Failure-injection tests use real IndexedDB transactions and browser notifications; cloud acknowledgment wording and adapter deadlines use explicitly labeled fixtures and doubles.

The project pins Playwright 1.65.0. Its expected Chromium is 158.0.8127.18; the available serverless package supplies 158.0.8127.0. This is the same build branch with a different patch version. The verifier records the actual binary and uses a standard 30-second action deadline; install the official bundled browser when your environment permits it.

## Android and iOS

```sh
bun run build
bun mobile/install.ts
bunx cap sync
```

The bridge installer is idempotent. Android requires JDK 21, SDK 36 and a compatible device. Set the SDK location outside Git, then run `cd android && ./gradlew assembleDebug`. ML Kit is called only when its feature status is available. iOS requires Xcode with the Foundation Models SDK; open `ios/App/App.xcodeproj`, resolve SPM dependencies, configure signing and run on a device. Foundation Models is availability-guarded for iOS 26; unavailable models use local rules.

The shared cloud adapter uses Firebase's CustomProvider with the native SDK attestation token in Capacitor: Android Play Integrity, and Apple App Attest with DeviceCheck fallback. Registration and provisioning instructions are in [mobile/APP_CHECK.md](mobile/APP_CHECK.md). A missing or mismatched native configuration fails clearly. Android compiled against the actual ML Kit and Firebase SDKs; physical-device inference, Xcode/device validation and live attestation remain open gates. A debug compile does not establish hardware model availability or production signing.

See [FIREBASE_SETUP.md](FIREBASE_SETUP.md), [ARCHITECTURE.md](ARCHITECTURE.md) and [DEVPOST_SUBMISSION.md](DEVPOST_SUBMISSION.md). Original [SPEC.md](SPEC.md) and Apache-2.0 [LICENSE](LICENSE) are preserved.
