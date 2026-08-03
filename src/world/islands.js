import * as THREE from 'three';
import { rng, range, mergeGeometries, paintGeometry } from '../core/math.js';
import { WORLD_EDGE } from '../data/districts.js';

/**
 * A small island out past the sea wall, reached by a single bridge that
 * arcs up over the wall (rather than needing a gap punched in it) and back
 * down to the island's own deck height. Every solid piece gets a real static
 * collider, so the player can walk or drive all the way out and back.
 */

/** Bridge corridor, exported so the railway can leave a gap for it. */
export const BRIDGE_X = 0;
export const BRIDGE_HALF_W = 4;
export const BRIDGE_DECK_TOP = 2.6;   // top surface you actually drive on

const PROMENADE_Z = 222;          // safely inside the promenade, short of the wall
const WALL_Z = WORLD_EDGE - 1;    // matches city.js's sea wall centre-line
const DECK_Y = 2.4;               // clears the 1.7 m wall with room to spare
const ISLAND_Z = 316;
const ISLAND_Y = 0.9;
const ISLAND_RADIUS = 46;

function box(parts, w, h, d, x, y, z, c, rx = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  parts.push(paintGeometry(g, c));
}
function cyl(parts, rt, rb, h, seg, x, y, z, c) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  g.translate(x, y, z);
  parts.push(paintGeometry(g, c));
}
function cone(parts, r, h, seg, x, y, z, c) {
  const g = new THREE.ConeGeometry(r, h, seg);
  g.translate(x, y, z);
  parts.push(paintGeometry(g, c));
}

function palmTree(parts, x, z, r) {
  const h = range(r, 5, 6.6);
  const seg = 5;
  for (let i = 0; i < seg; i++) {
    const t = i / seg;
    const g = new THREE.CylinderGeometry(0.15 - t * 0.04, 0.19 - t * 0.04, h / seg + 0.05, 6);
    g.translate(x + Math.sin(t * 2.2) * 0.5, ISLAND_Y + (h / seg) * (i + 0.5), z);
    parts.push(paintGeometry(g, '#6b5638'));
  }
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const g = new THREE.BoxGeometry(0.16, 0.06, 2.7);
    g.translate(0, 0, 1.35);
    g.rotateX(0.42);
    g.rotateY(a);
    g.translate(x + Math.sin(2.2) * 0.5, ISLAND_Y + h, z);
    parts.push(paintGeometry(g, ['#356b3a', '#3b7d3e', '#2a5f30'][i % 3]));
  }
}

