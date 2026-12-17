# Bundle transfer safety Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make it hard to carry a half-written bundle to another computer, and say plainly when a bundle arrives
short. Four changes:
1. An export writes into a working folder and renames it when it is done.
2. The window refuses to close during an export.
3. Films missing from a bundle folder get their own reason, a plain sentence and a capped list of names.
4. The bar shows a count while a bundle is read.

**Architecture:** Changes 1 and 3 live in `bundle-io.js` (the only module that touches a bundle on disk) and in the
renderer's pure planner `renderer/data/bundle.js`. Change 4 adds a progress callback to `readBundle`. `main.js`
forwards it to the window as throttled `bundle-read-progress` events, the preload exposes them, and the Studies
screen paints them with the faster import's in-place count. Change 2 adds a `beforeunload` listener to
`exportBundleTo`, mirroring the import's `holdClose`.

**Tech Stack:** Electron 44 (Node 24), vanilla ES modules in the renderer, CommonJS at the repo root, `node --test`,
CDP smoke suites in `tools/smoke/`.

**Spec:** `docs/superpowers/specs/2026-12-17-bundle-transfer-safety-design.md`. It ships in 1.10.1 with the faster
import: plan `docs/superpowers/plans/2026-12-15-import-speed.md`, spec `docs/superpowers/specs/2026-12-15-import-speed-design.md`, same branch.

## Global Constraints

- Branch `claude/import-speed`, worktree `.claude/worktrees/import-speed`. Nothing is pushed. 1.10.1 is released only
  on the owner's say-so, through the import-speed plan's Task 7.
- No runtime dependencies. `dependencies` stays empty and `devDependencies` stays exactly `electron` and
  `electron-builder`. The CSP in `index.html` is unchanged.
- `bundle-io.js` stays the only file that reads or writes a bundle folder. `renderer/` imports no `node:` module.
- What an export writes inside the bundle and what an import places or merges do not change. The faster import's
  outputs stay byte-identical to 1.10.0's (the import-speed gate).
- The faster import's rebuild counts hold. Opening the prompt replaces `.studies-table` exactly 2 times (smoke f3).
  The confirm replaces it exactly 3 times (f7).
- The working-folder suffix is exactly ` (incomplete)` (a space, then the parentheses).
- Each exact string below is copied verbatim from the spec. `…` is U+2026, `·` is U+00B7.
  - The rename-failed clause: `the folder could not be renamed, but it is complete: rename it to <final name> before you copy it`
  - The close refusal: `Wait for the export to finish.`
  - The skip reason: `missing from the bundle folder`
  - The prompt clause: `<n> missing`
  - The prompt sentence for several films: `<n> films listed in this bundle are not in its folder, usually because the folder was zipped or copied before the export finished. Export again to include them.`
  - The prompt sentence for one film: `1 film listed in this bundle is not in its folder, usually because the folder was zipped or copied before the export finished. Export again to include it.`
  - The read count: `Reading <done> of <total>…`, and `Reading the bundle…` before the total is known.
- Commits use conventional prefixes and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Commit
  by path. Never use a bare `git stash`.
- Smoke runs use scratch profiles only: `SPINE_CONTOUR_USER_DATA` under `%TEMP%`. Never `%APPDATA%\spine-contour`,
  and never `%TEMP%\spine-contour-gate-1-10-0`. No screenshots of films. Every check is a DOM, store or file read.

## Review Focus

1. **A synced or scanned parent folder briefly holds the new folder** (OneDrive, Google Drive, antivirus). The rename
   meets EPERM, EACCES or EBUSY. Expected: up to 5 retries, 200 ms apart, then the export still counts as done, with
   the rename-failed clause. Task 1 pins both outcomes.
2. **A leftover `<name> (incomplete)` from an earlier export that failed.** Expected: the next export takes
   `<name>-2` and leaves the leftover untouched. Task 1 pins it.
3. **A study folder that is there but empty** (a zip cut inside one folder). Expected: it stays `malformed`. It is
   not `missing` (spec C3). Task 2 pins it.
4. **A bundle whose every listed folder is missing.** Expected: no prompt. The toast reads
   `Nothing to import: missing from the bundle folder: ` then 5 names and `, …`. Task 2 pins it.
