# Faster bundle import: design

Date: 2026-12-15. Base: `main` at f9d7179 (release 1.10.0). Branch `claude/import-speed`.
Status: draft for the owner's approval.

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

With the list unmounted, the per-film costs are:
- measuring: 16 ms per film. About 14 ms of that is the Electron main process's global `fetch` (a direct HTTP call to
  the backend takes 1.0 to 1.4 ms);
- writing: 44 ms per film. About half of that is `loadStudyImages` in `storedImageFacts`. It builds an overlay canvas
  the import never uses: a `getImageData` readback, `buildOverlayPixels` and a `putImageData`. It also turns the
  stored PNG's base64 into bytes one character at a time.

The prompt's option boxes and conflict choice have the same problem. `setImportOption` re-plans and calls
`refreshTable`. Because the key holds `pendingImport`, each click rebuilds all 2300 rows, which takes 1.1 to 7.4 s per
click as measured.

## Goals

- Imports finish in seconds, not minutes, with the Find list on screen. Targets on this workstation:
  - the Dec 15 export with all five boxes and "keep the bundle's": under 35 s (estimate 20 to 30 s);
  - the Dec 4 bundle with the defaults: under 25 s (estimate 12 to 20 s).
- Ticking a box or picking a conflict choice in the import prompt redraws the prompt, not the list.
- Everything an import writes is identical byte for byte to what 1.10.0 writes for the same library, bundle and choices.

## Non-goals

- Reusing the bundle's stored measurements, or its image fingerprints and outlines. This was option 3, and the owner
  chose option 1 instead. Once the redraw is fixed, reuse would save about 1 s and 3 s, and it would add a version rule
  and a trust rule.
- A Replace mode. The owner chose "make merge faster" over it on 2026-12-15.
- Concurrent /measure calls. Spec 2026-12-12 §4.8 step 2 and `test/import-merge.test.js` (around line 252) keep the
  calls in sequence, and once change C is in, concurrency would save under 0.5 s.
