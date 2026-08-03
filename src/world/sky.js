import * as THREE from 'three';
import { clamp, lerp, TAU } from '../core/math.js';

/**
 * Shader sky dome plus the whole time-of-day rig: it drives the sun, the
 * hemisphere fill, fog, exposure and the `night` factor that every emissive
 * material in the city reads from.
 */

const VERT = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = /* glsl */`
precision highp float;
// three already injects the tone-mapping and colour-space *pars* into every
// ShaderMaterial prefix — including them here is a redefinition error.
#include <common>

varying vec3 vDir;
uniform vec3 uZenith, uHorizon, uGround, uSunCol, uMoonCol, uSunDir;
uniform float uNight, uHaze, uSunSize;

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;

  float up = pow(clamp(h, 0.0, 1.0), 0.42);
  vec3 col = mix(uHorizon, uZenith, up);
  col = mix(col, uGround, smoothstep(0.0, -0.28, h));

  // sun disc + layered bloom
  float sd = max(dot(d, uSunDir), 0.0);
  float disc = smoothstep(1.0 - uSunSize, 1.0 - uSunSize * 0.35, sd);
  float halo = pow(sd, 220.0) * 0.70 + pow(sd, 14.0) * 0.26 + pow(sd, 3.0) * 0.05 * uHaze;
  col += uSunCol * (disc * 5.0 + halo * 2.0);

  // moon, directly opposite the sun
  float md = max(dot(d, -uSunDir), 0.0);
  col += uMoonCol * (smoothstep(0.9993, 0.99975, md) * 2.6 + pow(md, 900.0) * 0.8) * uNight;

  // sparse stars from a hashed direction grid
  if (uNight > 0.01 && h > -0.03) {
    vec3 g = floor(d * 210.0);
    float s = hash13(g);
    float star = smoothstep(0.9972, 0.9995, s) * hash13(g + 5.1);
    col += vec3(0.85, 0.9, 1.0) * star * (0.65 + 0.35 * sin(s * 90.0))
         * uNight * smoothstep(-0.03, 0.22, h) * 2.4;
  }

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/* Palettes keyed to solar altitude. */
const P = {
  // Night keeps a deliberately generous moon + sky fill: a photoreal night city
  // is unreadable, and the player still has to find nine light beams in it.
  // The exposure lift does the rest without washing the lit windows out.
  night: { zenith: 0x060b1a, horizon: 0x13233c, ground: 0x0d1219, sun: 0x5e75a8, fog: 0x111f33, fogD: 0.0042, sunI: 0.95, hemiI: 1.65, hemiSky: 0x5b7cb8, hemiGnd: 0x2a3140, exp: 1.5 },
  gold:  { zenith: 0x1f4a80, horizon: 0xff9a52, ground: 0x3a2f2a, sun: 0xffb877, fog: 0xd08355, fogD: 0.0038, sunI: 3.60, hemiI: 1.45, hemiSky: 0xffcb9c, hemiGnd: 0x53412f, exp: 1.06 },
  day:   { zenith: 0x2f6fc4, horizon: 0xa9c9ea, ground: 0x4a5560, sun: 0xfff3dd, fog: 0x9fbdda, fogD: 0.0026, sunI: 3.20, hemiI: 1.60, hemiSky: 0xcfe2ff, hemiGnd: 0x60594a, exp: 1.00 },
};

export function createSky(engine) {
  const uniforms = {
    uZenith:  { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uGround:  { value: new THREE.Color() },
    uSunCol:  { value: new THREE.Color() },
    uMoonCol: { value: new THREE.Color(0xdfe8ff) },
    uSunDir:  { value: new THREE.Vector3(0.5, 0.2, 0.5) },
    uNight:   { value: 0 },
    uHaze:    { value: 1 },
    uSunSize: { value: 0.0026 },
  };

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1, 32, 20),
    new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms,
      side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = -1000;
  dome.scale.setScalar(12);
  engine.scene.add(dome);

  // A second, plain copy of the dome in its own scene, purely to be captured
  // into the environment map. Capturing the live one would mean pulling it out
  // of the main scene and putting it back every time.
  const envScene = new THREE.Scene();
  const envDome = new THREE.Mesh(dome.geometry, dome.material);
  envDome.scale.setScalar(12);
  envScene.add(envDome);

  /**
   * Environment map, regenerated from this very dome whenever the light has
   * moved enough to matter. Without it `envMapIntensity` multiplies nothing, so
   * every glass tower and metal rail was lit by diffuse alone and read as
   * matte plastic. Rebuilt on a threshold rather than per-frame — a PMREM
   * convolution is far too expensive for that, and the sky barely changes
   * between frames.
   */
  const pmrem = new THREE.PMREMGenerator(engine.renderer);
  pmrem.compileEquirectangularShader();
  let envRT = null;
  let envAtNight = -1;

  function refreshEnvironment(force = false) {
    if (!force && Math.abs(state.night - envAtNight) < 0.06) return;
    envAtNight = state.night;
    const prev = envRT;
    // The dome is BackSide with depthWrite off, which is exactly what we want
    // captured: colour only, from the inside.
    envRT = pmrem.fromScene(envScene, 0, 0.1, 100);
    engine.scene.environment = envRT.texture;
    prev?.dispose();
  }

  const sunDir = new THREE.Vector3();
  // Opens on a lit mid-afternoon (≈15:30) rather than deep golden hour: with the
  // sun any lower, every street sits in a building's shadow. The cycle then
  // carries a lingering visitor through sunset and into the neon.
  //
  // mode 'cycle' — in-game clock, one full day per `cycleSeconds`
  //      'local' — locked to the visitor's own wall clock
  //      'fixed' — frozen wherever `t` was left
  const state = {
    t: 0.645, mode: 'cycle', cycleSeconds: 900,
    night: 0, altitude: 0,
  };

  /** The visitor's local time as a 0..1 fraction of the day. */
  function localT() {
    const d = new Date();
    return (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400;
  }

  // Dedicated temporaries — three-way colour blend, no aliasing.
  const kNight = new THREE.Color(), kGold = new THREE.Color(), kDay = new THREE.Color();
  let mixA = 0, mixB = 0;

  const num = (k) => lerp(lerp(P.night[k], P.gold[k], mixA), P.day[k], mixB);
  function col(out, k) {
    kNight.setHex(P.night[k]); kGold.setHex(P.gold[k]); kDay.setHex(P.day[k]);
    return out.copy(kNight).lerp(kGold, mixA).lerp(kDay, mixB);
  }

  const cFog = new THREE.Color();
  let localAccum = 0;

  function apply() {
    const angle = (state.t - 0.25) * TAU;
    const alt = Math.sin(angle);
    const horiz = Math.cos(angle);
    const az = 0.55;
    sunDir.set(horiz * Math.cos(az), alt, horiz * Math.sin(az)).normalize();

    state.altitude = alt;
    mixA = clamp((alt + 0.14) / 0.16, 0, 1);      // night → golden hour
    mixB = clamp((alt - 0.05) / 0.62, 0, 1);      // golden hour → full day
    state.night = clamp((0.08 - alt) / 0.16, 0, 1);

    col(uniforms.uZenith.value, 'zenith');
    col(uniforms.uHorizon.value, 'horizon');
    col(uniforms.uGround.value, 'ground');
    col(uniforms.uSunCol.value, 'sun');
    uniforms.uSunDir.value.copy(sunDir);
    uniforms.uNight.value = state.night;
    uniforms.uHaze.value = lerp(0.4, 1.7, 1 - Math.abs(alt));

    engine.sunDir.copy(sunDir);
    col(engine.sun.color, 'sun');
    // Never let the key light hit zero — a pitch-black city reads as a bug.
    engine.sun.intensity = Math.max(0.2, num('sunI') * clamp(alt * 2.6 + 0.24, 0, 1));

    col(engine.hemi.color, 'hemiSky');
    kNight.setHex(P.night.hemiGnd); kGold.setHex(P.gold.hemiGnd); kDay.setHex(P.day.hemiGnd);
    engine.hemi.groundColor.copy(kNight).lerp(kGold, mixA).lerp(kDay, mixB);
    engine.hemi.intensity = num('hemiI');

    engine.bounce.intensity = lerp(0.14, 0.4, mixA);
    engine.bounce.color.setHex(state.night > 0.5 ? 0x2c3f68 : 0x4a6a8f);

    col(cFog, 'fog');
    engine.scene.fog.color.copy(cFog);
    engine.scene.fog.density = num('fogD');
    engine.renderer.setClearColor(cFog, 1);
    engine.renderer.toneMappingExposure = num('exp');
  }

  apply();

  return {
    dome, state, sunDir,
    get night() { return state.night; },
    get time() { return state.t; },
    get mode() { return state.mode; },

    setTime(t) { state.t = ((t % 1) + 1) % 1; apply(); },

    /** @param {'cycle'|'local'|'fixed'} mode */
    setMode(mode) {
      state.mode = mode;
      if (mode === 'local') { state.t = localT(); apply(); }
    },

    /** Seconds of real time per in-game day, for `cycle` mode. */
    setCycleSeconds(s) { state.cycleSeconds = Math.max(60, s); },

    /** "17:42" for the HUD clock and the phone. */
    clockString() {
      const mins = Math.floor(state.t * 1440) % 1440;
      return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
    },

    update(dt, cameraPos) {
      if (state.mode === 'cycle') {
        state.t = (state.t + dt / state.cycleSeconds) % 1;
      } else if (state.mode === 'local') {
        // The wall clock only needs re-reading about once a second.
        localAccum += dt;
        if (localAccum > 1) { localAccum = 0; state.t = localT(); }
      }
      // Always reapply, even in 'fixed' mode: this repaints fog/exposure/light
      // intensities back to their time-of-day baseline every frame, which is
      // what lets weather.js safely layer a multiplier on top of them each
      // frame without the two systems' effects compounding over time.
      apply();
      dome.position.copy(cameraPos);
      refreshEnvironment();
    },

    refreshEnvironment,
    dispose() {
      dome.removeFromParent();
      dome.geometry.dispose();
      dome.material.dispose();
      envRT?.dispose();
      pmrem.dispose();
      engine.scene.environment = null;
    },
  };
}