5. **A progress event arriving after the read has ended** would paint a stale count over the prompt or after the
   toast. Expected: never. `readBundle` makes its last call before it resolves, the throttle sets no timer, and the
   screen ignores events once the read is over. Task 3 pins the order, and Task 4 pins the guard.

## Planning rulings

- **PR1. The read count appears with the import lock.** `importBundleFrom` sets
  `importProgress = { phase: 'reading', done: 0, total: null }` before `setFlagsBusy('import')`. The start's one
  rebuild therefore draws `Reading the bundle…`, and every event after it paints in place. Showing the count later
  would add a rebuild and break f3's count of 2. The prompt's own repaint stays bar-only, because the
  `importProgress !== null` slot does not change. The finally sets `importProgress = null` with `importing = false`,
  so both go in one rebuild. The prompt takes the bar's place while it waits (`buildFilterBar` checks
  `pendingImport` first), so a count left non-null under it never shows.
- **PR2. The throttle is a pure helper in `bundle-io.js`** (`throttledProgress`), tested with a fake clock. It never
  sets a timer, so no event can follow `readBundle`'s reply. `main.js` only wires it to `event.sender.send`.
- **PR3. The problem string `folder missing` is exported from both `bundle-io.js` and `renderer/data/bundle.js` as
  `FOLDER_MISSING`.** A test asserts they are equal, as `BUNDLE_SCHEMA` already is.
- **PR4. Smoke phase g is a fresh profile with six fixtures.** It reuses phase f's helpers (`writeFilm`,
  `injectSegmented`, `exportAll`, `importFrom`, `confirm`, `watchTables`, `watchProgress`, `removeStudiesById`).

---

### Task 1: Export into a working folder, renamed when complete

**Files:**
- Modify: `bundle-io.js` (`createBundleFolder` → `createWorkingFolder`; a new `finishBundleFolder`; the end of `exportBundle`)
- Modify: `renderer/data/bundle.js` (`exportMessage`)
- Modify: `docs/bundles.md` ("What a bundle holds", the `manifest.json` bullet; "Exporting")
- Test: `test/bundle-io.test.js`, `test/bundle.test.js`

**Interfaces:**
- Produces:
  - `exportBundle(...)` now resolves `{ path, written, filmsMissing, notRead, renamed: boolean, finalName: string }`.
    `path` is the final folder when `renamed` is true, else the working folder. `finalName` is the final folder's
    name (`<name>` or `<name>-k`).
  - `exportMessage({ path, written, filmsMissing = [], notRead = [], renamed = true, finalName })`: unchanged
    unless `renamed === false`.
  - `WORKING_SUFFIX = ' (incomplete)'`, exported from `bundle-io.js`.

- [ ] **Step 1: Write the failing tests in `test/bundle-io.test.js`**

New tests, using the file's `fixture`, `run`, `entry`, `exists`, `bundleIoWith` and `fault` helpers:

```js
test('an export is written under "<name> (incomplete)" and renamed to <name> once its manifest is written', async () => {
  // A one-entry export: result.path === path.join(fx.parent, 'bundle'), result.renamed === true,
  // result.finalName === 'bundle'; readdir(fx.parent) deep-equals ['bundle'] (no "bundle (incomplete)" left);
  // manifest.json is inside 'bundle'.
});
test('a leftover "<name> (incomplete)" is passed over: the export takes <name>-2 and the leftover is untouched', async () => {
  // mkdir parent/'bundle (incomplete)' holding keep.txt; run → path.join(fx.parent, 'bundle-2'), renamed true;
  // readdir(parent/'bundle (incomplete)') deep-equals ['keep.txt'].
});
test('a rename refused while something holds the folder is retried, and an export it lets through is renamed', async () => {
  // bundleIoWith({ fsp: { rename: real => { let n = 0; return (a, b) => (++n <= 2 ? Promise.reject(fault('EPERM', 'operation not permitted')) : real(a, b)); } } })
  // → renamed true, path parent/'bundle', the rename called 3 times.
});
test('a rename that never succeeds leaves a complete export under its working name and says so', async () => {
  // rename always rejects EPERM (the target is absent) → resolves (does not reject) with
  // path === path.join(fx.parent, 'bundle (incomplete)'), renamed === false, finalName === 'bundle',
  // the manifest inside the working folder; the rename called 6 times (1 + 5 retries).
});
test('a final name that appears during the export is passed over at the rename', async () => {
  // rename wrapper: on its first call, mkdir its target with a file in it, then call the real rename (which fails
  // EEXIST, ENOTEMPTY or EPERM with the target present) → path parent/'bundle-2', renamed true; the planted folder untouched.
});
```

