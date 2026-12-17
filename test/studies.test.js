import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  barOnlyChange, exportBundleTo, FIND_KEY_SLOTS, formatDate, importCountText, matchesQuery, newStudy,
  readProgressApplies, studyFromFile,
} from '../renderer/screens/studies.js';
import { exportMessage } from '../renderer/data/bundle.js';
import { TOAST_MAX_MS } from '../renderer/components/toast.js';
import { getState, setState } from '../renderer/store.js';

test('formatDate renders a short month/day/year', () => {
  // Noon UTC renders as the same calendar day from UTC-12 to UTC+11, so this holds on the
  // developer's machine and on CI alike.
  assert.equal(formatDate('2026-08-21T12:00:00.000Z'), 'Aug 21, 2026');
});

test('formatDate renders an em dash for a missing or invalid date', () => {
  assert.equal(formatDate(null), '\u2014');
  assert.equal(formatDate(undefined), '\u2014');
  assert.equal(formatDate('not a date'), '\u2014');
});

test('matchesQuery matches on id, patient, diagnosis, and view, case-insensitively', () => {
  const study = { id: 'SP-0042', pt: 'P-8841', dx: 'Anterior slip of L4 on L5', view: 'Standing lateral' };
  assert.equal(matchesQuery(study, 'sp-0042'), true);
  assert.equal(matchesQuery(study, 'p-8841'), true);
  assert.equal(matchesQuery(study, 'anterior slip'), true);
  assert.equal(matchesQuery(study, 'standing'), true);
  assert.equal(matchesQuery(study, 'flexion'), false);
});

// (Annotation editor round 2, spec §3.6) The label record's comment, copied onto the study, is searchable.
test('matchesQuery finds a study by its label comment', () => {
  const study = { id: 'SP-0042', view: 'Standing lateral', labelComment: 'Hardware over L4' };
  assert.equal(matchesQuery(study, 'hardware'), true);
});

test('matchesQuery tolerates studies with no patient or diagnosis fields', () => {
  const study = { id: 'SP-1000', view: 'Standing lateral' };
  assert.equal(matchesQuery(study, 'sp-1000'), true);
  assert.equal(matchesQuery(study, 'nonexistent'), false);
});

test('matchesQuery treats an empty query as matching everything', () => {
  assert.equal(matchesQuery({ id: 'SP-1000', view: 'Standing lateral' }, ''), true);
});

// `pt` and `dx` exist only on the nine compiled-in demo records. On a real study the patient
// and the diagnosis arrive as imported clinical values, and the box that offers to search a
// diagnosis has to find one.
test('matchesQuery finds a real study by an imported clinical value', () => {
  const study = {
    id: 'SP-1004', view: 'Standing lateral',
    clinical: { Age: '58', Diagnosis: 'Adult degenerative scoliosis', 'Treatment plan': 'L3-S1 fusion' },
  };
  assert.equal(matchesQuery(study, 'scoliosis'), true);
  assert.equal(matchesQuery(study, 'DEGENERATIVE'), true);
  assert.equal(matchesQuery(study, 'fusion'), true);
  assert.equal(matchesQuery(study, '58'), true);
  assert.equal(matchesQuery(study, 'spondylolisthesis'), false);
});

test('matchesQuery tolerates a record with no clinical object and a non-string clinical value', () => {
  // No clinical object at all (a demo record, or a store written before plan 06).
  assert.equal(matchesQuery({ id: 'SP-1000', view: 'Standing lateral' }, 'sp-1000'), true);
  assert.equal(matchesQuery({ id: 'SP-1000', view: 'Standing lateral' }, 'scoliosis'), false);
  // An empty one, and one holding values that are not strings: the string filter keeps the
  // join from throwing, so a hand-edited store cannot break the search box.
  assert.equal(matchesQuery({ id: 'SP-1001', view: 'Standing lateral', clinical: {} }, 'sp-1001'), true);
  const odd = { id: 'SP-1002', view: 'Standing lateral', clinical: { Age: 58, Notes: null, ODI: { v: 1 } } };
  assert.equal(matchesQuery(odd, 'sp-1002'), true);
  assert.equal(matchesQuery(odd, '58'), false);
});

test('newStudy builds an unsegmented real study with nulls, never zeros', () => {
  const study = newStudy({ id: 'SP-1000', fileName: 'film.dcm', filePath: 'C:/films/film.dcm' });
  assert.equal(study.id, 'SP-1000');
  assert.equal(study.source, 'real');
  assert.equal(study.fileName, 'film.dcm');
  assert.equal(study.filePath, 'C:/films/film.dcm');
  assert.equal(study.view, null);
  assert.equal(study.thumbnail, null);
  assert.equal(study.measurements, null);
  assert.equal(study.geometry, null);
  assert.equal(study.qc, null);
  assert.deepEqual(study.clinical, {});
  assert.ok(!Number.isNaN(new Date(study.addedAt).getTime()));
});

