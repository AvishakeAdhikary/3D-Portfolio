import * as THREE from 'three';
import { clamp, damp, lerp, mergeGeometries, paintGeometry } from '../core/math.js';
import { outOfBounds, recoveryPoint, CEILING_Y } from '../core/bounds.js';

/**
 * Pilotable aircraft — a light plane and a helicopter, same module because they
 * differ only in how thrust is produced and steered.
 *
 * Both are real dynamic Rapier bodies driven by forces and torques, not scripted
 * transforms, so they genuinely collide with the city, the viaduct and the
 * ground. That is the whole reason not to fake it: an aircraft that slides
 * through a tower reads as broken far more than one that is hard to land.
 *
 * The model is arcade, but it is a *model*: thrust along the nose, lift from the
 * angle between the nose and the flight path, a stall break past ~16°, quadratic
 * drag, a tail that pulls the nose onto the flight path, and control authority
 * that scales with airspeed so the controls go slack when you are slow. The
 * coefficients are derived from the mass and the trimmed cruise speed rather
 * than hand-tuned, so changing one does not silently invalidate the rest.
 */

const G = 22;                       // matches the world gravity in physics.js

/* ── plane ────────────────────────────────────────────────────────────────── */

const PLANE = {
  mass: 900,
  halfExtents: [5.6, 1.0, 4.2],
  // Thrust is deliberately close to what level flight needs. Far more than that
  // drove the aircraft to 90+ m/s, three times its trim speed, where every
  // control input became violent and it could not be flown at all.
  thrust: 8600,
  /**
   * `cruise` is where the wing makes exactly 1 g, so it *is* the speed the
   * aircraft can first fly at — which means `stall` has to sit just below it.
   * They were 19 and 42, which is a contradiction: at 19 m/s the wing made
   * (19/42)² = 0.2 g, so the real stall speed was 42 and the plane could reach
   * only 25 on the runway. It drove up and down and never rotated.
   */
  cruise: 30,
  vMax: 46,
  stall: 22,
  // Wing. CL_CRUISE is what the wing is trimmed for at `cruise`, so the lift
  // scale below follows from the weight instead of being hand-tuned.
  clCruise: 0.45,
  // Camber sits just under the trimmed coefficient, so with the nose on the
  // flight path the wing very nearly carries the weight on its own. At 0.06 it
  // carried 0.15 g and the aircraft simply could not hold altitude at any
  // attitude the elevator could reach.
  cl0: 0.42,
  clAlpha: 4.6,                     // per radian
  aoaStall: 0.28,                   // ~16°
  // Collider sits *above* the wheels, clear of the ground — see `settleOnGear`.
  colliderY: 0.4,
  colliderHalfY: 0.95,
  gearHeight: 1.6,                  // body centre height with the wheels down
  groundFriction: 0.2,
  // Rolling resistance. This sets the top ground speed (thrust/mass ÷ rollDrag),
  // so it has to leave plenty of headroom over the speed at which the wing
  // makes 1 g: at 0.5 the plane topped out at 21 m/s and could never reach the
  // 42 m/s it needs to fly, so it just drove up and down the runway.
  rollDrag: 0.05,
  rotateSpeed: 34,                  // ground speed at which the gear lets go
  // Elevator authority is deliberately modest against heavy rate damping: at
  // 17000/9000 a held back-stick zoomed the aircraft to 110 m, stalled it, and
  // dropped it back onto the runway in a violent phugoid. Calm beats sharp for
  // something flown on a keyboard.
  pitchTorque: 8500,
  rollTorque: 22000,
  pitchDamp: 17000,
  // Weathercock: how hard the tail pulls the nose onto the flight path. This is
  // the single most stabilising term in the model — see fixedUpdate.
  weathercock: 26000,
  yawFromRoll: 0.6,                 // banked turns yaw without a rudder pedal
  angularDamping: 2.2,
  linearDamping: 0.06,
  wheelY: -1.6,
};

const HELI = {
  mass: 1100,
  halfExtents: [1.4, 1.6, 4.0],
  thrust: 0,                         // collective is handled separately
  cruise: 0,
  vMax: 42,
  stall: 0,
  colliderY: 0.5,
  colliderHalfY: 1.2,
  gearHeight: 1.6,                  // skids
  groundFriction: 0.4,
  pitchTorque: 15000,
  rollTorque: 15000,
  yawTorque: 12000,
  angularDamping: 4.2,
  linearDamping: 0.9,
  wheelY: -1.5,
};