Update the existing tests that read a failed export's leftovers (`the manifest is written last…`, the S39 write-failure
tests): what a failed export leaves is now `bundle (incomplete)`, not `bundle`. For example,
`readdir(fx.parent)` deep-equals `['bundle (incomplete)']`. The test `a name that is taken in the parent gets -2, -3…`
must pass unchanged.

- [ ] **Step 2: Write the failing test in `test/bundle.test.js`**

```js
test('exportMessage adds the rename clause only when the folder could not be renamed', () => {
  assert.equal(exportMessage({ path: 'P (incomplete)', written: 3, renamed: false, finalName: 'P' }),
    'Exported 3 studies to P (incomplete) · the folder could not be renamed, but it is complete: rename it to P before you copy it');
  assert.equal(exportMessage({ path: 'P', written: 3, renamed: true, finalName: 'P' }), 'Exported 3 studies to P');
  assert.equal(exportMessage({ path: 'P', written: 3 }), 'Exported 3 studies to P', 'absent reads as renamed');
});
```

The rename clause comes after the missing-film and not-read clauses.

- [ ] **Step 3: Run both test files and confirm the new tests fail**

Run: `node --test test/bundle-io.test.js test/bundle.test.js`
Expected: the new tests FAIL. The leftover-name assertions fail, because the folder is still written under `bundle`.

- [ ] **Step 4: Implement in `bundle-io.js`**

- `createWorkingFolder(parent, name) → Promise<{ working: string, attempt: number }>` replaces
  `createBundleFolder`. Candidate `attempt` is `name` for attempt 1, else `${name}-${attempt}`, for 1..1000. Skip a
  candidate whose final folder exists (`stat` succeeds). Otherwise `mkdir(<candidate> + WORKING_SUFFIX)`, not
  recursive. EEXIST moves to the next candidate. ENOENT and ENOTDIR throw `The folder was not found.`, and anything
  else throws `The bundle folder could not be created.`, exactly as today.
- `finishBundleFolder(parent, name, working, attempt) → Promise<{ path, renamed, finalName }>`.
  1. Start at `attempt`. Skip a candidate whose final folder exists. Then `rename(working, <candidate>)`.
  2. EEXIST, ENOTEMPTY, or EPERM/EACCES/EBUSY with the target now present: move to the next candidate.
  3. EPERM, EACCES or EBUSY with no target present: wait 200 ms and retry the same candidate, up to 5 retries.
  4. When the retries run out, or on any other error, resolve `{ path: working, renamed: false, finalName: <candidate> }`.
  It never rejects. The module constants are `RENAME_RETRIES = 5` and `RENAME_WAIT_MS = 200`.
- `exportBundle` writes everything into `working`, the manifest last as today, then returns
  `{ ...finishBundleFolder(...), written, filmsMissing, notRead }`. A failure before the manifest rejects as today
  and leaves the working folder.

- [ ] **Step 5: Implement `exportMessage` in `renderer/data/bundle.js`, then update `docs/bundles.md`**

- `exportMessage`: when `renamed === false`, push the clause from Global Constraints with `finalName`.
- `docs/bundles.md`:
  - The export is written under `<name> (incomplete)` and renamed when it is done.
  - A folder still named `(incomplete)` is not a whole bundle and should not be copied.
  - A rename that cannot happen leaves a complete export, and its toast says to rename it.

- [ ] **Step 6: Run the tests and confirm they pass**

Run: `node --test test/*.test.js`
Expected: every test passes.

- [ ] **Step 7: Commit**

```bash
git add -- bundle-io.js renderer/data/bundle.js docs/bundles.md test/bundle-io.test.js test/bundle.test.js
git commit -m "feat: an export is written under a working name and renamed when complete" -- bundle-io.js renderer/data/bundle.js docs/bundles.md test/bundle-io.test.js test/bundle.test.js
```

---

### Task 2: Films missing from the bundle folder

