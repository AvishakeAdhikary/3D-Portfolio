import * as THREE from 'three';
import { rng, mergeGeometries, paintGeometry } from '../core/math.js';
import { WORLD_EDGE } from '../data/districts.js';
import { BRIDGE_X, BRIDGE_HALF_W, BRIDGE_DECK_TOP } from './islands.js';

/**
 * An elevated coastal railway circling the city just outside the sea wall — an
 * engine and three carriages on a fixed viaduct, real kinematic bodies like the
 * street traffic, so a car or a photo-mode flythrough can genuinely bump into
 * one rather than clip through it.
 *
 * The loop is a rounded *rectangle*, because the world is a square. It used to
 * be a circle of radius WORLD_EDGE + 15 = 250, which clears the map's edge
 * mid-side but cuts deep inside at the diagonals: at 45° a circle of radius 250
 * passes through (176.8, 176.8), and the corner block is centred (186, 186)
 * with a half-width of 23 — so the track, its pillars and the train itself ran
 * straight through the corner buildings. Everything here is derived from
 * `pathAt`, including each car's heading, so the geometry and the motion cannot
 * disagree about where the track is.
 */

const TRACK_OUT = WORLD_EDGE + 12;     // 247 — clear of the sea wall and rock skirt
const CORNER_R = 30;                   // corner arc radius
const DECK_W = 4.4;

/**
 * The loop's north side crosses the island bridge at x ≈ 0, so the viaduct has
 * to fly over it with room for a car on the bridge deck below. Derived from the
 * bridge's own deck height rather than picked by eye: underside = TRACK_Y − 0.8,
 * and 7.0 leaves 3.6 m of headroom over a 2.6 m deck. At the old 5.2 the
 * clearance worked out at a single centimetre.
 */
const TRACK_Y = Math.max(7.0, BRIDGE_DECK_TOP + 3.6 + 0.8);
const CAR_LEN = 9;
const GAP = 1.2;
const CARS = 4;                        // engine + 3 carriages
const SPEED = 7.0;                     // m/s ≈ 25 km/h

const STRAIGHT = 2 * (TRACK_OUT - CORNER_R);
const ARC = (Math.PI / 2) * CORNER_R;
export const TRACK_LENGTH = 4 * (STRAIGHT + ARC);

const E = TRACK_OUT, F = TRACK_OUT - CORNER_R;

/**
 * Arc-length parameterisation of the loop, counter-clockwise from the middle of
 * the +X side. Returns the point plus the unit tangent, which is the single
 * source of truth for every car's yaw.
 */
