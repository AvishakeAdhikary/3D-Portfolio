import * as THREE from 'three';
import { rng, range, mergeGeometries, paintGeometry } from '../core/math.js';
import { WORLD_EDGE } from '../data/districts.js';

/**
 * An elevated coastal railway circling the city just outside the sea wall —
 * an engine and three carriages on a fixed viaduct, real kinematic bodies
 * like the street traffic, so a car or a photo-mode flythrough can genuinely
 * bump into one rather than clip through it.
 */

const TRACK_RADIUS = WORLD_EDGE + 15;
const TRACK_Y = 5.2;
const CAR_LEN = 9;
const GAP = 1.2;
const CARS = 4;                    // engine + 3 carriages
const ANGULAR_SPEED = 0.028;       // rad/s

function box(parts, w, h, d, x, y, z, c) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  parts.push(paintGeometry(g, c));
}

function buildCar(seed, isEngine) {
  const r = rng(seed);
  const parts = [];
  box(parts, 3.0, 2.4, CAR_LEN, 0, 1.2, 0, isEngine ? '#8a2f2f' : '#2f5a8a');
  box(parts, 3.1, 0.3, CAR_LEN + 0.3, 0, 2.42, 0, '#2a2f36');
  if (isEngine) {
    box(parts, 2.6, 1.2, 1.6, 0, 2.9, CAR_LEN / 2 - 0.5, '#c8ccd2');
    box(parts, 0.6, 0.6, 0.6, 1.0, 3.6, CAR_LEN / 2 - 0.5, '#fff2c0');
    box(parts, 0.6, 0.6, 0.6, -1.0, 3.6, CAR_LEN / 2 - 0.5, '#fff2c0');
  } else {
    const winCount = 5;
    for (let i = 0; i < winCount; i++) {
      const wz = -CAR_LEN / 2 + 1.2 + i * ((CAR_LEN - 2.4) / (winCount - 1));
      box(parts, 3.02, 0.9, 1.0, 0, 1.5, wz, r() > 0.5 ? '#9fd2e8' : '#7fb8d8');
    }
  }
  box(parts, 3.1, 0.2, CAR_LEN, 0, -0.05, 0, '#3a3f46');
  return mergeGeometries(parts);
}

export function createTrain(engine, physics, quality) {
  const group = new THREE.Group();
  group.name = 'train';
  engine.scene.add(group);

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.3 });

  /* ── viaduct: rail ring + support pillars ───────────────────────────────── */
  const railGeo = new THREE.TorusGeometry(TRACK_RADIUS, 0.18, 6, 96);
  railGeo.rotateX(Math.PI / 2);
  railGeo.translate(0, TRACK_Y - 0.5, 0);
  const railMat = new THREE.MeshStandardMaterial({ color: 0x3a3f46, roughness: 0.6, metalness: 0.4 });
  const rail = new THREE.Mesh(railGeo, railMat);
  rail.receiveShadow = true;
  group.add(rail);

  const PILLAR_N = Math.max(16, Math.round(28 * (quality.props ?? 1)));
  const pillarParts = [];
  for (let i = 0; i < PILLAR_N; i++) {
    const a = (i / PILLAR_N) * Math.PI * 2;
    const x = Math.cos(a) * TRACK_RADIUS, z = Math.sin(a) * TRACK_RADIUS;
    box(pillarParts, 1.1, TRACK_Y, 1.1, x, TRACK_Y / 2 - 0.5, z, '#5c646e');
    box(pillarParts, 2.4, 0.5, 2.4, x, TRACK_Y - 0.6, z, '#4a5158');
  }
  const pillarGeo = mergeGeometries(pillarParts);
  const pillarMesh = new THREE.Mesh(pillarGeo, mat);
  pillarMesh.castShadow = true;
  pillarMesh.receiveShadow = true;
  group.add(pillarMesh);

  /* ── the train itself ────────────────────────────────────────────────────── */
  const { RAPIER, world } = physics;
  const cars = [];
  for (let i = 0; i < CARS; i++) {
    const geo = buildCar(9000 + i * 13, i === 0);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    group.add(mesh);

    const bd = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, TRACK_Y, TRACK_RADIUS);
    const body = world.createRigidBody(bd);
    const cd = RAPIER.ColliderDesc.cuboid(1.5, 1.2, CAR_LEN / 2);
    physics.tag(world.createCollider(cd, body), { kind: 'train' });

    cars.push({ mesh, body, offset: i * (CAR_LEN + GAP) });
  }

  const _p = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _up = new THREE.Vector3(0, 1, 0);
  let baseAngle = 0;

  function poseAt(angle, out) {
    out.set(Math.cos(angle) * TRACK_RADIUS, TRACK_Y, Math.sin(angle) * TRACK_RADIUS);
  }

  function update(dt) {
    baseAngle += ANGULAR_SPEED * dt;
    for (const c of cars) {
      const angle = baseAngle - c.offset / TRACK_RADIUS;
      poseAt(angle, _p);
      // Position is (cos a, sin a)·R, so the tangent in the direction of
      // increasing angle is (-sin a, cos a) — which is exactly the local +Z
      // ("forward") direction for yaw = -a. No extra offset needed.
      const yaw = -angle;
      _q.setFromAxisAngle(_up, yaw);
      c.mesh.position.copy(_p);
      c.mesh.quaternion.copy(_q);
      c.body.setNextKinematicTranslation({ x: _p.x, y: _p.y, z: _p.z });
      c.body.setNextKinematicRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w });
    }
  }

  return {
    group, cars, update,
    setNight(n) { railMat.color.setScalar(0.24 + n * 0.05); },
    dispose() {
      railGeo.dispose(); railMat.dispose(); pillarGeo.dispose(); mat.dispose();
      cars.forEach((c) => { c.mesh.geometry.dispose(); world.removeRigidBody(c.body); });
    },
  };
}