export function createIslands(engine, physics) {
  const group = new THREE.Group();
  group.name = 'islands';
  engine.scene.add(group);

  const r = rng(31415);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.04 });
  const parts = [];

  /**
   * A sloped deck segment between two exact (z, y) endpoints. The box's own
   * *local* depth has to be the slope length (hypot of the run and the
   * rise), not the flat horizontal run — using the flat run there was an
   * earlier bug that left both ends of every ramp floating above their
   * target height by however much the slope pitched, which read as a curb
   * a car would nose straight into instead of climbing.
   * `extend` grows the ramp along its own line, past both endpoints, purely
   * to lap over its neighbours by a bit — that keeps it height-consistent
   * with them, unlike padding the flat run would.
   */
  function ramp(z1, y1, z2, y2, width, extend = 1) {
    const dz = z2 - z1, dy = y2 - y1;
    const slope = Math.hypot(dz, dy);
    const angle = Math.atan2(dy, dz);
    const midZ = (z1 + z2) / 2, midY = (y1 + y2) / 2;
    const halfLen = slope / 2 + extend;
    box(parts, width, 0.4, halfLen * 2, BRIDGE_X, midY, midZ, '#8a8f96', -angle);
    // Half-height matches the visual box's own half-height (0.2) so the car
    // rests right on the deck surface instead of floating above it.
    physics.staticBox(BRIDGE_X, midY, midZ, width / 2, 0.2, halfLen, { kind: 'bridge' }, 0, -angle);
    // Guards, with colliders. The ramps had no edge protection at all, so a car
    // could simply drive off the side into the sea on the way up. The rotation
    // is about X, so a lateral x-offset is unaffected by it and a constant y
    // offset rides the slope.
    for (const s of [-1, 1]) {
      const rx = BRIDGE_X + s * (width / 2 - 0.1);
      box(parts, 0.2, 0.9, halfLen * 2, rx, midY + 0.65, midZ, '#5c646e', -angle);
      physics.staticBox(rx, midY + 0.65, midZ, 0.1, 0.45, halfLen, { kind: 'bridge' }, 0, -angle);
    }
    return { midZ, midY, angle };
  }

  /* ── bridge: ramp up, flat deck, ramp down ──────────────────────────────── */
  const deckStartZ = WALL_Z + 6;             // where the up-ramp levels out
  const deckEndZ = ISLAND_Z - ISLAND_RADIUS; // meets the island shore exactly
  const deckLen = deckEndZ - deckStartZ;
  const deckMidZ = (deckStartZ + deckEndZ) / 2;

  ramp(PROMENADE_Z, 0.16, deckStartZ, DECK_Y, 8, 2);
  ramp(deckEndZ, DECK_Y, deckEndZ + 12, ISLAND_Y, 8, 2);

  box(parts, 8, 0.4, deckLen, BRIDGE_X, DECK_Y, deckMidZ, '#8a8f96');
  physics.staticBox(BRIDGE_X, DECK_Y, deckMidZ, 4, 0.2, deckLen / 2, { kind: 'bridge' });
  // Railings. These were visual-only, so you could walk or drive straight
  // through them off the side of the bridge.
  for (const s of [-1, 1]) {
    const rx = BRIDGE_X + s * 3.9;
    box(parts, 0.2, 0.9, deckLen, rx, DECK_Y + 0.65, deckMidZ, '#5c646e');
    physics.staticBox(rx, DECK_Y + 0.65, deckMidZ, 0.1, 0.45, deckLen / 2, { kind: 'bridge' });
  }
  // support pillars down to the waterline
  for (let z = deckStartZ + 6; z < deckEndZ; z += 12) {
    cyl(parts, 0.5, 0.6, DECK_Y + 1.6, 8, BRIDGE_X, (DECK_Y - 1.6) / 2, z, '#6d757f');
  }

  /* ── island platform ─────────────────────────────────────────────────────── */
  cyl(parts, ISLAND_RADIUS, ISLAND_RADIUS + 4, 1.8, 28, 0, ISLAND_Y - 0.9, ISLAND_Z, '#c9b98a');
  cyl(parts, ISLAND_RADIUS - 2, ISLAND_RADIUS - 2, 0.1, 28, 0, ISLAND_Y + 0.05, ISLAND_Z, '#3c7a42');
  // Match the visual platform exactly — it is centred at ISLAND_Y - 0.9 with
  // a 0.9 half-height, so its top surface lands precisely on ISLAND_Y.
  physics.staticBox(0, ISLAND_Y - 0.9, ISLAND_Z, ISLAND_RADIUS, 0.9, ISLAND_RADIUS, { kind: 'island' });

  // lighthouse
  const lhX = 22, lhZ = ISLAND_Z + 18;
  cyl(parts, 2.6, 3.4, 12, 14, lhX, ISLAND_Y + 6, lhZ, '#e8e2d4');
  for (let i = 0; i < 4; i++) box(parts, 2.9, 0.5, 2.9, lhX, ISLAND_Y + 1.6 + i * 2.9, lhZ, '#c0342c');
  cyl(parts, 2.9, 2.9, 1.2, 14, lhX, ISLAND_Y + 12.6, lhZ, '#2a2f36');
  cone(parts, 2.4, 2.4, 12, lhX, ISLAND_Y + 14.8, lhZ, '#8b2f2f');
  physics.staticBox(lhX, ISLAND_Y + 6, lhZ, 3, 6, 3, { kind: 'island' });

  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.55, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xfff2c0 }),
  );
  beacon.position.set(lhX, ISLAND_Y + 13.4, lhZ);
  group.add(beacon);

  // Small dock at the bridge landing. It stands 0.2 m proud of the island, so it
  // is a step you can trip over — it needs the collider to match.
  const dockZ = ISLAND_Z - ISLAND_RADIUS + 6;
  box(parts, 10, 0.35, 6, 0, ISLAND_Y + 0.02, dockZ, '#8a6a45');
  physics.staticBox(0, ISLAND_Y + 0.02, dockZ, 5, 0.175, 3, { kind: 'island' });

  // palms scattered around
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + r() * 0.3;
    const rad = range(r, 14, ISLAND_RADIUS - 8);
    const px = Math.cos(a) * rad, pz = ISLAND_Z + Math.sin(a) * rad;
    physics.staticBox(px, ISLAND_Y + 2.6, pz, 0.28, 2.6, 0.28, { kind: 'tree' });
    palmTree(parts, px, pz, r);
  }

  const geo = mergeGeometries(parts);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  return {
    group,
    update(dt, t) {
      beacon.material.color.setScalar(0.3 + Math.max(0, Math.sin(t * 1.4)) * 3);
    },
    dispose() {
      geo.dispose(); mat.dispose();
      beacon.geometry.dispose(); beacon.material.dispose();
    },
  };
}
