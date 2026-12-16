# Faster bundle import: design

Date: 2026-12-15. Base: `main` at f9d7179 (release 1.10.0). Branch `claude/import-speed`.
Status: checked against the code by five independent reviewers (four adversarial, one builder check) and revised; for
the owner's approval.

## Why

The owner asked to "make merge faster". In 1.10.0 a bundle import that merges hundreds of films takes many minutes:
- about 13 minutes for the Dec 4 bundle with the defaults (384 merges; the Dec 13 rehearsal);
- 34.9 minutes for the owner's Dec 15 export with all five boxes ticked and "keep the bundle's" (562 merges, 59 flags
  only), measured on a copy of the owner's library with the Find list on screen.

## What the time goes to (measured, 2026-12-15)

The same Dec 15 import ran twice on two fresh copies of the owner's library (`%TEMP%\spine-contour-gate-retest`, as it
was on Dec 12):
- With the Find list on screen: 2092.5 s from Import to the closing toast.
- With the app switched to Calibration 5 s after Import (so the Studies screen was unmounted): 43.3 s.
- The two results are identical byte for byte: 2300 of 2300 studies, 562 of 562 annotation files and 2165 of 2165
  stored results.

The cause is the import's progress count. `progress()` in `confirmImport` (renderer/screens/studies.js, around line
1425) stores a new `importProgress` object and calls `refreshTable()` at most every `PROGRESS_PAINT_MS` (200 ms). The
gate's key holds that object, so each call rebuilds the whole Find list: 2300 rows and about 62,000 nodes. A rebuild
takes 0.44 to 2.3 s, longer than the 200 ms throttle, so every film rebuilds the list again. A CPU profile of the
measuring pass splits the time three ways:
- rebuilding the rows: 34%;
- collecting the discarded rows' garbage: 19%;
- the frame's style, layout and paint: 47%;
- the /measure work itself: 0.02%.

With the list unmounted, the per-film costs are as follows. Both were measured under the CPU profiler, which inflates
them.
- Measuring: 16 ms per film. About 14 ms of that is the global `fetch` in Electron 44's main process. The cost belongs to
  Electron 44's bundled Node (24.18.1) and comes before the response headers arrive. System Node makes the same call in
  0.3 ms, and no setting removes the difference.
- Writing: 44 ms per film. About half of that is `loadStudyImages` in `storedImageFacts`, which builds an overlay
  canvas the import never uses (a `getImageData` readback, `buildOverlayPixels` and a `putImageData`). It also turns
  the stored PNG's base64 into bytes with `Uint8Array.from(binary, charCodeAt)`, which is slow.

The prompt's option boxes and conflict choice have the same problem. `setImportOption` re-plans, at about 85 ms
measured, then calls `refreshTable`. Because the key holds `pendingImport`, each click rebuilds all 2300 rows.

## Goals

- Imports finish in about half a minute, not tens of minutes, with the Find list on screen. Acceptance targets on this
  workstation:
  - the Dec 15 export with all five boxes and "keep the bundle's": under 45 s (estimate 25 to 35 s);
  - the Dec 4 bundle with the defaults: under 30 s (estimate 15 to 25 s).
- Ticking a box or picking a conflict choice in the import prompt re-plans and redraws the bar, not the list.
- Everything an import writes is identical byte for byte to what 1.10.0 writes for the same library, bundle and choices.

## Non-goals

- Reusing the bundle's stored measurements, or its image fingerprints and outlines. This was option 3. The owner chose
  option 1 instead: once the redraw is fixed, reuse would save only about 1 s and 3 s, and it would add a version rule
  and a trust rule.
- A Replace mode. On 2026-12-15 the owner chose "make merge faster" over it.
- Concurrent /measure calls. Spec 2026-12-12 §4.8 step 2 and `test/import-merge.test.js` (around line 252) keep the
  calls in sequence, and after change C concurrency would save under 0.5 s.
- Writing each annotation file once instead of twice. Step 8's flag sync rewrites the merged files. Changing that would
  save about 2 s and add a rule.
- Making the list itself cheaper to rebuild, for example with a virtual list or lighter rows. That is separate work. An
  import still rebuilds the list 3 times, and opening the prompt 2 times. Each rebuild costs 0.44 to 2.3 s.