export function pathAt(s, out = { x: 0, z: 0, tx: 0, tz: 0 }) {
  let t = ((s % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH;

  // Four straight/arc pairs. Each corner turns a quarter left; `base` is the
  // arc's start angle measured from its own centre.
  for (let q = 0; q < 4; q++) {
    if (t < STRAIGHT) {
      const u = t - STRAIGHT / 2;                 // −F … +F along the side
      const a = (q * Math.PI) / 2;                // side rotation
      const c = Math.cos(a), sn = Math.sin(a);
      // Side 0 is x = E heading +z; later sides are that, rotated by a.
      out.x = E * c - u * sn;
      out.z = E * sn + u * c;
      out.tx = -sn;
      out.tz = c;
      return out;
    }
    t -= STRAIGHT;

    if (t < ARC) {
      const a = (q * Math.PI) / 2 + t / CORNER_R;
      const cx = F * Math.cos((q * Math.PI) / 2) - F * Math.sin((q * Math.PI) / 2);
      const cz = F * Math.sin((q * Math.PI) / 2) + F * Math.cos((q * Math.PI) / 2);
      out.x = cx + CORNER_R * Math.cos(a);
      out.z = cz + CORNER_R * Math.sin(a);
      out.tx = -Math.sin(a);
      out.tz = Math.cos(a);
      return out;
    }
    t -= ARC;
  }
  return pathAt(0, out);
}

/** A point `lateral` metres to the right of the track centreline. */
function offsetPoint(s, lateral, out) {
  pathAt(s, out);
  const x = out.x + out.tz * lateral;
  const z = out.z - out.tx * lateral;
  out.x = x; out.z = z;
  return out;
}

const _a = { x: 0, z: 0, tx: 0, tz: 0 };
const _b = { x: 0, z: 0, tx: 0, tz: 0 };

/**
 * A box spanning the track between arc-lengths s0 and s1, at a lateral offset.
 * `physics` is optional — pass it for the load-bearing pieces so the viaduct is
 * genuinely solid instead of scenery you can fly straight through.
 */
function segment(parts, s0, s1, w, h, y, lateral, color, physics) {
  offsetPoint(s0, lateral, _a);
  const ax = _a.x, az = _a.z;
  offsetPoint(s1, lateral, _b);
  const dx = _b.x - ax, dz = _b.z - az;
  const len = Math.hypot(dx, dz);
  if (len < 1e-4) return;
  const yaw = Math.atan2(dx, dz);
  const mx = (ax + _b.x) / 2, mz = (az + _b.z) / 2;
  const g = new THREE.BoxGeometry(w, h, len + 0.08);   // overlap so joints close
  g.rotateY(yaw);
  g.translate(mx, y, mz);
  parts.push(paintGeometry(g, color));
  if (physics) physics.staticBox(mx, y, mz, w / 2, h / 2, len / 2, { kind: 'viaduct' }, yaw);
}

function buildCar(seed, isEngine) {
  const r = rng(seed);
  const parts = [];
  const box = (w, h, d, x, y, z, c) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    parts.push(paintGeometry(g, c));
  };
  box(3.0, 2.4, CAR_LEN, 0, 1.2, 0, isEngine ? '#8a2f2f' : '#2f5a8a');
  box(3.1, 0.3, CAR_LEN + 0.3, 0, 2.42, 0, '#2a2f36');
  if (isEngine) {
    box(2.6, 1.2, 1.6, 0, 2.9, CAR_LEN / 2 - 0.5, '#c8ccd2');
    box(0.6, 0.6, 0.6, 1.0, 3.6, CAR_LEN / 2 - 0.5, '#fff2c0');
    box(0.6, 0.6, 0.6, -1.0, 3.6, CAR_LEN / 2 - 0.5, '#fff2c0');
  } else {
    const winCount = 5;
    for (let i = 0; i < winCount; i++) {
      const wz = -CAR_LEN / 2 + 1.2 + i * ((CAR_LEN - 2.4) / (winCount - 1));
      box(3.02, 0.9, 1.0, 0, 1.5, wz, r() > 0.5 ? '#9fd2e8' : '#7fb8d8');
    }
  }
  // Underframe bottom lands on the railhead, so a car rides the rails instead
  // of hovering a decimetre above them.
  box(3.1, 0.2, CAR_LEN, 0, -0.05, 0, '#3a3f46');
  for (const s of [1, -1]) box(0.5, 0.5, 2.0, s * 1.1, -0.3, s * (CAR_LEN / 4), '#22262c');   // bogies
  return mergeGeometries(parts);
}

export function createTrain(engine, physics, quality) {
  const group = new THREE.Group();
  group.name = 'train';
  engine.scene.add(group);

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.3 });
  const railMat = new THREE.MeshStandardMaterial({ color: 0x3a3f46, roughness: 0.6, metalness: 0.4 });

  /* ── viaduct: deck, rails, pillars ──────────────────────────────────────── */
  const DECK_TOP = TRACK_Y - 0.30;
  const deckParts = [];
  const railParts = [];

  // Straights get one long box per side; arcs are chorded finely enough that the
  // faceting reads as a curve.
  const ARC_STEPS = 9;
  for (let q = 0; q < 4; q++) {
    const s0 = q * (STRAIGHT + ARC);
    // The deck carries a collider; the rails on top of it do not need their own.
    segment(deckParts, s0, s0 + STRAIGHT, DECK_W, 0.5, DECK_TOP - 0.25, 0, '#8a8f96', physics);
    for (const lat of [-0.75, 0.75]) {
      segment(railParts, s0, s0 + STRAIGHT, 0.16, 0.16, DECK_TOP + 0.08, lat, '#3a3f46');
    }
    for (let k = 0; k < ARC_STEPS; k++) {
      const a0 = s0 + STRAIGHT + (k / ARC_STEPS) * ARC;
      const a1 = s0 + STRAIGHT + ((k + 1) / ARC_STEPS) * ARC;
      segment(deckParts, a0, a1, DECK_W, 0.5, DECK_TOP - 0.25, 0, '#8a8f96', physics);
      for (const lat of [-0.75, 0.75]) {
        segment(railParts, a0, a1, 0.16, 0.16, DECK_TOP + 0.08, lat, '#3a3f46');
      }
    }
  }

  // Pillars down to the waterline — the loop runs over open water out here.
  const PILLAR_STEP = Math.max(22, 34 / (quality.props ?? 1));
  const WATER_Y = -1.8;
  const pillarTop = DECK_TOP - 0.5;
  const _p0 = { x: 0, z: 0, tx: 0, tz: 0 };
  for (let s = 0; s < TRACK_LENGTH; s += PILLAR_STEP) {
    pathAt(s, _p0);
    // Never plant a pier in the bridge's carriageway.
    if (_p0.z > 200 && Math.abs(_p0.x - BRIDGE_X) < BRIDGE_HALF_W + 3.5) continue;
    const h = pillarTop - WATER_Y;
    const yaw = Math.atan2(_p0.tx, _p0.tz);
    const stem = new THREE.BoxGeometry(1.3, h, 1.3);
    stem.rotateY(yaw);
    stem.translate(_p0.x, WATER_Y + h / 2, _p0.z);
    deckParts.push(paintGeometry(stem, '#5c646e'));
    physics.staticBox(_p0.x, WATER_Y + h / 2, _p0.z, 0.65, h / 2, 0.65, { kind: 'viaduct' }, yaw);
    const cap = new THREE.BoxGeometry(DECK_W + 0.5, 0.5, 2.4);
    cap.rotateY(yaw);
    cap.translate(_p0.x, pillarTop - 0.25, _p0.z);
    deckParts.push(paintGeometry(cap, '#4a5158'));
  }

  const deckGeo = mergeGeometries(deckParts);
  const deckMesh = new THREE.Mesh(deckGeo, mat);
  deckMesh.castShadow = true;
  deckMesh.receiveShadow = true;
  group.add(deckMesh);

  const railGeo = mergeGeometries(railParts);
  const rail = new THREE.Mesh(railGeo, railMat);
  rail.receiveShadow = true;
  group.add(rail);

  /* ── the train itself ────────────────────────────────────────────────────── */
  const { RAPIER, world } = physics;
  const cars = [];
  for (let i = 0; i < CARS; i++) {
    const geo = buildCar(9000 + i * 13, i === 0);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    group.add(mesh);

    const bd = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, TRACK_Y, TRACK_OUT);
    const body = world.createRigidBody(bd);
    // Offset to match the visual body, which spans 0…2.4 above the car origin.
    // Centring the collider on the origin put it 1.2 m below the carriage.
    const cd = RAPIER.ColliderDesc.cuboid(1.55, 1.25, CAR_LEN / 2).setTranslation(0, 1.2, 0);
    physics.tag(world.createCollider(cd, body), { kind: 'train' });

    cars.push({ mesh, body, offset: i * (CAR_LEN + GAP) });
  }

  const _q = new THREE.Quaternion();
  const _up = new THREE.Vector3(0, 1, 0);
  const _pt = { x: 0, z: 0, tx: 0, tz: 0 };
  let travelled = 0;

  function update(dt) {
    travelled += SPEED * dt;
    for (const c of cars) {
      pathAt(travelled - c.offset, _pt);
      // Local +Z is the carriage's forward axis, so this is just the tangent's
      // own bearing — no hand-derived offset to get wrong.
      _q.setFromAxisAngle(_up, Math.atan2(_pt.tx, _pt.tz));
      c.mesh.position.set(_pt.x, TRACK_Y, _pt.z);
      c.mesh.quaternion.copy(_q);
      c.body.setNextKinematicTranslation({ x: _pt.x, y: TRACK_Y, z: _pt.z });
      c.body.setNextKinematicRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
    }
  }
  update(0);

  return {
    group, cars, update, pathAt,
    get trackLength() { return TRACK_LENGTH; },
    setNight(n) { railMat.color.setScalar(0.24 + n * 0.05); },
    dispose() {
      deckGeo.dispose(); railGeo.dispose(); railMat.dispose(); mat.dispose();
      cars.forEach((c) => { c.mesh.geometry.dispose(); physics.removeBody(c.body); });
    },
  };
}
