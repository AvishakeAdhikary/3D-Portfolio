import * as THREE from 'three';
import { rng, range, mergeGeometries, paintGeometry, dampAngle, clamp } from '../core/math.js';
import { CELL, GRID, HALF, cellCenter } from '../data/districts.js';

/**
 * Streaming pedestrian crowd. A fixed pool of figures is recycled around the
 * player: anyone who drifts past the cull radius is retired and respawned on a
 * pavement just outside view, so the whole 434 m city feels populated for the
 * cost of a handful of actors.
 *
 * Each pedestrian is five meshes (merged torso+head, two legs, two arms) — a
 * full character rig is ~25 draw calls and a crowd cannot afford that.
 */

const RING = 21;              // walking radius inside a block, on the pavement
const SPAWN_MIN = 34;         // never pop in closer than this
const SPAWN_MAX = 76;
const CULL = 104;

const COATS = [
  0x2f3a4a, 0x7a3b3b, 0x2f5647, 0x4a3f60, 0x8a6a2f, 0x33566e,
  0x53324a, 0x2b4a5e, 0x6d5330, 0x394254, 0x7c4a2e, 0x1f4340,
];
const TROUSERS = [0x1f2630, 0x2a2f37, 0x24282f, 0x1b2028, 0x252a31, 0x343b46, 0x4a4038];
const SKINS = [0xb07a52, 0xd7a878, 0x8c5c38, 0xc2926a, 0x6f472c, 0xa4744d, 0xe0bb93];
const HAIRS = [0x1a120c, 0x2f2118, 0x4a3628, 0x151312, 0x5a4a3a, 0x0f0d0b];
const SHOES = [0x14181e, 0x22262c, 0x1b1f25, 0x2e2419];
const BAGS = [0xb5352f, 0x2d6ca6, 0x3f8558, 0xd4a12e, 0x6b4b8f];

/* One-time geometry: five slots, all vertex-coloured so a single material and
   a per-instance palette swap is enough. */
function limbGeometry(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(0, -h / 2, 0);
  return g;
}

