import * as THREE from 'three';
import { clamp, damp, mergeGeometries, paintGeometry } from '../core/math.js';
import { outOfBounds } from '../core/bounds.js';

/**
 * A sailable launch. Like the aircraft it is a real dynamic body pushed around
 * by forces, so it collides with the sea wall, the bridge piers and the island
 * instead of gliding through them.
 *
 * Buoyancy is a damped spring toward the waterline rather than a hard constraint,
 * which is what makes it bob and heel through a turn. Lateral drag is much
 * higher than longitudinal — that is the whole reason a hull tracks straight
 * instead of sliding around like a car on ice.
 */

const WATER_Y = -1.6;               // matches the ocean plane in city.js
const DRAFT = 0.55;                 // how deep the hull floats below the surface
const MASS = 1400;
const THRUST = 21000;
const REVERSE = 9000;
const RUDDER = 15000;
const V_MAX = 19;                   // m/s ≈ 68 km/h, a fast launch
const HULL = [1.7, 0.9, 4.6];       // collider half-extents

function hullGeometry() {
  const parts = [];
  const box = (w, h, d, x, y, z, c) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    parts.push(paintGeometry(g, c));
  };
  // hull, bow toward +Z
  box(3.2, 1.1, 8.4, 0, 0, 0, '#e6e9ee');
  box(2.2, 0.9, 1.7, 0, -0.1, 4.6, '#e6e9ee');            // bow taper
  box(1.2, 0.7, 0.9, 0, -0.15, 5.4, '#dfe3e9');
  box(3.3, 0.22, 8.5, 0, 0.6, 0, '#8a6a45');              // teak deck
  box(2.9, 0.18, 0.3, 0, 0.72, 3.4, '#c8ccd2');           // foredeck rail
  // wheelhouse
  box(2.1, 1.5, 2.6, 0, 1.45, -0.6, '#f2f5f8');
  box(1.9, 0.8, 0.14, 0, 1.7, 0.72, '#7fb4d8');           // windscreen
  box(2.25, 0.16, 2.75, 0, 2.28, -0.6, '#2f4a5e');        // roof
  box(0.14, 1.5, 0.14, 0, 3.1, -0.6, '#c8ccd2');          // mast
  box(0.5, 0.5, 0.5, 0, 3.9, -0.6, '#ff4b3e');            // masthead light
  // stern
  box(3.0, 0.9, 0.4, 0, 0.1, -4.2, '#dfe3e9');
  box(0.6, 0.5, 1.0, 0, -0.3, -4.6, '#39414a');           // outdrive
  for (const s of [-1, 1]) box(0.22, 0.5, 0.22, s * 1.3, 0.9, -3.6, '#c8ccd2');   // stern posts
  return mergeGeometries(parts);
}