**Files:**
- Modify: `bundle-io.js` (`readEntry`, a new `isDirectory`, a new export `FOLDER_MISSING`)
- Modify: `renderer/data/bundle.js` (`FOLDER_MISSING`, `MISSING`, `SKIP_REASONS`, `decide`, `importPromptText`, `skipSummary`)
- Modify: `docs/bundles.md` ("Importing", and the table of what an import skips)
- Test: `test/bundle-io.test.js`, `test/bundle.test.js`

**Interfaces:**
- Produces:
  - `readBundle` entries for a safe `dir` whose folder is not a directory: `problems: ['folder missing']`,
    `study: null`, `record: null`, `has` all false, `filmPath: null`, `model: null`.
  - `FOLDER_MISSING = 'folder missing'` (both modules).
  - The skip reason `missing from the bundle folder`, listed after `malformed` in `SKIP_REASONS`.

- [ ] **Step 1: Write the failing tests in `test/bundle-io.test.js`**

```js
test('FOLDER_MISSING matches renderer/data/bundle.js', () => { /* bundle-io's === the renderer's, === 'folder missing' */ });
test('readBundle marks a listed study folder that is not there as "folder missing" and reads nothing of it', async () => {
  // export three entries, rm the second study folder → entries[1].problems deep-equals ['folder missing'],
  // study/record null, has all false; entries[0] and [2] read as before.
});
test('a listed study folder that is there but empty is still unreadable, not missing (spec C3)', async () => {
  // rm the folder's contents only → problems deep-equals ['study.json unreadable'].
});
```

- [ ] **Step 2: Write the failing tests in `test/bundle.test.js`**

```js
test('an entry whose folder is missing is skipped as "missing from the bundle folder"; others stay malformed', () => {
  // entries: a good add, entryFor('gone', { fileName: 'gone.png', rawStudy: null, problems: ['folder missing'] }),
  // entryFor('bad', { fileName: 'bad.png', rawStudy: null, problems: ['study.json unreadable'] })
  // → plan.skip deep-equals [{ fileName: 'gone.png', reason: 'missing from the bundle folder' },
  //                          { fileName: 'bad.png', reason: 'malformed' }] in entry order.
});
test('importPromptText counts missing films apart from the other skips and explains them', () => {
  const tail = ' The films stay in this folder, so keep it where it is.';
  const why = (n) => n === 1
    ? ' 1 film listed in this bundle is not in its folder, usually because the folder was zipped or copied before the export finished. Export again to include it.'
    : ` ${n} films listed in this bundle are not in its folder, usually because the folder was zipped or copied before the export finished. Export again to include them.`;
  const missing = (n) => Array.from({ length: n }, (_, i) => ({ fileName: `m${i}.png`, reason: 'missing from the bundle folder' }));
  assert.equal(importPromptText({ add: Array(1777), merge: [], flag: [], skip: missing(523), conflicts: 0 }, 'b'),
    `Import from b: 1777 to add · 523 missing.${tail}${why(523)}`);
  assert.equal(importPromptText({ add: [1], merge: [], flag: [], skip: [...missing(1), { fileName: 'x', reason: 'malformed' }], conflicts: 0 }, 'b'),
    `Import from b: 1 to add · 1 to skip · 1 missing.${tail}${why(1)}`);
  assert.equal(importPromptText({ add: [], merge: [1], flag: [], skip: missing(2), conflicts: 0 }, 'b'),
    `Import from b: 1 to merge · 2 missing.${why(2)}`);
});
test('the toasts name five missing films and then "…"; other reasons still name every film', () => {
  // importMessage({ added: 4, merged: 0, skipped: [...missing(7), ...two 'malformed'] }) →
  // 'Imported 4 studies, merged 0, skipped 9 (malformed: x, y; missing from the bundle folder: m0.png, m1.png, m2.png, m3.png, m4.png, …)'
  // with exactly five m-names and the reasons in SKIP_REASONS order;
  // nothingToImportMessage({ add: [], merge: [], flag: [], skip: missing(7), bundleLevelsRefused: [] }) →
  // 'Nothing to import: missing from the bundle folder: m0.png, m1.png, m2.png, m3.png, m4.png, …';
  // exactly five missing films → their five names and no ', …'.
});
```

Every existing assertion on `importPromptText`, `importMessage` and `nothingToImportMessage` must still pass
unchanged.

- [ ] **Step 3: Run and confirm the new tests fail**