export function createCrowd(engine, quality, seed = 5150) {
  const group = new THREE.Group();
  group.name = 'crowd';
  engine.scene.add(group);

  const r = rng(seed);
  const count = quality.peds;

  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.86 });

  const legGeo = limbGeometry(0.15, 0.78, 0.17);
  const armGeo = limbGeometry(0.12, 0.56, 0.13);

  /** Rebuild a pedestrian's merged torso with a fresh palette. */
  function torsoGeometry(p) {
    const parts = [];
    const chunk = (w, h, d, x, y, z, c) => {
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x, y, z);
      parts.push(paintGeometry(g, c));
    };
    const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
    chunk(0.40, 0.50, 0.24, 0, 1.15, 0, hex(p.coat));          // torso
    chunk(0.43, 0.10, 0.26, 0, 1.39, 0, hex(p.coat));          // shoulders
    chunk(0.16, 0.30, 0.05, 0, 1.14, 0.13, hex(p.shirt));      // open collar
    chunk(0.12, 0.09, 0.12, 0, 1.46, 0, hex(p.skin));          // neck
    chunk(0.22, 0.24, 0.21, 0, 1.62, 0, hex(p.skin));          // head
    chunk(0.235, 0.10, 0.225, 0, 1.73, -0.005, hex(p.hair));   // hair cap
    chunk(0.235, 0.05, 0.09, 0, 1.68, -0.075, hex(p.hair));    // nape
    chunk(0.34, 0.11, 0.25, 0, 0.87, 0, hex(p.trouser));       // hips
    if (p.bag) {
      chunk(0.26, 0.30, 0.13, 0, 1.16, -0.19, hex(p.bag));     // backpack
      chunk(0.06, 0.34, 0.05, 0.13, 1.26, -0.06, hex(p.bag));  // straps
      chunk(0.06, 0.34, 0.05, -0.13, 1.26, -0.06, hex(p.bag));
    }
    return mergeGeometries(parts);
  }

  const peds = [];
  for (let i = 0; i < count; i++) {
    const root = new THREE.Group();
    root.visible = false;

    // Only the torso casts: it is the whole readable silhouette, and every
    // extra caster is another draw call in the shadow pass ×10 pedestrians.
    const torso = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    torso.castShadow = true;
    root.add(torso);

    const mk = (geo, x, pivotY) => {
      const g = new THREE.Group();
      g.position.set(x, pivotY, 0);
      const m = new THREE.Mesh(geo.clone(), mat);
      m.castShadow = false;
      g.add(m);
      root.add(g);
      return g;
    };
    const legL = mk(legGeo, 0.11, 0.86);
    const legR = mk(legGeo, -0.11, 0.86);
    const armL = mk(armGeo, 0.26, 1.35);
    const armR = mk(armGeo, -0.26, 1.35);

    group.add(root);
    peds.push({
      root, torso, legL, legR, armL, armR,
      cx: 0, cz: 0, s: 0, speed: 1.4, dir: 1, phase: 0, yaw: 0,
      alive: false, palette: null, scale: 1,
    });
  }

  /* ── spawning ─────────────────────────────────────────────────────────── */

  const pick = (arr) => arr[Math.floor(r() * arr.length) % arr.length];

  function repaint(p) {
    const pal = {
      coat: pick(COATS),
      trouser: pick(TROUSERS),
      skin: pick(SKINS),
      hair: pick(HAIRS),
      shoes: pick(SHOES),
      shirt: r() > 0.55 ? 0xd9d3c6 : pick(COATS),
      bag: r() > 0.68 ? pick(BAGS) : 0,
    };
    p.palette = pal;
    p.torso.geometry.dispose();
    p.torso.geometry = torsoGeometry(pal);

    const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
    const paint = (grp, colour) => {
      const mesh = grp.children[0];
      paintGeometry(mesh.geometry, colour);
      mesh.geometry.attributes.color.needsUpdate = true;
    };
    paint(p.legL, hex(pal.trouser));
    paint(p.legR, hex(pal.trouser));
    paint(p.armL, hex(pal.coat));
    paint(p.armR, hex(pal.coat));
  }

  /** Block cells that are inside the map and hold a pavement ring. */
  function randomBlockNear(px, pz, minD, maxD) {
    for (let attempt = 0; attempt < 24; attempt++) {
      const i = Math.floor(r() * GRID);
      const j = Math.floor(r() * GRID);
      const [cx, cz] = cellCenter(i, j);
      const d = Math.hypot(cx - px, cz - pz);
      if (d > minD - RING && d < maxD + RING) return [cx, cz];
    }
    // Fall back to the block nearest a random bearing at mid-range.
    const a = r() * Math.PI * 2;
    const rad = (minD + maxD) / 2;
    const gx = clamp(Math.round((px + Math.cos(a) * rad) / CELL) * CELL, -HALF + CELL, HALF - CELL);
    const gz = clamp(Math.round((pz + Math.sin(a) * rad) / CELL) * CELL, -HALF + CELL, HALF - CELL);
    return [gx, gz];
  }

  function spawn(p, px, pz) {
    const [cx, cz] = randomBlockNear(px, pz, SPAWN_MIN, SPAWN_MAX);
    p.cx = cx;
    p.cz = cz;
    p.s = r() * RING * 8;
    p.speed = range(r, 1.0, 1.95);
    p.dir = r() > 0.5 ? 1 : -1;
    p.phase = r() * 6.28;
    p.scale = range(r, 0.92, 1.08);
    p.root.scale.setScalar(p.scale);
    repaint(p);
    p.alive = true;
    p.root.visible = true;
  }

  function retire(p) {
    p.alive = false;
    p.root.visible = false;
  }

  /* ── walking ──────────────────────────────────────────────────────────── */

  const _p = new THREE.Vector3();
  const _prev = new THREE.Vector3();

  /** Map a perimeter parameter onto the block's pavement ring. */
  function ringPoint(cx, cz, s, out) {
    const side = RING * 2;
    const q = ((s % (side * 4)) + side * 4) % (side * 4);
    const k = Math.floor(q / side);
    const f = (q % side) / side;
    if (k === 0) out.set(cx - RING + f * side, 0, cz - RING);
    else if (k === 1) out.set(cx + RING, 0, cz - RING + f * side);
    else if (k === 2) out.set(cx + RING - f * side, 0, cz + RING);
    else out.set(cx - RING, 0, cz + RING - f * side);
    return out;
  }

  let respawnBudget = 0;

  function update(dt, playerPos) {
    // Cap churn so a fast drive doesn't rebuild the whole crowd in one frame.
    respawnBudget += dt * 6;

    for (const p of peds) {
      if (!p.alive) {
        if (respawnBudget >= 1) { respawnBudget -= 1; spawn(p, playerPos.x, playerPos.z); }
        continue;
      }

      p.s += p.speed * p.dir * dt;
      ringPoint(p.cx, p.cz, p.s, _p);
      _prev.copy(p.root.position);
      p.root.position.set(_p.x, 0.16 + Math.abs(Math.cos(p.phase)) * 0.03, _p.z);

      const dx = _p.x - _prev.x, dz = _p.z - _prev.z;
      if (dx * dx + dz * dz > 1e-6) p.yaw = dampAngle(p.yaw, Math.atan2(dx, dz), 9, dt);
      p.root.rotation.y = p.yaw;

      p.phase += dt * p.speed * 3.1;
      const sw = Math.sin(p.phase);
      p.legL.rotation.x = sw * 0.74;
      p.legR.rotation.x = -sw * 0.74;
      p.armL.rotation.x = -sw * 0.52;
      p.armR.rotation.x = sw * 0.52;
      p.armL.rotation.z = -0.07;
      p.armR.rotation.z = 0.07;

      if (Math.hypot(_p.x - playerPos.x, _p.z - playerPos.z) > CULL) retire(p);
    }
  }

  /** Fill the streets before the first frame so nothing pops in on arrival. */
  function prime(playerPos) {
    for (const p of peds) spawn(p, playerPos.x, playerPos.z);
    for (let i = 0; i < 40; i++) update(1 / 30, playerPos);
  }

  return {
    group, peds, update, prime,
    get alive() { return peds.filter((p) => p.alive).length; },
    setNight(n) { mat.roughness = 0.86 - n * 0.1; },
    dispose() {
      peds.forEach((p) => {
        p.torso.geometry.dispose();
        [p.legL, p.legR, p.armL, p.armR].forEach((g) => g.children[0].geometry.dispose());
      });
      legGeo.dispose(); armGeo.dispose(); mat.dispose();
    },
  };
}