test('newStudy stores a missing path as null', () => {
  assert.equal(newStudy({ id: 'SP-1001', fileName: 'a.png', filePath: undefined }).filePath, null);
});

test('newStudy carries the three study fields as null', () => {
  const study = newStudy({ id: 'SP-1000', fileName: 'film.dcm', filePath: 'C:/films/film.dcm' });
  assert.equal(study.subjectId, null);
  assert.equal(study.timepoint, null);
  assert.equal(study.filmDate, null);
  assert.ok('subjectId' in study && 'timepoint' in study && 'filmDate' in study);
  assert.equal(study.reviewedAt, null);
  assert.ok('reviewedAt' in study);
  assert.equal(study.note, null);
  assert.ok('note' in study);
  // (annotation round 2, spec §3.3) the display copy of the label record's comment; null until a save writes one.
  assert.equal(study.labelComment, null);
  assert.ok('labelComment' in study);
  assert.deepEqual(study.flags, []);
});

// The picker and a drop go through this, so a film named to the §8.1 convention reads its fields
// however it enters the library (user decision 2026-09-11).
test('studyFromFile seeds a picked or dropped film from its own name, the way a workspace load does', () => {
  const study = studyFromFile({ id: 'SP-1000', fileName: 'sub225_post-op_3-22-2024_femoral heads.jpg', filePath: 'C:/films/sub225_post-op_3-22-2024_femoral heads.jpg' });
  assert.equal(study.id, 'SP-1000');
  assert.equal(study.filePath, 'C:/films/sub225_post-op_3-22-2024_femoral heads.jpg');
  assert.equal(study.workspaceFolder, null);
  assert.equal(study.name, 'sub225_post-op_3-22-2024_femoral heads');
  assert.equal(study.subjectId, 'sub225');
  assert.equal(study.timepoint, 'Post-op');
  assert.equal(study.filmDate, '2024-03-22');
  assert.equal(study.view, null);
  assert.equal(study.note, 'femoral heads');
  assert.equal(study.measurements, null);
  // A drop the OS gave no path for reads the name alone.
  const dropped = studyFromFile({ id: 'SP-1001', fileName: 'S001_preop_flexion.png', filePath: null });
  assert.equal(dropped.filePath, null);
  assert.deepEqual([dropped.subjectId, dropped.timepoint, dropped.filmDate, dropped.view, dropped.note], ['S001', 'Pre-op', null, 'Flexion lateral', null]);
  // A name with nothing to read is all subject, as the §8.1 table's last rows say.
  const plain = studyFromFile({ id: 'SP-1002', fileName: 'IMG_0001.png', filePath: null });
  assert.deepEqual([plain.subjectId, plain.timepoint, plain.filmDate, plain.view, plain.note], ['IMG_0001', null, null, null, null]);
});

// (2026-10-19) A new film's view is Unknown (null) until its name, a workspace load or the drawer says otherwise.
test('newStudy seeds no view', () => {
  assert.equal(newStudy({ id: 'SP-1000', fileName: 'a.png' }).view, null);
  assert.equal(studyFromFile({ id: 'SP-1001', fileName: 'S1_flexion.png' }).view, 'Flexion lateral');
  assert.equal(matchesQuery({ id: 'SP-1000', view: null }, 'sp-1000'), true);
});

test('matchesQuery finds a study by its note', () => {
  const study = { id: 'SP-1000', view: 'Standing lateral', subjectId: 'S001', timepoint: 'Pre-op', filmDate: null, note: 'femoral heads', clinical: {} };
  assert.equal(matchesQuery(study, 'femoral'), true);
  assert.equal(matchesQuery(study, 'hips'), false);
});

// The Parameters grid shows all three, and the search box applies to the grid: a visible column
// you cannot search reads as broken.
test('matchesQuery finds a study by its subject, timepoint or film date', () => {
  const study = { id: 'SP-1000', view: 'Standing lateral', subjectId: 'S001', timepoint: 'Pre-op', filmDate: '2025-03-02', clinical: {} };
  assert.equal(matchesQuery(study, 's001'), true);
  assert.equal(matchesQuery(study, 'pre-op'), true);
  assert.equal(matchesQuery(study, '2025-03'), true);
  assert.equal(matchesQuery(study, 'post-op'), false);
  // Null fields on an older record never throw and never match.
  assert.equal(matchesQuery({ id: 'SP-1001', view: 'Standing lateral', subjectId: null, timepoint: null, filmDate: null }, 'null'), false);
});

