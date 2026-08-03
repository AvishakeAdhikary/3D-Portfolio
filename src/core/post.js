import * as THREE from 'three';

/**
 * A small hand-rolled post chain: bright-pass bloom plus FXAA.
 *
 * three's own EffectComposer lives in its addons, and only the core module is
 * vendored here, so this is written out longhand. It is deliberately the cheap
 * half of a post stack — bloom for the neon and the lit windows, FXAA to take
 * the hard edges off a city made entirely of boxes. No SSAO: on a scene this
 * geometrically simple it costs more than it returns, and "runs smooth" matters
 * more than another shading term.
 *
 * Tone mapping stays where it was, on the renderer, so with the chain disabled
 * the image is byte-for-byte what it was before.
 */

const QUAD_VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** Isolate what is brighter than `uThreshold`, with a soft knee. */
const BRIGHT_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D uScene;
uniform float uThreshold, uKnee;
void main() {
  vec3 c = texture2D(uScene, vUv).rgb;
  float l = max(c.r, max(c.g, c.b));
  // Quadratic knee so a light does not pop into bloom the instant it crosses.
  float soft = clamp(l - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  float w = max(soft, l - uThreshold) / max(l, 1e-4);
  gl_FragColor = vec4(c * w, 1.0);
}`;

/** Separable 9-tap gaussian; `uDir` picks the axis. */
const BLUR_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D uScene;
uniform vec2 uDir;
void main() {
  float w[5];
  w[0] = 0.227027; w[1] = 0.194595; w[2] = 0.121622; w[3] = 0.054054; w[4] = 0.016216;
  vec3 sum = texture2D(uScene, vUv).rgb * w[0];
  for (int i = 1; i < 5; i++) {
    vec2 o = uDir * float(i);
    sum += texture2D(uScene, vUv + o).rgb * w[i];
    sum += texture2D(uScene, vUv - o).rgb * w[i];
  }
  gl_FragColor = vec4(sum, 1.0);
}`;

/**
 * Composite the blurred bright-pass back over the scene and run FXAA on the
 * result. Doing both in one pass saves a full-screen read.
 */
const COMPOSITE_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D uScene, uBloom;
uniform vec2 uTexel;
uniform float uStrength, uFxaa;

// FXAA, cut down: luma edge detect plus a single blended tap along the gradient.
vec3 fxaa(sampler2D tex, vec2 uv, vec2 texel) {
  vec3 rgbNW = texture2D(tex, uv + vec2(-1.0, -1.0) * texel).rgb;
  vec3 rgbNE = texture2D(tex, uv + vec2( 1.0, -1.0) * texel).rgb;
  vec3 rgbSW = texture2D(tex, uv + vec2(-1.0,  1.0) * texel).rgb;
  vec3 rgbSE = texture2D(tex, uv + vec2( 1.0,  1.0) * texel).rgb;
  vec3 rgbM  = texture2D(tex, uv).rgb;
  vec3 luma = vec3(0.299, 0.587, 0.114);
  float lNW = dot(rgbNW, luma), lNE = dot(rgbNE, luma);
  float lSW = dot(rgbSW, luma), lSE = dot(rgbSE, luma);
  float lM  = dot(rgbM, luma);
  float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  if (lMax - lMin < 0.06) return rgbM;            // flat area, leave it alone

  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), ((lNW + lSW) - (lNE + lSE)));
  float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + 1e-4);
  dir = clamp(dir * rcp, vec2(-4.0), vec2(4.0)) * texel;

  vec3 a = 0.5 * (texture2D(tex, uv + dir * (1.0 / 3.0 - 0.5)).rgb
                + texture2D(tex, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 b = a * 0.5 + 0.25 * (texture2D(tex, uv + dir * -0.5).rgb
                           + texture2D(tex, uv + dir *  0.5).rgb);
  float lB = dot(b, luma);
  return (lB < lMin || lB > lMax) ? a : b;
}

/**
 * Linear → sRGB. three performs this conversion for you when it renders
 * straight to the canvas, but *not* when it renders into a render target: a
 * target's texture stays linear. Compositing that linear buffer directly to the
 * default framebuffer therefore displayed linear values as if they were already
 * encoded, and the whole city came out roughly a stop and a half too dark. Tone
 * mapping still happens upstream on the renderer, so this is the only piece of
 * the output transform the chain has to do itself.
 */
vec3 toSRGB(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

void main() {
  vec3 base = uFxaa > 0.5 ? fxaa(uScene, vUv, uTexel) : texture2D(uScene, vUv).rgb;
  vec3 bloom = texture2D(uBloom, vUv).rgb;
  gl_FragColor = vec4(toSRGB(base + bloom * uStrength), 1.0);
}`;

function fullScreenQuad(material) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -1, -1, 0, 3, -1, 0, -1, 3, 0,
  ]), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([
    0, 0, 2, 0, 0, 2,
  ]), 2));
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(mesh);
  return { scene, geo, mesh };
}

export function createPost(engine) {
  const { renderer } = engine;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const rtOpts = { type: THREE.HalfFloatType, depthBuffer: true, stencilBuffer: false };
  let scene = new THREE.WebGLRenderTarget(1, 1, rtOpts);
  // Half-resolution bloom chain: bloom is a low-frequency effect, so nobody can
  // tell, and it quarters the cost of the two blur passes.
  let bright = new THREE.WebGLRenderTarget(1, 1, { ...rtOpts, depthBuffer: false });
  let blurA = new THREE.WebGLRenderTarget(1, 1, { ...rtOpts, depthBuffer: false });

  const brightMat = new THREE.ShaderMaterial({
    vertexShader: QUAD_VERT, fragmentShader: BRIGHT_FRAG,
    uniforms: { uScene: { value: null }, uThreshold: { value: 0.72 }, uKnee: { value: 0.28 } },
    depthTest: false, depthWrite: false,
  });
  const blurMat = new THREE.ShaderMaterial({
    vertexShader: QUAD_VERT, fragmentShader: BLUR_FRAG,
    uniforms: { uScene: { value: null }, uDir: { value: new THREE.Vector2() } },
    depthTest: false, depthWrite: false,
  });
  const compMat = new THREE.ShaderMaterial({
    vertexShader: QUAD_VERT, fragmentShader: COMPOSITE_FRAG,
    uniforms: {
      uScene: { value: null }, uBloom: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uStrength: { value: 0.5 }, uFxaa: { value: 1 },
    },
    depthTest: false, depthWrite: false,
  });

  const qBright = fullScreenQuad(brightMat);
  const qBlur = fullScreenQuad(blurMat);
  const qComp = fullScreenQuad(compMat);

  let enabled = true;
  let w = 1, h = 1;

  function resize() {
    const dpr = renderer.getPixelRatio();
    const size = renderer.getSize(new THREE.Vector2());
    w = Math.max(1, Math.floor(size.x * dpr));
    h = Math.max(1, Math.floor(size.y * dpr));
    scene.setSize(w, h);
    bright.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    blurA.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    compMat.uniforms.uTexel.value.set(1 / w, 1 / h);
  }

  /** Quality gate: full chain high, bloom+FXAA medium, off low. */
  function applyQuality(name) {
    enabled = name !== 'low';
    compMat.uniforms.uStrength.value = name === 'high' ? 0.55 : 0.4;
    compMat.uniforms.uFxaa.value = name === 'low' ? 0 : 1;
    brightMat.uniforms.uThreshold.value = name === 'high' ? 0.7 : 0.85;
  }

  function render() {
    if (!enabled) { renderer.render(engine.scene, engine.camera); return; }

    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(scene);
    renderer.render(engine.scene, engine.camera);

    // Bright pass at half res.
    brightMat.uniforms.uScene.value = scene.texture;
    renderer.setRenderTarget(bright);
    renderer.render(qBright.scene, camera);

    // Two separable blur passes, ping-ponging between the half-res targets.
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1);
    blurMat.uniforms.uScene.value = bright.texture;
    blurMat.uniforms.uDir.value.set(1.4 / hw, 0);
    renderer.setRenderTarget(blurA);
    renderer.render(qBlur.scene, camera);

    blurMat.uniforms.uScene.value = blurA.texture;
    blurMat.uniforms.uDir.value.set(0, 1.4 / hh);
    renderer.setRenderTarget(bright);
    renderer.render(qBlur.scene, camera);

    compMat.uniforms.uScene.value = scene.texture;
    compMat.uniforms.uBloom.value = bright.texture;
    renderer.setRenderTarget(prevTarget);
    renderer.render(qComp.scene, camera);
  }

  resize();
  window.addEventListener('resize', resize, { passive: true });

  return {
    render, resize, applyQuality,
    get enabled() { return enabled; },
    dispose() {
      window.removeEventListener('resize', resize);
      scene.dispose(); bright.dispose(); blurA.dispose();
      [brightMat, blurMat, compMat].forEach((m) => m.dispose());
      [qBright, qBlur, qComp].forEach((q) => q.geo.dispose());
    },
  };
}
