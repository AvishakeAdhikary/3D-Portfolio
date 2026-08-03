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

  /**
   * One shared fixed body carries every piece of immobile world geometry —
   * ~990 colliders on a single body instead of one body each, which is the
   * conventional shape for static level geometry and keeps `world.bodies` down
   * to the things that actually move (991 → 129).
   *
   * It is *not* a step-time optimisation, though it was tried as one: measured
   * either way, `world.step()` costs the same, so Rapier's per-step cost here
   * tracks collider count rather than body count. Making the whole city solid
   * roughly doubled the collider count and with it the step (0.78 ms → 1.44 ms),
   * and that is simply the price of the collision it buys.
   *
   * Colliders are placed in this body's local frame, which is the world frame
   * since it sits at the origin unrotated, so callers pass world coordinates
   * exactly as they did when each got its own body.
   */
  const worldBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());

  /** `rotX` tilts the box (a ramp, say) — kept separate from `rotY` since almost
   *  every caller only ever needs the yaw and building a quaternion is wasted work. */
  function staticBox(x, y, z, hx, hy, hz, data = { kind: 'world' }, rotY = 0, rotX = 0) {
    const cd = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
      .setTranslation(x, y, z)
      .setFriction(0.95)
      .setRestitution(0.02);
    if (rotX) {
      _boxE.set(rotX, rotY, 0, 'YXZ');
      _boxQ.setFromEuler(_boxE);
      cd.setRotation({ x: _boxQ.x, y: _boxQ.y, z: _boxQ.z, w: _boxQ.w });
    } else if (rotY) {
      cd.setRotation(quatY(rotY));
    }
    return tag(world.createCollider(cd, worldBody), data);
  }

  /**
   * A real static cylinder. Columns, drums and domes used to be approximated as
   * boxes at radius × 0.85, which under-covers a wide drum (you could walk into
   * the corner of a dome) and over-covers a slim column (you bumped into air
   * beside it).
   */
  function staticCylinder(x, y, z, halfHeight, radius, data = { kind: 'world' }, rotZ = 0) {
    const cd = RAPIER.ColliderDesc.cylinder(halfHeight, radius)
      .setTranslation(x, y, z)
      .setFriction(0.95)
      .setRestitution(0.02);
    if (rotZ) {
      _boxE.set(0, 0, rotZ, 'YXZ');
      _boxQ.setFromEuler(_boxE);
      cd.setRotation({ x: _boxQ.x, y: _boxQ.y, z: _boxQ.z, w: _boxQ.w });
    }
    return tag(world.createCollider(cd, worldBody), data);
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

  /**
   * Remove a body and everything that referenced it. `world.removeRigidBody`
   * drops the colliders but leaves their entries in `meta` and in `synced`
   * behind forever — a slow leak every time a prop or a pedestrian is retired.
   */
  function removeBody(body) {
    if (!body) return;
    for (let i = body.numColliders() - 1; i >= 0; i--) {
      const c = body.collider(i);
      if (c) meta.delete(c.handle);
    }
    for (let i = synced.length - 1; i >= 0; i--) {
      if (synced[i].body === body) synced.splice(i, 1);
    }
    world.removeRigidBody(body);
  }

  function quatY(a) {
    const h = a * 0.5;
    return { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) };
  }

  /* ── queries ──────────────────────────────────────────────────────────── */

  const _ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

  const _hitPoint = new THREE.Vector3();
  const _hit = { distance: 0, point: _hitPoint, normal: null, collider: null, data: null };

  /**
   * Returns a hit record, or null. The record and its `point` are shared
   * scratch — read them before the next call rather than holding onto them.
   * That keeps this off the allocation path; the camera rig calls it every
   * frame and used to mint a fresh Vector3 each time.
   *
   * Rapier's world-level signature is
   * `(ray, maxToi, solid, filterFlags, filterGroups, excludeCollider, excludeRigidBody, predicate)`
   * — the exclusion used to be handed to the *rigid body* slot while callers
   * were passing a collider, so it silently excluded nothing. Both slots are
   * explicit now: pass `excludeBody` when a body owns more than one collider.
   */
  function raycast(origin, dir, maxDist, excludeCollider, excludeBody) {
    _ray.origin.x = origin.x; _ray.origin.y = origin.y; _ray.origin.z = origin.z;
    _ray.dir.x = dir.x; _ray.dir.y = dir.y; _ray.dir.z = dir.z;
    const hit = world.castRayAndGetNormal(
      _ray, maxDist, true, undefined, undefined, excludeCollider, excludeBody,
    );
    if (!hit) return null;
    const d = hit.timeOfImpact;
    _hit.distance = d;
    _hitPoint.set(origin.x + dir.x * d, origin.y + dir.y * d, origin.z + dir.z * d);
    _hit.normal = hit.normal;
    _hit.collider = hit.collider;
    _hit.data = meta.get(hit.collider.handle) || null;
    return _hit;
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
    tag, staticBox, staticCylinder, dynamicBox, dynamicBall, dynamicCylinder,
    removeBody, quatY, raycast, step, syncMeshes,
    get lastSteps() { return steps; },
    get alpha() { return accumulator / FIXED_DT; },
    dispose() {
      meta.clear();
      synced.length = 0;
      world.free();
    },
  };
}
