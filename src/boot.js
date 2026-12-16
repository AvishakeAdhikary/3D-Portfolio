/**
 * Entry point. Kept deliberately light: it validates WebGL2, streams the two
 * vendor bundles so the progress bar reflects real bytes, then hands off to
 * main.js. Nothing heavy is imported at module scope.
 */

import { createLoader, prefetch } from './ui/loading.js';
import { initOrientationGate } from './ui/orientation.js';
import { VENDOR_MANIFEST } from '../vendor/manifest.js';

// Byte sizes come from the generated manifest so the progress bar stays exact
// after a dependency update.
const vendorFile = (pkg) => {
  const [file, bytes] = Object.entries(VENDOR_MANIFEST[pkg].files)[0];
  return { url: `./${file}`, bytes };
};
const VENDOR = {
  three: vendorFile('three'),
  rapier: vendorFile('@dimforge/rapier3d-compat'),
};

// Rapier's compat build (0.15+) initialises its inlined wasm through a
// wasm-bindgen call signature that wasm-bindgen itself deprecated, so it warns
// on every load. Drop exactly that message, and only while init runs.
async function initRapier(RAPIER) {
  const warn = console.warn;
  console.warn = (...args) => {
    if (!/deprecated parameters for the initialization function/.test(String(args[0]))) warn.apply(console, args);
  };
  try {
    await RAPIER.init();
  } finally {
    console.warn = warn;
  }
}

function hasWebGL2() {
  try {
    const c = document.createElement('canvas');
    const gl = window.WebGL2RenderingContext && c.getContext('webgl2');
    // Release the probe at once so the renderer is the only live context.
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch { return false; }
}

initOrientationGate();
const loader = createLoader();

(async function boot() {
  if (!hasWebGL2()) {
    loader.fail('WebGL 2 unavailable',
      'This portfolio renders in real time and needs hardware-accelerated WebGL 2. ' +
      'Try a desktop browser, or enable hardware acceleration in your settings.');
    return;
  }

  try {
    const three = loader.stage('Downloading renderer', 0.00, 0.17);
    await prefetch(VENDOR.three.url, VENDOR.three.bytes, three);

    const rap = loader.stage('Downloading physics engine', 0.17, 0.50);
    await prefetch(VENDOR.rapier.url, VENDOR.rapier.bytes, rap);

    loader.set(0.52, 'Starting physics');
    const [{ start }, RAPIER] = await Promise.all([
      import('./main.js'),
      import('rapier').then((m) => m.default ?? m),
    ]);
    await initRapier(RAPIER);
    loader.set(0.58);

    await start({ RAPIER, loader });
  } catch (err) {
    console.error(err);
    loader.fail('Could not start the city', String(err && err.message ? err.message : err));
  }
})();