- Writing each annotation file once instead of twice (step 8's flag sync rewrites the merged files). That saves about
  2 s and adds a rule.
- Making the list itself cheaper to rebuild (a virtual list, lighter rows). That is separate work. The 3 full rebuilds
  left per import cost 0.5 to 2 s each.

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
- Any change to which errors a person sees, or their wording. An error must never carry a path or a port.

## Approaches considered

1. **Chosen (option 1).** Stop the per-film redraw, redraw only the prompt on an option click, call /measure without
   the global `fetch`'s overhead, and decode stored images without the unused overlay. This gives the most speed with
   no change to output.
2. **Redraw fix only (option 2).** The smallest change, at about 45 s and 30 s. It leaves 16 ms per film in measuring
   and about 20 ms per film in writing.
3. **Option 1 plus reusing the bundle's numbers and fingerprints (option 3).** About 4 s faster again. It needs a
   measurement-version rule that every future release must keep, and the import would trust the sender's fingerprints.
   The owner declined it.

## Design

### A. The import's count updates in place

- Add one function that gives the count's text: "Merging 3 of 10…" or "Writing 3 of 10…". It is exported for the unit
  tests. Both `buildFilterBar`'s import-progress group and a new in-place painter use it, so the two can never disagree.
- The in-place painter sets the text of the progress text node inside the bar's import-progress group, when that node
  exists. It does nothing when the screen is not mounted.
- `progress()` stores `importProgress` and calls the painter. It never calls `refreshTable()`. `PROGRESS_PAINT_MS` and
  `paintedAt` are removed.
- The gate key's `importProgress` slot becomes `importProgress !== null`, in the same position.
  `menuClosedInPlace()` and `bulkClosedInPlace()` rewrite the last two slots by position, so the slot order must not
  change. A store notification during a pass then no longer rebuilds the list, and the switch from Merging to Writing
  is painted in place too.
- At the start of `confirmImport`, set `importing` and the first `importProgress` before `setFlagsBusy('import')`. Its
  single store notification then draws the bar with the count, and the following `refreshTable()` finds nothing
  changed.
- Full rebuilds left per import: 3 (the start, step 6's state change, and the finally block). Today there are about one
  per film per pass.
- Update the comments in `confirmImport` and above the gate key that describe the old throttle.

### B. An option click redraws only the bar

- In the screen's `update()`, after the gate key is computed: when the key differs from `lastKey` only in the
  `pendingImport` slot, rebuild only the bar (`buildFilterBar`). Leave the table, its scroll position, any open menu and
  its listeners as they are. Then set `lastKey`.
- This is safe because nothing outside the bar reads `pendingImport`: not `buildTable`, `buildRow`, `buildMenu`,
  `placeMenu`, the flags popup or the bulk flag list. Everything else that reads it runs before the key: the
  reconciliation, which may set `pendingImport` or `bulkFlags` to null, and the Import bundle… button, which lives in the
  dropzone.
- The bar-only path keeps everything `update()` does for the bar today:
  - the focus snapshot and restore by `data-find-key`, including the prompt's fallback to Segment;
  - `flagsPopup = null` after the bar is mounted;
  - `placeFlagsPopup()` and `placeBulkFlags()` at the end.
- It applies wherever only `pendingImport` changes: an option click (`setImportOption`), opening the prompt
  (`importBundleFrom`), Cancel (`cancelImport`), and the plan being withdrawn when it has nothing to import. Starting
  the import also changes `importing`, so it still rebuilds in full.
- Every other slot is unchanged: a full rebuild, exactly as today.

### C. /measure through Electron's `net.fetch`

- In `main.js`, the `measure` IPC handler calls Electron's `net.fetch` instead of the global `fetch`. `main.js` line 5
  already binds `net` to `node:net`, so Electron's `net` is imported under another name.
- The handler keeps everything else as it is:
  - the "The bundled backend is not ready." error;
  - POST with a JSON body and the `content-type` header;
  - `AbortSignal.timeout(60000)` (FW-3). Electron 44's `net.fetch` honours `init.signal`;
  - the error mapping: when the response is not OK, the body's `detail`, else "Measurement update failed with status
    N.";
  - `response.json()` on success.
- A network failure (the request cannot be made at all) rejects with one fixed sentence that carries no URL or port,
  for example "The measurement service did not answer." The timeout's own rejection stays as it is today.
- Measured in a harness on this workstation: 0.6 ms per call in the main process against 14.5 ms with the global
  `fetch`.
- Calls stay one at a time. The level editor's measure queue and re-runs use the same handler and get faster too.
- To make the handler testable, its body moves into a small CommonJS module that takes the fetch function and the base
  URL as arguments, the way `store-io.js` and `bundle-io.js` are split out of `main.js`.

### D. Reading a stored image's facts without the overlay

- `bitmapFromBase64` (renderer/viewer/canvas.js) converts base64 to bytes with `Uint8Array.fromBase64` when it exists,
  and otherwise with an indexed `charCodeAt` loop into a preallocated `Uint8Array`. Both give exactly the bytes of
  today's `Uint8Array.from(atob(...), charCodeAt)`. The `createImageBitmap` call and its options are unchanged.
- Add `decodeStoredImages(sidecar)`. It decodes `image_png` and `mask_png` with `bitmapFromBase64` and returns
  `{ image, mask, width, height, labels }`. It builds no overlay canvas: no `getImageData`, no `buildOverlayPixels`, no
  `putImageData`.
- `storedImageFacts` (renderer/screens/analysis.js) calls `decodeStoredImages` instead of `loadStudyImages`, passes the
  result to `imageFacts` unchanged, and closes both bitmaps in its `finally` as it does today. The digest and the mask
  pixels then come from bitmaps decoded exactly as today, so every fingerprint and outline is unchanged.
- `loadStudyImages` keeps building the overlay for the viewer, which uses it. It shares `bitmapFromBase64`, so it gets
  the faster byte conversion too.

## Expected durations (estimates from the measured parts)

| | 1.10.0 (measured) | After A to D (estimated) |
|---|---|---|
| Dec 15 export, all five boxes + keep the bundle's | 2092.5 s | 19 to 28 s |
| Dec 4 bundle, defaults | 768 s (rehearsal) | 12 to 20 s |

For the Dec 15 import: measuring about 1 s, backup and placement about 3 s, writing about 12 to 15 s, and the step 6 save
plus the three rebuilds about 2 to 7 s.

## Verification

### Unit tests (`node --test test/*.test.js`)

- The count's text: "Merging 3 of 10…" and "Writing 3 of 10…".
- The measure handler module, with an injected fetch:
  - the not-ready error;
  - `detail` used when present, else the status sentence;
  - a network failure gives the fixed sentence, with no URL or port in it;
  - the 60 s signal is passed through;
  - the request's method, headers and body.
- The base64 conversion gives exactly the bytes of `Uint8Array.from(atob(s), charCodeAt)` for all 256 byte values and
  for lengths 0 to 4 and around padding, both with and without a `fromBase64` stand-in.
- `decodeStoredImages` makes no `getImageData` or `putImageData` call. The `storedImageFacts` tests in
  `test/hand-work-run.test.js` stay green.
- The bar-only rule: a key that differs only in the `pendingImport` slot is bar-only; any other difference is full.
  This is a pure helper, exported for the test.
- Every existing test stays green, including the one-call-at-a-time measuring test and the key-order tests.

### Smoke tests (`tools/smoke`)

- `smoke-bundle.mjs`'s progress watcher records text changes inside `.studies-progress-text`, not only added elements.
  Without this, the in-place count is invisible to it and its "Writing" check fails.
- New: an import of 20 or more merges replaces `.studies-table` at most 3 times, and the count's last text reads
  "Writing N of N…".
- New: an option click in the prompt leaves `.studies-table` the same node, and focus stays on the clicked control.
- New: 100 `window.spineContour.measure` calls finish in under 300 ms.
- Every existing smoke suite passes, the bundle and re-segment suites among them.

### The gate (before the owner tests; DOM, store and file reads only, no screenshots of films)

- A fresh copy of `%TEMP%\spine-contour-gate-retest`. Import the Dec 15 export with all five boxes and "keep the
  bundle's", with the Find list on screen.
- Compare it with the 1.10.0 result in `%TEMP%\spine-contour-speed-profile`: identical bytes for all studies, all 562
  annotation files and all 2165 stored results; the same toast; under 35 s.
- A second fresh copy, the Dec 4 bundle with the defaults, against a 1.10.0 reference made on a third fresh copy:
  identical bytes; under 25 s.
- The owner's real library and `%TEMP%\spine-contour-gate-1-10-0` are never opened or written.

## Risks

- The cost of a frame that changes one text node on a page of 62,000 nodes has not been measured. It is expected to be
  small: the spinner animates by transform, and the count uses a monospace font. If the gate shows a cost, give
  `.studies-progress-text` `contain: layout` or a fixed width.
- `net.fetch` goes through Chromium's network stack. Chromium bypasses any proxy for loopback addresses by default, and
  the app sets no proxy, webRequest handler or custom protocol. The smoke test and the gate exercise it end to end.
- `Uint8Array.fromBase64` exists in Electron 44's renderer but not in the Node that runs the unit tests. The unit tests
  cover the fallback and a stand-in; the smoke tests and the gate cover the real fast path.

## Left to the builder

- Function and module names, and how the bar-only path shares code with the full rebuild in `update()`.
- The exact fixed sentence for a /measure network failure, within the rule above.

## Release

A patch release, 1.10.1, with a CHANGELOG entry and release notes. Fetch tags before the version bump. Push, PR and
release only on the owner's say-so.
