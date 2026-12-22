# Faster bundle import — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A bundle import that merges hundreds of films finishes in about half a minute with the Find list on screen,
instead of tens of minutes, and writes exactly what 1.10.0 writes.

**Architecture:** Four independent cuts. (C) The main process's `measure` handler calls the backend through
`node:http` in `backend-client.cjs` instead of Electron 44's slow global `fetch`, with 1.10.0's error wording mapped
exactly. (D) The import reads a stored result's facts through a lean decode in `renderer/viewer/canvas.js` that builds
no overlay canvas. (A) The import's count is painted in place on the Studies screen instead of rebuilding the 2300-row
Find list per film. (B) The Find screen's repaint gate is built from one named slot list, and a change to the import
prompt alone redraws only the bar.

**Tech Stack:** Electron 44, vanilla ES modules (no bundler, no runtime dependencies), `node --test` unit tests, CDP
smoke suites in `tools/smoke/`. The Python backend is unchanged.

**Spec:** `docs/superpowers/specs/2026-12-15-import-speed-design.md` ("the design"; approved by the owner 2026-12-16).
Read its Design section's part for your task, and its Anti-goals, before starting.

## Global Constraints

- Work only in the worktree `.claude/worktrees/import-speed`, branch `claude/import-speed`, off `origin/main` @
  `f9d7179` (v1.10.0). Never touch the main checkout (it holds unrelated uncommitted work) or the
  `.claude/worktrees/hand-work-reruns` worktree (the owner's test launcher runs from it). This worktree has no
  `node_modules`: Electron runs from the main checkout's, as the smoke README says.
- `dependencies` stays empty and `devDependencies` stays exactly `electron` and `electron-builder`. Vanilla ES modules.
  `renderer/` code never imports a `node:` specifier.
- No new root file: the measuring code goes into `backend-client.cjs`, which is already in package.json `build.files`,
  `electron-builder.preview.yml` `files`, `tools/packaging/check_desktop_bundle.cjs` and
  `test/main-process-syntax.test.js`. Neither allowlist changes.
- Everything an import writes is identical byte for byte to what 1.10.0 writes for the same library, bundle and choices:
  studies.json entries, annotation files, stored results, backups, the toast text, the closing counts.
- No 1.10.0 guard is weakened: `stillPlanned` (P19), the editor holds, the prediction backups and their settling (P20),
  step 6's single state change with no await (PB4), Exit held while an import runs (`holdClose`), the review-moved line
  (`mergedQc`), the 60 s measure timeout (FW-3).
- No visible error or its wording changes: the editor's toasts, a re-run's toast and stored `processingError`, the
  Failed tooltip, the batch and import closing toasts, the viewer and the preview. Every /measure rejection keeps
  1.10.0's text exactly: `fetch failed`, `terminated`, `The operation was aborted due to timeout`, the backend's
  `detail`, `Measurement update failed with status N.`, and the JSON `SyntaxError` text.
- No failure becomes slower: a dead backend fails each measuring call at once.
- /measure calls stay one at a time (spec 2026-12-12 §4.8 step 2; `test/import-merge.test.js`).
- The Find screen's key keeps its 21 slots in today's order; `menuClosedInPlace()` and `bulkClosedInPlace()` rewrite the
  last two by position.
- Unit tests: `node --test test/*.test.js` (the glob; the directory form fails on Node 24). 1533 pass at `f9d7179`.
- Smoke suites run against scratch profiles under `%TEMP%` with synthetic films, checked through DOM, store and file
  reads. Never take or send a screenshot of a real radiograph. The owner's real library (`%APPDATA%\spine-contour`) is
  never opened or written; `%TEMP%\spine-contour-gate-1-10-0` is never touched; `%TEMP%\spine-contour-gate-retest` is
  copied, never modified.
- Conventional commit prefixes (`feat:`, `fix:`, `test:`, `docs:`, `chore:`), one commit per task, committed by path,
  each message ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never a bare `git stash`.
- Nothing is pushed, no PR is opened and nothing is released until the owner says so. The release is 1.10.1.

## Review Focus

1. **The backend is gone or restarting while an import measures or the level editor re-measures.** Each call must fail
   at once with `fetch failed`, as 1.10.0 does, so an import with a dead backend ends in seconds with every merge named,
   and Exit is not held for minutes. Pinned in Task 1 (`a refused connection fails at once with fetch failed`).
2. **The person leaves the Studies screen during an import and comes back** (opens a film, visits Calibration). The
   in-place painter must do nothing while the screen is unmounted, the fresh screen must show the current count, the
   import must finish with the same toast, and no page error may occur. Pinned in Task 5 (check f8).
3. **Unusual /measure responses**: an empty 200 body, a UTF-8 byte-order mark, a body sent in several chunks, a
   non-ASCII character in the request. Each must resolve or reject exactly as 1.10.0's `fetch` did, and the request's
   `content-length` must count bytes, not characters. Pinned in Task 1 (the extra parity routes and
   `the request is a JSON POST of the geometry, sent on a fresh connection`).
4. **A damaged or missing stored image** (`image_png` or `mask_png` truncated, garbled or absent). The film must fail
   with `atob`'s own error and wording, as today, in the import (`its stored result could not be read`), the viewer and
   the preview. Pinned in Task 2 (`base64Bytes throws atob's own error for damaged input`,
   `decodeStoredImages rejects when the image or the mask is missing`).
5. **A header menu left open (by keyboard) while a prompt box changes.** The change must rebuild in full, so the menu
   is drawn again at its column, never left placed against a stale table width. Pinned in Task 4
   (`barOnlyChange is false while a header menu is open`).

## Planning rulings

- **P1.** Task order: C (Task 1) and D (Task 2) touch no Studies-screen code and go first; A (Task 3) then B (Task 4),
  because B rebuilds the key line that A changes. The smoke phase that proves A and B is Task 5.
- **P2.** Names, pinned so tasks agree: `measureGeometry`, `MEASURE_TIMEOUT_MS` (backend-client.cjs); `base64Bytes`,
  `decodeStoredImages` (canvas.js); `importCountText`, `FIND_KEY_SLOTS`, `barOnlyChange` (exported from
  `renderer/screens/studies.js`); `paintImportCount` (module-private in studies.js).
- **P3.** New test files: `test/measure-client.test.js` (Task 1) and `test/stored-images.test.js` (Task 2). The
  studies.js pure functions are tested in the existing `test/studies.test.js`; the one-canvas test goes in
  `test/hand-work-run.test.js`, beside the other `storedImageFacts` tests and their harness.
- **P4.** `watchProgress` in `smoke-bundle.mjs` changes in Task 3, not Task 5: without it, check d1's "Writing" check
  fails as soon as the count is painted in place.
- **P5.** The new smoke checks are a phase `f` of `smoke-bundle.mjs` on a fresh profile
  `%TEMP%\spine-contour-bundle-f`, ids `SP-9410`–`SP-9433` (24 films; no other suite uses them), films under
  `%TEMP%\spine-contour-bundle-films-f`, bundles under `%TEMP%\spine-contour-bundle-out-f`. Each film becomes a merge
  the cheap way: marked reviewed, exported, then its local annotation file deleted and its `labelFile` and `reviewedAt`
  cleared, so the bundle's mark comes back as a reviewed-only merge that reaches the write pass.
- **P6.** The gate (Task 6) is run by the controller, not an implementer subagent: it reads copies of the owner's
  library and the owner's bundles.

---

### Task 1: /measure through `node:http`

**Files:**
- Modify: `backend-client.cjs` (add `measureGeometry`, `MEASURE_TIMEOUT_MS`; export both)
- Modify: `main.js:227-243` (the `measure` handler and its comment; import `measureGeometry` on line 11)
- Create: `test/measure-client.test.js`

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces: `measureGeometry({ baseUrl: string, geometry: object, timeoutMs?: number }) => Promise<object>` and
  `MEASURE_TIMEOUT_MS = 60000`, both from `backend-client.cjs`.

- [ ] **Step 1: Write the failing tests** in `test/measure-client.test.js`. Load the module with
  `createRequire(import.meta.url)('../backend-client.cjs')`, as `test/processing.test.js` does. Start one real
  `http.createServer` on `127.0.0.1:0` in a `before` hook; close it with `server.closeAllConnections()` and
  `server.close()` in `after`. The reference is 1.10.0's handler verbatim, with the timeout injectable:

```js
async function reference(baseUrl, geometry, timeoutMs) {
  const response = await fetch(`${baseUrl}/measure`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(geometry),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.detail || `Measurement update failed with status ${response.status}.`);
  }
  return response.json();
}
const outcome = (promise) => promise.then((value) => ({ value }), (error) => ({ name: error?.name, message: error?.message }));
```

  The server answers by path prefix (each client calls `${base}/<route>` + `/measure` by giving
  `baseUrl: ${origin}/<route>`):
  - `ok`: 200, `{"measurements":{"SS":42},"geometry":{}}`;
  - `e422`: 422, `{"detail":"x"}`;
  - `e422arr`: 422, `{"detail":[{"loc":["body"],"msg":"bad","type":"value_error"}]}`;
  - `e500`: 500, `text/plain` body `boom`;
  - `badjson`: 200, body `{not json`;
  - `empty`: 200, empty body;
  - `bom`: 200, the bytes `EF BB BF` then `{"ok":true}`;
  - `chunked`: 200, no content-length, two writes 20 ms apart that split the two bytes of `é`:
    `Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xc3])`, then `Buffer.from([0xa9, 0x22, 0x7d])` (an all-ASCII
    body could not tell decoding the whole body once from decoding each piece on its own);
  - `hang`: never answers;
  - `hangbody`: 200 with `content-length: 100`, writes `{"a":`, then stalls;
  - `e500hang`: 500 with `content-length: 100`, writes `{"detail":`, then stalls;
  - `reset`: once the request body is read, 200 with `content-length: 100`, then
    `res.write('{"a":', () => res.socket.destroy())`;
  - `e500reset`: the same with 500 and `{"detail":`.
    Destroy in the write's callback: Node's server holds a response's first write until the next tick, so a
    `destroy()` straight after `write()` drops the headers and the client sees a reset before any response, which tests
    nothing the route names (plan review, 2026-12-16);
  - `resetnohead`: `req.socket.destroy()` at once;
  - `echo`: 200, `{"method":…, "headers":…, "body":…}` from the request it read.

```js
// What 1.10.0's handler itself gives on the routes whose wording the design pins: a route that stops testing what it
// names (a reset that lands before the headers, say) fails here instead of passing quietly.
const PINNED = {
  hang: { name: 'TimeoutError', message: 'The operation was aborted due to timeout' },
  hangbody: { name: 'TimeoutError', message: 'The operation was aborted due to timeout' },
  e500hang: { name: 'Error', message: 'Measurement update failed with status 500.' },
  reset: { name: 'TypeError', message: 'terminated' },
  e500reset: { name: 'Error', message: 'Measurement update failed with status 500.' },
  resetnohead: { name: 'TypeError', message: 'fetch failed' },
};

test('measureGeometry matches 1.10.0\'s handler on every route', async () => {
  const geometry = { vertebrae: { L1: { superior: [[1, 2], [3, 4]] } }, note: 'é' };
  for (const route of ['ok', 'e422', 'e422arr', 'e500', 'badjson', 'empty', 'bom', 'chunked', 'hang', 'hangbody',
    'e500hang', 'reset', 'e500reset', 'resetnohead']) {
    const baseUrl = `${origin}/${route}`;
    const expected = await outcome(reference(baseUrl, geometry, 150));
    if (PINNED[route]) assert.deepEqual(expected, PINNED[route], `${route}: the reference itself`);
    const actual = await outcome(measureGeometry({ baseUrl, geometry, timeoutMs: 150 }));
    assert.deepEqual(actual, expected, route);
  }
});

test('a refused connection fails at once with fetch failed', async () => {
  const closed = await closedPort(); // listen on 0, read the port, close
  const baseUrl = `http://127.0.0.1:${closed}`;
  assert.deepEqual(await outcome(reference(baseUrl, {}, 150)), { name: 'TypeError', message: 'fetch failed' });
  const started = performance.now();
  assert.deepEqual(await outcome(measureGeometry({ baseUrl, geometry: {} })), { name: 'TypeError', message: 'fetch failed' });
  assert.ok(performance.now() - started < 100, 'under 100 ms');
});

