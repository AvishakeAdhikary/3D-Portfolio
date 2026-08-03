import * as THREE from 'three';

export const FIXED_DT = 1 / 60;

/**
 * Thin wrapper over Rapier: fixed-step accumulator, body↔Object3D syncing and
 * a collider→metadata table so raycasts can answer "what did I just hit".
 */
export function createPhysics(RAPIER) {
  const world = new RAPIER.World({ x: 0, y: -22.0, z: 0 });  // punchier than 9.81, GTA-ish
  world.timestep = FIXED_DT;

  const meta = new Map();     // collider.handle → { kind, ...userData }
  const synced = [];          // { body, obj, offsetY }
  let accumulator = 0;
  let steps = 0;

  function tag(collider, data) {
    meta.set(collider.handle, data);
    return collider;
  }

  const _boxQ = new THREE.Quaternion();
  const _boxE = new THREE.Euler();

  /** `rotX` tilts the box (a ramp, say) — kept separate from `rotY` since almost
   *  every caller only ever needs the yaw and building a quaternion is wasted work. */
  function staticBox(x, y, z, hx, hy, hz, data = { kind: 'world' }, rotY = 0, rotX = 0) {
    const bd = RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z);
    if (rotX) {
      _boxE.set(rotX, rotY, 0, 'YXZ');
      _boxQ.setFromEuler(_boxE);
      bd.setRotation({ x: _boxQ.x, y: _boxQ.y, z: _boxQ.z, w: _boxQ.w });
    } else if (rotY) {
      bd.setRotation(quatY(rotY));
    }
    const body = world.createRigidBody(bd);
    const cd = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.95).setRestitution(0.02);
    tag(world.createCollider(cd, body), data);
    return body;
  }

  function dynamicBox(obj, hx, hy, hz, opts = {}) {
    const p = obj.position;
    const bd = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(p.x, p.y, p.z)
      .setRotation({ x: obj.quaternion.x, y: obj.quaternion.y, z: obj.quaternion.z, w: obj.quaternion.w })
      .setLinearDamping(opts.linearDamping ?? 0.16)
      .setAngularDamping(opts.angularDamping ?? 0.5)
      .setCcdEnabled(!!opts.ccd);
    const body = world.createRigidBody(bd);
    const cd = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
      .setDensity(opts.density ?? 0.42)
      .setFriction(opts.friction ?? 0.7)
      .setRestitution(opts.restitution ?? 0.16);
    tag(world.createCollider(cd, body), opts.data ?? { kind: 'prop' });
    if (opts.sync !== false) synced.push({ body, obj });
    return body;
  }

  function dynamicBall(obj, radius, opts = {}) {
    const p = obj.position;
    const bd = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(p.x, p.y, p.z)
      .setLinearDamping(opts.linearDamping ?? 0.28)
      .setAngularDamping(opts.angularDamping ?? 0.35)
      .setCcdEnabled(!!opts.ccd);
    const body = world.createRigidBody(bd);
    const cd = RAPIER.ColliderDesc.ball(radius)
      .setDensity(opts.density ?? 0.09)
      .setFriction(opts.friction ?? 0.55)
      .setRestitution(opts.restitution ?? 0.72);
    tag(world.createCollider(cd, body), opts.data ?? { kind: 'prop' });
    if (opts.sync !== false) synced.push({ body, obj });
    return body;
  }

  function dynamicCylinder(obj, halfHeight, radius, opts = {}) {
    const p = obj.position;
    const bd = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(p.x, p.y, p.z)
      .setLinearDamping(opts.linearDamping ?? 0.2)
      .setAngularDamping(opts.angularDamping ?? 0.6)
      .setCcdEnabled(!!opts.ccd);
    const body = world.createRigidBody(bd);
    const cd = RAPIER.ColliderDesc.cylinder(halfHeight, radius)
      .setDensity(opts.density ?? 0.3)
      .setFriction(opts.friction ?? 0.6)
      .setRestitution(opts.restitution ?? 0.3);
    tag(world.createCollider(cd, body), opts.data ?? { kind: 'prop' });
    if (opts.sync !== false) synced.push({ body, obj });
    return body;
  }

  function quatY(a) {
    const h = a * 0.5;
    return { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) };
  }

  /* ── queries ──────────────────────────────────────────────────────────── */

  const _ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

  /** Returns { distance, point, normal, data } or null. */
  function raycast(origin, dir, maxDist, exclude) {
    _ray.origin.x = origin.x; _ray.origin.y = origin.y; _ray.origin.z = origin.z;
    _ray.dir.x = dir.x; _ray.dir.y = dir.y; _ray.dir.z = dir.z;
    const hit = world.castRayAndGetNormal(_ray, maxDist, true, undefined, undefined, undefined, exclude);
    if (!hit) return null;
    const d = hit.timeOfImpact;
    return {
      distance: d,
      point: new THREE.Vector3(origin.x + dir.x * d, origin.y + dir.y * d, origin.z + dir.z * d),
      normal: hit.normal,
      collider: hit.collider,
      data: meta.get(hit.collider.handle) || null,
    };
  }

  /* ── stepping ─────────────────────────────────────────────────────────── */

  const _q = new THREE.Quaternion();

  function step(dt, onStep) {
    accumulator = Math.min(accumulator + dt, 0.2);   // never spiral after a tab-out
    steps = 0;
    while (accumulator >= FIXED_DT && steps < 4) {
      onStep?.(FIXED_DT);
      world.step();
      accumulator -= FIXED_DT;
      steps++;
    }
    return steps;
  }

  function syncMeshes() {
    for (let i = 0; i < synced.length; i++) {
      const { body, obj } = synced[i];
      if (body.isSleeping?.()) continue;
      const t = body.translation();
      const r = body.rotation();
      obj.position.set(t.x, t.y, t.z);
      _q.set(r.x, r.y, r.z, r.w);
      obj.quaternion.copy(_q);
    }
  }

  return {
    RAPIER, world, meta, synced,
    tag, staticBox, dynamicBox, dynamicBall, dynamicCylinder, quatY, raycast, step, syncMeshes,
    get lastSteps() { return steps; },
    get alpha() { return accumulator / FIXED_DT; },
  };
}
