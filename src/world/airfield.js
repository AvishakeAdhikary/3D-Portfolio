import * as THREE from 'three';
import { mergeGeometries, paintGeometry } from '../core/math.js';
import { BLOCK, HALF, WORLD_EDGE, cellCenter } from '../data/districts.js';

/**
 * Airfield, helipads and a boat dock — the places the pilotable aircraft and the
 * launch live.
 *
 * The airfield takes over the whole `j = 0` block row, which is the one row of
 * the grid with no district on it. That is a 434 × 46 m strip, which is the only
 * place on a 470 m island a 400 m runway fits; city.js consults `inAirfield()`
 * so it does not lay sidewalks, road markings, lamps, trees or filler buildings
 * across it.
 */

const ROW_J = 0;
const [, AIR_Z] = cellCenter(0, ROW_J);          // −186
export const AIRFIELD_Z = AIR_Z;
export const AIRFIELD_HALF_D = BLOCK / 2 + 8;    // 31 — covers the row and its kerbs
/**
 * The band is 62 m deep, so the runway is pushed to its southern side and every
 * building goes north of the taxiway. Laid out symmetrically about AIR_Z, the
 * 22 m-deep hangars sat 21 m off the centreline and therefore *overlapped the
 * runway* — a plane on its take-off roll taxied straight into one.
 */
const RUNWAY_HALF_L = 200;
const RUNWAY_HALF_W = 11;
const RUNWAY_Z = AIR_Z - 14;            // −200: runway hugs the south edge
const TAXI_Z = AIR_Z + 2;               // −184
const BUILDING_Z = AIR_Z + 18;          // −168: hangars, tower, pad, all clear

/** True for anything the city should not build because the airfield owns it. */
export function inAirfield(x, z) {
  return Math.abs(z - AIR_Z) < AIRFIELD_HALF_D && Math.abs(x) < HALF + 4;
}

/* ── spawn points, exported so main.js can place the rides ─────────────────── */

export const PLANE_SPAWN = { x: -170, z: RUNWAY_Z, yaw: Math.PI / 2 };       // nose down the runway
export const HELI_SPAWN = { x: 96, z: BUILDING_Z, yaw: 0 };
export const BOAT_SPAWN = { x: -74, z: WORLD_EDGE + 12, yaw: Math.PI };

/**
 * The pier corridor. Exported because it is a legitimately walkable place
 * *outside* the sea wall, so bounds.js has to whitelist it the same way it does
 * the island and the bridge — otherwise stepping onto your own jetty counts as
 * leaving the world.
 */
export const DOCK_X = BOAT_SPAWN.x;
export const DOCK_HALF_W = 6;
export const DOCK_Z0 = WORLD_EDGE - 10;
export const DOCK_Z1 = WORLD_EDGE + 34;

export const HELIPADS = [
  { name: 'Airfield pad', x: 96, z: AIR_Z + 18, y: 0.18 },
  { name: 'PTS roof', x: 3, z: 0, y: 43.0, district: 'pts' },
  { name: 'Minion crown', x: 0, z: 0, y: 84.4, district: 'minion' },
];