Run: `node --test test/bundle-io.test.js test/bundle.test.js`
Expected: the new tests FAIL.

- [ ] **Step 4: Implement**

- `bundle-io.js`:
  - `isDirectory = target => stat(target).then(info => info.isDirectory(), () => false)`.
  - In `readEntry`, after the unsafe-path return and before `study.json` is read: when `studyDir` is not a
    directory, return the missing entry from Interfaces.
  - Export `FOLDER_MISSING`, and update the `readBundle` doc comment.
- `renderer/data/bundle.js`:
  - In `decide`, a null study whose `entry.problems` includes `FOLDER_MISSING` returns `{ skip: MISSING }`. Every
    other null study stays `MALFORMED`.
  - `importPromptText`: `to skip` counts the skips whose reason is not `MISSING`. The `<n> missing` clause comes
    after it. The missing sentence comes after the films-stay sentence.
  - `skipSummary`: the `MISSING` group lists 5 names, then `, …` when there are more.

- [ ] **Step 5: Update `docs/bundles.md`**

- Add a row to the skip table:
  `a study folder the manifest lists is not in the bundle folder | skipped, missing from the bundle folder`.
- Add a short paragraph on what the prompt and the toast say, and why it happens: the folder was zipped or copied
  before the export finished.

- [ ] **Step 6: Run the tests and confirm they pass**

Run: `node --test test/*.test.js`
Expected: every test passes.

- [ ] **Step 7: Commit**

```bash
git add -- bundle-io.js renderer/data/bundle.js docs/bundles.md test/bundle-io.test.js test/bundle.test.js
git commit -m "feat: films missing from a bundle folder are named as missing, not malformed" -- bundle-io.js renderer/data/bundle.js docs/bundles.md test/bundle-io.test.js test/bundle.test.js
```

---

### Task 3: Read progress from the main process

**Files:**
- Modify: `bundle-io.js` (`readBundle(dir, options)`, a new export `throttledProgress`)
- Modify: `main.js` (the `read-bundle` handler)
- Modify: `preload.js` (`onBundleReadProgress`)
- Modify: `renderer/api.js` (`onBundleReadProgress`)
- Test: `test/bundle-io.test.js`

**Interfaces:**
- Produces:
  - `readBundle(dir, { onProgress } = {})`. `onProgress(done, total)` is called with `(0, total)` once the manifest
    validates, then with `(i + 1, total)` after each row, where `total = manifest.studies.length`. A throwing
    `onProgress` is caught and ignored. The last call happens before the returned promise resolves.
  - `throttledProgress(send, intervalMs, now = () => Date.now()) → (done, total) => void`. It forwards a call when
    `done === 0`, when `done === total`, or when at least `intervalMs` has passed since the last forwarded call. It
    sets no timer.
  - The IPC channel `bundle-read-progress`, carrying `{ done, total }`.
  - `window.spineContour.onBundleReadProgress(callback) → unsubscribe`, and `api.onBundleReadProgress(callback) → unsubscribe` (a no-op unsubscribe when there is no bridge).

- [ ] **Step 1: Write the failing tests**

```js
test('readBundle reports (0, n), then each row read, and makes its last call before it resolves', async () => {
  // a 3-entry export; calls recorded with a flag set when readBundle resolves →
  // calls deep-equal [[0,3],[1,3],[2,3],[3,3]] and none was recorded after the flag.
});
test('a throwing onProgress does not stop the read', async () => { /* onProgress throws; 3 entries returned */ });
test('readBundle with no options reads as before', async () => { /* readBundle(dir) still returns { manifest, entries } */ });
test('throttledProgress forwards the first and last calls and at most one per interval between them, with no timer', () => {
  // fake clock t; send records; calls at t=0 (0,10), t=10 (1,10), t=50 (2,10), t=110 (3,10), t=150 (4,10), t=150 (10,10)
  // → forwarded [[0,10],[3,10],[10,10]] with intervalMs 100.
});
```

- [ ] **Step 2: Run and confirm they fail**

Run: `node --test test/bundle-io.test.js`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

- `bundle-io.js`: `readBundle` and `throttledProgress` as in Interfaces. Update the doc comment.
- `main.js`: the `read-bundle` handler takes `event`. It builds
  `throttledProgress((done, total) => { if (!event.sender.isDestroyed()) event.sender.send('bundle-read-progress', { done, total }); }, 100)`
  and passes it to `readBundle` as `onProgress`.
