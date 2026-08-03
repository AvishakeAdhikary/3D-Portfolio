import * as THREE from 'three';
import { rng, range, mergeGeometries, paintGeometry, damp } from '../core/math.js';
import { CELL, GRID, HALF } from '../data/districts.js';

/**
 * Ambient traffic circulating the grid. Cars are kinematic and yield — they
 * brake when the player gets close — so they read as moving obstacles rather
 * than battering rams that could punt a dynamic car through a wall.
 *
 * Pedestrians live in `world/crowd.js`, which streams them around the player.
 */

const ROAD_LINES = Array.from({ length: GRID + 1 }, (_, k) => (k - GRID / 2) * CELL);
const LANE = 4.0;

/* ── traffic car geometry ────────────────────────────────────────────────── */

function trafficBodyGeo() {
  const parts = [];
  const add = (w, h, d, x, y, z) => {
    const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z);
    parts.push(paintGeometry(g, '#ffffff'));
  };
  add(1.78, 0.52, 4.10, 0, 0.42, 0);
  add(1.52, 0.48, 2.00, 0, 0.90, -0.22);
  add(1.42, 0.10, 1.86, 0, 1.13, -0.24);
  return mergeGeometries(parts);
}

function trafficTrimGeo() {
  const parts = [];
  const add = (w, h, d, x, y, z, c) => {
    const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z);
    parts.push(paintGeometry(g, c));
  };
  add(1.46, 0.34, 0.10, 0, 0.92, 0.76, '#0d1a24');     // windscreen
  add(1.40, 0.32, 0.10, 0, 0.92, -1.22, '#0d1a24');
  add(0.08, 0.32, 1.70, 0.74, 0.92, -0.24, '#0d1a24');
  add(0.08, 0.32, 1.70, -0.74, 0.92, -0.24, '#0d1a24');
  add(1.84, 0.24, 0.22, 0, 0.28, 2.06, '#1b2028');
  add(1.84, 0.24, 0.22, 0, 0.28, -2.06, '#1b2028');
  add(0.42, 0.13, 0.09, 0.56, 0.46, 2.10, '#fff2d4');  // headlights
  add(0.42, 0.13, 0.09, -0.56, 0.46, 2.10, '#fff2d4');
  add(0.42, 0.13, 0.09, 0.58, 0.50, -2.10, '#d0342c'); // tail lights
  add(0.42, 0.13, 0.09, -0.58, 0.50, -2.10, '#d0342c');
  for (const [x, z] of [[0.90, 1.35], [-0.90, 1.35], [0.90, -1.32], [-0.90, -1.32]]) {
    const g = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 12);
    g.rotateZ(Math.PI / 2); g.translate(x, 0.34, z);
    parts.push(paintGeometry(g, '#15181d'));
  }
  return mergeGeometries(parts);
}

const CAR_COLORS = [0xd8d8dc, 0x1f2a38, 0x8b2f2f, 0x2f5f8b, 0x3f7a4d, 0xe0a52e, 0x5b4a7d, 0x2b2b2f, 0xbf6a2c];

/* ── main ────────────────────────────────────────────────────────────────── */

export function createTraffic(engine, physics, quality) {
  const { RAPIER, world } = physics;
  const group = new THREE.Group();
  group.name = 'traffic';
  engine.scene.add(group);

  const r = rng(8081);

  /* traffic ------------------------------------------------------------ */
  const carCount = quality.cars;
  const bodyGeo = trafficBodyGeo();
  const trimGeo = trafficTrimGeo();
  const bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.55 });
  const trimMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.25 });

  const bodyInst = new THREE.InstancedMesh(bodyGeo, bodyMat, carCount);
  const trimInst = new THREE.InstancedMesh(trimGeo, trimMat, carCount);
  bodyInst.castShadow = trimInst.castShadow = true;
  bodyInst.frustumCulled = trimInst.frustumCulled = false;
  bodyInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  trimInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(bodyInst, trimInst);

  const col = new THREE.Color();
  const cars = [];
  for (let n = 0; n < carCount; n++) {
    const axis = r() > 0.5 ? 'x' : 'z';         // 'x' → road runs along Z at x = line
    const line = ROAD_LINES[1 + Math.floor(r() * (ROAD_LINES.length - 2))];
    const dir = r() > 0.5 ? 1 : -1;
    const speed = range(r, 9, 15);
    const s = range(r, -HALF, HALF);

    col.setHex(CAR_COLORS[n % CAR_COLORS.length]);
    bodyInst.setColorAt(n, col);
    trimInst.setColorAt(n, new THREE.Color(0xffffff));

    // kinematic body so the player can bump into (but not punt) traffic
    const bd = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 0.6, 0);
    const body = world.createRigidBody(bd);
    const cd = RAPIER.ColliderDesc.cuboid(0.9, 0.6, 2.1).setTranslation(0, 0.24, 0);
    physics.tag(world.createCollider(cd, body), { kind: 'traffic' });

    cars.push({ axis, line, dir, speed, s, body, stopped: 0, v: speed });
  }
  if (bodyInst.instanceColor) bodyInst.instanceColor.needsUpdate = true;
  if (trimInst.instanceColor) trimInst.instanceColor.needsUpdate = true;

  /* update ------------------------------------------------------------- */

  const _p = new THREE.Vector3();
  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _sc = new THREE.Vector3(1, 1, 1);
  const _up = new THREE.Vector3(0, 1, 0);

  function carPose(c, out) {
    if (c.axis === 'x') out.set(c.line + LANE * c.dir, 0.02, c.s);
    else out.set(c.s, 0.02, c.line - LANE * c.dir);
    return out;
  }

  function update(dt, playerPos) {
    for (let n = 0; n < cars.length; n++) {
      const c = cars[n];
      carPose(c, _p);

      // yield when the player is close and ahead
      const dxp = playerPos.x - _p.x, dzp = playerPos.z - _p.z;
      const near = Math.hypot(dxp, dzp) < 9;
      c.v = damp(c.v, near ? 0 : c.speed, near ? 6 : 1.6, dt);

      c.s += c.v * c.dir * dt;
      if (c.s > HALF + 26) c.s = -HALF - 26;
      if (c.s < -HALF - 26) c.s = HALF + 26;

      carPose(c, _p);
      const yaw = c.axis === 'x'
        ? (c.dir > 0 ? 0 : Math.PI)
        : (c.dir > 0 ? Math.PI / 2 : -Math.PI / 2);

      _q.setFromAxisAngle(_up, yaw);
      _m.compose(_p, _q, _sc);
      bodyInst.setMatrixAt(n, _m);
      trimInst.setMatrixAt(n, _m);
      c.body.setNextKinematicTranslation({ x: _p.x, y: _p.y + 0.36, z: _p.z });
      c.body.setNextKinematicRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
    }
    bodyInst.instanceMatrix.needsUpdate = true;
    trimInst.instanceMatrix.needsUpdate = true;
  }

  return {
    group, cars, update,
    setNight(n) {
      // Headlight/tail-light strips are vertex-coloured, so lifting emissive
      // makes the whole trim glow — exactly what we want after dark.
      trimMat.emissive.setRGB(n * 0.6, n * 0.5, n * 0.36);
      trimMat.emissiveIntensity = n;
    },
    dispose() {
      bodyGeo.dispose(); trimGeo.dispose(); bodyMat.dispose(); trimMat.dispose();
      cars.forEach((c) => world.removeRigidBody(c.body));
    },
  };
}
