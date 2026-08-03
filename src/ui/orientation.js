/**
 * Landscape-only gate for touch devices. Runs independently of the game and
 * the loader — it is set up from boot.js before either has finished loading,
 * so a portrait phone sees "rotate your device" instead of a sideways loading
 * screen. main.js polls `isOrientationBlocked()` to actually pause the
 * simulation while the overlay is up, rather than just hiding it visually.
 */

const isCoarsePointer = () =>
  window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window;

let blocked = false;
const listeners = new Set();

function check() {
  const portrait = window.innerWidth < window.innerHeight;
  const next = isCoarsePointer() && portrait;
  if (next === blocked) return;
  blocked = next;
  const el = document.getElementById('rotate-device');
  if (el) el.hidden = !blocked;
  listeners.forEach((fn) => fn(blocked));
}

export function initOrientationGate() {
  check();
  window.addEventListener('resize', check);
  window.addEventListener('orientationchange', check);
  screen.orientation?.addEventListener?.('change', check);
}

export const isOrientationBlocked = () => blocked;

/** @returns unsubscribe function */
export function onOrientationChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