- Switching `readStoredImages` (imageInfo's read when Mark reviewed is used on a film that is not cached) to the lean
  decode. It is not on the import path, so it stays on `loadStudyImages` unchanged.
- Closing the one bitmap that did decode when the other fails in `storedImageFacts`. That gap exists in 1.10.0 and
  stays as it is. No stored result in the owner's library triggers it.

## Anti-goals (a failure even if it is faster)

- Any change to an import's output: studies.json entries, annotation files, stored results, backups, the toast text,
  the closing counts.
- Any weakening of the 1.10.0 guards:
  - `stillPlanned` (P19);
  - the editor holds;
  - the prediction backups and their settling (P20);
  - step 6's single state change with no await (PB4);
  - Exit held while an import runs (`holdClose`);
  - the review-moved line (`mergedQc`);
  - the measure timeout (FW-3).
- Any change to which errors a person sees, or their wording. This covers the editor's toasts, a re-run's toast and its
  stored `processingError`, the Failed tooltip, the batch and import closing toasts, the viewer and the preview.
- A failure that becomes slower. For example, a dead backend must still fail each measuring call at once.

## Approaches considered

1. **Chosen (option 1).**
   - Stop the per-film redraw.
   - Redraw only the bar on an option click.
   - Call /measure without the main process's global `fetch`.
   - Decode stored images without the unused overlay.

   This gives the most speed with no change to output.
2. **Redraw fix only (option 2).** The smallest change. It leaves about 16 ms per film in measuring and 10 to 18 ms
   per film in writing.
3. **Option 1 plus reusing the bundle's numbers and fingerprints (option 3).** It needs a measurement-version rule
   that every future release must keep, and the import would trust the sender's fingerprints. The owner declined it.

For the /measure call (change C), three clients were measured in Electron 44's main process against the real backend:

| Client | Per call (p50) | 100 calls through the bridge | A refused connection fails in |
|---|---|---|---|
| Global `fetch` (1.10.0) | 14.8 ms | 1312 to 1413 ms | under 1 ms |
| Electron `net.fetch` | 1.1 ms | 139 to 160 ms | 0.25 to 2.1 s (mean about 1 s) |
| `node:http` | 0.4 to 0.6 ms | 98 to 105 ms | 0.2 to 0.7 ms |

`net.fetch` was the first draft's choice and is rejected for two reasons:
- **It reports a refused connection slowly.** It takes about 1 s per call on Windows. An import whose backend had died
  would spend about 10 minutes failing its 562 measuring calls, with Exit held.
- **It changes error wording in four cases:**
  - a refused connection;
  - a reset before the headers;
  - a reset mid-body;
  - a timeout during the body.

`node:http` is already how `backend-client.cjs` talks to the backend (`postForm`). It is the fastest of the three and
fails fast, and its errors can be mapped exactly onto 1.10.0's wording.

## Design

### A. The import's count updates in place

**The count's text**
- One exported function gives the count's text: `Merging 3 of 10…` or `Writing 3 of 10…`.
- `buildFilterBar`'s import-progress group and the in-place painter both use it, so the two can never disagree.
- It never throws for either phase with any whole `done` and `total`.

**The painter**
- The in-place painter looks the node up on every call as
  `mounted?.bar.querySelector('[data-find-key="import-progress"] .studies-progress-text')`.
- It sets that node's text when the node exists, and does nothing otherwise, including when the screen is not
  mounted.
- It keeps no reference to the node between calls, because any rebuild or navigation replaces it.
- It never touches the batch progress group. That group uses the same `.studies-progress-text` class with a nested
  `.study-processing-detail` that `update()` rewrites.

**When it paints**
- `progress()` stores `importProgress` and calls the painter. It never calls `refreshTable()`. `PROGRESS_PAINT_MS` and
  `paintedAt` are removed.
- At the pass switch (studies.js:1486-1487), the writing `importProgress` is assigned and the painter is called in
  place of the `refreshTable()` there, so `Writing 0 of N…` shows as it does in 1.10.0.
- When no merge reaches the write pass, `importProgress` becomes null there, and step 6's state change redraws the bar
  without the count. `writeMerges([])` resolves at once, so this happens with no real wait.
- The rule: every assignment of a non-null `importProgress` is followed by a painter call. Every change between null
  and non-null is followed by a full rebuild: the start's notification, step 6's `setState`, or the `finally`.

**The gate key**
- The key's `importProgress` slot becomes `importProgress !== null`, in the same position.
- `menuClosedInPlace()` and `bulkClosedInPlace()` rewrite the last two slots by position, so the slot order must not
  change. See B for the exported slot list that pins it.
- A store notification during a pass then no longer rebuilds the list.

**The start of an import**
- At the start of `confirmImport`, `importing` and the first `importProgress` are set before `setFlagsBusy('import')`.
- That call's single store notification then draws the bar with the count. The `refreshTable()` that follows is kept,
  and finds nothing changed.

**How many full rebuilds are left in `confirmImport`**
- 3 when it runs to its closing toast (the start, step 6's state change, the `finally`), with or without merges.
- 2 when it stops before placing anything.
- Reading the bundle before the prompt (`importBundleFrom`) keeps its own two: its start and its `finally`.
- A change to the key for another reason (a tick, a search, a Workspace load) still rebuilds, as today, but nothing
  rebuilds per film.

**Comments to update** (each describes the per-step object or the throttle):
- the declaration of `importProgress` (studies.js:663-666);
- `confirmImport`'s (1422-1424);
- the gate key's (2288-2292);
- `tools/smoke/README.md:936`.

### B. An option click redraws only the bar

**The slot list and the rule**
- The gate key is built from one exported list of slot names, `FIND_KEY_SLOTS`, in today's order:
  `studies, query, running, confirmingId, confirmingSelected, confirmingRegion, editingSubject, editingFlags,
  exporting, importing, pendingImport, deletingStudies, flagsBusy, paramSelected, batch, findSort, findFilters,
  confirmingResegment, importProgress, bulkFlags, openMenu`.
  The `importProgress` slot's value is `importProgress !== null` (see A).
- An exported pure helper, `barOnlyChange(key, lastKey, menuOpen)`, is true only when all of these hold:
  - both keys are arrays of the same length;
  - the slot at `FIND_KEY_SLOTS.indexOf('pendingImport')` differs;
  - every other slot is `===`;
  - no header menu is open (`menuOpen` is false).
- When `barOnlyChange` is true, `update()` rebuilds only the bar (`mount(barHost, buildFilterBar(...))`), then sets
  `lastKey`. Every other change is a full rebuild, exactly as today.

**The bar-only path**
- It keeps the table node, its scroll position and its listeners.
- It keeps the focus snapshot and restore by `data-find-key`, including the prompt's fallback to Segment.
- It does NOT clear `flagsPopup`. The kept table still owns any open flags editor and its popup. `update()` clears the
  variable today only because `buildTable` sets it again straight after.
- It runs `placeFlagsPopup()` and `placeBulkFlags()` at the end, as the full path does.
- With a header menu open, a full rebuild is kept. A menu placed against the table could otherwise sit up to a
  scrollbar's width off when the bar's height changes.

**Why this is safe**
- Nothing in the table, the header menus or the flags popup reads `pendingImport`: not `buildTable`, `buildRow` and
  its cells, `filterHeader`, `buildMenu`, `placeMenu` or `placeFlagsPopup`.
- The bar's flag list is drawn by `buildFilterBar`, and `update()` closes it whenever `pendingImport` is set
  (2240-2242). A prompt that opens with the flag list open therefore changes the `bulkFlags` slot too, and rebuilds in
  full.
- Everything else that reads `pendingImport` runs before the key: the reconciliation (S26) and the Import bundle…
  button in the dropzone.

**Where it applies**
- It applies wherever only `pendingImport` changes:
  - an option click (`setImportOption`);
  - Cancel and Escape (`cancelImport`);
  - the prompt's own repaint inside `importBundleFrom` (1322-1324);
  - S26 withdrawing the prompt when the person leaves for the Parameters tab. `studiesTab` is not in the key.
- These still rebuild in full:
  - S26 withdrawing the prompt because the library changed (`live.studies` changes too);
  - `confirmImport` (`importing` and `flagsBusy` change);
  - the first `update()` after `render()`.
- Opening the prompt still rebuilds the list twice: once when `importBundleFrom` takes its locks (1295-1299) and once
  when its `finally` releases them (1329-1332). Only the repaint between them becomes bar-only, so opening drops from 3
  full rebuilds to 2.
- An option click still re-plans (`planImport`, about 85 ms measured over a 2300-study copy against the Dec 15 bundle)
  and redraws the bar. It no longer rebuilds the list.

### C. /measure through `node:http`

**Where it lives**
- The handler's work moves into `backend-client.cjs` as
  `measureGeometry({ baseUrl, geometry, timeoutMs = MEASURE_TIMEOUT_MS })`, with `MEASURE_TIMEOUT_MS = 60000` exported.
- `backend-client.cjs` is already in package.json `build.files`, `electron-builder.preview.yml` `files`,
  `tools/packaging/check_desktop_bundle.cjs`'s shipped list and `test/main-process-syntax.test.js`, so no allowlist
  changes.
- main.js's `measure` handler keeps its not-ready check (`The bundled backend is not ready.`). It then calls
  `measureGeometry` with the current `backendBaseUrl`, which is passed on every call and never captured at load.

**The request**
- POST `${baseUrl}/measure` with `content-type: application/json`, a `content-length`, and the body
  `JSON.stringify(geometry)`.
- It is sent with `agent: false`: a fresh connection per call. A reused connection could race uvicorn's 5 s keep-alive
  close. Measured at 0.41 ms per call.
- The response body is collected as Buffers and decoded once with `TextDecoder('utf-8')`, as fetch's `response.json()`
  does (a leading BOM is dropped).

**Error mapping, kept identical to 1.10.0's global `fetch`.** Classification is by `signal.aborted`, not by error name.
- **The timeout.**
  - The signal is `AbortSignal.timeout(timeoutMs)`.
  - When it fires, before the headers or during the body of an OK response, the request is destroyed and the call
    rejects with `signal.reason`. During the body of any other status it gives `{}` and the status sentence instead,
    as below (clarified 2026-12-16 to match 1.10.0, which the plan's `e500hang` route pins).
  - That is a `TimeoutError` reading `The operation was aborted due to timeout`, as today.
- **No response at all.** Any request error before a response arrives (refused, or reset before the headers) rejects
  with `new TypeError('fetch failed')`. The backend's port comes from the dynamic range (49152 and up), which holds
  none of the ports fetch refuses, so fetch's own bad-port refusal never applies.
- **An OK response (200 to 299).**
  - A body error rejects with `new TypeError('terminated')`, unless the signal fired, in which case it rejects with
    `signal.reason`.
  - Otherwise the text is parsed with `JSON.parse`. A `SyntaxError` passes through, with the same message
    `response.json()` gives.
- **Any other status.**
  - The body is read and parsed. Any failure there, including the signal firing, gives `{}`, as today's
    `response.json().catch(() => ({}))` does.
  - The call then rejects with `new Error(body.detail || 'Measurement update failed with status N.')`.
- Every visible string therefore stays as it is: `fetch failed`, `terminated`,
  `The operation was aborted due to timeout`, the `detail`, the status sentence, and the JSON `SyntaxError` text. The
  renderer's `cleanMessage` (renderer/api.js) strips the IPC prefix and the error's name, as it does today.

**What changes and what does not**
- Calls stay one at a time.
- The level editor's measure queue and re-runs use the same handler, so they get faster too.
- A dead backend still fails each call within a millisecond.

### D. Reading a stored image's facts without the overlay

**The byte conversion**
- `bitmapFromBase64` (renderer/viewer/canvas.js) turns base64 into bytes through a small exported helper,
  `base64Bytes(base64)`.
- The helper runs `atob(base64)` exactly as today, then copies the result into a preallocated `Uint8Array` with an
  indexed `charCodeAt` loop.
- The bytes are today's, and a damaged or missing image still fails with `atob`'s own error and wording. That error is
  shown by restoreFilm's toast (analysis.js:833) and the preview message (analysis.js:1144).
- `Uint8Array.fromBase64` is not used. It rejects damaged input with other errors (`SyntaxError: …`,
  `TypeError: input argument must be a string`), and over the loop it would save only about 0.1 s per import.
- The `createImageBitmap` call and its options are unchanged.

**The lean decode**
- Add `decodeStoredImages(sidecar)` in canvas.js. It decodes `image_png` and `mask_png` with `bitmapFromBase64`, both
  together as `loadStudyImages` does.
- It returns `{ image, mask, width: image.width, height: image.height, labels: sidecar.labels ?? null }`.
- It rejects whenever either decode rejects, including a missing mask. A damaged stored result therefore still fails the
  film with `its stored result could not be read`.
- It creates no canvas: no `getImageData`, no `buildOverlayPixels`, no `putImageData`.

**Who uses it**
- `storedImageFacts` (renderer/screens/analysis.js) calls `decodeStoredImages` instead of `loadStudyImages`. It passes
  the result to `imageFacts` unchanged, and closes both bitmaps with `disposeStudyImages` in its `finally`. That
  function reads only `image.close` and `mask.close`, so it needs no change.
- The digest and the mask pixels come from bitmaps decoded exactly as today. Measured over all 2165 stored results in a
  copy of the owner's library: sha256, size, mask bytes and labels are equal in 2165 of 2165.
- `loadStudyImages` keeps building the overlay for the viewer (restoreFilm, a re-run's cached images), which uses it. It
  shares `bitmapFromBase64`, so it gets the faster conversion too.

## Expected durations (estimates from the measured parts)

| | 1.10.0 (measured) | After A to D (estimated) | Target |
|---|---|---|---|
| Dec 15 export, all five boxes + keep the bundle's | 2092.5 s | 25 to 35 s | under 45 s |
| Dec 4 bundle, defaults | 768 s (rehearsal) | 15 to 25 s | under 30 s |

For the Dec 15 import, the estimate breaks down as follows:
- measuring: under 1 s;
- backup and placement: about 3 s;
- writing: about 15 to 20 s. 540 of the 562 merges decode a stored image, and the lean decode saves about 9 to 18 ms
  on each;
- the step 8 flag sync: about 2 s;
- the step 6 save and the three rebuilds: about 2 to 7 s.

The writing figures come from runs under the CPU profiler, so the real times are likely lower.

## Verification

### Unit tests (`node --test test/*.test.js`)

**Count (A)**
- The count's text reads `Merging 3 of 10…` and `Writing 3 of 10…`, and never throws for either phase with any whole
  `done` and `total`.

**Key (B)**
- `FIND_KEY_SLOTS` names today's 21 slots in today's order, and its last two names are `bulkFlags` and `openMenu`.
- `barOnlyChange` is true when only the `pendingImport` slot differs and no menu is open.
- It is false in each of these cases:
  - `lastKey` is null;
  - the lengths differ;
  - the keys are identical;
  - any other single slot differs;
  - that slot and any other slot both differ;
  - a menu is open.

**Measuring (C)**
- A parity test starts a real local HTTP server inside `node --test` with these routes:
  - `200 JSON`;
  - `422 {detail: "x"}`;
  - `422` with a FastAPI-style array `detail`;
  - `500` with a text body;
  - `200` with bad JSON;
  - a route that never answers;
  - a route that sends the headers and then stalls the body;
  - a socket reset mid-body;
  - a reset before the headers;
  - a closed port.
- Each case runs through 1.10.0's handler logic on Node's own `fetch` (kept verbatim in the test as the reference) and
  through `measureGeometry`, with a short injected `timeoutMs`. The test asserts the same resolved value, or the same
  rejection name and message.
- `MEASURE_TIMEOUT_MS === 60000`.
- The request uses method POST, `content-type: application/json`, and the body `JSON.stringify(geometry)`.

**Decoding (D)**
- `base64Bytes(s)` equals `Uint8Array.from(atob(s), charCodeAt)` for all 256 byte values, for lengths 0 to 6, for
  unpadded input, for non-zero padding bits and for embedded whitespace. A damaged string throws `atob`'s own error.
- `decodeStoredImages` creates no canvas (with `document.createElement` and `createImageBitmap` stubbed in the repo's
  harness style). It returns `{ image, mask, width, height, labels }`, which `disposeStudyImages` closes.
- `decodeStoredImages` rejects when `image_png` or `mask_png` is missing, as `loadStudyImages` does.
- `storedImageFacts` creates exactly one canvas, `imageFacts`' own. It is counted through the harness's
  `document.createElement` in `test/hand-work-run.test.js`; today's code creates two.

**Existing tests**
- Every existing test stays green, including the one-call-at-a-time measuring test.

### Smoke tests (`tools/smoke`)

**The progress watcher (`smoke-bundle.mjs`)**
- `watchProgress` observes `{childList, subtree, characterData}`.
- Besides the import-progress groups added to the bar, it records the text of any mutation whose target (or the
  target's parent, for a Text node) is the `.studies-progress-text` inside `[data-find-key="import-progress"]`. This
  works whether the painter sets `textContent` or the text node's `data`.
- Without this change, the in-place count is invisible to the watcher and check d1's "Writing" check fails.
- Update tools/smoke/README.md:936 to match.

**New import checks**
- The setup:
  - the Find list is on screen;
  - an import has 20 or more merges, every one of which reaches the write pass;
  - an observer on `.studies-table-host`'s childList is attached before `confirmImport()` is called.
- The observer counts exactly 3 replaced `.studies-table` nodes.
- The host is still connected at the end.
- The count's last text reads `Writing N of N…`.

**New prompt checks.** With the prompt up, a MutationObserver on `.studies-table-host` (childList, subtree) must record
zero mutations, and `.studies-table` and its first row must stay the same nodes, in each of these cases:
1. A trusted CDP mouse click on each box's label and on each conflict choice. Each time, the box or choice is drawn
   checked or pressed, the counts text is redrawn as expected, and focus is on the pressed control.
2. Space on a focused box.
3. Cancel. The prompt is gone, and Import bundle… is enabled and focused.
4. With the table's `scrollLeft` set to its maximum, a box click leaves it unchanged.
5. Leaving for the Parameters tab withdraws the prompt, and back on Find the normal bar shows.

One more check: `importBundleFrom` replaces `.studies-table` exactly twice.

**Measuring**
- New: 100 sequential `window.spineContour.measure` calls with stored geometries finish in under 600 ms. On this
  workstation 1.10.0 takes 1312 to 1413 ms, and `node:http` measured 98 to 105 ms.

**Existing suites**
- Every existing smoke suite passes, among them the bundle and re-segment suites, and the checks that pin the key's
  last two slots: smoke-reviewer.mjs section 2 (R16), smoke-studies.mjs 20.16 (M4) and 21.5.

### The gate (before the owner tests; DOM, store and file reads only, no screenshots of films)

- Copy A: a fresh copy of `%TEMP%\spine-contour-gate-retest`.
  - Import the Dec 15 export with all five boxes and "keep the bundle's", with the Find list on screen.
  - Compare the result with the 1.10.0 result in `%TEMP%\spine-contour-speed-profile`. Expected: identical bytes for
    all studies, all 562 annotation files and all 2165 stored results; the same toast; under 45 s.
- Copies B and C: two more fresh copies.
  - Import the Dec 4 bundle with the defaults into copy B, and compare it with a 1.10.0 reference made on copy C.
    Expected: identical bytes; under 30 s.
- The owner's real library and `%TEMP%\spine-contour-gate-1-10-0` are never opened or written.

## Risks

- **Frame cost of the in-place count.** Changing one text node on a page of 62,000 nodes has a frame cost that has not
  been measured in the app. It is expected to be small: the spinner animates by transform, and the count uses a
  monospace font. If the gate shows a cost, give `.studies-progress-text` `contain: layout` or a fixed width.
- **A new connection per /measure call.** That is 540 short connections in a few seconds, against a dynamic port range
  of 16,384 on this workstation. Not expected to matter. The gate's Dec 15 import exercises it.
- **Emulated error wording.** The mapping reproduces undici's texts, `fetch failed` and `terminated`, so a person sees
  1.10.0's wording. The parity test pins this against Node's own `fetch`.

## Left to the builder

- Function names other than those pinned above.
- How the bar-only path shares code with the full rebuild in `update()`.
- How the key is assembled from `FIND_KEY_SLOTS`.

## Release

A patch release, 1.10.1, with a CHANGELOG entry and release notes. Fetch tags before the version bump. Push, PR and
release happen only on the owner's say-so.