/* ── meshes ───────────────────────────────────────────────────────────────── */

function planeGeometry() {
  const parts = [];
  const box = (w, h, d, x, y, z, c, ry = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    parts.push(paintGeometry(g, c));
  };
  // fuselage, nose to tail along +Z
  box(1.5, 1.4, 8.2, 0, 0, 0, '#e8ecf1');
  box(1.1, 1.0, 1.6, 0, 0.05, 4.5, '#d9dee5');            // nose cone
  box(1.25, 0.85, 2.4, 0, 0.42, 1.5, '#7fb4d8');          // canopy
  box(11.2, 0.22, 1.9, 0, 0.15, 0.6, '#dfe4ea');          // main wing
  box(11.2, 0.1, 0.4, 0, 0.05, 1.5, '#c2c8d0');           // leading edge
  box(4.2, 0.2, 1.1, 0, 0.5, -3.5, '#dfe4ea');            // tailplane
  box(0.2, 2.0, 1.5, 0, 1.2, -3.6, '#dfe4ea');            // fin
  box(0.22, 1.1, 0.6, 0, 1.9, -3.6, '#c0392b');           // fin flash
  // engine + prop hub
  box(1.3, 1.2, 0.7, 0, 0, 4.9, '#39414a');
  // struts and wheels
  for (const s of [-1, 1]) {
    box(0.16, 1.0, 0.16, s * 1.7, -0.7, 0.9, '#4a5158');
    box(0.5, 0.5, 0.5, s * 1.7, -1.3, 0.9, '#1b1f24');
  }
  box(0.14, 0.8, 0.14, 0, -0.6, -3.2, '#4a5158');
  box(0.4, 0.4, 0.4, 0, -1.1, -3.2, '#1b1f24');
  return mergeGeometries(parts);
}

function heliGeometry() {
  const parts = [];
  const box = (w, h, d, x, y, z, c) => {
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y, z);
    parts.push(paintGeometry(g, c));
  };
  box(2.2, 2.0, 4.4, 0, 0, 0.4, '#2f4a5e');
  box(1.9, 1.4, 1.5, 0, 0.2, 2.7, '#8fd0ea');             // canopy glass
  box(0.6, 0.6, 4.6, 0, 0.5, -3.4, '#2f4a5e');            // tail boom
  box(0.18, 1.5, 0.9, 0, 1.4, -5.3, '#27404f');           // tail fin
  box(1.6, 0.5, 1.2, 0, 1.2, 0.2, '#27404f');             // rotor deck
  box(0.34, 0.9, 0.34, 0, 1.7, 0.2, '#1d2b35');           // mast
  for (const s of [-1, 1]) {
    box(0.2, 0.7, 0.2, s * 0.9, -1.1, 1.2, '#3a444d');    // skid legs
    box(0.2, 0.7, 0.2, s * 0.9, -1.1, -0.8, '#3a444d');
    box(0.26, 0.22, 4.6, s * 0.9, -1.5, 0.3, '#222a31');  // skids
  }
  return mergeGeometries(parts);
}

function rotorGeometry(span, thickness = 0.14) {
  const parts = [];
  for (let i = 0; i < 2; i++) {
    const g = new THREE.BoxGeometry(span, 0.07, thickness);
    g.rotateY((i * Math.PI) / 2);
    parts.push(paintGeometry(g, '#20242a'));
  }
  return mergeGeometries(parts);
}

/* ── controller ───────────────────────────────────────────────────────────── */

/**
 * @param {'plane'|'heli'} kind
 * @param {{x:number,z:number,y?:number,yaw?:number}} spawn
 */