export function createAirfield(engine, physics, textures, districtById) {
  const group = new THREE.Group();
  group.name = 'airfield';
  engine.scene.add(group);

  const parts = { paint: [], metal: [], concrete: [], markings: [] };

  const push = (bucket, g, colour) => parts[bucket].push(paintGeometry(g, colour));
  const box = (bucket, w, h, d, x, y, z, colour, opts = {}) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (opts.rotY) g.rotateY(opts.rotY);
    g.translate(x, y, z);
    push(bucket, g, colour);
    if (opts.collide) physics.staticBox(x, y, z, w / 2, h / 2, d / 2, opts.data ?? { kind: 'building' }, opts.rotY ?? 0);
  };
  const slab = (bucket, w, d, x, y, z, colour, rotY = 0) => {
    const g = new THREE.PlaneGeometry(w, d);
    g.rotateX(-Math.PI / 2);
    if (rotY) g.rotateY(rotY);
    g.translate(x, y, z);
    push(bucket, g, colour);
  };

  /* ── apron and runway ───────────────────────────────────────────────────── */
  const APRON_Y = 0.13;
  slab('concrete', HALF * 2 + 8, AIRFIELD_HALF_D * 2 - 4, 0, APRON_Y, AIR_Z, '#7d838b');
  // Runway surface, a touch darker and slightly proud of the apron.
  slab('paint', RUNWAY_HALF_L * 2, RUNWAY_HALF_W * 2, 0, APRON_Y + 0.02, RUNWAY_Z, '#31363d');
  slab('paint', RUNWAY_HALF_L * 2, 3.2, 0, APRON_Y + 0.03, TAXI_Z, '#3a4048');   // taxiway

  // Centreline dashes.
  for (let x = -RUNWAY_HALF_L + 12; x < RUNWAY_HALF_L - 8; x += 26) {
    slab('markings', 14, 0.7, x, APRON_Y + 0.05, RUNWAY_Z, '#e8e4d8');
  }
  // Threshold bars at both ends, and edge stripes.
  for (const s of [-1, 1]) {
    for (let k = 0; k < 6; k++) {
      slab('markings', 12, 1.5, s * (RUNWAY_HALF_L - 10), APRON_Y + 0.05, RUNWAY_Z + (k - 2.5) * 3.4, '#f2efe6');
    }
    slab('markings', RUNWAY_HALF_L * 2, 0.5, 0, APRON_Y + 0.04, RUNWAY_Z + s * (RUNWAY_HALF_W - 1), '#dcd8cc');
    // Big painted runway designator.
    slab('markings', 9, 7, s * (RUNWAY_HALF_L - 30), APRON_Y + 0.05, RUNWAY_Z, '#cfcabb');
  }

  /* ── hangars ────────────────────────────────────────────────────────────── */
  for (const hx of [-96, -40]) {
    const w = 42, d = 20, h = 11;
    const hz = BUILDING_Z;
    box('metal', w, h, d, hx, APRON_Y + h / 2, hz, '#8d97a2', { collide: true, tile: true });
    // Barrel roof, as a run of chorded plates so it reads curved.
    const SEG = 9;
    for (let i = 0; i < SEG; i++) {
      const a = Math.PI * (i + 0.5) / SEG;
      const rad = d / 2;
      const g = new THREE.BoxGeometry(w, 0.4, (Math.PI * rad) / SEG + 0.2);
      g.rotateX(Math.PI / 2 - a);
      g.translate(hx, APRON_Y + h + Math.sin(a) * rad * 0.55, hz - Math.cos(a) * rad);
      push('metal', g, '#7c8691');
    }
    // Open door face and a lit interior hint.
    box('paint', w - 6, h - 2.2, 0.4, hx, APRON_Y + (h - 2.2) / 2, hz - d / 2 - 0.1, '#1c2229');
    box('metal', w, 0.7, 1.4, hx, APRON_Y + h + 0.3, hz - d / 2, '#616973');
    physics.staticBox(hx, APRON_Y + h / 2, hz, w / 2, h / 2, d / 2, { kind: 'building' });
  }

  /* ── control tower ──────────────────────────────────────────────────────── */
  const tx = 8, tz = BUILDING_Z + 4;
  box('concrete', 7, 16, 7, tx, APRON_Y + 8, tz, '#b7bcc3', { collide: true });
  box('concrete', 12, 1.0, 12, tx, APRON_Y + 16.5, tz, '#9aa2ac', { collide: true });
  box('paint', 11, 3.2, 11, tx, APRON_Y + 18.6, tz, '#20303c', { collide: true });
  box('metal', 12.6, 0.6, 12.6, tx, APRON_Y + 20.5, tz, '#5c646e');
  box('metal', 0.3, 5, 0.3, tx, APRON_Y + 23, tz, '#9aa4b0');
  const beaconMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.5, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xff4b3e }),
  );
  beaconMesh.position.set(tx, APRON_Y + 25.6, tz);
  group.add(beaconMesh);

  /* ── windsock and runway-edge lights ────────────────────────────────────── */
  const sockX = 140, sockZ = BUILDING_Z;
  box('metal', 0.22, 7, 0.22, sockX, APRON_Y + 3.5, sockZ, '#b7bec6', { collide: true });
  const sock = new THREE.Mesh(
    new THREE.ConeGeometry(0.7, 2.6, 8, 1, true),
    new THREE.MeshStandardMaterial({ color: 0xff8c2b, roughness: 0.9, side: THREE.DoubleSide }),
  );
  sock.position.set(sockX + 1.3, APRON_Y + 6.6, sockZ);
  sock.rotation.z = -Math.PI / 2;
  group.add(sock);

  const lightGeo = new THREE.SphereGeometry(0.22, 6, 5);
  const edgeMat = new THREE.MeshBasicMaterial({ color: 0xfff0cf });
  const endMat = new THREE.MeshBasicMaterial({ color: 0x33ff66 });
  const edgeLights = [];
  for (let x = -RUNWAY_HALF_L; x <= RUNWAY_HALF_L; x += 25) {
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(lightGeo, Math.abs(x) >= RUNWAY_HALF_L - 1 ? endMat : edgeMat);
      m.position.set(x, APRON_Y + 0.3, RUNWAY_Z + s * (RUNWAY_HALF_W + 1.2));
      group.add(m);
      edgeLights.push(m);
    }
  }

  /* ── helipads ───────────────────────────────────────────────────────────── */
  const padMats = [];
  for (const pad of HELIPADS) {
    let px = pad.x, pz = pad.z;
    if (pad.district) {
      const d = districtById[pad.district];
      const c = Math.cos(d.rot), s = Math.sin(d.rot);
      px = d.center[0] + pad.x * c + pad.z * s;
      pz = d.center[1] - pad.x * s + pad.z * c;
    }
    pad.worldX = px;
    pad.worldZ = pz;
    slab('paint', 20, 20, px, pad.y + 0.02, pz, '#242b33');
    // Painted H plus a ring, drawn from plain quads.
    slab('markings', 2.0, 9, px - 3, pad.y + 0.04, pz, '#e8e4d8');
    slab('markings', 2.0, 9, px + 3, pad.y + 0.04, pz, '#e8e4d8');
    slab('markings', 6.0, 2.0, px, pad.y + 0.04, pz, '#e8e4d8');
    for (let k = 0; k < 24; k++) {
      const a = (k / 24) * Math.PI * 2;
      slab('markings', 1.6, 0.6, px + Math.cos(a) * 8.6, pad.y + 0.04, pz + Math.sin(a) * 8.6, '#cfcabb', a);
    }
    // Perimeter lights, one shared blinking material per pad.
    const m = new THREE.MeshBasicMaterial({ color: 0xff8c2b });
    padMats.push(m);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const l = new THREE.Mesh(lightGeo, m);
      l.position.set(px + Math.cos(a) * 9.6, pad.y + 0.3, pz + Math.sin(a) * 9.6);
      group.add(l);
    }
    // Rooftop pads need something to stand on that is not the building texture.
    if (pad.district) physics.staticBox(px, pad.y - 0.2, pz, 10, 0.2, 10, { kind: 'helipad' });
  }

  /* ── dock and pier, out over the water beside the island bridge ─────────── */
  const DOCK_X = BOAT_SPAWN.x;
  const QUAY_Z = WORLD_EDGE - 3;
  box('concrete', 34, 2.2, 9, DOCK_X, 0.16 - 1.1, QUAY_Z - 3, '#9aa0a8', { collide: true, data: { kind: 'dock' } });
  slab('concrete', 34, 9, DOCK_X, 0.18, QUAY_Z - 3, '#a6acb4');
  // Pier decking marching out to sea.
  const PIER_LEN = 30;
  box('paint', 7, 0.4, PIER_LEN, DOCK_X, 0.5, QUAY_Z + PIER_LEN / 2, '#8a6a45', { collide: true, data: { kind: 'dock' } });
  for (let z = QUAY_Z + 3; z < QUAY_Z + PIER_LEN; z += 6) {
    for (const s of [-1, 1]) {
      box('paint', 0.5, 3.2, 0.5, DOCK_X + s * 3.0, -1.0, z, '#6b5638');
      box('metal', 0.3, 0.9, 0.3, DOCK_X + s * 3.2, 1.15, z, '#5c646e');       // bollards
    }
  }
  box('metal', 0.24, 1.0, PIER_LEN - 2, DOCK_X + 3.4, 1.4, QUAY_Z + PIER_LEN / 2, '#7d858f', { collide: true, data: { kind: 'dock' } });
  box('metal', 0.24, 1.0, PIER_LEN - 2, DOCK_X - 3.4, 1.4, QUAY_Z + PIER_LEN / 2, '#7d858f', { collide: true, data: { kind: 'dock' } });
  // A crane and a couple of containers so the quay reads as working.
  box('metal', 1.0, 12, 1.0, DOCK_X - 13, 6.2, QUAY_Z - 4, '#f0a52c', { collide: true });
  box('metal', 8, 0.9, 0.9, DOCK_X - 9.5, 12.2, QUAY_Z - 4, '#f0a52c');
  for (const [cx, cz, cc] of [[-6, -5, '#c0392b'], [2, -5, '#2e86c1'], [2, -2, '#e0a800']]) {
    box('metal', 6.1, 2.6, 2.5, DOCK_X + cx, 1.6, QUAY_Z + cz, cc, { collide: true });
  }

  /* ── merge ──────────────────────────────────────────────────────────────── */
  const meshes = [];
  const mats = {
    concrete: new THREE.MeshStandardMaterial({ map: textures.concrete, vertexColors: true, roughness: 0.92, metalness: 0.03 }),
    paint: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.06 }),
    metal: new THREE.MeshStandardMaterial({ map: textures.metal, vertexColors: true, roughness: 0.5, metalness: 0.65 }),
    markings: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0 }),
  };
  const geos = [];
  for (const key of Object.keys(parts)) {
    if (!parts[key].length) continue;
    const merged = mergeGeometries(parts[key]);
    parts[key].forEach((g) => g.dispose());
    geos.push(merged);
    const m = new THREE.Mesh(merged, mats[key]);
    m.castShadow = key === 'metal' || key === 'concrete';
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    group.add(m);
    meshes.push(m);
  }

  let t = 0;
  return {
    group, helipads: HELIPADS,
    update(dt) {
      t += dt;
      beaconMesh.material.color.setScalar((t * 1.6) % 1 < 0.5 ? 2.2 : 0.15);
      const blink = (t * 0.8) % 1 < 0.5 ? 1.6 : 0.5;
      for (const m of padMats) m.color.setRGB(blink, blink * 0.5, blink * 0.15);
      // Windsock swings with a lazy imaginary breeze.
      sock.rotation.y = Math.sin(t * 0.23) * 0.7;
    },
    setNight(n) {
      edgeMat.color.setScalar(0.35 + n * 1.5);
      endMat.color.setRGB(0.15 + n * 0.1, 0.6 + n * 1.2, 0.3 + n * 0.3);
    },
    dispose() {
      geos.forEach((g) => g.dispose());
      Object.values(mats).forEach((m) => m.dispose());
      lightGeo.dispose(); edgeMat.dispose(); endMat.dispose();
      padMats.forEach((m) => m.dispose());
      beaconMesh.geometry.dispose(); beaconMesh.material.dispose();
      sock.geometry.dispose(); sock.material.dispose();
      group.removeFromParent();
    },
  };
}
