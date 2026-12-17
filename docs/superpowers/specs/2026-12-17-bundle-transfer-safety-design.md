# Bundle transfer safety (1.10.1) — short design

Approved by the owner on 2026-12-17 ("yes add all four to 1.10.1"). It ships in 1.10.1 together with the faster import
(`2026-12-15-import-speed-design.md`, same branch `claude/import-speed`).

## Why

The owner exported all 2300 films on 2026-12-13 (1.9.1) and zipped the export folder to carry it to another computer.
Zipping started at 21:19:35. The export was still writing study folders until 21:19:48. The zip tool listed the study
folders when it began, so it missed the 523 written after about 21:19:40. It picked up `manifest.json`, which the export
writes last, so the zip looked like a whole bundle. On the other computer, 1.10.0 then read the bundle for a long time
under a greyed "Importing…" with no count. The prompt said `1777 to add · 523 to skip`. The closing toast said
`skipped 523 (malformed: …)`, named all 523 films, and was gone within 8 seconds.

The local export folder was complete (2300 of 2300). A fresh 1.10.0 export of a copy of the library wrote all 2300
films in 37 s. The app lost nothing. The loss happened in the handoff, and the app said almost nothing useful about it.
The review workflow `wf_9dcd228f-8e4` (2026-12-17) also found that quitting during an export is not refused. A quit
part-way leaves a bundle folder with no manifest, which import refuses.

## Goals

1. **Export into a working folder, renamed when complete.** A folder that carries the bundle's final name is always a
   finished bundle.
2. **Refuse to close the window during an export,** as an import already does.
3. **Say plainly that films are missing from a bundle folder,** and why that usually happens, in place of "malformed"
   plus every name.
4. **Count while a bundle is read:** `Reading 120 of 2300…` in the bar, where the import's merge count already shows.

## Non-goals

- No change to what an export writes inside a study folder, to the manifest's schema, or to anything an import merges or
  places. The faster import's byte-identical outputs stay byte-identical.
- No zip file written by the app. That would need a zip writer: Node has none built in, and the project takes no runtime
  dependencies.
- No change to the wording of the other skip reasons (already in the library, being edited, annotation file damaged,
  hand levels outside the image, the two segmentation reasons, malformed). Only the new reason caps its names.
- No count while an export runs. The export is one main-process call. Its toast already says how many it wrote.

## Anti-goals

- A finished bundle that the app reports as unfinished, or the reverse.
- A count that is invented. The count is the number of manifest rows actually read, out of the manifest's own total.

## Approaches considered

1. **Working folder plus rename (picked).** Write `<name> (incomplete)`, write the manifest last as today, then rename
   it to `<name>`. The final name appears only once the bundle is whole, so a zip of the final-named folder is whole.
2. **Manifest last (today).** This already exists, and the zip tool defeated it: it listed the folders early and read
   the manifest late.
3. **The app writes a .zip itself.** This handles the handoff fully, but it needs a zip writer. Ruled out by the
   no-runtime-dependencies rule.

For the count, progress events from the main process during `read-bundle` (picked) follow the existing
`onPredictionProgress` pattern. The other option was reading the manifest, then one IPC call per entry. That rewrites
the read for no gain.

## The design

### 1. Export: working folder, then rename (`bundle-io.js`)

- `exportBundle` picks the final name, `<name>`, then `<name>-2` … `<name>-1000`. It takes the first candidate for which
  neither `<candidate>` nor `<candidate> (incomplete)` exists, as a file or a folder. It creates `<candidate> (incomplete)` with a
  non-recursive mkdir. EEXIST moves to the next candidate, and ENOENT/ENOTDIR reads as "The folder was not found.", as
  `createBundleFolder` does today.
- Every study folder and the manifest are written into the working folder exactly as today, the manifest last.
- After the manifest, the working folder is renamed to `<candidate>`. If that name has appeared meanwhile (EEXIST,
  ENOTEMPTY or EPERM with the target present), the next free candidate is tried. A rename refused because something
  holds the folder open (EPERM, EACCES or EBUSY with no target present) is retried up to 5 times, 200 ms apart.
- If the rename still fails, the export is complete, but it keeps its working name. It resolves
  `{ path: <working folder>, renamed: false, finalName, … }`. The toast adds a clause, joined with ` · ` like its others:
  `Exported N studies to <path> · the folder could not be renamed, but it is complete: rename it to <final name> before you copy it`.
- On success it resolves `renamed: true`, and `finalName` is the final folder's name.
- On any failure before the rename, the working folder is left as it is today: partial, with no manifest. Its name now
  says so.
- The resolved `path` is the final folder, so the toast `Exported N studies to <path>` names the folder the person
  should copy.

