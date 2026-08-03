import * as THREE from 'three';
import { rng, range, clamp, damp, pick } from '../core/math.js';

/**
 * Weather layered on top of the day/night sky: rain (falling streaks around
 * the camera + a wet road tint), cloud cover (drifting billboards that dim the
 * sun), fog thickening for mist/storm, and the odd lightning strike with a
 * distant-thunder delay. Runs on its own, much slower clock than the day/night
 * cycle — a storm should feel like an event, not a flicker.
 *
 * Two automatic modes: `seasonal` weights the pick toward a monsoon climate
 * for the visitor's current real-world month (dry, hazy winters; pre-monsoon
 * thunderstorms; a wet June–September); `cycle` ignores the calendar and
 * rotates through everything for a varied demo. A `kind` can also be forced
 * directly for testing or a manual "off" choice.
 */

const KINDS = ['clear', 'cloudy', 'mist', 'rain', 'storm'];

const PARAMS = {
  clear:  { rain: 0.00, cloud: 0.06, fogMul: 1.00, dark: 0.00, thunder: 0 },
  cloudy: { rain: 0.00, cloud: 0.55, fogMul: 1.18, dark: 0.12, thunder: 0 },
  mist:   { rain: 0.00, cloud: 0.35, fogMul: 2.60, dark: 0.05, thunder: 0 },
  rain:   { rain: 0.65, cloud: 0.70, fogMul: 1.55, dark: 0.22, thunder: 0 },
  storm:  { rain: 1.00, cloud: 0.90, fogMul: 1.85, dark: 0.36, thunder: 0.014 },
};

/** A monsoon calendar: dry hazy winter, hot pre-monsoon thunderstorms, a wet
 *  June–September monsoon, then a mild, mostly-clear post-monsoon stretch.
 *  Deliberately unbranded — the city is meant to read as anywhere. */
const SEASON_WEIGHTS = [
  { clear: 0.55, cloudy: 0.15, mist: 0.30, rain: 0.00, storm: 0.00 }, // Jan
  { clear: 0.55, cloudy: 0.15, mist: 0.30, rain: 0.00, storm: 0.00 }, // Feb
  { clear: 0.50, cloudy: 0.20, mist: 0.05, rain: 0.10, storm: 0.15 }, // Mar
  { clear: 0.45, cloudy: 0.20, mist: 0.03, rain: 0.12, storm: 0.20 }, // Apr
  { clear: 0.40, cloudy: 0.20, mist: 0.02, rain: 0.15, storm: 0.23 }, // May
  { clear: 0.12, cloudy: 0.25, mist: 0.03, rain: 0.35, storm: 0.25 }, // Jun
  { clear: 0.08, cloudy: 0.22, mist: 0.02, rain: 0.40, storm: 0.28 }, // Jul
  { clear: 0.10, cloudy: 0.24, mist: 0.02, rain: 0.38, storm: 0.26 }, // Aug
  { clear: 0.18, cloudy: 0.27, mist: 0.03, rain: 0.32, storm: 0.20 }, // Sep
  { clear: 0.55, cloudy: 0.25, mist: 0.10, rain: 0.08, storm: 0.02 }, // Oct
  { clear: 0.62, cloudy: 0.22, mist: 0.14, rain: 0.02, storm: 0.00 }, // Nov
  { clear: 0.58, cloudy: 0.15, mist: 0.27, rain: 0.00, storm: 0.00 }, // Dec
];

/** A flat, varied table for `cycle` mode — every kind gets real airtime. */
const GENERIC_WEIGHTS = { clear: 0.32, cloudy: 0.26, mist: 0.14, rain: 0.18, storm: 0.10 };

function weightedPick(r, weights) {
  const total = KINDS.reduce((s, k) => s + (weights[k] ?? 0), 0);
  let roll = r() * total, acc = 0;
  for (const k of KINDS) { acc += weights[k] ?? 0; if (roll <= acc) return k; }
  return 'clear';
}