export function createBoat(engine, physics, audio, spawn) {
  const { RAPIER, world } = physics;
  /** Where it gets put back if it ends up somewhere impossible. */
  const HOME = { x: spawn.x, z: spawn.z };

  const group = new THREE.Group();
  group.name = 'boat';
  engine.scene.add(group);

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.18 });
  const geo = hullGeometry();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);

  // Wake: two stretched, additive quads that grow with speed.
  const wakeMat = new THREE.MeshBasicMaterial({
    color: 0xdfeaf4, transparent: true, opacity: 0, depthWrite: false,
    blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const wakes = [];
  for (const s of [-1, 1]) {
    const q = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 11), wakeMat);
    q.rotation.x = -Math.PI / 2;
    q.position.set(s * 1.5, -0.5, -6.5);
    group.add(q);
    wakes.push(q);
  }

  const seat = new THREE.Group();
  seat.position.set(0, 0.7, -0.2);
  seat.scale.setScalar(0.72);
  group.add(seat);

  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawn.x, WATER_Y + 0.4, spawn.z)
      .setRotation(physics.quatY(spawn.yaw ?? 0))
      .setLinearDamping(0.5)
      .setAngularDamping(2.2)
      .setCanSleep(false)
      .setCcdEnabled(true),
  );
  // Density from the target mass and the hull volume — see the note in flyer.js
  // about why setAdditionalMass on a zero-density collider is not enough.
  const hullVolume = 8 * HULL[0] * HULL[1] * HULL[2];
  const collider = world.createCollider(
    RAPIER.ColliderDesc.cuboid(HULL[0], HULL[1], HULL[2])
      .setDensity(MASS / hullVolume)
      .setFriction(0.4)
      .setRestitution(0.1),
    body,
  );
  physics.tag(collider, { kind: 'boat' });

  const st = {
    kind: 'boat',
    occupied: false,
    throttle: 0,
    speed: 0,
    kmh: 0,
    rpm: 0,
    afloat: true,
    recoveries: 0,
  };

  const _q = new THREE.Quaternion();
  const _fwd = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _vel = new THREE.Vector3();
  const _f = new THREE.Vector3();
  const _t = new THREE.Vector3();
  let bob = 0;

  function fixedUpdate(dt, cmd) {
    /**
     * Impulses, not forces. `addForce` measured as producing essentially no
     * acceleration on these bodies — a 9.8 kN force over ten steps moved the
     * plane 0.005 m/s where the arithmetic says 0.18 — while an equivalent
     * `applyImpulse` matched theory to three figures (9 kN·s on 900 kg → 8.87
     * m/s). Impulse = force × dt is the same physics, so everything below is
     * expressed as a force and converted once, here, where it is applied.
     */
    const r = body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    _fwd.set(0, 0, 1).applyQuaternion(_q);
    _right.set(1, 0, 0).applyQuaternion(_q);
    _up.set(0, 1, 0).applyQuaternion(_q);
    const v = body.linvel();
    _vel.set(v.x, v.y, v.z);
    const t = body.translation();

    const c = st.occupied ? cmd : { moveX: 0, moveY: 0 };
    st.throttle = damp(st.throttle, c.moveY, 3.5, dt);

    const forwardSpeed = _vel.dot(_fwd);
    st.speed = forwardSpeed;
    st.kmh = Math.abs(forwardSpeed) * 3.6;

    // Buoyancy: a damped spring toward the waterline, only while submerged. The
    // damping term is what stops it pogoing.
    const surface = WATER_Y + DRAFT;
    const submersion = surface - t.y;
    st.afloat = submersion > -1.2;
    _f.set(0, 0, 0);
    if (submersion > 0) {
      const lift = MASS * 22 * clamp(submersion / DRAFT, 0, 2.2);
      _f.y += lift - _vel.y * MASS * 1.6;
      bob += dt;
      _f.y += Math.sin(bob * 1.7) * MASS * 0.8;
    }

    if (st.afloat) {
      // Thrust, capped by a speed limit so it does not accelerate forever.
      const want = st.throttle > 0
        ? THRUST * st.throttle * clamp(1 - forwardSpeed / V_MAX, 0, 1)
        : REVERSE * st.throttle * clamp(1 + forwardSpeed / (V_MAX * 0.5), 0, 1);
      _f.addScaledVector(_fwd, want);

      // Hull drag: mild along the keel, heavy across it. This is what makes it
      // track a heading instead of drifting sideways out of every turn.
      const along = _vel.dot(_fwd), across = _vel.dot(_right);
      _f.addScaledVector(_fwd, -along * Math.abs(along) * 42);
      _f.addScaledVector(_right, -across * 900);

      // Rudder only bites when water is moving past it.
      const bite = clamp(Math.abs(forwardSpeed) / 6, 0, 1) * Math.sign(forwardSpeed || 1);
      _t.copy(_up).multiplyScalar(-c.moveX * RUDDER * bite);
      // Heel into the turn, and level off out of it.
      _t.addScaledVector(_fwd, -c.moveX * bite * 2600 - _vel.dot(_up) * 0);
      body.applyTorqueImpulse({ x: _t.x * dt, y: _t.y * dt, z: _t.z * dt }, true);
    }
    body.applyImpulse({ x: _f.x * dt, y: _f.y * dt, z: _f.z * dt }, true);

    st.rpm = clamp(Math.abs(st.throttle) * 0.6 + Math.abs(forwardSpeed) / V_MAX * 0.4, 0, 1);

    // The 'sea' envelope, not the pedestrian one — the boat's own berth is past
    // the wall, so the tight envelope made its home water illegal.
    if (outOfBounds(t.x, t.y, t.z, 'sea')) {
      respawn(HOME.x, HOME.z, heading());
      st.recoveries++;
    }
  }

  function render(dt) {
    const t = body.translation();
    const r = body.rotation();
    group.position.set(t.x, t.y, t.z);
    group.quaternion.set(r.x, r.y, r.z, r.w);
    const w = clamp(Math.abs(st.speed) / V_MAX, 0, 1);
    wakeMat.opacity = w * 0.4;
    for (const q of wakes) q.scale.set(1, 0.5 + w * 1.6, 1);
  }

  function heading() {
    const r = body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    _fwd.set(0, 0, 1).applyQuaternion(_q);
    return Math.atan2(_fwd.x, _fwd.z);
  }

  /** Step out onto whatever solid thing is alongside — a quay, a pier, the island. */
  function exitPoint(out) {
    const r = body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    _right.set(1, 0, 0).applyQuaternion(_q);
    const t = body.translation();
    for (const side of [1, -1]) {
      const x = t.x + _right.x * (HULL[0] + 2.2);
      const z = t.z + _right.z * (HULL[0] + 2.2);
      _t.set(x, t.y + 6, z);
      _f.set(0, -1, 0);
      const hit = physics.raycast(_t, _f, 12, undefined, body);
      if (hit && hit.data?.kind !== 'boat') {
        out.set(x, hit.point.y + 0.5, z);
        return out;
      }
      _right.multiplyScalar(-1);
    }
    out.set(t.x, t.y + 1.6, t.z);
    return out;
  }

  function respawn(x, z, yaw = 0) {
    body.setTranslation({ x, y: WATER_Y + 0.6, z }, true);
    body.setRotation(physics.quatY(yaw), true);
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    st.throttle = 0;
  }

  return {
    kind: 'boat', group, seat, body, state: st,
    get position() { const t = body.translation(); return _t.set(t.x, t.y, t.z); },
    fixedUpdate, render, heading, exitPoint, respawn,
    setOccupied(on) { st.occupied = on; },
    dispose() {
      geo.dispose(); mat.dispose();
      wakes.forEach((q) => q.geometry.dispose());
      wakeMat.dispose();
      physics.removeBody(body);
      group.removeFromParent();
    },
  };
}
