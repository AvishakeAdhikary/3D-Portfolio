import * as THREE from 'three';
import { clamp, damp, lerp } from '../core/math.js';

/**
 * A low-poly humanoid assembled from boxes and animated procedurally — no
 * skeletal data, no GLTF, no animation clips. Walk, run, air and seated poses
 * are driven by sine curves off the character's own speed, and standing still
 * cycles through three hand-authored idles.
 */

const PALETTES = [
  { jacket: 0x36485e, shirt: 0xff4b3e, legs: 0x44566b, skin: 0xb87c53, hair: 0x1d1712, shoes: 0x20262e, belt: 0x2a1d14, trim: 0x22303f },
  { jacket: 0x4a3636, shirt: 0xd9d3c6, legs: 0x424a56, skin: 0xc08a5e, hair: 0x1c1512, shoes: 0x2a2f36, belt: 0x30231a, trim: 0x33262a },
  { jacket: 0x2d4a42, shirt: 0xe0714f, legs: 0x2e3640, skin: 0x8d5c3a, hair: 0x2a1c14, shoes: 0x22272e, belt: 0x241a12, trim: 0x1f332e },
];

/** Idle variations, cycled while standing still. */
const IDLES = ['breathe', 'lookAround', 'checkWatch'];

function box(w, h, d, material, x = 0, y = 0, z = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  const m = new THREE.Mesh(g, material);
  m.castShadow = true;
  m.receiveShadow = false;
  return m;
}

