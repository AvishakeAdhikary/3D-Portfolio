/**
 * Entry point. Kept deliberately light: it validates WebGL2, streams the two
 * vendor bundles so the progress bar reflects real bytes, then hands off to
 * main.js. Nothing heavy is imported at module scope.
 */

import { createLoader, prefetch } from './ui/loading.js';
import { initOrientationGate } from './ui/orientation.js';

const VENDOR = {
  three: { url: './vendor/three/three.module.min.js', bytes: 687458 },
  rapier: { url: './vendor/rapier/rapier.es.js', bytes: 2059628 },
};

function hasWebGL2() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGL2RenderingContext && c.getContext('webgl2'));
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
    await RAPIER.init();
    loader.set(0.58);

    await start({ RAPIER, loader });
  } catch (err) {
    console.error(err);
    loader.fail('Could not start the city', String(err && err.message ? err.message : err));
  }
})();