test('MEASURE_TIMEOUT_MS is a minute', () => {
  assert.equal(MEASURE_TIMEOUT_MS, 60000);
});

test('the request is a JSON POST of the geometry, sent on a fresh connection', async () => {
  const geometry = { vertebrae: {}, note: 'é' };
  const seen = await measureGeometry({ baseUrl: `${origin}/echo`, geometry });
  assert.equal(seen.method, 'POST');
  assert.equal(seen.headers['content-type'], 'application/json');
  assert.equal(seen.headers['content-length'], String(Buffer.byteLength(JSON.stringify(geometry))));
  assert.equal(seen.headers.connection, 'close');
  assert.equal(seen.body, JSON.stringify(geometry));
});
```

  Expected outcomes (1.10.0's, checked on this workstation by the plan review): the six in `PINNED`; `e422` rejects
  `x`; `e422arr` rejects `[object Object]`; `e500` rejects the status sentence; `badjson` and `empty` each reject with
  `JSON.parse`'s own `SyntaxError` (two different messages, each matching the reference); `bom` resolves `{ ok: true }`;
  `chunked` resolves `{ a: 'é' }`.

- [ ] **Step 2: Run the tests to verify they fail.**
  Run: `node --test test/measure-client.test.js`
  Expected: FAIL (`measureGeometry` is not a function).

- [ ] **Step 3: Implement `measureGeometry({ baseUrl, geometry, timeoutMs = MEASURE_TIMEOUT_MS })` in
  `backend-client.cjs`.** Follow the design's part C exactly:
  - POST `${baseUrl}/measure` through `http.request` with `agent: false`, `content-type: application/json` and
    `content-length` = `Buffer.byteLength(body)`, body `JSON.stringify(geometry)`.
  - `const signal = AbortSignal.timeout(timeoutMs)`; on its `abort`, destroy the request. Remove the listener when
    the call settles. Classify by `signal.aborted`, never by error name.
  - Collect the body as Buffers; decode once with `new TextDecoder('utf-8').decode(Buffer.concat(chunks))`.
  - Rejections, in 1.10.0's words:
    - the signal fired before the headers, or during the body of a 200–299 response → `signal.reason`;
    - any request error before a response → `new TypeError('fetch failed')`;
    - status 200–299 with a body error → `new TypeError('terminated')`, else `JSON.parse(text)` (a `SyntaxError`
      passes through);
    - any other status → read and parse the body; any failure there, the signal firing included, gives `{}` (the
      abort still destroys the request but does not reject with `signal.reason`), then
      `new Error(body.detail || \`Measurement update failed with status ${status}.\`)`.
  - Export `measureGeometry` and `MEASURE_TIMEOUT_MS` beside the existing three.

- [ ] **Step 4: Point main.js's handler at it.** Keep the not-ready check (`The bundled backend is not ready.`), then
  `return measureGeometry({ baseUrl: backendBaseUrl, geometry })`. `backendBaseUrl` is read on every call, never captured
  at load. Rewrite the FW-3 comment above the handler to say the minute now lives in `MEASURE_TIMEOUT_MS` and why the
  call uses `node:http` (Electron 44's global `fetch` costs about 14 ms a call in the main process; see the design).
  `const net = require('node:net')` on line 5 stays: `getFreePort` uses it.

- [ ] **Step 5: Run the tests.**
  Run: `node --test test/measure-client.test.js test/main-process-syntax.test.js test/processing.test.js`
  Expected: PASS. Then `node --test test/*.test.js`: Expected: PASS, 1537 (1533 + 4).

- [ ] **Step 6: Commit.** `git add -- backend-client.cjs main.js test/measure-client.test.js` and commit
  `feat: measure through node:http, with 1.10.0's error wording`.

---

### Task 2: Stored-image facts without the overlay

**Files:**
- Modify: `renderer/viewer/canvas.js:66-70` (`bitmapFromBase64`; add `base64Bytes` and `decodeStoredImages`)
- Modify: `renderer/screens/analysis.js:1062-1070` (`storedImageFacts`) and its import on line 12
- Create: `test/stored-images.test.js`
- Modify: `test/hand-work-run.test.js` (one test in its `storedImageFacts` section)

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces: `base64Bytes(base64: string) => Uint8Array` and
  `decodeStoredImages(sidecar) => Promise<{ image, mask, width, height, labels }>`, exported from canvas.js.

- [ ] **Step 1: Write the failing tests** in `test/stored-images.test.js`. Stub globals per test and restore them in a
  `finally` (the style of `test/hand-work-run.test.js`'s `harness`): `globalThis.document = { createElement }` counting
  calls, and `globalThis.createImageBitmap = async (blob) => …` recording each Blob and returning
  `{ width: 400, height: 600, closed: false, close() { this.closed = true; } }`.

```js
const reference = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

test('base64Bytes gives atob\'s bytes', () => {
  const all = Uint8Array.from({ length: 256 }, (_, i) => i);
  const cases = [Buffer.from(all).toString('base64')];
  for (let n = 0; n <= 6; n += 1) cases.push(Buffer.from(all.subarray(0, n)).toString('base64'));
  cases.push(Buffer.from(all.subarray(0, 4)).toString('base64').replace(/=+$/, ''), 'QR==', 'QUJ=', ' QU\nJD ');
  for (const s of cases) assert.deepEqual(base64Bytes(s), reference(s), JSON.stringify(s));
});

test('base64Bytes throws atob\'s own error for damaged input', () => {
  for (const bad of ['Q', 'QUJD*', undefined]) {
    let expected = null;
    try { atob(bad); } catch (error) { expected = error; }
    assert.ok(expected, 'atob rejects it');
    assert.throws(() => base64Bytes(bad), (error) => error.name === expected.name && error.message === expected.message);
  }
});

test('decodeStoredImages decodes both PNGs and creates no canvas', async () => {
  // sidecar: { image_png: <base64 of bytes A>, mask_png: <base64 of bytes B>, labels: { L1: 20 } }
  const images = await decodeStoredImages(sidecar);
  assert.equal(created, 0, 'no document.createElement');
  assert.deepEqual(Object.keys(images).sort(), ['height', 'image', 'labels', 'mask', 'width']);
  assert.deepEqual([images.width, images.height], [400, 600]);
  assert.deepEqual(images.labels, { L1: 20 });
  assert.deepEqual(blobs.map((b) => b.type), ['image/png', 'image/png']);
  assert.deepEqual(new Uint8Array(await blobs[0].arrayBuffer()), reference(sidecar.image_png));
  assert.deepEqual(new Uint8Array(await blobs[1].arrayBuffer()), reference(sidecar.mask_png));
  disposeStudyImages(images);
  assert.ok(images.image.closed && images.mask.closed);
});

test('decodeStoredImages gives null labels when the sidecar has none', async () => { /* labels: null */ });

test('decodeStoredImages rejects when the image or the mask is missing', async () => {
  // The same stubs as the other decodeStoredImages tests, installed and restored here too: under Node there is no
  // createImageBitmap, so without them both calls would reject with a ReferenceError whatever the code does.
  const saved = { document: globalThis.document, createImageBitmap: globalThis.createImageBitmap };
  globalThis.document = { createElement: () => { throw new Error('no canvas expected'); } };
  globalThis.createImageBitmap = async () => ({ width: 400, height: 600, closed: false, close() { this.closed = true; } });
  try {
    // atob's own error for a missing PNG, as loadStudyImages gives today (Review Focus 4).
    await assert.rejects(decodeStoredImages({ mask_png: GOOD }), { name: 'InvalidCharacterError' });
    await assert.rejects(decodeStoredImages({ image_png: GOOD }), { name: 'InvalidCharacterError' });
  } finally {
    Object.assign(globalThis, saved);
  }
});
```

  In `test/hand-work-run.test.js`, inside a `harness` body, wrap the stubbed `globalThis.document.createElement` to count:

```js
test('storedImageFacts creates only imageFacts\' own canvas', async (t) => {
  const id = 'SP-9181';
  const { bridge } = makeBridge({ sidecar: SIDECAR });
  await harness(t, bridge, [segmented(id, lumbar(), { predictionId: 'p1' })], async ({ bitmaps }) => {
    const create = globalThis.document.createElement;
    let made = 0;
    globalThis.document.createElement = (tag) => { made += 1; return create(tag); };
    await storedImageFacts(id);
    assert.equal(made, 1);
    assert.ok(bitmaps.length === 2 && bitmaps.every((bitmap) => bitmap.closed));
  });
});
```

  (`SP-9181` is the first free id in the file's SP-9150..SP-9199 range: SP-9150..SP-9180 and SP-9199 are taken, and the
  file's header says no two tests share one.)

- [ ] **Step 2: Run the tests to verify they fail.**
  Run: `node --test test/stored-images.test.js test/hand-work-run.test.js`
  Expected: FAIL (`base64Bytes` / `decodeStoredImages` not exported; `made` is 2).

- [ ] **Step 3: Implement in canvas.js.**
  - `base64Bytes(base64)`: `const binary = atob(base64)`, then a `new Uint8Array(binary.length)` filled by an indexed
    `charCodeAt` loop. Not `Uint8Array.fromBase64` (other errors, the design says why).
  - `bitmapFromBase64` uses it; its `createImageBitmap(new Blob([bytes], { type: 'image/png' }))` is unchanged.
  - `decodeStoredImages(sidecar)`: `Promise.all` of `bitmapFromBase64(sidecar.image_png)` and
    `bitmapFromBase64(sidecar.mask_png)`, returning
    `{ image, mask, width: image.width, height: image.height, labels: sidecar.labels ?? null }`. No canvas.
  - `loadStudyImages` keeps building its overlay as today.

- [ ] **Step 4: `storedImageFacts` uses it.** In analysis.js, `decodeStoredImages(sidecar)` replaces
  `loadStudyImages(sidecar)`; the rest (`imageFacts`, the `finally` with `disposeStudyImages`) is unchanged. Update its
  doc comment ("decoded for this call alone, without the viewer's overlay"). `readStoredImages` stays on
  `loadStudyImages` (a non-goal).

- [ ] **Step 5: Run the tests.**
  Run: `node --test test/stored-images.test.js test/hand-work-run.test.js test/canvas.test.js`
  Expected: PASS. Then `node --test test/*.test.js`: Expected: PASS.

- [ ] **Step 6: Commit.** `git add -- renderer/viewer/canvas.js renderer/screens/analysis.js test/stored-images.test.js test/hand-work-run.test.js`
  and commit `feat: read a stored result's facts without building its overlay`.

---

### Task 3: The import's count updates in place

**Files:**
- Modify: `renderer/screens/studies.js` (`importProgress`'s comment 663-666; `PROGRESS_PAINT_MS` 1363-1364;
  `confirmImport` 1422-1439 and 1485-1487; `buildFilterBar`'s import-progress group 2124-2131; the key 2288-2295)
- Modify: `test/studies.test.js`
- Modify: `tools/smoke/smoke-bundle.mjs` (`watchProgress`, 1081-1097)
- Modify: `tools/smoke/README.md:936` (d1's description of the observer)

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces: `export function importCountText({ phase, done, total }) => string` in studies.js; the key's
  `importProgress` slot now holds `importProgress !== null` (Task 4 builds the key from `FIND_KEY_SLOTS` with that
  value).

- [ ] **Step 1: Write the failing test** in `test/studies.test.js` (import `importCountText` beside the existing
  imports):

```js
test('importCountText reads Merging and Writing counts', () => {
  assert.equal(importCountText({ phase: 'measuring', done: 3, total: 10 }), 'Merging 3 of 10\u2026');
  assert.equal(importCountText({ phase: 'writing', done: 3, total: 10 }), 'Writing 3 of 10\u2026');
  for (const phase of ['measuring', 'writing']) {
    for (const [done, total] of [[0, 0], [0, 1], [1, 1], [562, 562]]) {
      assert.doesNotThrow(() => importCountText({ phase, done, total }));
    }
  }
});
```

- [ ] **Step 2: Run it to verify it fails.**
  Run: `node --test test/studies.test.js`
  Expected: FAIL (`importCountText` is not exported).

- [ ] **Step 3: Implement the count in place in studies.js.**
  - `importCountText`: `phase === 'writing'` gives `Writing ${done} of ${total}…`, anything else
    `Merging ${done} of ${total}…` (U+2026), as `buildFilterBar` writes today. `buildFilterBar`'s import-progress span
    uses it.
  - `paintImportCount()` (module-private): look the node up on every call with
    `mounted?.bar.querySelector('[data-find-key="import-progress"] .studies-progress-text')`; when the node exists and
    `importProgress` is not null, set its `textContent` to `importCountText(importProgress)`; otherwise do nothing.
    Keep no reference between calls. Never touch the batch's progress group (`data-find-key="progress"`).
  - `progress()` stores `importProgress = { phase, done, total }` and calls `paintImportCount()`. Never
    `refreshTable()`. Delete `PROGRESS_PAINT_MS` and `paintedAt`.
  - At the start of `confirmImport`'s try: `importing = true`, then the first `importProgress` (when there are
    merges), then `setFlagsBusy('import')`, so its one notification draws the bar with the count. The
    `addEventListener` and the `refreshTable()` that follow stay.
  - At the pass switch (today 1486-1487): assign the writing `importProgress` (or null) as today, then
    `paintImportCount()` in place of `refreshTable()`.
  - The key's `importProgress` slot becomes `importProgress !== null`, in the same position.
  - The rule to keep: every assignment of a non-null `importProgress` is followed by a `paintImportCount()` call; every
    change between null and non-null is followed by a full rebuild (the start's notification, step 6's `setState`, the
    `finally`).
  - Rewrite the comments that describe the per-step object or the throttle: the `importProgress` declaration
    (663-666), `confirmImport`'s (1422-1424) and the key's (2288-2292).

- [ ] **Step 4: Teach `watchProgress` the in-place count** in `tools/smoke/smoke-bundle.mjs`. Observe
  `{ childList: true, subtree: true, characterData: true }`. Keep recording each import-progress group in added nodes.
  Also record, for any mutation whose target (or, for a Text node, the target's `parentElement`) matches
  `[data-find-key="import-progress"] .studies-progress-text`, that element's `textContent`. This works whether the
  painter sets `textContent` or a text node's `data`. Update `tools/smoke/README.md:936` to say the observer also reads
  the count's text as it is painted in place.

- [ ] **Step 5: Run the tests.**
  Run: `node --test test/*.test.js`
  Expected: PASS.
  Then run `smoke-bundle.mjs` phase d as `tools/smoke/README.md` ("Running the bundle suite") gives it.
  Expected: every check passes, d1's "Merging N of 1… then Writing N of 1…" included.

- [ ] **Step 6: Commit.** `git add -- renderer/screens/studies.js test/studies.test.js tools/smoke/smoke-bundle.mjs tools/smoke/README.md`
  and commit `feat: paint the import's count in place instead of rebuilding the Find list`.

---

### Task 4: A prompt change redraws only the bar

**Files:**
- Modify: `renderer/screens/studies.js` (the key in `update()`, 2288-2297; the rebuild below it, 2321-2366)
- Modify: `test/studies.test.js`

**Interfaces:**
- Consumes: Task 3's key slot value `importProgress !== null`.
- Produces: `export const FIND_KEY_SLOTS` (frozen array of 21 names) and
  `export function barOnlyChange(key, lastKey, menuOpen) => boolean`, both in studies.js.

- [ ] **Step 1: Write the failing tests** in `test/studies.test.js`:

```js
const SLOTS = ['studies', 'query', 'running', 'confirmingId', 'confirmingSelected', 'confirmingRegion',
  'editingSubject', 'editingFlags', 'exporting', 'importing', 'pendingImport', 'deletingStudies', 'flagsBusy',
  'paramSelected', 'batch', 'findSort', 'findFilters', 'confirmingResegment', 'importProgress', 'bulkFlags', 'openMenu'];
const keyOf = () => FIND_KEY_SLOTS.map((name) => ({ name })); // a distinct object per slot
const PENDING = SLOTS.indexOf('pendingImport');

test('FIND_KEY_SLOTS names the gate key\'s 21 slots in today\'s order', () => {
  assert.deepEqual([...FIND_KEY_SLOTS], SLOTS);
  assert.ok(Object.isFrozen(FIND_KEY_SLOTS));
  assert.deepEqual(FIND_KEY_SLOTS.slice(-2), ['bulkFlags', 'openMenu']);
});

test('barOnlyChange is true when only the pendingImport slot differs', () => {
  const last = keyOf();
  const key = [...last];
  key[PENDING] = { name: 'another plan' };
  assert.equal(barOnlyChange(key, last, false), true);
});

test('barOnlyChange is false for every other change', () => {
  const last = keyOf();
  assert.equal(barOnlyChange(last, null, false), false, 'no last key');
  assert.equal(barOnlyChange([...last, 1], last, false), false, 'length');
  assert.equal(barOnlyChange([...last], last, false), false, 'identical');
  for (let i = 0; i < SLOTS.length; i += 1) {
    if (i === PENDING) continue;
    const one = [...last]; one[i] = {};
    assert.equal(barOnlyChange(one, last, false), false, `${SLOTS[i]} alone`);
    const two = [...one]; two[PENDING] = {};
    assert.equal(barOnlyChange(two, last, false), false, `${SLOTS[i]} and pendingImport`);
  }
});

test('barOnlyChange is false while a header menu is open', () => {
  const last = keyOf();
  const key = [...last]; key[PENDING] = {};
  assert.equal(barOnlyChange(key, last, true), false);
});
```

- [ ] **Step 2: Run them to verify they fail.**
  Run: `node --test test/studies.test.js`
  Expected: FAIL (`FIND_KEY_SLOTS` / `barOnlyChange` not exported).

- [ ] **Step 3: Implement the slot list and the rule.**
  - `FIND_KEY_SLOTS = Object.freeze([...])` with the 21 names above, in that order.
  - `barOnlyChange(key, lastKey, menuOpen)`: true only when both are arrays of the same length, the slot at
    `FIND_KEY_SLOTS.indexOf('pendingImport')` differs (`!==`), every other slot is `===`, and `menuOpen` is false.
  - In `update()`, build the key from the list: an object holding each slot's value under its name (the values of
    today's array, with `importProgress: importProgress !== null`), then
    `const key = FIND_KEY_SLOTS.map((name) => values[name])`. Keep the `sameKey` early return. Compute
    `barOnlyChange(key, lastKey, openMenu !== null)` before `lastKey = key`.
  - When it is true, take the bar-only path: the focus snapshot, `mount(barHost, buildFilterBar(live, visible))`, the
    focus restore by `data-find-key` (with its fallback to Segment), then `placeFlagsPopup()` and `placeBulkFlags()`.
    It does NOT clear `flagsPopup`, does not carry `scrollLeft`, does not mount the table and does not call `placeMenu`.
    Everything else is the full path, unchanged. How the two paths share code is the builder's choice.
  - Update the key's comment (2280-2292) to say the list is `FIND_KEY_SLOTS`, that the last two slots are rewritten by
    position, and that a change to `pendingImport` alone, with no header menu open, redraws only the bar.

- [ ] **Step 4: Run the tests.**
  Run: `node --test test/*.test.js`
  Expected: PASS.
  Then run `smoke-studies.mjs` and `smoke-reviewer.mjs` as their README sections give them. Expected: every check
  passes, smoke-studies 20.16 (M4) and 21.5 and smoke-reviewer section 2 (R16) included: they pin the last two slots.

- [ ] **Step 5: Commit.** `git add -- renderer/screens/studies.js test/studies.test.js` and commit
  `feat: an import prompt change redraws only the bar`.

---

### Task 5: Smoke phase f, and every suite the change touches

**Files:**
- Modify: `tools/smoke/smoke-bundle.mjs` (phase `f`: constants, setup, checks, cleanup, the phase switch and header)
- Modify: `tools/smoke/README.md` ("Running the bundle suite": phase f's run lines and description)

**Interfaces:**
- Consumes: Tasks 1-4 as built; the existing helpers `writeFilm`, `injectSegmented` (generalize it to take a file name
  and path, default phase d's), `openFromRow`, `markReviewedD`, `exportAll`, `importFrom`, `confirm`, `watchProgress`,
  `progressSeen`, `promptText`, `findTab`, `setStore`, `viaScreen`, `cdp.rect`, `cdp.click`, `cdp.key`. Note
  `exportAll` slices the path by the two-study toast's length: give it the count, or match the path by pattern.
- Produces: phase f, run as the other phases are, on profile F (P5).

- [ ] **Step 1: Set up 24 merges (f1).** On a fresh profile F, for each of `SP-9410`–`SP-9433`: `writeFilm` with its
  own shade and caption, `injectSegmented`, `openFromRow`, `markReviewedD`. Check: 24 Reviewed studies, each with a
  label file. `exportAll` into OUT_F; check the toast names 24 studies. Then make them merges (`unmerge()`): delete each
  one's label file under LABELS and clear its `labelFile` and `reviewedAt` through the store. Check:
  `importFrom(bundle)` gives `promptText(bundle, { merge: 24 })`; cancel it. If the prompt reads otherwise, the setup is
  wrong: fix the setup, not the app, and note it in the Ledger.

- [ ] **Step 2: f2, measuring.** One warm-up `window.spineContour.measure(request)`, then 100 sequential calls with the
  request `injectSegmented` sends (BODIES, S1, CIRCLES). Check: under 600 ms in total. Log the time.

- [ ] **Step 3: f3, opening the prompt.** `findTab()`, then attach an observer on `.studies-table-host` (childList)
  counting added `.studies-table` nodes, then `viaScreen('m.importBundleFrom(…)')`. Check: exactly 2, and the prompt
  reads `promptText(bundle, { merge: 24 })`.

- [ ] **Step 4: f4–f6, the prompt redraws only the bar.** With the prompt up, attach a MutationObserver on
  `.studies-table-host` (childList, subtree) and keep the `.studies-table` node and its first row as the baseline. For
  each case below, check after it: zero mutations recorded, and `.studies-table` and its first row are the baseline
  nodes. A native checkbox toggles itself on a click with or without a redraw, so every box check also proves the bar
  was redrawn: before each press keep the box's `<input>` node, and after it require that the `<input>` now in the bar
  is a different node.
  - f4a: a trusted CDP mouse click on the `<label>` of each of `import-levels`, `import-marks`, `import-comments`,
    `import-flags`, `import-models`, twice. Read the label's `cdp.rect` again before every click: the prompt's text can
    wrap and move the boxes. After each click: the `<input>` is a new node, its `checked` is toggled, it has focus, and
    the prompt text is the re-plan's. With this bundle, unticking Review marks turns all 24 into `already in the
    library` skips: the prompt reads `Nothing to import: already in the library: ` followed by the 24 file names, and
    Import is disabled. Every other box leaves the text at `promptText(bundle, { merge: 24 })`. After the second click
    the box is as it started, the text equals the original and Import is enabled.
  - f4b: a CDP click on `import-conflict-library`, `import-conflict-bundle`, `import-conflict-newer`: each reads
    pressed alone (`aria-pressed`), focus on it, the prompt text unchanged (this bundle has no conflicts).
  - f4c: with focus on `import-marks`, `cdp.key(' ', { typed: true })` twice: each time a new `<input>` node with
    `checked` toggled and focus on it; after the second, as it started.
  - f4d: the default 1600 px window is wide enough for every Find column, so the table cannot scroll sideways there.
    Set the viewport to 1180 x 1100 (`cdp.send('Emulation.setDeviceMetricsOverride', …)`, as smoke-studies 19.10 does;
    collapse the sidebar with `navCollapsed: true` if the table still fits). Precondition: `scrollWidth > clientWidth`,
    and after setting `scrollLeft` to `scrollWidth` it reads above 0. Click `import-comments`' label twice (its rect
    read after the resize): `scrollLeft` unchanged, zero mutations. Then put back 1600 x 1100 and the sidebar.
  - f5: a CDP click on Cancel (`import-cancel`): the prompt is gone, `[data-find-key="import-bundle"]` is enabled and
    focused.
  - f6: open the prompt again with `importFrom` (which replaces the table twice, as f3 counts), then take the new
    `.studies-table` and its first row as the baseline and re-attach the observer. CDP-click the Parameters tab, then
    the Find tab: the prompt is withdrawn and the normal bar shows (`[data-find-key="export-bundle"]` present, no prompt
    text), with zero mutations.

- [ ] **Step 5: f7, the import.** Open the prompt again. Attach the `.studies-table-host` childList observer counting
  added `.studies-table` nodes, and `watchProgress()`, before `confirm()`. Time from the call to the toast. Check:
  - exactly 3 `.studies-table` nodes added; `.studies-table-host` still connected;
  - the toast is `Imported 0 studies, merged 24, skipped 0`;
  - every count text matches `/^(Merging|Writing) \d+ of 24…$/`, every Merging comes before every Writing,
    `Writing 0 of 24…` is among them and the last is `Writing 24 of 24…`; no import-progress group is left after;
  - the 24 studies read Reviewed again. Log the time.
  The count of 3 assumes no level editor, measurement draft or film window names a phase-f film when Import is
  pressed: each would notify the store in step 6 after `importProgress` became null and add one rebuild, as it does in
  1.10.0. Check that precondition before `confirm()`. These merges make no /measure call, so the measuring pass paints
  synchronously and the watcher may record `Merging 24 of 24…` several times; the checks above allow that.

- [ ] **Step 6: f8, leaving the screen mid-import** (Review Focus 2). Phase f's merges make no /measure call, so the
  measuring pass runs without yielding and the whole import can end within a few hundred milliseconds; a wait between
  leaving and returning would let it finish first and the check would prove nothing. So: `unmerge()` again; open the
  prompt; `watchProgress()`; then, in ONE `ev` call (not `viaScreen`, which returns only `true`; `cdp.evaluate` runs
  without REPL mode, so the body goes in an async IIFE):

```js
const { busy, shown } = await ev(`(async () => {
  const m = await import('./renderer/screens/studies.js');
  const store = await import('./renderer/store.js');
  window.__bundle.importing = m.confirmImport();
  store.setState({ screen: 'calibration' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const busy = store.getState().flagsBusy;
  store.setState({ screen: 'studies', studiesTab: 'find' });
  const shown = document.querySelector('[data-find-key="import-progress"] .studies-progress-text')?.textContent ?? null;
  return { busy, shown };
})()`);
```

  `'calibration'` is the screen's store name (`SCREENS` in renderer/router.js). `setState` calls every listener
  synchronously and the router mounts the Studies screen inside that call, so `shown` is read straight after with no
  polling. A zero-delay timer is not throttled in a hidden window (Chromium runs it from its immediate queue; checked
  on this Electron by the plan re-check). Check:
  - `busy === 'import'`: the import was still running when the screen came back (if not, the case did not run, and
    the check fails rather than passing empty);
  - `shown` matches `/^(Merging|Writing) \d+ of 24…$/`: the fresh screen shows the current count;
  - after awaiting `window.__bundle.importing`: the toast is `Imported 0 studies, merged 24, skipped 0`, `cdp.errors`
    gained nothing, every count text recorded matches the f7 pattern, and the 24 studies read Reviewed.

- [ ] **Step 7: Cleanup and the README.** Phase f removes its own studies, sidecars, records, films and bundles in a
  `finally`, as phases d and e do. Add `f` to the phase switch, the header comment and the README's run sequence and
  phase list (with its check count).

- [ ] **Step 8: Run every existing smoke suite** that runs on synthetic films or on the inject-study sample film, each
  as `tools/smoke/README.md` gives it (the design: "Every existing smoke suite passes"). Every /measure caller now goes
  through `measureGeometry`, and every viewer restore through the new `bitmapFromBase64`. The model graphs are in this
  worktree's `backend/onnx`, so suites that segment the sample film run too. At least:
  - `smoke-bundle.mjs` phases a, b, c, d, e and f;
  - `smoke-resegment.mjs` (re-runs), `smoke-levels.mjs` (the level editor's measure queue);
  - `smoke-studies.mjs`, `smoke-reviewer.mjs` (the key's last two slots);
  - the plan-04 gate chain on its own fresh launch, in the README's order (README "Running the plan-04 suites"):
    parity, gate1, gate2 (which counts `POST /measure` lines in app.log), gate3 with its own fresh inject and run,
    chip, chord;
  - `smoke-femoral-confidence.mjs` with `SMOKE_PREDICTION` pointing at a `%TEMP%` copy of that chain's
    `predictions/SP-9000.json` (its edit phase, then its reload phase);
  - `smoke-disc-heights.mjs`, `smoke-partial-segmentation.mjs` and `smoke-accuracy.mjs` on one launch;
  - `smoke-persist.mjs`, `smoke-region-change.mjs`, `smoke-global-sva.mjs`, `smoke-workspace.mjs`,
    `smoke-parameters.mjs`, `smoke-landing.mjs`;
  - `node --test test/*.test.js`.
  Expected: every check passes. Record a table in the Ledger: each suite with its count, or "not run" and why. Not
  run, because they need films this workstation lacks or screenshot a real film: `smoke-cervical.mjs`,
  `smoke-segmental.mjs`, `smoke-calibration.mjs`, `smoke-manual-calibration.mjs`, `smoke-processing.mjs`,
  `smoke-real-full-spine.mjs`, `smoke-onnx-localizer.mjs`, and `smoke-levels.mjs`' real-film phase. Add any suite the
  README marks superseded or parked. Task 7's release notes repeat the table.

- [ ] **Step 9: Commit.** `git add -- tools/smoke/smoke-bundle.mjs tools/smoke/README.md` and commit
  `test: smoke phase f for the faster import`.

---

### Task 6: The gate on copies of the owner's library (the controller runs it)

No code changes. Results go in the Ledger. DOM, store and file reads only; no screenshot.

- [ ] **Step 1: Copy A, the Dec 15 export.** Copy `%TEMP%\spine-contour-gate-retest` to a fresh
  `%TEMP%\spine-contour-speed-gate-a`. Launch this worktree's app on it with
  `SMOKE_KEEP_PROFILE=1 SPINE_CONTOUR_USER_DATA=<copy A> SPINE_CONTOUR_PYTHON=<the main checkout's venv python> node tools/smoke/launch.mjs`.
  Without `SMOKE_KEEP_PROFILE=1` the launcher deletes the user-data folder first and the import would add films to an
  empty library. Before importing, check by a store read that the library holds the copy's 2300 studies. With the Find
  list on screen, `importBundleFrom` the Dec 15 export (`%USERPROFILE%\Downloads\spine-contour-export-2026-12-15-1657`),
  tick Model results from the bundle and press keep the bundle's in the prompt, and time `confirmImport` from the call
  to the closing toast. Quit.
  Expected: under 45 s; the toast reads exactly `Imported 0 studies, merged 562, flagged 59, skipped 0`, as in the
  1.10.0 profiling run.

- [ ] **Step 2: Compare A with 1.10.0's result** in `%TEMP%\spine-contour-speed-profile`: every study in studies.json
  equal, all 562 annotation files byte-equal, all 2165 stored results byte-equal, no backup left aside.
  Expected: identical.

- [ ] **Step 3: Copies B and C, the Dec 4 bundle with the defaults.** Two fresh copies of the gate-retest library,
  each launched as in Step 1 (`SMOKE_KEEP_PROFILE=1`, 2300 studies checked before importing). Copy C: import the Dec 4
  bundle (under `%TEMP%\spine-contour-gate-bundle\`) with 1.10.0, from a detached scratch worktree at `f9d7179` (graphs
  copied in as for this worktree; switch to Calibration right after Import to keep it short). Copy B: the same import
  with this branch, the Find list on screen, timed. Compare B with C as in Step 2, toasts included.
  Expected: identical; B under 30 s.

- [ ] **Step 4: Record** the times, the toasts, the comparisons and anything that did not run in the Ledger. Remove
  the scratch worktree.

---

### Task 7: The owner's test, then the release (only on the owner's say-so)

- [ ] **Step 1: The owner's test.** A fresh copy of the gate-retest library and a launcher in
  `C:\Users\codyj\Spine Contour Desktop\` (as `Launch hand-work test.cmd` is made) pointing at this worktree and that
  copy. The owner imports with the Find list on screen and reports.
- [ ] **Step 2: On the owner's say-so:** `git fetch origin --tags`; confirm the latest tag is still `v1.10.0` (if it
  moved, merge `origin/main` and re-run Task 5's suites). Bump to 1.10.1: `package.json:3` and
  `renderer/data/version.js:2` together; a `## 1.10.1` section at the top of `CHANGELOG.md` ending with
  `[Release notes](docs/releases/1.10.1.md)`; `docs/releases/1.10.1.md` in `docs/releases/1.10.0.md`'s layout (what
  changed, What is not known, Verification with the counts and what was not run, "These are software checks, not
  clinical validation.", Compatibility: no record or store schema change); a dated head paragraph in `CLAUDE.md`.
  README needs no change: it links to the latest release and to `docs/releases/`, not to a version.
- [ ] **Step 3:** `node --test test/*.test.js`. Expected: PASS, including `test/version.test.js`.
- [ ] **Step 4:** Commit `chore: release 1.10.1`. Push the branch and open the PR only when the owner says so. There is
  no gh CLI; the owner merges in the browser with Create a merge commit, which publishes.

---

## Ledger

Rulings, counts and review notes made during execution go here, in order, each dated.

- **2026-12-16, plan review.** Four independent reviewers (coverage against the design, accuracy against the code
  with experiments, a first-time implementer's reading, and the phase-f merge setup traced through `planImport` and
  `confirmImport`), each followed by a skeptic trying to refute every finding. All four: "sound with fixes". 20
  findings, none refuted (two confirmed in part). Folded in:
  - Task 1: the `reset` and `e500reset` routes destroyed the socket before the headers left, so they tested a reset
    before the headers and never `terminated` or a cut-short error body; they now destroy in the write's callback, and
    the reference's own outcome is pinned for the six routes whose wording the design fixes (`PINNED`). A new
    `e500hang` route covers a non-OK body that stalls (the status sentence, not `TimeoutError`), and the rejection rules
    are split so the signal's reason applies only before the headers or during an OK body.
  - Task 2: the one-canvas test's id is `SP-9181` (`SP-9176` was taken).
  - Task 5: every box check now proves a redraw (a new `<input>` node), reads the rect before each click, and states
    the Review-marks-off prompt; f4d resizes to 1180 px so the table can scroll sideways at all; f6 takes a new
    baseline after reopening; f8 leaves and returns in one evaluate and requires the import to be still running;
    Step 8 runs every synthetic-film suite and tables the rest as not run.
  - Task 6: the launcher needs `SMOKE_KEEP_PROFILE=1` or it deletes the copy; the 2300 studies are checked first; the
    expected Dec 15 toast is written out.
  - Task 7: README has no per-version link to update.
  - Confirmed sound by the reviewers: every line reference; the helpers named; `test/studies.test.js` can import the
    new studies.js exports with no DOM; the "exactly 3" and "exactly 2" rebuild counts (traced through every
    `setState` on the paths); phase f's setup gives 24 local-base, reviewed-only merges, no /measure call, all reaching
    the write pass, toast `Imported 0 studies, merged 24, skipped 0`; candidate implementations of Tasks 1-4 with the
    plan's tests gave 1548/1548 on a scratch copy.
- **2026-12-16, re-check of the revision.** Two more reviewers, each followed by a skeptic. One confirmed 19 of the 20
  fixes landed as intended and checked the counts (1533; 1537 after Task 1; 1548 after Tasks 1-4). The other ran the
  revised Task 1 test 25 times against a measureGeometry written from Step 3 (all pass, every route matching 1.10.0),
  and three deliberately wrong clients each failed it: a mid-body reset read as `fetch failed` (caught at `reset`), an
  abort that always rejects with the signal's reason (caught only at `e500hang`), and a character count for
  content-length (caught at `ok` and the request test). Five findings; one refuted (a zero-delay timer is not throttled
  in a hidden window, checked on this Electron). Folded in: `chunked` now splits a two-byte character; the missing-PNG
  test shows its stubs and matches atob's `InvalidCharacterError`; f8's block is a runnable `ev` call with the screen
  name and the synchronous mount stated; Step 8 finishes the first review's suite finding (the gate chain,
  femoral-confidence fed from it, smoke-accuracy, and the not-run list). The design's timeout bullet was clarified to
  say what 1.10.0 does on a non-OK body, which its "any other status" bullet already said; nothing built changes.
- **2026-12-16, execution.** Subagent-driven: one builder and one task reviewer per task (opus reviews for Tasks 1-5,
  Task 2's on sonnet), with an adversarial verifier on the findings wherever a review raised Critical or Important
  ones. Branch `claude/import-speed`, base 9419344 (the plan), design approved by the owner.
  - Task 1 (`measureGeometry` on `node:http`): 03fe6b0, then fix 52b6619. Unit 1537. The review found one Important
    issue, confirmed by the verifier: a reset after the headers had left was read as `fetch failed`, not `terminated`
    or the status sentence. Fixed with the `responded` guard and the `rstbody` and `e500rstbody` parity routes;
    the scoped re-review was clean. One fix round, two findings addressed, none open.
  - Task 2 (`storedImageFacts` in the write pass): 2e47b01. Unit 1543. Review clean, no Critical or Important.
  - Task 3 (in-place progress paint, import start ordering): c614642. Unit 1544; smoke-bundle d 51/51. Review clean.
  - Task 4 (bar-only rebuild path through the Find key): defb6f7. Unit 1548; smoke-studies 309/309, smoke-reviewer
    180/180, smoke-bundle d 51/51. A script compared all 21 key slots against c614642's array: identical in name,
    expression and order. Review clean.
  - Task 5 (smoke-bundle phase f): de7e07d. Unit 1548; smoke-bundle a 19/19, b 24/24, c 38/38, d 51/51, e 9/9,
    f 46/46. f2: 100 measure calls in 104 ms; f7: the 24-merge import in 277 ms; f8: busy `import`, shown
    `Writing 0 of 24…`. Review clean, every check traced to a non-vacuous proof.
- **2026-12-16, rulings made during execution.**
  - R1: Task 2's implementer writes the "null labels" test in full (a sidecar without `labels` gives
    `images.labels === null`, same stubs) and defines `sidecar`, `created`, `blobs` and `GOOD` from Step 1's prose,
    because the plan's placeholder body would have asserted nothing. Cost if wrong: one weak test.
  - R2: Task 1's `reference` is 1.10.0's handler copied verbatim as the test's oracle, because parity is the
    requirement; it is test code, not duplicated product logic. Cost if wrong: a reviewer finding to adjudicate.
  - R3: Task 5 switches `watchProgress`' `painted()` to record each mutation's own text (characterData
    `record.target.data`; childList on the span, the added Text nodes' data), because f7 and f8 lean on this observer
    hardest and the per-record read is more faithful while d1's order check still holds. Cost if wrong: phase d is
    re-run, which Step 8 does anyway.
  - R4: Task 5 adds check f4e for Review Focus 5 end to end (a Find header menu opened by keyboard with the prompt up,
    a prompt box toggled, the table rebuilt in full once, the menu drawn again under its column), because the unit
    test pins only the pure rule. Cost if wrong: one extra smoke check.
  - R5: Step 8's suite sweep runs as its own verification dispatch after Task 5's review, not inside the phase-f
    implementer, because about 20 launches would swamp its context and the sweep must run on the reviewed code; the
    implementer still runs smoke-bundle a-f. Cost if wrong: the sweep runs again after a fix wave that touches code.
  - R6: f4e toggles the box by Space rather than a trusted click, because with a header menu open a press on the bar
    closes the menu first (R16), so the click case never reaches the bar-only rule; f4e also checks that the click
    case ends with the menu closed and a bar-only redraw. Cost if wrong: none, both paths are checked.
  - R7: f4d's sidebar-collapse fallback (backwards, since collapsing widens the table, and it never ran) is left for
    the final review's triage; the plan text mandated it. Cost if wrong: a misleading line in a test.
  - R8: one fix wave (F1, the unreachable line, the analysis.js comment re-wrap, README (51)) runs after the sweep
    finishes, because a launch mid-edit would mix code. Cost if wrong: the wave waits for the sweep.
  - R9: this Ledger entry (F2) is written after Task 6's gate as one docs commit, because the gate results did not
    exist earlier and the release notes repeat the sweep table. Cost if wrong: none, docs only and before any release
    commit.
- **2026-12-16, the suite sweep (Task 5 Step 8, run against de7e07d).** No regression: every failing suite fails the
  same way at the base f9d7179 (1.10.0). Every `POST /measure` in every launch's app.log returned 200.

  | Suite | Count | Note |
  |---|---|---|
  | unit | 1548/1548 | |
  | smoke-landing | 16/16 | |
  | smoke-parameters | 87/87 | |
  | smoke-studies, after parameters | 305/309 | Pre-existing at f9d7179: parameters leaves `main.studies-page` scrolled 86.7 px, so the search box is off the top. |
  | smoke-studies, alone | 309/309 | |
  | smoke-reviewer | 180/180 | |
  | smoke-workspace | 100/100 | |
  | smoke-seeding | 34/36 | Pre-existing at f9d7179: the suite's expected export header lacks 1.8.0's Flags column. |
  | smoke-parity | 15/15 | |
  | smoke-gate1 | 25/25 | |
  | smoke-gate2 | 26/26 | |
  | smoke-gate3 | 25/26 | Pre-existing at f9d7179: the backend recomputes `l1_center`, so "successful nudge calculation commits the preview geometry" never matches. |
  | smoke-chip | 20/20 | |
  | smoke-chord | 28/28 | |
  | smoke-femoral-confidence | 16/16, then 5/5 | Edit phase, then reload phase. |
  | smoke-disc-heights | 13/13 | |
  | smoke-partial-segmentation | 8/8 | |
  | smoke-accuracy | 17/17 | |
  | smoke-persist | 46/46, then 60/60 | Run phase, then restart phase. |
  | smoke-region-change | 16/16 | |
  | smoke-levels, phase dom | 202/202 | |
  | smoke-resegment | 35/35 | |
  | smoke-flags-scale | 35/35 | Slow this session; the base on the same machine was equally slow. |
  | smoke-global-sva | aborted after 2/21 | Pre-existing at f9d7179: the run card is a strip, not hidden, since 2026-10-19; the suite waits for it hidden. |
  | smoke-bundle a-f | 19, 24, 38, 51, 9, 46 | Run in Task 5, not repeated. |

  - Not run: cervical and segmental (need a lateral cervical film); calibration and manual-calibration (need real
    ruler and lumbar films); processing, real-full-spine and onnx-localizer (real films, screenshots); levels' film
    phase (one real film); label.superseded (superseded by chip, fails 7 of 16 against correct code); persist
    `measurefail` (parked, no way to fail `/measure` without wedging the app).
- **2026-12-16, whole-branch review (f9d7179..de7e07d).** Verdict: ready to merge "with fixes"; two minors, no
  Critical or Important, so no verifier ran. The Task 3 and Task 4 interaction is safe (`pendingImport` is null and
  cannot be set while an import runs), and byte identity holds by construction.
  - F1 (fix before merge): in `measureGeometry`'s response `close` handler a non-OK body of `null` threw inside the
    listener, so the call never settled and the 60 s timeout could not end it. Fixed in e60e91b with a try/catch to
    `finish(error)`, a parity route `e500null` (the parity test is now bounded by a 2 s race so a hang fails), and the
    unreachable `if (signal.aborted)` line removed. measure-client 4/4 five times (red before: uncaught TypeError);
    unit 1548/1548; smoke-bundle f 46/46 (f2: 100 calls in 165 ms).
  - F2: the committed Ledger lacked the execution record; this entry is that fix.
  - Fold-ins done in e60e91b: the analysis.js long comment line re-wrapped; the README phase d header now says 51
    (the no-console-errors check included).
  - The fix wave's scoped re-review (de7e07d..e60e91b) was clean: `finish` is idempotent and only `detail.detail`
    can throw, so no other route changes.
  - Declined to judge, for the owner: a 307 or 308 from `/measure` now reads "Measurement update failed with status
    307." and is not followed (the fixed `/measure` route cannot redirect); smoke-bundle's "profile is fresh"
    precondition records a FAIL without stopping the phase (pre-existing harness design); `importBundleFrom` sets
    `pendingImport` while unmounted (pre-existing).
- **2026-12-16, deferred minors and the final review's decision.**
  - Task 1: the `close` handler has no try/catch (a non-OK `null` body throws in the listener). Became F1, fixed in
    e60e91b.
  - Task 1: the `if (signal.aborted)` line after request creation is unreachable and would leak the request. Removed
    in e60e91b with F1.
  - Task 1: the first report gave TDD evidence as one-line claims. Leave.
  - Task 1: parity on Electron 44's bundled Node, not system Node 24.15, could not be verified in the task. Leave
    (the smoke-bundle phases and the gate ran on Electron).
  - Task 2: `decodeStoredImages`' `Promise.all` leaves the sibling bitmap open when one decode rejects (as 1.10.0's
    `loadStudyImages` does; one bitmap per damaged film). Leave.
  - Task 2: no test asserts the sibling bitmap is closed after a one-sided rejection. Leave.
  - Task 2: the analysis.js doc comment line is about 130 characters. Folded in, re-wrapped in e60e91b.
  - Task 2: fingerprint and mask byte identity under a real `createImageBitmap` could not be verified in the task.
    Leave (the gate compared the results byte for byte).
  - Task 3: `painted()` reads `target.textContent` at callback time. Done as R3 in Task 5.
  - Task 3 observations: README phase d header says (50) while runs report 51. Folded in, e60e91b. Not verifiable in
    the task, then proven in Task 5: f8, exactly 3 full rebuilds per import, byte identity end to end.
  - Task 4: a misspelt name in `update()`'s `values` object would leave a slot undefined silently (no unit test
    sees `update()`); a one-time guard was suggested. Leave.
  - Task 4 observations: the bar-only path re-appends an open row flags popup to the table host, as `refreshTable`
    does. Leave. smoke-studies hardcodes `%TEMP%\spine-contour-smoke` (pre-existing). Leave.
  - Task 5: Escape in the import prompt with a header menu open both cancels the import and closes the menu
    (pre-existing, outside this plan). Leave.
  - Task 5: f4d's sidebar-collapse fallback is backwards and never ran (R7). Leave.
  - Task 5: `watchProgress`' `take` still reads a newly added group's live `textContent` (a latent flake that could
    only give a false FAIL). Leave.
  - Task 5: README phase d header (50) against 51 reported. Folded in, e60e91b.
  - Fix wave: `test/measure-client.test.js:153-155`, each route's 2000 ms `unsettled` timer is never cleared or
    unref'd, so the test process can linger up to 2 s (no flake). Leave.
  - Fix wave concern: the libuv "Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)" at launch and quit is the
    known one documented in `tools/smoke/README.md`.
- **2026-12-16, the gate (Task 6).** Three copies of the owner's library, 2300 studies each, one scratch profile
  apiece under `%TEMP%`. The bundles are "the Dec 15 export" (folder `spine-contour-export-2026-12-15-1657`) and "the
  Dec 4 bundle". The gate drove the import through `studies.js`'s own `importBundleFrom` and `confirmImport` and the
  prompt's controls by DOM `.click()`, not trusted pointer input.
  - Copy A (`%TEMP%\spine-contour-speed-gate-a`, this branch at e60e91b): the Dec 15 export, all five boxes, keep the
    bundle's; the Find list on screen with 2300 rows. Prompt "… 562 to merge · 59 flags only." Toast "Imported 0
    studies, merged 562, flagged 59, skipped 0". 23.9 s from confirm to the toast (target under 45 s; 1.10.0 with the
    list on screen took about 35 min). No console errors.
  - Copy B (`%TEMP%\spine-contour-speed-gate-b`, this branch at e60e91b): the Dec 4 bundle, defaults; the Find list on
    screen with 2300 rows. Prompt "… 384 to merge · 94 flags only." Toast "Imported 0 studies, merged 384, flagged 94,
    skipped 0 · 186 back in To Review". 14.2 s (target under 30 s; 1.10.0 with the list on screen took about 13 min).
    No console errors.
  - Copy C (`%TEMP%\spine-contour-speed-gate-c`, 1.10.0 at f9d7179 from the scratch worktree
    `%TEMP%\spine-contour-speed-base`, since removed): the Dec 4 bundle, defaults, the Calibration screen shown during
    the import, so the list was hidden. Same prompt and the same toast as B. 25.1 s.
  - Byte for byte, B against C: `studies.json` identical (2300 entries); annotation files 384 of 384; stored results
    (predictions) 2165 of 2165; calibrations 3 of 3; `library-preferences.json` and `performance.json` identical; no
    backup left aside.
  - Byte for byte, A against 1.10.0's profiling result (`%TEMP%\spine-contour-speed-profile`): `studies.json`
    identical; annotation files 562 of 562; stored results 2165 of 2165; calibrations 3 of 3; preferences and
    performance identical; no backups. The two 1.10.0 runs (`speed-profile` and `speed-profile-2`) are identical to
    each other too.
  - Not run: the owner's own test (Task 7 Step 1).