- `preload.js`: `onBundleReadProgress`, shaped as `onPredictionProgress` is.
- `renderer/api.js`: `onBundleReadProgress`, shaped as `onPredictionProgress` is.

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `node --test test/*.test.js`
Expected: every test passes.

- [ ] **Step 5: Commit**

```bash
git add -- bundle-io.js main.js preload.js renderer/api.js test/bundle-io.test.js
git commit -m "feat: reading a bundle reports its progress to the window" -- bundle-io.js main.js preload.js renderer/api.js test/bundle-io.test.js
```

---

### Task 4: The Studies screen shows the read count and refuses to close during an export

**Files:**
- Modify: `renderer/screens/studies.js` (`importCountText`, `importBundleFrom`, `exportBundleTo`)
- Test: `test/studies.test.js`

**Interfaces:**
- Consumes: `api.onBundleReadProgress` (Task 3); `importProgress`, `paintImportCount` and `refreshTable` (the faster import).
- Produces:
  - `importCountText({ phase: 'reading', done, total })` → `Reading ${done} of ${total}…`, or `Reading the bundle…`
    when `total` is not a number.
  - The `reading` phase of `importProgress`.

- [ ] **Step 1: Write the failing test**

```js
test('importCountText reads the bundle read count, and the bundle before its total is known', () => {
  assert.equal(importCountText({ phase: 'reading', done: 120, total: 2300 }), 'Reading 120 of 2300…');
  assert.equal(importCountText({ phase: 'reading', done: 0, total: null }), 'Reading the bundle…');
});
```

The existing Merging and Writing assertions stay.

- [ ] **Step 2: Run and confirm it fails**