test('importCountText reads Merging and Writing counts', () => {
  assert.equal(importCountText({ phase: 'measuring', done: 3, total: 10 }), 'Merging 3 of 10\u2026');
  assert.equal(importCountText({ phase: 'writing', done: 3, total: 10 }), 'Writing 3 of 10\u2026');
  for (const phase of ['measuring', 'writing']) {
    for (const [done, total] of [[0, 0], [0, 1], [1, 1], [562, 562]]) {
      assert.doesNotThrow(() => importCountText({ phase, done, total }));
    }
  }
});

// (2026-12-17, bundle transfer safety, Task 4; plan ruling PR1) The read count, and the screen's decision to paint it.
test('importCountText reads the bundle read count, and the bundle before its total is known', () => {
  assert.equal(importCountText({ phase: 'reading', done: 120, total: 2300 }), 'Reading 120 of 2300…');
  assert.equal(importCountText({ phase: 'reading', done: 0, total: null }), 'Reading the bundle…');
});
test('a read count applies only while an import is reading', () => {
  assert.equal(readProgressApplies({ phase: 'reading', done: 1, total: 6 }, true), true);
  assert.equal(readProgressApplies({ phase: 'reading', done: 1, total: 6 }, false), false, 'the import has ended');
  for (const phase of ['measuring', 'writing']) assert.equal(readProgressApplies({ phase, done: 1, total: 6 }, true), false, phase);
  assert.equal(readProgressApplies(null, true), false, 'no count: the read is over');
});

// (2026-12-15, import-speed design B) The Find screen's gate key, named slot by slot, and the rule that lets a change
// to the import prompt alone redraw only the bar.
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

// (2026-12-17, bundle transfer safety, controller ruling R10) exportBundleTo's closing toast, on the real store, with the
// bridge's exportBundle and the window's close listener stubbed on globalThis.window as test/failure-run.test.js stubs
// the bridge, and `document` only for ifFocusDropped (nothing is mounted, so refreshTable paints nothing). setTimeout
// is mocked, every timer left is fired, and the store, window and document are put back. One real study, SP-9930, an
// id no other test file uses.
const EXPORTED = 'C:\\out\\spine-contour-export-2026-12-17-1432';
async function exportWith(t, result) {
  const saved = getState();
  const hadWindow = Object.hasOwn(globalThis, 'window'), oldWindow = globalThis.window;
  const hadDocument = Object.hasOwn(globalThis, 'document'), oldDocument = globalThis.document;
  const requests = [];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.window = {
    spineContour: { exportBundle: async (request) => { requests.push(request); return result; } },
    addEventListener() {}, removeEventListener() {},
  };
  globalThis.document = { activeElement: null, body: null };
  try {
    setState({
      studies: [newStudy({ id: 'SP-9930', fileName: 'export_9930.png', filePath: null })],
      running: null, batch: null, deletingStudies: false, flagsBusy: null, query: '', paramSelected: [], toast: '',
    });
    await exportBundleTo('C:\\out');
    const seen = { requests: requests.length, toast: getState().toast, sticky: getState().toastSticky };
    t.mock.timers.tick(TOAST_MAX_MS);
    seen.after = getState().toast;
    return seen;
  } finally {
    t.mock.timers.runAll();
    if (hadWindow) globalThis.window = oldWindow; else delete globalThis.window;
    if (hadDocument) globalThis.document = oldDocument; else delete globalThis.document;
    setState(saved);
  }
}

test('an export whose folder could not be renamed asks for a sticky toast, which outlasts the longest plain one', async (t) => {
  const result = { path: `${EXPORTED} (incomplete)`, written: 1, filmsMissing: [], notRead: [], renamed: false,
    finalName: 'spine-contour-export-2026-12-17-1432' };
  const seen = await exportWith(t, result);
  assert.equal(seen.requests, 1, 'the export ran');
  assert.equal(seen.toast, exportMessage(result));
  assert.ok(seen.toast.endsWith('rename it to spine-contour-export-2026-12-17-1432 before you copy it'), seen.toast);
  assert.equal(seen.sticky, true);
  assert.equal(seen.after, exportMessage(result), 'still up after TOAST_MAX_MS');
});

test('a renamed export\'s toast is plain and goes after its time, as before', async (t) => {
  const result = { path: EXPORTED, written: 1, filmsMissing: [], notRead: [], renamed: true,
    finalName: 'spine-contour-export-2026-12-17-1432' };
  const seen = await exportWith(t, result);
  assert.equal(seen.requests, 1, 'the export ran');
  assert.equal(seen.toast, `Exported 1 study to ${EXPORTED}`);
  assert.equal(seen.sticky, false);
  assert.equal(seen.after, '', 'dismissed by TOAST_MAX_MS');
});