export function createCharacter(paletteIndex = 0, scale = 1) {
  const p = PALETTES[paletteIndex % PALETTES.length];
  const M = {};
  for (const k in p) {
    M[k] = new THREE.MeshStandardMaterial({
      color: p[k],
      roughness: k === 'shoes' ? 0.5 : k === 'shirt' ? 0.62 : 0.82,
      metalness: k === 'shoes' ? 0.24 : k === 'trim' ? 0.3 : 0.04,
    });
  }

  const root = new THREE.Group();
  root.scale.setScalar(scale);

  const hips = new THREE.Group();
  hips.position.y = 0.90;
  root.add(hips);

  hips.add(box(0.34, 0.22, 0.24, M.legs, 0, -0.02, 0));
  hips.add(box(0.35, 0.06, 0.25, M.belt, 0, 0.08, 0));           // belt
  hips.add(box(0.07, 0.05, 0.03, M.trim, 0, 0.08, 0.135));       // buckle

  const torso = new THREE.Group();
  hips.add(torso);
  torso.add(box(0.42, 0.50, 0.26, M.jacket, 0, 0.29, 0));
  torso.add(box(0.16, 0.34, 0.12, M.shirt, 0, 0.30, 0.11));      // open jacket / tee
  torso.add(box(0.44, 0.10, 0.28, M.jacket, 0, 0.52, 0));        // shoulders
  // lapels + zip line
  torso.add(box(0.07, 0.30, 0.05, M.trim, 0.085, 0.34, 0.135));
  torso.add(box(0.07, 0.30, 0.05, M.trim, -0.085, 0.34, 0.135));
  torso.add(box(0.02, 0.32, 0.02, M.trim, 0, 0.30, 0.175));
  // chest pockets + collar
  torso.add(box(0.10, 0.08, 0.02, M.trim, 0.14, 0.20, 0.135));
  torso.add(box(0.10, 0.08, 0.02, M.trim, -0.14, 0.20, 0.135));
  torso.add(box(0.30, 0.07, 0.10, M.trim, 0, 0.55, 0.10));
  // back yoke, so the character reads from behind too
  torso.add(box(0.40, 0.16, 0.03, M.trim, 0, 0.44, -0.14));

  const head = new THREE.Group();
  head.position.y = 0.58;
  torso.add(head);
  head.add(box(0.13, 0.10, 0.13, M.skin, 0, 0.04, 0));           // neck
  head.add(box(0.23, 0.25, 0.22, M.skin, 0, 0.21, 0));
  head.add(box(0.245, 0.11, 0.235, M.hair, 0, 0.30, -0.005));    // hair cap
  head.add(box(0.245, 0.06, 0.10, M.hair, 0, 0.245, -0.075));    // back of hair
  head.add(box(0.10, 0.04, 0.03, M.hair, 0.055, 0.275, 0.113));  // fringe
  head.add(box(0.10, 0.04, 0.03, M.hair, -0.055, 0.275, 0.113));
  head.add(box(0.045, 0.035, 0.03, M.trim, 0.055, 0.215, 0.112));// brows/eyes
  head.add(box(0.045, 0.035, 0.03, M.trim, -0.055, 0.215, 0.112));
  head.add(box(0.05, 0.05, 0.04, M.skin, 0, 0.175, 0.115));      // nose
  head.add(box(0.03, 0.09, 0.04, M.skin, 0.118, 0.21, 0));       // ears
  head.add(box(0.03, 0.09, 0.04, M.skin, -0.118, 0.21, 0));

  function makeArm(side) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.27, 0.48, 0);
    torso.add(shoulder);
    shoulder.add(box(0.13, 0.30, 0.14, M.jacket, 0, -0.15, 0));
    shoulder.add(box(0.135, 0.05, 0.145, M.trim, 0, -0.02, 0));  // shoulder seam
    const elbow = new THREE.Group();
    elbow.position.y = -0.30;
    shoulder.add(elbow);
    elbow.add(box(0.115, 0.26, 0.12, M.jacket, 0, -0.13, 0));
    elbow.add(box(0.12, 0.04, 0.125, M.trim, 0, -0.265, 0));     // cuff
    const hand = new THREE.Group();
    hand.position.y = -0.29;
    elbow.add(hand);
    hand.add(box(0.105, 0.11, 0.11, M.skin, 0, -0.055, 0));      // palm
    hand.add(box(0.10, 0.05, 0.05, M.skin, 0, -0.13, 0.02));     // fingers
    hand.add(box(0.035, 0.06, 0.05, M.skin, side * 0.06, -0.07, 0.03)); // thumb
    return { shoulder, elbow, hand };
  }

  function makeLeg(side) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.115, -0.10, 0);
    hips.add(hip);
    hip.add(box(0.17, 0.42, 0.19, M.legs, 0, -0.21, 0));
    hip.add(box(0.175, 0.05, 0.195, M.trim, 0, -0.40, 0));       // knee seam
    const knee = new THREE.Group();
    knee.position.y = -0.42;
    hip.add(knee);
    knee.add(box(0.15, 0.38, 0.16, M.legs, 0, -0.19, 0));
    knee.add(box(0.16, 0.06, 0.17, M.legs, 0, -0.37, 0));        // turn-up
    const foot = new THREE.Group();
    foot.position.y = -0.40;
    knee.add(foot);
    foot.add(box(0.17, 0.09, 0.24, M.shoes, 0, -0.045, 0.035));  // shoe
    foot.add(box(0.155, 0.045, 0.10, M.shoes, 0, -0.10, 0.10));  // toe
    foot.add(box(0.175, 0.03, 0.25, M.trim, 0, -0.095, 0.035));  // sole
    return { hip, knee, foot };
  }

  const armL = makeArm(1), armR = makeArm(-1);
  const legL = makeLeg(1), legR = makeLeg(-1);

  /* ── animation ────────────────────────────────────────────────────────── */

  const st = {
    phase: 0,
    speed: 0,
    lean: 0,
    bob: 0,
    seated: 0,
    airborne: 0,
    idle: 0,              // which IDLES entry
    idleT: 0,             // seconds inside the current idle
    idleHold: 4,          // how long to stay in it
    idleBlend: 0,         // 0..1, how "standing still" we are
  };

  const HALF_PI = Math.PI / 2;
  const _idle = { headYaw: 0, headPitch: 0, torsoYaw: 0, torsoRoll: 0, armLx: 0, armRx: 0, armRz: 0, elbowR: 0, lift: 0 };

  function stepIdle(dt) {
    st.idleT += dt;
    if (st.idleT > st.idleHold) {
      st.idleT = 0;
      // Breathe is the resting state; wander into a flourish now and then.
      st.idle = st.idle === 0 ? 1 + Math.floor(Math.random() * (IDLES.length - 1)) : 0;
      st.idleHold = st.idle === 0 ? 4 + Math.random() * 5 : 2.6 + Math.random() * 1.4;
    }

    const t = st.idleT;
    const name = IDLES[st.idle];
    // Ease each flourish in and out so nothing snaps.
    const env = st.idle === 0 ? 1 : Math.sin(clamp(t / st.idleHold, 0, 1) * Math.PI);

    let headYaw = 0, headPitch = 0, torsoYaw = 0, torsoRoll = 0;
    let armLx = 0, armRx = 0, armRz = 0, elbowR = 0, lift = 0;

    if (name === 'breathe') {
      const b = Math.sin(t * 1.5);
      lift = b * 0.008;
      torsoRoll = Math.sin(t * 0.42) * 0.03;
      headYaw = Math.sin(t * 0.31) * 0.12;
      armLx = b * 0.03;
      armRx = b * 0.03;
    } else if (name === 'lookAround') {
      // glance left, hold, glance right
      headYaw = (Math.sin(t * 1.5) * 0.8 + Math.sin(t * 0.7) * 0.3) * env;
      headPitch = Math.sin(t * 1.1) * 0.12 * env;
      torsoYaw = headYaw * 0.28;
      torsoRoll = Math.sin(t * 1.5) * 0.05 * env;
    } else {
      // checkWatch: bring the left wrist up, look down at it
      const raise = env;
      armLx = -1.45 * raise;
      armRx = 0.1 * raise;
      armRz = 0;
      elbowR = 0;
      headPitch = 0.42 * raise;
      headYaw = -0.16 * raise;
      torsoYaw = -0.1 * raise;
      lift = -0.01 * raise;
    }

    const k = 1 - Math.exp(-9 * dt);
    _idle.headYaw += (headYaw - _idle.headYaw) * k;
    _idle.headPitch += (headPitch - _idle.headPitch) * k;
    _idle.torsoYaw += (torsoYaw - _idle.torsoYaw) * k;
    _idle.torsoRoll += (torsoRoll - _idle.torsoRoll) * k;
    _idle.armLx += (armLx - _idle.armLx) * k;
    _idle.armRx += (armRx - _idle.armRx) * k;
    _idle.armRz += (armRz - _idle.armRz) * k;
    _idle.elbowR += (elbowR - _idle.elbowR) * k;
    _idle.lift += (lift - _idle.lift) * k;
  }

  /**
   * @returns {boolean} true on the frame a foot plants (drives footstep audio)
   */
  function update(dt, o = {}) {
    const speed = o.speed ?? 0;
    const grounded = o.grounded !== false;
    const seatedTarget = o.seated ? 1 : 0;
    const wantAir = grounded ? 0 : 1;

    st.speed = damp(st.speed, speed, 12, dt);
    st.seated = damp(st.seated, seatedTarget, 11, dt);
    st.airborne = damp(st.airborne, wantAir, 9, dt);

    const run = clamp((st.speed - 2.6) / 3.6, 0, 1);
    const gait = clamp(st.speed / 6.4, 0, 1);
    const stride = lerp(2.9, 2.2, run);
    let stepped = false;

    if (grounded && st.speed > 0.15) {
      const prev = st.phase;
      st.phase += dt * st.speed * stride;
      if (Math.floor(prev / Math.PI) !== Math.floor(st.phase / Math.PI)) stepped = true;
    } else {
      st.phase = damp(st.phase % (Math.PI * 2), 0, 6, dt);
    }

    // Idles only take over once genuinely still, on foot and on the ground.
    const stillness = (1 - clamp(st.speed / 0.5, 0, 1)) * (1 - st.seated) * (1 - st.airborne);
    st.idleBlend = damp(st.idleBlend, stillness, 6, dt);
    if (st.idleBlend > 0.01) stepIdle(dt);
    else { st.idleT = 0; st.idle = 0; }
    const ib = st.idleBlend;

    const s = Math.sin(st.phase), c = Math.cos(st.phase);
    const amp = lerp(0.32, 0.92, gait);
    const armAmp = lerp(0.24, 1.05, gait);

    // legs
    legL.hip.rotation.x = s * amp - st.seated * (HALF_PI - 0.12) + st.airborne * 0.35;
    legR.hip.rotation.x = -s * amp - st.seated * (HALF_PI - 0.12) + st.airborne * 0.05;
    // A knee only folds one way — backward, relative to the thigh — never the
    // reverse. Hip rotation.x is positive-toward-that-same "backward" sense
    // (see makeLeg), so a natural bend has to share its sign; this used to come
    // out negative and hyperextend the shin forward through every stride.
    legL.knee.rotation.x = Math.max(0, -Math.sin(st.phase - 0.7)) * amp * 1.5 + st.seated * 1.42 + st.airborne * 0.7;
    legR.knee.rotation.x = Math.max(0, -Math.sin(st.phase + Math.PI - 0.7)) * amp * 1.5 + st.seated * 1.42 + st.airborne * 0.2;
    legL.hip.rotation.z = -st.seated * 0.16;
    legR.hip.rotation.z = st.seated * 0.16;
    // roll the foot through the step so it does not stay flat
    legL.foot.rotation.x = clamp(-legL.hip.rotation.x * 0.45 + legL.knee.rotation.x * 0.3, -0.5, 0.5) * (1 - st.seated);
    legR.foot.rotation.x = clamp(-legR.hip.rotation.x * 0.45 + legR.knee.rotation.x * 0.3, -0.5, 0.5) * (1 - st.seated);

    // arms — counter-swing, tucked while running, on the wheel while seated
    const drive = st.seated;
    armL.shoulder.rotation.x = lerp(-s * armAmp, -1.05, drive) + _idle.armLx * ib;
    armR.shoulder.rotation.x = lerp(s * armAmp, -1.05, drive) + _idle.armRx * ib;
    armL.shoulder.rotation.z = lerp(-0.06 - run * 0.16, -0.34, drive) + st.airborne * -0.5;
    armR.shoulder.rotation.z = lerp(0.06 + run * 0.16, 0.34, drive) + st.airborne * 0.5 + _idle.armRz * ib;
    armL.elbow.rotation.x = lerp(-0.14 - run * 1.0 - Math.max(0, s) * 0.35, -1.15, drive)
      - Math.abs(_idle.armLx) * 0.9 * ib;
    armR.elbow.rotation.x = lerp(-0.14 - run * 1.0 - Math.max(0, -s) * 0.35, -1.15, drive) + _idle.elbowR * ib;
    // wrists settle rather than staying rigid
    armL.hand.rotation.x = -armL.elbow.rotation.x * 0.22;
    armR.hand.rotation.x = -armR.elbow.rotation.x * 0.22;

    // torso + head
    const targetLean = clamp(st.speed * 0.035, 0, 0.24) + (o.leanTurn ?? 0);
    st.lean = damp(st.lean, targetLean, 8, dt);
    // Seated recline is load-bearing, not styling: vehicle.js sizes the cabin
    // off 0.935·cos(recline), so this and SEATED_FEET there move together.
    torso.rotation.x = st.lean - st.seated * 0.38;
    torso.rotation.y = -s * 0.13 * gait * (1 - drive) + _idle.torsoYaw * ib;
    torso.rotation.z = (o.leanSide ?? 0) * 0.4 + _idle.torsoRoll * ib;

    head.rotation.x = -st.lean * 0.75 + (o.lookPitch ?? 0) * 0.35 + _idle.headPitch * ib;
    head.rotation.y = damp(head.rotation.y, (o.lookYaw ?? 0) * 0.35 + _idle.headYaw * ib, 8, dt);

    // vertical bob + breathing
    st.bob = Math.abs(Math.sin(st.phase)) * lerp(0.012, 0.07, gait);
    hips.position.y = 0.90 + st.bob - st.seated * 0.36 - st.airborne * 0.04 + _idle.lift * ib;
    hips.rotation.z = c * 0.05 * gait * (1 - drive);

    return stepped;
  }

  function dispose() {
    root.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
    Object.values(M).forEach((m) => m.dispose());
  }

  let paletteIdx = paletteIndex % PALETTES.length;

  /** Re-tint every part to a different palette without rebuilding any geometry. */
  function setPalette(index) {
    paletteIdx = ((index % PALETTES.length) + PALETTES.length) % PALETTES.length;
    const p = PALETTES[paletteIdx];
    for (const k in p) M[k].color.setHex(p[k]);
  }

  return {
    root, hips, torso, head, armL, armR, legL, legR,
    materials: M, state: st,
    get idleName() { return IDLES[st.idle]; },
    get paletteIndex() { return paletteIdx; },
    update, dispose, setPalette,
  };
}

export const PALETTE_COUNT = PALETTES.length;
export const IDLE_NAMES = IDLES;