export function createFlyer(engine, physics, audio, kind, spawn) {
  const { RAPIER, world } = physics;
  const P = kind === 'plane' ? PLANE : HELI;

  const group = new THREE.Group();
  group.name = kind;
  engine.scene.add(group);

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.35 });
  const bodyGeo = kind === 'plane' ? planeGeometry() : heliGeometry();
  const bodyMesh = new THREE.Mesh(bodyGeo, mat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  group.add(bodyMesh);

  // Spinning bits. The plane gets a prop disc, the helicopter a main and tail
  // rotor; both are driven off the same `spin` accumulator below.
  const rotorGeo = kind === 'plane' ? rotorGeometry(3.0, 0.5) : rotorGeometry(13.0);
  const rotor = new THREE.Mesh(rotorGeo, mat);
  if (kind === 'plane') {
    rotor.position.set(0, 0, 5.35);
    rotor.rotation.x = Math.PI / 2;              // prop disc faces forward
  } else {
    rotor.position.set(0, 2.2, 0.2);
  }
  group.add(rotor);

  let tailRotor = null;
  if (kind === 'heli') {
    tailRotor = new THREE.Mesh(rotorGeometry(2.4), mat);
    tailRotor.position.set(0.4, 1.4, -5.3);
    tailRotor.rotation.z = Math.PI / 2;
    group.add(tailRotor);
  }

  const seat = new THREE.Group();
  seat.position.set(kind === 'plane' ? 0 : 0, kind === 'plane' ? -0.42 : -0.5, kind === 'plane' ? 1.4 : 1.4);
  seat.scale.setScalar(0.62);
  group.add(seat);

  const navL = new THREE.Mesh(new THREE.SphereGeometry(0.16, 6, 5), new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
  const navR = new THREE.Mesh(new THREE.SphereGeometry(0.16, 6, 5), new THREE.MeshBasicMaterial({ color: 0x33ff66 }));
  const halfSpan = kind === 'plane' ? 5.6 : 1.2;
  navL.position.set(-halfSpan, 0.2, 0.6);
  navR.position.set(halfSpan, 0.2, 0.6);
  group.add(navL, navR);

  /* ── body ──────────────────────────────────────────────────────────────── */

  const [hx, hzOnly, hz] = P.halfExtents;
  const hy = P.colliderHalfY ?? hzOnly;
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawn.x, spawn.y ?? 3, spawn.z)
      .setRotation(physics.quatY(spawn.yaw ?? 0))
      .setLinearDamping(P.linearDamping)
      .setAngularDamping(P.angularDamping)
      .setCanSleep(false)
      .setCcdEnabled(true),
  );
  /**
   * Mass via collider *density*, computed from the box volume, not via
   * `setAdditionalMass` on a zero-density collider. That combination left the
   * body effectively massless, so every force produced absurd acceleration —
   * the plane hit 700 m/s on a 400 m runway — and none of the force numbers
   * above meant anything. Deriving the density keeps `P.mass` authoritative.
   */
  const volume = 8 * hx * hy * hz;
  const collider = world.createCollider(
    RAPIER.ColliderDesc.cuboid(hx, hy, hz)
      .setTranslation(0, P.colliderY, 0)
      .setDensity(P.mass / volume)
      // Aircraft roll on wheels or sit on skids; a 0.7 belly gave the plane
      // 13.9 kN of static friction against 9.8 kN of thrust, so it simply never
      // moved off the mark no matter how long you held the throttle.
      .setFriction(P.groundFriction)
      .setRestitution(0.05),
    body,
  );
  physics.tag(collider, { kind });

  /**
   * Lift scale, derived rather than tuned: at `cruise`, flying at the trimmed
   * coefficient, lift has to exactly carry the weight. Change the mass or the
   * cruise speed and this follows instead of going stale.
   */
  const LIFT_Q = kind === 'plane'
    ? (P.mass * G) / (P.cruise * P.cruise * P.clCruise)
    : 0;
  const DRAG_K = kind === 'plane' ? P.thrust / (P.vMax * P.vMax) : 0;

  const st = {
    kind,
    occupied: false,
    throttle: kind === 'heli' ? 0.5 : 0,
    airspeed: 0,
    altitude: 0,
    vspeed: 0,
    stalled: false,
    aoa: 0,
    grounded: true,
    recoveries: 0,
    rpm: 0,
  };

  const _q = new THREE.Quaternion();
  const _fwd = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _vel = new THREE.Vector3();
  const _f = new THREE.Vector3();
  const _t = new THREE.Vector3();
  const _euler = new THREE.Euler();
  const _vd0 = new THREE.Vector3();
  const _axis = new THREE.Vector3();
  const _avv = new THREE.Vector3();
  const _recover = { x: 0, z: 0 };
  let spin = 0;

  function readBasis() {
    const r = body.rotation();
    _q.set(r.x, r.y, r.z, r.w);
    _fwd.set(0, 0, 1).applyQuaternion(_q);
    _up.set(0, 1, 0).applyQuaternion(_q);
    _right.set(1, 0, 0).applyQuaternion(_q);
    const v = body.linvel();
    _vel.set(v.x, v.y, v.z);
  }

  const _down = new THREE.Vector3(0, -1, 0);
  const _rayFrom = new THREE.Vector3();

  /** Surface height directly under the aircraft, or null if there is nothing. */
  function groundBelow() {
    const t = body.translation();
    _rayFrom.set(t.x, t.y + 3, t.z);
    const hit = physics.raycast(_rayFrom, _down, 240, undefined, body);
    return hit ? _rayFrom.y - hit.distance : null;
  }

  /**
   * Undercarriage, as a hard constraint rather than a resting contact.
   *
   * Letting the collider sit on the ground did not work: Rapier's contact solver
   * zeroed the tangential velocity every step, so neither thrust nor an explicit
   * setLinvel could get the plane rolling — full power for nineteen seconds moved
   * it under two metres. The car avoids this entirely by riding on suspension
   * raycasts with its chassis in mid-air, so the aircraft does the same. The
   * collider is lifted clear of the ground (P.colliderY) and this holds the body
   * at gear height, which leaves horizontal motion completely unimpeded while
   * still colliding with buildings, the viaduct and the terrain.
   */
  const _gq = new THREE.Quaternion();
  const _ge = new THREE.Euler();

  function settleOnGear() {
    const gh = groundBelow();
    if (gh == null) return false;
    const t = body.translation();
    const rest = gh + P.gearHeight;
    // The escape band has to be smaller than one step's worth of climb, or the
    // constraint keeps snapping the aircraft back down and it can never take
    // off: at 5 m/s a step gains 0.09 m, so 0.25 m pinned it to the runway.
    const lv = body.linvel();
    // Release on *upward velocity*, not only on height. A position-only test
    // could not let the aircraft go: at lift-off it climbs 0.016 m per step,
    // which never clears a 0.02 m band, so it sat on the runway at full power
    // with the wing making three g.
    if (t.y > rest + 0.02 || lv.y > 0.4) return false;
    body.setTranslation({ x: t.x, y: rest, z: t.z }, true);
    if (lv.y < 0) body.setLinvel({ x: lv.x, y: 0, z: lv.z }, true);

    /**
     * Hold the attitude, which is the other half of what an undercarriage does.
     *
     * Left free, the aircraft could roll on the runway, and once it had any roll
     * at all the elevator's torque — applied about the wing axis — acquired a
     * vertical component and started yawing it. The plane wandered off the
     * centreline, off the apron and eventually off the island onto the seabed.
     * Wheels do not permit that: roll is pinned to zero, pitch is limited to
     * what the tail can reach, and yaw only changes when steered.
     */
    const r = body.rotation();
    _gq.set(r.x, r.y, r.z, r.w);
    _ge.setFromQuaternion(_gq, 'YXZ');
    _ge.z = 0;
    _ge.x = clamp(_ge.x, -0.05, 0.30);          // nose-up authority on the gear
    _gq.setFromEuler(_ge);
    body.setRotation({ x: _gq.x, y: _gq.y, z: _gq.z, w: _gq.w }, true);
    /**
     * Keep the pitch rate, kill the roll rate, damp the yaw rate.
     *
     * Zeroing the world x and z components looked equivalent and was not: for an
     * aircraft lined up along +X, the *pitch* axis IS world Z, so that zeroed
     * the elevator every step and the nose could never come up. Decompose into
     * the body's own axes instead — that is where roll, pitch and yaw actually
     * live.
     */
    const av = body.angvel();
    _avv.set(av.x, av.y, av.z);
    const pitchRate = _avv.dot(_right);
    const yawRate = _avv.y;
    _avv.copy(_right).multiplyScalar(pitchRate);
    _avv.y += yawRate * 0.4;                    // some nosewheel authority
    body.setAngvel({ x: _avv.x, y: _avv.y, z: _avv.z }, true);
    return true;
  }

  function fixedUpdate(dt, cmd) {
    /**
     * Impulses, not forces. `addForce` measured as producing essentially no
     * acceleration on these bodies — a 9.8 kN force over ten steps moved the
     * plane 0.005 m/s where the arithmetic says 0.18 — while an equivalent
     * `applyImpulse` matched theory to three figures (9 kN·s on 900 kg → 8.87
     * m/s). Impulse = force × dt is the same physics, so everything below is
     * expressed as a force and converted once, here, where it is applied.
     */
    readBasis();
    const t = body.translation();
    st.altitude = t.y;
    st.vspeed = _vel.y;
    st.grounded = settleOnGear();

    const c = st.occupied ? cmd : { moveX: 0, moveY: 0, throttleUp: false, throttleDown: false };

    // Throttle / collective. Held keys ramp it rather than snapping, so the
    // aircraft is flyable with a keyboard.
    const rate = kind === 'plane' ? 0.55 : 0.9;
    if (c.throttleUp) st.throttle = clamp(st.throttle + rate * dt, 0, 1);
    if (c.throttleDown) st.throttle = clamp(st.throttle - rate * dt, 0, 1);
    if (!st.occupied) st.throttle = damp(st.throttle, 0, 1.5, dt);

    const forwardSpeed = _vel.dot(_fwd);
    st.airspeed = _vel.length();

    if (kind === 'plane') {
      st.stalled = forwardSpeed < P.stall;

      /**
       * Ground roll is driven through velocity, not thrust.
       *
       * Pushing a resting box along the ground does not work: the contact
       * solver absorbs almost all of a tangential impulse, so 9.8 kN of thrust
       * accelerated the plane to 1.4 m/s over nineteen seconds of full power.
       * Wheels are not a box sliding on its belly, so while the undercarriage is
       * down this behaves like the car's wheel controller — forward speed is
       * integrated directly and sideways scrub is killed off. Lift still comes
       * from the aerodynamic path below, so the aircraft rotates and leaves the
       * ground on its own once it is fast enough.
       */
      if (st.grounded) {
        const lv = body.linvel();
        // Roll along the nose's *horizontal* heading. Using the full 3-D nose
        // vector bled speed away the moment you raised the nose to rotate,
        // because the aircraft cannot climb while the gear is still down.
        const fh = Math.hypot(_fwd.x, _fwd.z) || 1;
        const fx = _fwd.x / fh, fz = _fwd.z / fh;
        const groundSpeed = _vel.x * fx + _vel.z * fz;
        const lat = _vel.x * fz - _vel.z * fx;      // sideways scrub
        const roll = groundSpeed
          + (P.thrust / P.mass) * st.throttle * dt
          - groundSpeed * P.rollDrag * dt;
        /**
         * Assisted rotation.
         *
         * Left to the aerodynamics alone, the ground-to-air transition was not
         * reliable: whether a given take-off run got airborne depended on frame
         * timing, and repeat runs of the same inputs disagreed — sometimes a
         * climb, sometimes a stall halfway down the runway. Since the gear
         * constraint has to pin the attitude to keep the aircraft on the
         * centreline, and that same pinning limits how much angle of attack the
         * elevator can reach, the two requirements are in direct conflict on the
         * ground.
         *
         * So rotation is explicit: past `rotateSpeed` the aircraft unsticks with
         * a positive climb rate and the aerodynamic model takes over from there.
         * It is a deliberate arcade concession, in the one place where the honest
         * simulation would not behave.
         */
        const lifting = roll > P.rotateSpeed;
        body.setLinvel({
          x: fx * roll + fz * lat * 0.1,
          y: lifting ? Math.max(lv.y, 6.5) : lv.y,
          z: fz * roll - fx * lat * 0.1,
        }, true);
        if (lifting) st.grounded = false;
      }

      // Thrust along the nose — airborne only; on the ground the roll above owns it.
      _f.copy(_fwd).multiplyScalar(st.grounded ? 0 : P.thrust * st.throttle);
      // Flight-path direction, needed by both the lift and the tail below.
      if (st.airspeed > 0.001) _vd0.copy(_vel).multiplyScalar(1 / st.airspeed);
      else _vd0.copy(_fwd);

      /**
       * Lift from *angle of attack*, not from speed alone.
       *
       * Speed-only lift cannot trim. Capping it at a g-limit was tried and does
       * not help: the cap is reached at 41 m/s while thrust drives the aircraft
       * to 60, so it sat permanently at 1.9 g, permanently climbing, until it
       * stalled — 264 m up, then a dive to the ground, over and over on one
       * throttle setting.
       *
       * With lift tied to the angle between the nose and the flight path, the
       * loop closes: excess speed lets the tail pull the nose onto the path, AoA
       * falls, lift falls, and the climb stops. `CL_CRUISE` is the coefficient
       * the wing is trimmed for, so LIFT_Q follows from the weight rather than
       * being tuned by hand.
       */
      const aoa = st.airspeed > 4 ? Math.asin(clamp(-_vd0.dot(_up), -1, 1)) : 0;
      st.aoa = aoa;
      // Linear up to the stall break, then falling away sharply past it.
      const clLinear = P.cl0 + P.clAlpha * aoa;
      const cl = aoa > P.aoaStall
        ? Math.max(0, (P.cl0 + P.clAlpha * P.aoaStall) - (aoa - P.aoaStall) * P.clAlpha * 2.2)
        : clamp(clLinear, -0.7, 2.0);
      st.stalled = aoa > P.aoaStall || forwardSpeed < P.stall;
      _f.addScaledVector(_up, LIFT_Q * st.airspeed * st.airspeed * cl);

      // Quadratic drag opposing motion, plus a slice of induced drag so hauling
      // the nose up costs airspeed instead of being free.
      if (st.airspeed > 0.01) {
        const induced = 1 + Math.abs(c.moveY) * 1.4;
        _f.addScaledVector(_vel, -DRAG_K * st.airspeed * induced);
      }
      body.applyImpulse({ x: _f.x * dt, y: _f.y * dt, z: _f.z * dt }, true);

      // Control authority rises with airspeed and vanishes when slow. On the
      // ground it comes off the horizontal roll speed, because a nose-high
      // attitude shrinks the 3-D forward component and would fade the elevator
      // out exactly when you are trying to rotate.
      const gs = Math.hypot(_vel.x, _vel.z);
      const auth = clamp((st.grounded ? gs : forwardSpeed) / P.cruise, 0, 1.15);
      _t.copy(_right).multiplyScalar(-c.moveY * P.pitchTorque * auth);
      if (!st.grounded) {
        // Ailerons and the bank-to-yaw coupling are airborne only: with the
        // wheels down the undercarriage holds the aircraft level, and coupling
        // yaw to any residual bank walked it off the centreline.
        _t.addScaledVector(_fwd, -c.moveX * P.rollTorque * auth);
        const bank = Math.atan2(_right.y, Math.hypot(_right.x, _right.z));
        _t.addScaledVector(_up, -bank * P.rollTorque * P.yawFromRoll * auth);
      } else {
        // Nosewheel steering instead.
        _t.addScaledVector(_up, -c.moveX * P.pitchTorque * 0.5 * clamp(gs / 20, 0, 1));
      }
      /**
       * Weathercock stability — what a tailplane and fin actually do.
       *
       * Without it the airframe keeps whatever attitude it was left in while the
       * velocity vector swings around underneath, so the angle of attack takes
       * enormous excursions and the aircraft porpoises: measured climbing to
       * 264 m, stalling, diving to the ground and back, all on one throttle
       * setting. Torquing the nose toward the direction of travel closes that
       * loop, and it is why the aircraft now settles into a climb or a glide
       * instead of oscillating between them.
       */
      if (!st.grounded && st.airspeed > 6) {
        _axis.crossVectors(_fwd, _vd0);         // sine of the misalignment
        _t.addScaledVector(_axis, P.weathercock * clamp(st.airspeed / P.cruise, 0, 2));
      }

      /**
       * Auto-trim. With the stick centred, nudge the pitch toward level flight.
       * A real pilot is holding an attitude continuously; a keyboard cannot, so
       * without this the aircraft drifts into a climb or a dive the moment you
       * stop pressing anything, which on a keyboard reads as broken rather than
       * as realistic.
       */
      if (!st.grounded && !c.moveY && st.airspeed > 12) {
        const wanted = clamp(-_vel.y * 0.09, -0.22, 0.22);   // target flight-path angle
        _t.addScaledVector(_right, -wanted * P.pitchTorque * 1.6);
      }

      // Pitch damping, so full back stick settles into a climb instead of
      // looping the aircraft over and over.
      const av = body.angvel();
      _t.x -= av.x * P.pitchDamp;
      _t.y -= av.y * P.pitchDamp * 0.5;
      _t.z -= av.z * P.pitchDamp;
      body.applyTorqueImpulse({ x: _t.x * dt, y: _t.y * dt, z: _t.z * dt }, true);
    } else {
      // Helicopter: collective along the rotor axis, plus cyclic tilt.
      const hover = P.mass * G;
      _f.copy(_up).multiplyScalar(hover * (0.4 + st.throttle * 0.85));
      if (st.airspeed > 0.01) _f.addScaledVector(_vel, -st.airspeed * 7.5);
      body.applyImpulse({ x: _f.x * dt, y: _f.y * dt, z: _f.z * dt }, true);

      _t.copy(_right).multiplyScalar(-c.moveY * P.pitchTorque);
      _t.addScaledVector(_up, -c.moveX * P.yawTorque);
      // Self-level: bleed off roll and pitch so it does not tumble.
      _euler.setFromQuaternion(_q, 'YXZ');
      _t.addScaledVector(_fwd, -_euler.z * P.rollTorque * 0.9);
      if (!c.moveY) _t.addScaledVector(_right, _euler.x * P.pitchTorque * 0.5);
      body.applyTorqueImpulse({ x: _t.x * dt, y: _t.y * dt, z: _t.z * dt }, true);
      st.stalled = false;
    }

    // Ceiling: bleed upward velocity rather than teleporting.
    if (t.y > CEILING_Y - 40) {
      const v = body.linvel();
      if (v.y > 0) body.setLinvel({ x: v.x, y: v.y * 0.9, z: v.z }, true);
    }

    st.rpm = kind === 'plane'
      ? clamp(st.throttle * 0.7 + st.airspeed / P.vMax * 0.4, 0, 1)
      : clamp(0.35 + st.throttle * 0.65, 0, 1);

    // The 'air' envelope while flying, but a *grounded* aircraft has to be on the
    // island — otherwise one that trundles off the apron ends up parked on the
    // seabed, which counts as in-bounds for something that is meant to be able
    // to fly out over the water.
    if (outOfBounds(t.x, t.y, t.z, st.grounded ? 'land' : 'air')) {
      recoveryPoint(t.x, t.z, _recover);
      respawn(_recover.x, _recover.z, heading());
      st.recoveries++;
    }
  }

  function render(dt, night) {
    const t = body.translation();
    const r = body.rotation();
    group.position.set(t.x, t.y, t.z);
    group.quaternion.set(r.x, r.y, r.z, r.w);

    spin += dt * (kind === 'plane' ? 40 : 34) * (0.25 + st.rpm);
    if (kind === 'plane') rotor.rotation.z = spin;
    else {
      rotor.rotation.y = spin;
      if (tailRotor) tailRotor.rotation.x = spin * 1.3;
    }
    const on = night > 0.25 || st.occupied ? 1 : 0.35;
    navL.material.color.setRGB(on, 0.08 * on, 0.06 * on);
    navR.material.color.setRGB(0.08 * on, on, 0.2 * on);
  }

  function heading() {
    readBasis();
    return Math.atan2(_fwd.x, _fwd.z);
  }

  /** Where to step out. Aircraft are entered and left on the ground, beside them. */
  const _exit = new THREE.Vector3();
  function exitPoint(out) {
    readBasis();
    const t = body.translation();
    for (const side of [1, -1]) {
      _exit.copy(_right).multiplyScalar(side * (hx + 1.4));
      const x = t.x + _exit.x, z = t.z + _exit.z;
      if (Math.abs(x) < 400 && Math.abs(z) < 400) {
        out.set(x, Math.max(0.6, t.y + P.wheelY), z);
        return out;
      }
    }
    out.set(t.x, t.y + 1.2, t.z);
    return out;
  }

  function respawn(x, z, yaw = 0, y) {
    body.setTranslation({ x, y: y ?? (1.2 - P.wheelY), z }, true);
    body.setRotation(physics.quatY(yaw), true);
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    st.throttle = kind === 'heli' ? 0.5 : 0;
  }
  respawn(spawn.x, spawn.z, spawn.yaw ?? 0, spawn.y);

  return {
    kind, group, seat, body, state: st,
    get position() { const t = body.translation(); return _t.set(t.x, t.y, t.z); },
    fixedUpdate, render, heading, exitPoint, respawn,
    setOccupied(on) { st.occupied = on; },
    dispose() {
      bodyGeo.dispose(); rotorGeo.dispose(); mat.dispose();
      if (tailRotor) tailRotor.geometry.dispose();
      navL.geometry.dispose(); navL.material.dispose();
      navR.geometry.dispose(); navR.material.dispose();
      physics.removeBody(body);
      group.removeFromParent();
    },
  };
}
