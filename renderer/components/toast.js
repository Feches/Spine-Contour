import { el } from '../dom.js';
import { setState } from '../store.js';

// How long a toast stays: 2.2 s for a short message, then 40 ms per character past forty, capped
// at 8 s (pre-op/post-op spec §11.3, 2026-09-08). The paired export's report and the workspace
// load message run to five clauses; a fixed 2.2 s could not be read. Pure, so it is unit-tested.
export const TOAST_MIN_MS = 2200;
export const TOAST_MAX_MS = 8000;
const TOAST_FREE_CHARS = 40;
const TOAST_MS_PER_CHAR = 40;

export function toastDuration(text) {
  const length = String(text ?? '').length;
  return Math.min(TOAST_MAX_MS, TOAST_MIN_MS + Math.max(0, length - TOAST_FREE_CHARS) * TOAST_MS_PER_CHAR);
}

let dismissTimer = null;

// (2026-12-17, bundle transfer safety, controller ruling R10) `{ sticky: true }` arms no dismiss timer: the toast stays
// until it is clicked (dismissToast) or the next showToast replaces it, as any toast is replaced. The export whose folder
// could not be renamed is the one caller: its toast tells the person to rename the folder, after an export long enough
// that they may have looked away. Every other caller passes the message alone and is unchanged.
//
// Stickiness is the store key `toastSticky`, listed in router.js TOAST_KEYS beside `toast`, not a module flag: render
// stays a function of state alone, and the router remounts the toast host when only stickiness changes (the same
// sentence shown plain, then sticky). A module flag would leave that host showing the old class. `toast` stays the plain
// string every subscriber reads.
export function showToast(message, { sticky = false } = {}) {
  if (dismissTimer) clearTimeout(dismissTimer);
  dismissTimer = null;
  setState({ toast: message, toastSticky: sticky === true });
  if (sticky === true) return;
  dismissTimer = setTimeout(() => {
    setState({ toast: '' });
    dismissTimer = null;
  }, toastDuration(message));
}

// A click on a sticky toast: it goes, and stickiness with it.
export function dismissToast() {
  if (dismissTimer) clearTimeout(dismissTimer);
  dismissTimer = null;
  setState({ toast: '', toastSticky: false });
}

// The toast node's props. Only a visible sticky toast takes the `toast-sticky` class (pointer-events and a pointer
// cursor, styles/components.css) and the click; a plain or hidden toast keeps `pointer-events: none` and no listener
// (el skips an undefined prop).
export function toastProps(state) {
  const visible = Boolean(state.toast);
  const sticky = visible && state.toastSticky === true;
  return {
    class: `toast${visible ? ' toast-visible' : ''}${sticky ? ' toast-sticky' : ''}`,
    onClick: sticky ? dismissToast : undefined,
  };
}

export function render(state) {
  return el('div', toastProps(state), state.toast || '');
}