### 2. Export: no closing mid-export (`renderer/screens/studies.js`)

`exportBundleTo` adds a `beforeunload` listener, `holdExportClose`, for the export's duration. It is added before the
first await and removed in the `finally`, mirroring the import's `holdClose`. It cancels the close and toasts
`Wait for the export to finish.` The backend is untouched, because main stops it only on `will-quit`.

### 3. Import: films missing from the folder (`bundle-io.js`, `renderer/data/bundle.js`)

- `readEntry`: a row whose `dir` is safe but whose study folder does not exist (not a directory at
  `<root>/<dir>`) gets the single problem `folder missing`. Its files are not read. An unsafe row stays as today.
- `decide`: an entry whose problems include `folder missing` is skipped with the new reason
  `MISSING = 'missing from the bundle folder'`. It is listed in `SKIP_REASONS` after `MALFORMED`. Any other problem
  stays `malformed`.
- **Prompt** (`importPromptText`): the missing entries get their own clause, `<n> missing`, after `to skip`. They are
  not counted in `to skip`. When `n > 0`, this sentence is added after the films-stay sentence:
  `<n> films listed in this bundle are not in its folder, usually because the folder was zipped or copied before the export finished. Export again to include them.`
  For one film it reads:
  `1 film listed in this bundle is not in its folder, usually because the folder was zipped or copied before the export finished. Export again to include it.`
- **Toast** (`skipSummary`): the `missing from the bundle folder` group names 5 films, then `, …`. Every other reason
  still names all. The skipped count includes them.
- `nothingToImportMessage` uses the same `skipSummary`, so a bundle with every folder missing says
  `Nothing to import: missing from the bundle folder: a, b, c, d, e, …`.

### 4. Import: a count while the bundle is read

- `readBundle(dir, { onProgress })`: after the manifest parses, it calls `onProgress(0, total)`. After each row, it
  calls `onProgress(done, total)`, where `total = manifest.studies.length`.
- The `read-bundle` IPC handler sends `bundle-read-progress` `{ done, total }` to the calling webContents. It sends at
  most one message every 100 ms, plus always the first and the last.
- `preload.js` exposes `onBundleReadProgress(callback)`, returning an unsubscribe function, like
  `onPredictionProgress`. `renderer/api.js` wraps it.
- (Amended 2026-12-17 after the plan check; call C7.) The count appears at the click, as `Reading the bundle…`. It
  is set together with the import lock, so the import's first redraw draws it. Each event after that rewrites it in
  place as `Reading ${done} of ${total}…`, with `paintImportCount()`. The first draft made the count appear on the
  first event through a full `refreshTable()`. That redraw of the whole list costs 0.5–2 s in a 2300-film library,
  which the faster import exists to avoid.
- `importBundleFrom` subscribes before `readBundle` and unsubscribes once the read settles, and again in its
  `finally`. The `finally` clears the count together with the lock, so one redraw removes both.
- While the count shows, it takes the place of Segment and Re-segment in the bar, as the merge count already does.
- The count stays at `total of total` while the library's own reads and the plan run, until the prompt or toast
  replaces it.
- The `Import bundle…` button still reads `Importing…` throughout.

## Calls I made (the owner may overrule any)

- **C1. The working-folder suffix is ` (incomplete)`.** It is true during the export and after a failure.
- **C2. A failed rename keeps a complete export under its working name,** and the toast says to rename it. The
  alternative was failing the export after everything was written.
- **C3. "Missing" is a folder-level test only.** A study folder that exists without its `study.json` is still
  `malformed`.
- **C4. Only the new reason caps its names at five.** The other reasons keep naming every film, an earlier ruling.
- **C5. No count during the export itself,** and no change to its toast beyond the rename case.
- **C6. The count stays at `N of N` while this library's films are compared.** That phase is usually short. It is long
  only when local films need hashing.
- **C7. The count shows `Reading the bundle…` from the click, in place of Segment and Re-segment** (amended after the
  plan check). It appears with the import lock rather than on the first event, which saves a full redraw of the list.

## Constraints

- The faster import's byte-identical gate still holds. Change 4 only adds a count during the read, and change 3 only
  changes which reason a skip carries.
- No runtime dependencies. The CSP is unchanged. Vanilla ES modules.
- `bundle-io.js` stays the only file that touches the bundle on disk. `renderer/` imports no `node:` module.
- Release 1.10.1 only on the owner's say-so, after their test.

## Left to the builder

The exact names of the helpers and tests, and how the retry waits. Also whether the progress throttle sits in
`bundle-io.js` or `main.js`, as long as the first and last events always arrive.