export function createWeather(engine, sky, textures, audio, quality) {
  const group = new THREE.Group();
  group.name = 'weather';
  engine.scene.add(group);

  const r = rng(90210);

  const state = {
    mode: 'seasonal',        // 'seasonal' | 'cycle' | 'off'
    kind: 'clear',
    cycleSeconds: 2200,      // slower than the default day/night cycle on purpose
    elapsed: 0,
    // Smoothed 0..1 levels, damped toward the current kind's PARAMS.
    rain: 0, cloud: 0.06, fogMul: 1, dark: 0, thunderChance: 0,
    lightning: 0,
  };

  /* ── rain: instanced streaks in a volume that follows the camera ────────── */
  const RAIN_N = Math.round(520 * (quality.props ?? 1));
  const RAIN_RADIUS = 42;
  const RAIN_HEIGHT = 30;

  const dropGeo = new THREE.BoxGeometry(0.035, 0.92, 0.035);
  const dropMat = new THREE.MeshBasicMaterial({
    color: 0xdcebf7, transparent: true, opacity: 0.45, depthWrite: false, fog: false,
  });
  const rainMesh = new THREE.InstancedMesh(dropGeo, dropMat, RAIN_N);
  rainMesh.frustumCulled = false;
  rainMesh.visible = false;
  group.add(rainMesh);

  const drops = Array.from({ length: RAIN_N }, () => ({
    ox: range(r, -RAIN_RADIUS, RAIN_RADIUS),
    oz: range(r, -RAIN_RADIUS, RAIN_RADIUS),
    y: range(r, 0, RAIN_HEIGHT),
    speed: range(r, 22, 30),
  }));

  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _sc = new THREE.Vector3(1, 1, 1);
  const _dropPos = new THREE.Vector3();
  const WIND_TILT = 0.12;
  _q.setFromEuler(new THREE.Euler(WIND_TILT, 0, 0));

  /* ── clouds: soft billboards drifting at altitude ────────────────────────── */
  const CLOUD_N = 18;
  /**
   * `fog: false` is the important part. With fog on, a 100 m-wide sprite two
   * hundred metres out picks up ~50% of the fog colour, and the fog colour goes
   * near-black at dusk — so each cloud rendered as a large dark disc hanging in
   * front of the skyline instead of a cloud. Their tint is driven off the sky's
   * own day/night factor below, which is what the fog was badly approximating.
   * Pushed further out and higher up too, so they sit beyond the skyline rather
   * than among it.
   */
  const cloudMat = new THREE.SpriteMaterial({
    map: textures.glow, color: 0xdfe6ee, transparent: true, opacity: 0, depthWrite: false, fog: false,
  });
  const CLOUD_DAY = new THREE.Color(0xeef3f9);
  const CLOUD_NIGHT = new THREE.Color(0x6a7788);
  const clouds = [];
  for (let i = 0; i < CLOUD_N; i++) {
    const s = new THREE.Sprite(cloudMat.clone());
    const a = (i / CLOUD_N) * Math.PI * 2 + r() * 0.4;
    const rad = range(r, 190, 340);
    s.position.set(Math.cos(a) * rad, range(r, 155, 240), Math.sin(a) * rad);
    const sc = range(r, 80, 165);
    s.scale.set(sc, sc * 0.55, 1);
    s.userData.drift = range(r, 1.2, 3.4) * (r() > 0.5 ? 1 : -1);
    s.userData.baseY = s.position.y;
    s.userData.bob = r() * Math.PI * 2;
    clouds.push(s);
    group.add(s);
  }

  /* ── lightning flash overlay (DOM, cheap, always on top) ─────────────────── */
  const flashEl = document.createElement('div');
  flashEl.id = 'weather-flash';
  Object.assign(flashEl.style, {
    position: 'fixed', inset: '0', background: '#fff', opacity: '0',
    pointerEvents: 'none', zIndex: '40', mixBlendMode: 'screen',
  });
  document.body.appendChild(flashEl);

  let nextStrike = Infinity;
  let thunderTimer = null;

  function rollKind() {
    if (state.mode === 'off') return 'clear';
    if (state.mode === 'seasonal') {
      const month = new Date().getMonth();
      return weightedPick(r, SEASON_WEIGHTS[month]);
    }
    return weightedPick(r, GENERIC_WEIGHTS);
  }

  function reroll() {
    state.kind = rollKind();
    state.elapsed = 0;
  }
  reroll();

  function strikeLightning() {
    const near = range(r, 0.15, 1);
    // A flash barely registers at noon but lights up the whole sky at night.
    const punch = 0.3 + sky.night * 0.7;
    flashEl.style.transition = 'none';
    flashEl.style.opacity = String((0.05 + near * 0.5) * punch);
    requestAnimationFrame(() => {
      flashEl.style.transition = `opacity ${0.25 + near * 0.4}s ease-out`;
      flashEl.style.opacity = '0';
    });
    if (thunderTimer) clearTimeout(thunderTimer);
    thunderTimer = setTimeout(() => audio.thunder(near), 200 + (1 - near) * 1800);
  }

  const cFogTint = new THREE.Color(0x9aa6b4);
  const _cloudTint = new THREE.Color();

  function update(dt, camPos) {
    state.elapsed += dt;
    // A forced/manual kind (mode 'off') holds until the caller changes it —
    // only the automatic modes roll again once the cycle length is up.
    if (state.mode !== 'off' && state.elapsed > state.cycleSeconds) reroll();

    const target = PARAMS[state.kind] ?? PARAMS.clear;
    state.rain = damp(state.rain, target.rain, 0.12, dt);
    state.cloud = damp(state.cloud, target.cloud, 0.1, dt);
    state.fogMul = damp(state.fogMul, target.fogMul, 0.1, dt);
    state.dark = damp(state.dark, target.dark, 0.1, dt);
    state.thunderChance = target.thunder;

    // rain
    rainMesh.visible = state.rain > 0.01;
    if (rainMesh.visible) {
      const activeN = Math.max(1, Math.round(RAIN_N * clamp(state.rain, 0, 1)));
      for (let i = 0; i < activeN; i++) {
        const d = drops[i];
        d.y -= d.speed * dt;
        if (d.y < 0) {
          d.y = RAIN_HEIGHT;
          d.ox = range(r, -RAIN_RADIUS, RAIN_RADIUS);
          d.oz = range(r, -RAIN_RADIUS, RAIN_RADIUS);
        }
        // Scratch vector, not a fresh one per drop per frame: at 520 drops that
        // was ~31k Vector3 allocations a second while it rained.
        _m.compose(_dropPos.set(camPos.x + d.ox, d.y, camPos.z + d.oz), _q, _sc);
        rainMesh.setMatrixAt(i, _m);
      }
      if (activeN < rainMesh.count) {
        _m.compose(_dropPos.set(0, -999, 0), _q, _sc);
        for (let i = activeN; i < RAIN_N; i++) rainMesh.setMatrixAt(i, _m);
      }
      rainMesh.instanceMatrix.needsUpdate = true;
      dropMat.opacity = 0.34 + state.rain * 0.36;
    }
    audio.setRainLevel(state.rain);

    // clouds
    _cloudTint.copy(CLOUD_DAY).lerp(CLOUD_NIGHT, sky.night);
    for (const s of clouds) {
      s.position.x += s.userData.drift * dt;
      s.userData.bob += dt * 0.05;
      s.position.y = s.userData.baseY + Math.sin(s.userData.bob) * 3;
      const dist = Math.hypot(s.position.x - camPos.x, s.position.z - camPos.z);
      if (dist > 420) {
        const a = r() * Math.PI * 2, rad = range(r, 200, 300);
        s.position.x = camPos.x + Math.cos(a) * rad;
        s.position.z = camPos.z + Math.sin(a) * rad;
      }
      s.material.color.copy(_cloudTint);
      s.material.opacity = damp(s.material.opacity, state.cloud * 0.5, 0.15, dt);
    }

    // Fog / exposure composition on top of whatever the sky just set. The haze
    // tint is a *daylight* overcast grey, so it has to fade out at night —
    // applied flat it painted a bright band across the horizon that was lighter
    // than the night sky above it, which read as a rendering fault rather than
    // as weather.
    engine.scene.fog.density *= state.fogMul;
    const haze = clamp(state.cloud * 0.5 + state.rain * 0.3, 0, 0.7) * (1 - sky.night * 0.88);
    engine.scene.fog.color.lerp(cFogTint, haze);
    engine.renderer.toneMappingExposure *= 1 - state.dark * 0.5;
    engine.sun.intensity *= 1 - state.dark * 0.6;
    engine.hemi.intensity *= 1 - state.dark * 0.25;

    // lightning
    if (state.thunderChance > 0) {
      if (nextStrike === Infinity) nextStrike = range(r, 4, 14);
      nextStrike -= dt;
      if (nextStrike <= 0) {
        strikeLightning();
        nextStrike = range(r, 6, 22);
      }
    } else {
      nextStrike = Infinity;
    }
  }

  return {
    state,
    get kind() { return state.kind; },
    setMode(mode) { state.mode = mode; reroll(); },
    setKind(kind) { if (KINDS.includes(kind)) { state.kind = kind; state.elapsed = 0; } },
    setCycleSeconds(s) { state.cycleSeconds = Math.max(120, s); },
    update,
    dispose() {
      dropGeo.dispose(); dropMat.dispose();
      clouds.forEach((s) => s.material.dispose());
      cloudMat.dispose();
      flashEl.remove();
      if (thunderTimer) clearTimeout(thunderTimer);
    },
  };
}

export const WEATHER_KINDS = KINDS;
