import * as THREE from 'three';
import { clamp } from './math.js';
import { createPost } from './post.js';

/**
 * `soft` picks PCFSoftShadowMap over PCFShadowMap. The soft filter takes ~4×
 * the texture taps per shadowed fragment and measured as the single most
 * expensive thing in the frame on integrated graphics, so it is reserved for
 * hardware that can clearly afford it.
 */
export const QUALITY = {
  high:   { dpr: 1.75, shadows: true,  shadowSize: 2048, shadowSpan: 52, soft: false, props: 1.0, peds: 14, cars: 12 },
  medium: { dpr: 1.25, shadows: true,  shadowSize: 1024, shadowSpan: 44, soft: false, props: 0.7, peds: 9,  cars: 8 },
  low:    { dpr: 1.0,  shadows: false, shadowSize: 512,  shadowSpan: 38, soft: false, props: 0.4, peds: 4,  cars: 5 },
};

export function createEngine() {
  const canvas = document.getElementById('viewport');

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    stencil: false,
    alpha: false,
  });
  renderer.setClearColor(0x0a0f16, 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = true;
  renderer.info.autoReset = true;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x21354b, 0.0042);

  const camera = new THREE.PerspectiveCamera(58, 1, 0.25, 1400);
  camera.position.set(0, 6, 40);

  // ── Lighting ────────────────────────────────────────────────────────────
  const hemi = new THREE.HemisphereLight(0xa9c9ff, 0x2a2318, 0.9);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffd7a8, 2.6);
  sun.position.set(60, 90, 40);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0007;
  sun.shadow.normalBias = 0.045;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 420;
  scene.add(sun);
  scene.add(sun.target);

  // Cheap bounce light from the ground so shadowed façades aren't dead flat.
  const bounce = new THREE.DirectionalLight(0x4a6a8f, 0.35);
  bounce.position.set(-50, 20, -35);
  scene.add(bounce);

  let quality = QUALITY.high;
  let qualityName = 'high';

  // Bloom + FXAA. Created after the renderer exists; `render` below routes
  // through it, and it falls back to a plain forward render when disabled so the
  // low tier costs exactly what it did before.
  const post = createPost({ renderer, scene, camera });

  function applyQuality(name) {
    quality = QUALITY[name] || QUALITY.high;
    qualityName = name;
    renderer.shadowMap.enabled = quality.shadows;
    renderer.shadowMap.type = quality.soft ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    sun.castShadow = quality.shadows;
    sun.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    setShadowSpan(quality.shadowSpan);
    post.applyQuality(name);
    resize();
    // Shadow type and map size are compiled into the shaders, so changing them
    // needs a recompile — but only for materials that actually read lights.
    // Basic, sprite and raw-shader materials have no shadow defines at all, and
    // flagging them just threw away their cached programs for nothing. Each
    // quality change was recompiling the entire scene.
    const seen = new Set();
    scene.traverse((o) => {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m || seen.has(m)) continue;
        seen.add(m);
        if (m.isMeshBasicMaterial || m.isSpriteMaterial || m.isShaderMaterial) continue;
        m.needsUpdate = true;
      }
    });
  }

  function setShadowSpan(s) {
    const c = sun.shadow.camera;
    c.left = -s; c.right = s; c.top = s; c.bottom = -s;
    c.updateProjectionMatrix();
  }
  setShadowSpan(quality.shadowSpan);

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const dpr = clamp(window.devicePixelRatio || 1, 1, quality.dpr);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    post.resize();
  }
  window.addEventListener('resize', resize, { passive: true });
  resize();

  /**
   * Keep the shadow frustum tight around the player and snapped to texels so
   * the shadow edges don't crawl while walking.
   */
  const sunDir = new THREE.Vector3(0.55, 0.78, 0.32);
  function focusShadow(x, z) {
    const span = quality.shadowSpan;
    const texel = (span * 2) / quality.shadowSize;
    const sx = Math.round(x / texel) * texel;
    const sz = Math.round(z / texel) * texel;
    sun.target.position.set(sx, 0, sz);
    sun.target.updateMatrixWorld();
    sun.position.set(sx + sunDir.x * 170, sunDir.y * 170, sz + sunDir.z * 170);
    sun.shadow.camera.updateProjectionMatrix();
  }

  return {
    renderer, scene, camera, sun, hemi, bounce, canvas,
    get quality() { return quality; },
    get qualityName() { return qualityName; },
    applyQuality, focusShadow, resize, sunDir, post,
    render: () => post.render(),
    dispose() { post.dispose(); },
  };
}