Run: `node --test test/studies.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement in `renderer/screens/studies.js`**

- `importCountText`: add the `reading` phase.
- `importBundleFrom` (PR1):
  - In the try, set `importProgress = { phase: 'reading', done: 0, total: null }` after `importing = true` and before
    `setFlagsBusy('import')`.
  - Before `readBundle`, subscribe with `onBundleReadProgress`. The handler returns at once unless
    `importProgress?.phase === 'reading'` and `importing`. Otherwise it sets
    `importProgress = { phase: 'reading', done, total }` and calls `paintImportCount()`.
  - Unsubscribe as soon as `readBundle` settles, and again in the finally (unsubscribing twice is harmless).
  - In the finally, set `importProgress = null` before its `refreshTable(...)`.
  - Extend the function's doc comment and the import-speed rule comment next to `importProgress` to name the
    `reading` phase.
- `exportBundleTo`:
  - A `holdExportClose(event)` that calls `event.preventDefault()`, sets `event.returnValue = false` and calls
    `showToast('Wait for the export to finish.')`.
  - Add it with `window.addEventListener('beforeunload', …)` right after `exporting = true`, before the first await.
    Remove it in the finally.

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `node --test test/*.test.js`
Expected: every test passes. The DOM behaviour is checked in Task 5.

- [ ] **Step 5: Commit**

```bash
git add -- renderer/screens/studies.js test/studies.test.js
git commit -m "feat: the bar counts a bundle as it is read, and an export holds the window open" -- renderer/screens/studies.js test/studies.test.js
```

---

### Task 5: Smoke phase g, and every suite the change touches

**Files:**
- Modify: `tools/smoke/smoke-bundle.mjs` (phase `g`, its cleanup, its constants, the header comment)
- Modify: `tools/smoke/README.md` ("Running the bundle suite": phase g and its run lines)

**Interfaces:**
- Consumes: Tasks 1–4.

- [ ] **Step 1: Write phase g**

It runs on a fresh profile G with the ids `G_IDS = SP-9440…SP-9445`, the films under
`%TEMP%\spine-contour-bundle-films-g`, and the bundles under `%TEMP%\spine-contour-bundle-out-g`.

- **g1. Six segmented fixtures, exported together.**
  - Built with `writeFilm` and `injectSegmented`.
  - The toast matches `exportedToast(OUT_G, 6)`.
  - `readdir(OUT_G)` holds the one final folder and no name ending ` (incomplete)`.
  - Its manifest lists the 6 films.
- **g2. A second export, with a close attempt during it.**
  - One evaluate, shaped as d3 is: call `m.exportBundleTo(OUT_G)`, dispatch a cancelable `beforeunload`, record
    `defaultPrevented` and the store's toast, await the call, then dispatch again.
  - Expect `prevented === true` and the toast `Wait for the export to finish.`.
  - Expect the final toast to match `exportedToast(OUT_G, 6)` with a `-2` folder, and the second dispatch to be
    not prevented.
- **g3. The cut bundle.**
  - Copy g1's bundle to `OUT_G/cut`, then delete the study folders of the 2nd and 5th manifest rows.
  - Remove the six studies from the library with `removeStudiesById`.
  - With `watchTables()` and `watchProgress()` running, `importFrom(cut)`. The prompt reads
    `Import from cut: 4 to add · 2 missing.` followed by `KEEP_FOLDER` and the two-film sentence.
  - `.studies-table` was replaced exactly 2 times.
  - The recorded counts start with `Reading the bundle…` and include `Reading 6 of 6…`.
  - Extend the `promptText` helper with a `missing` count and the sentence. Its other callers keep their output.
- **g4. The import.**
  - `confirm()` toasts `Imported 4 studies, merged 0, skipped 2 (missing from the bundle folder: <2nd>, <5th>)`, in
    manifest order.
  - The library holds the four films.

Cleanup `g`: the phase's studies, their sidecars and records, both folders. Add `g` to the phase list, the
dispatcher and the header comment.

- [ ] **Step 2: Run phase g on a fresh scratch profile**

Run (Git Bash, from the worktree, with `SPINE_CONTOUR_PYTHON` and `TESSERACT_CMD` set and `ELECTRON_RUN_AS_NODE` unset):
`SPINE_CONTOUR_USER_DATA=$TEMP/spine-contour-bundle-g node tools/smoke/launch.mjs`, then
`SPINE_CONTOUR_USER_DATA=$TEMP/spine-contour-bundle-g SMOKE_PHASE=g node tools/smoke/smoke-bundle.mjs > tools/smoke/out/smoke-bundle-g.txt 2>&1`,
then `node tools/smoke/cdp.mjs --quit`.
Expected: `N/N checks passed (phase g)`.

- [ ] **Step 3: Run every suite the import-speed plan's Task 5 ran**

That is bundle phases a–f in the README's order, then each suite that plan lists. Expected: each count equals the
import-speed ledger's count, or is higher where this plan added checks. Record each count in the Ledger. A suite
that fails the same way on 1.10.0 is recorded as such, with its evidence.

- [ ] **Step 4: Commit**

```bash
git add -- tools/smoke/smoke-bundle.mjs tools/smoke/README.md
git commit -m "test: smoke phase g for bundle transfer safety" -- tools/smoke/smoke-bundle.mjs tools/smoke/README.md
```

---

### Task 6: The gate on copies of the owner's library (the controller runs it)

Read-only on `%APPDATA%\spine-contour`. Each step runs on a fresh copy under `%TEMP%`. Report counts only, never film
names.

- [ ] **Step 1: A full export.** Export all 2300 films from a copy.
  - The toast names a folder with no ` (incomplete)`, and no working folder is left.
  - Its manifest has 2300 rows, and every listed study folder and film is there.
- [ ] **Step 2: The owner's cut zip.**
  - Extract `Downloads\2300PMC_1.9 segmented.zip` into a new, empty scratch folder.
  - Import it into an empty profile.
  - The prompt reads `… 1777 to add · 523 missing.` followed by the films-stay sentence and the 523-film sentence.
  - A read count was painted.
  - The toast is `Imported 1777 studies, merged 0, skipped 523 (missing from the bundle folder: ` then five names
    and `, …)`.
- [ ] **Step 3: The faster import's timing gate again.**
  - The Dec 15 export (all five boxes, keep the bundle's) and the Dec 4 bundle (defaults), each on a fresh copy.
  - Every output file matches 1.10.0's byte for byte, in under 45 s and 30 s.
- [ ] **Step 4:** Delete the scratch copies, quit only the apps this task started, by PID, and record the results in
  the Ledger.

---

### Task 7: The owner's test, then the release

This folds into the import-speed plan's Task 7. The owner tests the faster import and these four changes together.
The 1.10.1 release notes and CHANGELOG describe both. Push, PR and release only on the owner's say-so.

---

## Ledger
