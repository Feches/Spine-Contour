import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toastDuration, TOAST_MIN_MS, TOAST_MAX_MS, showToast, dismissToast, toastProps,
} from '../renderer/components/toast.js';
import { getState, setState } from '../renderer/store.js';
import { TOAST_KEYS } from '../renderer/router.js';

test('toastDuration is 2.2 s up to forty characters, then 40 ms per character, capped at 8 s', () => {
  assert.equal(TOAST_MIN_MS, 2200);
  assert.equal(TOAST_MAX_MS, 8000);
  assert.equal(toastDuration(''), 2200);
  assert.equal(toastDuration(null), 2200);
  assert.equal(toastDuration(undefined), 2200);
  assert.equal(toastDuration('x'.repeat(40)), 2200);
  assert.equal(toastDuration('x'.repeat(41)), 2240);
  assert.equal(toastDuration('x'.repeat(150)), 6600);
  assert.equal(toastDuration('x'.repeat(185)), 8000);
  assert.equal(toastDuration('x'.repeat(400)), 8000);
});

// (2026-12-17, bundle transfer safety, controller ruling R10) A sticky toast: the export whose folder could not be
// renamed says so in a toast that stays until it is clicked or the next toast replaces it. showToast runs on the real
// store with setTimeout mocked (node:test MockTimers). Each test fires whatever timer it left and puts the store back,
// so no timer leaks into the next test.
const RENAMED = 'Exported 6 studies to C:\\out\\spine-contour-export-2026-12-17-1432 (incomplete) · the folder could not be renamed, but it is complete: rename it to spine-contour-export-2026-12-17-1432 before you copy it';
const PLAIN = 'Deleted a.png';

function withToasts(t, body) {
  const saved = getState();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    setState({ toast: '' });
    body();
  } finally {
    t.mock.timers.runAll();
    setState(saved);
  }
}

test('a plain toast is not sticky and is dismissed after toastDuration, as before', (t) => {
  withToasts(t, () => {
    showToast(PLAIN);
    assert.equal(getState().toast, PLAIN);
    assert.equal(getState().toastSticky, false);
    t.mock.timers.tick(toastDuration(PLAIN) - 1);
    assert.equal(getState().toast, PLAIN, 'still up 1 ms before its time');
    t.mock.timers.tick(1);
    assert.equal(getState().toast, '');
  });
});

test('a sticky toast arms no dismiss timer: it is still up long after the longest toast would have gone', (t) => {
  withToasts(t, () => {
    showToast(RENAMED, { sticky: true });
    assert.equal(getState().toast, RENAMED);
    assert.equal(getState().toastSticky, true);
    t.mock.timers.tick(TOAST_MAX_MS * 100);
    assert.equal(getState().toast, RENAMED);
    assert.equal(getState().toastSticky, true);
  });
});

test('a later plain toast replaces a sticky one and arms its own timer', (t) => {
  withToasts(t, () => {
    showToast(RENAMED, { sticky: true });
    showToast(PLAIN);
    assert.equal(getState().toast, PLAIN);
    assert.equal(getState().toastSticky, false);
    t.mock.timers.tick(toastDuration(PLAIN));
    assert.equal(getState().toast, '');
  });
});

test('a sticky toast clears the timer the plain toast before it armed', (t) => {
  withToasts(t, () => {
    showToast(PLAIN);
    showToast(RENAMED, { sticky: true });
    t.mock.timers.tick(TOAST_MAX_MS);
    assert.equal(getState().toast, RENAMED, 'the plain toast\'s timer did not take the sticky one down');
    assert.equal(getState().toastSticky, true);
  });
});

// The router remounts the toast host only when a TOAST_KEYS value changes. A toast whose text stays the same while its
// stickiness changes (the same sentence shown plain, then sticky) must still repaint.
test('TOAST_KEYS holds toast and toastSticky', () => {
  assert.deepEqual([...TOAST_KEYS].sort(), ['toast', 'toastSticky']);
});

// render(state) is el('div', toastProps(state), text); el needs a DOM, so the props are tested instead.
test('toastProps gives the sticky class and the click handler only to a visible sticky toast', () => {
  assert.deepEqual(toastProps({ toast: RENAMED, toastSticky: true }), {
    class: 'toast toast-visible toast-sticky', onClick: dismissToast,
  });
  // Plain, visible: exactly today's class and no handler (el skips an undefined prop).
  assert.deepEqual(toastProps({ toast: PLAIN, toastSticky: false }), { class: 'toast toast-visible', onClick: undefined });
  assert.deepEqual(toastProps({ toast: PLAIN }), { class: 'toast toast-visible', onClick: undefined }, 'no toastSticky key');
  // Hidden: never sticky, so the hidden node never takes a click.
  assert.deepEqual(toastProps({ toast: '', toastSticky: true }), { class: 'toast', onClick: undefined });
  assert.deepEqual(toastProps({ toast: '', toastSticky: false }), { class: 'toast', onClick: undefined });
});

test('a click on a sticky toast dismisses it, and the next toast is plain again', (t) => {
  withToasts(t, () => {
    showToast(RENAMED, { sticky: true });
    toastProps(getState()).onClick();
    assert.equal(getState().toast, '');
    assert.equal(getState().toastSticky, false);
    showToast(PLAIN);
    assert.equal(getState().toastSticky, false);
    t.mock.timers.tick(toastDuration(PLAIN));
    assert.equal(getState().toast, '');
  });
});
