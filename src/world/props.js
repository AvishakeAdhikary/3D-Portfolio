import * as THREE from 'three';
import { rng, range } from '../core/math.js';
import { districtById } from '../data/districts.js';

/**
 * Loose rigid bodies scattered around the city — crates, barrels, cones,
 * dumpsters and a beach ball. Every one is a real Rapier body: walk into them,
 * drive through them, stack them. Rendered as instanced meshes so the whole
 * lot costs five draw calls.
 */

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);

export function createProps(engine, physics, textures, quality) {
  const group = new THREE.Group();
  group.name = 'props';
  engine.scene.add(group);

  const kinds = {};

  function defineKind(name, geometry, material, capacity) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.count = 0;
    mesh.frustumCulled = false;
    group.add(mesh);
    kinds[name] = { mesh, bodies: [], capacity };
    return kinds[name];
  }

  const crateGeo = new THREE.BoxGeometry(1.25, 1.25, 1.25);
  const barrelGeo = new THREE.CylinderGeometry(0.44, 0.44, 1.15, 14);
  const coneGeo = new THREE.ConeGeometry(0.38, 0.95, 12);
  const dumpGeo = new THREE.BoxGeometry(2.5, 1.4, 1.3);
  const ballGeo = new THREE.SphereGeometry(0.62, 18, 12);

  const crateMat = new THREE.MeshStandardMaterial({ map: textures.crate, roughness: 0.88, metalness: 0.02 });
  const barrelMat = new THREE.MeshStandardMaterial({ map: textures.metal, color: 0xd4573a, roughness: 0.5, metalness: 0.5 });
  const coneMat = new THREE.MeshStandardMaterial({ color: 0xff6a2a, roughness: 0.7, emissive: 0x2a0c00, emissiveIntensity: 1 });
  const dumpMat = new THREE.MeshStandardMaterial({ map: textures.metal, color: 0x3f7d55, roughness: 0.62, metalness: 0.4 });
  const ballMat = new THREE.MeshStandardMaterial({ color: 0xff4b3e, roughness: 0.42, metalness: 0.05 });

  const q = quality.props;
  defineKind('crate',  crateGeo,  crateMat,  Math.round(58 * q));
  defineKind('barrel', barrelGeo, barrelMat, Math.round(28 * q));
  defineKind('cone',   coneGeo,   coneMat,   Math.round(46 * q));
  defineKind('dump',   dumpGeo,   dumpMat,   Math.round(12 * q));
  defineKind('ball',   ballGeo,   ballMat,   Math.round(5 * q));

  const dummy = new THREE.Object3D();

  function spawn(kind, x, y, z, rotY = 0) {
    const k = kinds[kind];
    if (!k || k.bodies.length >= k.capacity) return null;
    dummy.position.set(x, y, z);
    dummy.quaternion.setFromAxisAngle(_v.set(0, 1, 0), rotY);

    // Densities are kg/m³ and picked so the resulting masses feel right:
    // crate ≈ 23 kg, barrel ≈ 21 kg, cone ≈ 4 kg, dumpster ≈ 135 kg, ball ≈ 0.25 kg.
    // CCD on every prop: a car at 120 km/h can punt a 4 kg cone or crate fast
    // enough to tunnel straight through a wall or the ground in a single
    // physics step without it.
    let body;
    if (kind === 'crate') {
      body = physics.dynamicBox(dummy, 0.625, 0.625, 0.625, { sync: false, density: 12, friction: 0.82, restitution: 0.06, ccd: true, data: { kind: 'prop' } });
    } else if (kind === 'barrel') {
      body = physics.dynamicCylinder(dummy, 0.575, 0.44, { sync: false, density: 30, friction: 0.55, restitution: 0.2, ccd: true, data: { kind: 'prop' } });
    } else if (kind === 'cone') {
      body = physics.dynamicCylinder(dummy, 0.475, 0.34, { sync: false, density: 12, friction: 0.7, restitution: 0.18, angularDamping: 0.9, ccd: true, data: { kind: 'prop' } });
    } else if (kind === 'dump') {
      body = physics.dynamicBox(dummy, 1.25, 0.7, 0.65, { sync: false, density: 30, friction: 0.95, restitution: 0.02, ccd: true, data: { kind: 'prop' } });
    } else {
      body = physics.dynamicBall(dummy, 0.62, { sync: false, density: 0.25, ccd: true, data: { kind: 'prop' } });
    }

    k.bodies.push(body);
    k.mesh.count = k.bodies.length;
    return body;
  }

  /* ── layout ───────────────────────────────────────────────────────────── */

  const r = rng(4711);
  const yardC = districtById.yard.center;
  const foundryC = districtById.certs.center;
  const ptsC = districtById.pts.center;

  // Starter pyramid right where the player spawns — the first thing you touch.
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i <= row; i++) {
      spawn('crate', 10.6 + (i - row / 2) * 1.32, 0.8 + (2 - row) * 1.3, 26 + (r() - 0.5) * 0.2, r() * 0.3);
    }
  }
  spawn('ball', 6, 1.4, 24);
  spawn('ball', -7.5, 1.4, 22);

  // cones funnelling down the plaza approach
  for (let i = 0; i < 10; i++) spawn('cone', -3.4 + (i % 2) * 6.8, 0.6, 40 + i * 3.4);

  // Project Yard: a working stack of crates and barrels
  for (let i = 0; i < 16; i++) {
    spawn('crate', yardC[0] + range(r, -8, 8), 0.8 + Math.floor(i / 6) * 1.35, yardC[1] + range(r, 2, 14), r() * 3);
  }
  for (let i = 0; i < 10; i++) spawn('barrel', yardC[0] + range(r, -14, -6), 0.8, yardC[1] + range(r, -4, 10));
  spawn('dump', yardC[0] + 14, 0.9, yardC[1] - 2);

  // Foundry apron
  for (let i = 0; i < 8; i++) spawn('barrel', foundryC[0] - range(r, 14, 22), 0.8, foundryC[1] + range(r, -12, 12));
  for (let i = 0; i < 12; i++) spawn('cone', foundryC[0] - 19 + (i % 3) * 1.6, 0.6, foundryC[1] - 12 + i * 2.1);
  spawn('dump', foundryC[0] - 20, 0.9, foundryC[1] + 15);

  // Roadworks outside PTS
  for (let i = 0; i < 10; i++) spawn('cone', ptsC[0] - 12 + i * 2.6, 0.6, ptsC[1] + 27);
  for (let i = 0; i < 6; i++) spawn('barrel', ptsC[0] - 10 + i * 4, 0.8, ptsC[1] + 30);

  // Alley clutter behind a scattering of blocks — kept on the sidewalk ring
  // (between the building footprint at up to ~±20.5 and the carriageway at
  // ±23), never inside either. A free ±18 offset from the block centre used
  // to land plenty of crates and barrels inside the buildings themselves.
  for (let i = 0; i < Math.round(14 * q); i++) {
    const gx0 = (Math.floor(r() * 7) - 3) * 62, gz0 = (Math.floor(r() * 7) - 3) * 62;
    if (Math.hypot(gx0, gz0) < 34) continue;
    const along = range(r, -18, 18);
    const out = range(r, 21.6, 22.6);
    const edge = Math.floor(r() * 4);
    const gx = gx0 + (edge === 0 ? along : edge === 1 ? -along : edge === 2 ? out : -out);
    const gz = gz0 + (edge === 0 ? out : edge === 1 ? -out : edge === 2 ? along : -along);
    spawn(r() > 0.55 ? 'crate' : 'barrel', gx, 1.0, gz, r() * 3);
  }
  for (let i = 0; i < Math.round(6 * q); i++) {
    spawn('dump', (Math.floor(r() * 5) - 2) * 62 + 21, 0.9, (Math.floor(r() * 5) - 2) * 62 + range(r, -14, 14), r() * 3);
  }

  /* ── per-frame sync ───────────────────────────────────────────────────── */

  const RESET_Y = -12;

  /**
   * Sleeping bodies keep the matrix they were last written with, so skipping
   * them avoids both the CPU work and — more importantly — re-uploading five
   * instance-matrix buffers every single frame for a yard full of still crates.
   */
  function update(force = false) {
    for (const name in kinds) {
      const k = kinds[name];
      const mesh = k.mesh;
      let dirty = force;
      for (let i = 0; i < k.bodies.length; i++) {
        const b = k.bodies[i];
        if (!force && b.isSleeping()) continue;
        const t = b.translation();
        if (t.y < RESET_Y) {                       // fell off the world — recycle
          b.setTranslation({ x: t.x * 0.4, y: 6, z: t.z * 0.4 }, true);
          b.setLinvel({ x: 0, y: 0, z: 0 }, true);
          b.setAngvel({ x: 0, y: 0, z: 0 }, true);
          continue;
        }
        const rq = b.rotation();
        _q.set(rq.x, rq.y, rq.z, rq.w);
        _m.compose(_v.set(t.x, t.y, t.z), _q, _s);
        mesh.setMatrixAt(i, _m);
        dirty = true;
      }
      if (dirty) mesh.instanceMatrix.needsUpdate = true;
    }
  }
  update(true);

  return {
    group, kinds, update,
    get count() { return Object.values(kinds).reduce((n, k) => n + k.bodies.length, 0); },
    setNight(n) {
      // Cones keep a little retro-reflective glow so they read after dark.
      coneMat.emissiveIntensity = 0.2 + n * 1.4;
    },
    dispose() {
      [crateGeo, barrelGeo, coneGeo, dumpGeo, ballGeo].forEach((g) => g.dispose());
      [crateMat, barrelMat, coneMat, dumpMat, ballMat].forEach((m) => m.dispose());
    },
  };
}
