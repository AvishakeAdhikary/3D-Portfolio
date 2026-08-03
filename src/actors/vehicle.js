import * as THREE from 'three';
import { clamp, damp, lerp, angleDelta } from '../core/math.js';
import { CELL, GRID, WORLD_EDGE } from '../data/districts.js';

/** Road centre-lines, used by the summon autopilot to stay on tarmac. */
const ROAD_LINES = Array.from({ length: GRID + 1 }, (_, k) => (k - GRID / 2) * CELL);
const nearestLine = (v) => ROAD_LINES.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));

/**
 * Sign that maps steering input onto Rapier's wheel-steering angle. Which way a
 * positive angle turns depends on the axle convention, so `calibrateSteering`
 * measures it once at load and flips this if needed. Afterwards `moveX = +1`
 * always means "turn right", for the player and the autopilot alike.
 */
let WHEEL_SIGN = -1;

/**
 * Drivable car on Rapier's raycast vehicle controller: four suspension rays,
 * engine force on all wheels, speed-scaled steering, a handbrake that drops
 * rear grip, and a body that is a real dynamic rigid body you can roll.
 */

const WHEEL_RADIUS = 0.36;
const SUSPENSION_REST = 0.35;
const MAX_STEER = 0.56;
const MAX_SPEED = 38;          // m/s ≈ 137 km/h
// Split 42/58 front/rear across four wheels, so total drive ≈ 2 × this.
// ~12 kN against ~1170 kg is a hair over 1 g: arcade, but the tyres can hold it.
const ENGINE_FORCE = 6200;
const REVERSE_FORCE = 2600;
const BRAKE_FORCE = 4200;
const HANDBRAKE_FORCE = 3400;

const WHEELS = [
  [0.86, -0.05, 1.45],   // FL
  [-0.86, -0.05, 1.45],  // FR
  [0.86, -0.05, -1.42],  // RL
  [-0.86, -0.05, -1.42], // RR
];

/* ── body mesh ───────────────────────────────────────────────────────────── */

function buildBody(textures, paint = 0xb2333a) {
  const g = new THREE.Group();

  const paintMat = new THREE.MeshStandardMaterial({ color: paint, roughness: 0.28, metalness: 0.62 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x14181d, roughness: 0.55, metalness: 0.35 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0e1c26, roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.62,
  });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xc3ccd6, roughness: 0.22, metalness: 0.9 });
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xfff0cf });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0x5a1116 });

  const add = (mat, w, h, d, x, y, z, rx = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.x = rx;
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
    return m;
  };

  // main volume
  add(paintMat, 1.88, 0.46, 4.24, 0, 0.06, 0);
  add(paintMat, 1.78, 0.26, 1.62, 0, 0.34, 1.24, -0.07);      // bonnet
  add(paintMat, 1.78, 0.24, 1.30, 0, 0.33, -1.42, 0.06);      // boot
  add(darkMat, 1.92, 0.20, 4.28, 0, -0.16, 0);                // sill / underbody

  // greenhouse
  add(paintMat, 1.62, 0.56, 2.10, 0, 0.66, -0.18);
  add(paintMat, 1.50, 0.10, 1.94, 0, 0.98, -0.20);            // roof
  add(glassMat, 1.52, 0.44, 0.10, 0, 0.68, 0.88);             // windscreen
  add(glassMat, 1.46, 0.40, 0.10, 0, 0.68, -1.24);            // rear glass
  add(glassMat, 0.08, 0.40, 1.86, 0.79, 0.68, -0.20);
  add(glassMat, 0.08, 0.40, 1.86, -0.79, 0.68, -0.20);
  add(darkMat, 0.10, 0.56, 0.12, 0.78, 0.66, 0.80);           // A pillars
  add(darkMat, 0.10, 0.56, 0.12, -0.78, 0.66, 0.80);

  // bumpers, arches, details
  add(darkMat, 1.94, 0.30, 0.26, 0, -0.02, 2.14);
  add(darkMat, 1.94, 0.30, 0.26, 0, -0.02, -2.14);
  add(chromeMat, 1.30, 0.12, 0.10, 0, 0.14, 2.20);            // grille bar
  add(darkMat, 1.44, 0.20, 0.14, 0, -0.06, 2.22);
  for (const s of [1, -1]) {
    add(darkMat, 0.18, 0.42, 1.12, s * 0.96, -0.02, 1.45);    // arches
    add(darkMat, 0.18, 0.42, 1.12, s * 0.96, -0.02, -1.42);
    add(darkMat, 0.16, 0.14, 0.30, s * 0.92, 0.60, 0.72);     // mirrors
  }
  add(paintMat, 1.16, 0.07, 0.34, 0, 0.62, -2.02);            // ducktail spoiler
  add(darkMat, 0.10, 0.20, 0.10, 0.50, 0.55, -2.02);
  add(darkMat, 0.10, 0.20, 0.10, -0.50, 0.55, -2.02);

  const headlights = [
    add(lightMat, 0.46, 0.15, 0.10, 0.60, 0.20, 2.19),
    add(lightMat, 0.46, 0.15, 0.10, -0.60, 0.20, 2.19),
  ];
  const taillights = [
    add(tailMat, 0.50, 0.15, 0.10, 0.62, 0.26, -2.19),
    add(tailMat, 0.50, 0.15, 0.10, -0.62, 0.26, -2.19),
  ];

  // interior hints so the cabin isn't hollow
  add(darkMat, 1.5, 0.08, 1.7, 0, 0.30, -0.30);
  add(darkMat, 1.5, 0.30, 0.14, 0, 0.48, 0.62);
  const wheelRim = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.03, 6, 14), chromeMat);
  wheelRim.position.set(0.36, 0.56, 0.42);
  wheelRim.rotation.x = -1.1;
  g.add(wheelRim);

  // headlight cones for night driving
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xffe4b0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, fog: true,
  });
  // Cone apex sits at the lamp, base flares away down the road: −π/2 maps the
  // cone's −Y end onto +Z, and the small offset tips the far end groundwards.
  const beams = [];
  for (const s of [1, -1]) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(2.0, 17, 14, 1, true), beamMat);
    cone.rotation.x = -Math.PI / 2 + 0.045;
    cone.position.set(s * 0.6, 0.18, 10.6);
    cone.renderOrder = 3;
    g.add(cone);
    beams.push(cone);
  }

  const pool = new THREE.Mesh(new THREE.PlaneGeometry(11, 18), new THREE.MeshBasicMaterial({
    map: textures.glow, color: 0xffd9a0, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: true,
  }));
  pool.rotation.x = -Math.PI / 2;
  pool.position.set(0, -0.70, 7.5);
  pool.renderOrder = 3;
  g.add(pool);

  return { group: g, headlights, taillights, beamMat, tailMat, pool, paintMat, materials: [paintMat, darkMat, glassMat, chromeMat, lightMat, tailMat, beamMat] };
}

function buildWheel() {
  const g = new THREE.Group();
  const tyreGeo = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.28, 16);
  tyreGeo.rotateZ(Math.PI / 2);
  const tyre = new THREE.Mesh(tyreGeo, new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.92, metalness: 0.02 }));
  tyre.castShadow = true;
  g.add(tyre);

  const rimGeo = new THREE.CylinderGeometry(WHEEL_RADIUS * 0.62, WHEEL_RADIUS * 0.62, 0.30, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, new THREE.MeshStandardMaterial({ color: 0xb9c2cc, roughness: 0.28, metalness: 0.88 }));
  g.add(rim);

  for (let i = 0; i < 5; i++) {
    const spoke = new THREE.Mesh(
      new THREE.BoxGeometry(0.33, 0.075, WHEEL_RADIUS * 1.1),
      new THREE.MeshStandardMaterial({ color: 0x9aa4af, roughness: 0.3, metalness: 0.85 }),
    );
    spoke.rotation.x = (i / 5) * Math.PI;
    g.add(spoke);
  }
  return g;
}

/* ── controller ──────────────────────────────────────────────────────────── */

export function createVehicle(engine, physics, audio, textures, spawn) {
  const { RAPIER, world } = physics;

  const built = buildBody(textures);
  const group = built.group;
  group.name = 'car';
  engine.scene.add(group);

  const wheels = WHEELS.map(() => {
    const w = buildWheel();
    group.add(w);
    return w;
  });

  const seat = new THREE.Group();
  seat.position.set(0.36, -0.06, -0.12);
  seat.scale.setScalar(0.9);
  group.add(seat);

  const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(spawn.x, spawn.y, spawn.z)
    .setRotation(physics.quatY(spawn.yaw ?? 0))
    .setLinearDamping(0.06)
    .setAngularDamping(0.55)
    .setCanSleep(false)
    .setCcdEnabled(true)
    // ballast under the floor keeps the centre of mass low and the car flat
    .setAdditionalMassProperties(140, { x: 0, y: -0.45, z: 0 }, { x: 90, y: 120, z: 90 }, { x: 0, y: 0, z: 0, w: 1 });

  const chassis = world.createRigidBody(bodyDesc);
  const chassisCollider = world.createCollider(
    RAPIER.ColliderDesc.cuboid(0.94, 0.36, 2.12)
      .setDensity(180)
      .setFriction(0.5)
      .setRestitution(0.08),
    chassis,
  );
  physics.tag(chassisCollider, { kind: 'vehicle' });

  const vc = world.createVehicleController(chassis);
  // Rapier exposes these as accessors, and ships the forward one under a
  // misspelled setter name. Y-up / Z-forward are the defaults anyway; assign
  // whichever spelling this build actually has.
  if ('indexUpAxis' in vc) vc.indexUpAxis = 1;
  if ('setIndexForwardAxis' in vc) vc.setIndexForwardAxis = 2;
  else if ('indexForwardAxis' in vc) vc.indexForwardAxis = 2;
  WHEELS.forEach(([x, y, z]) => {
    vc.addWheel({ x, y, z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, SUSPENSION_REST, WHEEL_RADIUS);
  });
  for (let i = 0; i < 4; i++) {
    vc.setWheelSuspensionStiffness(i, 34);
    vc.setWheelSuspensionCompression(i, 1.05);
    vc.setWheelSuspensionRelaxation(i, 1.35);
    vc.setWheelMaxSuspensionTravel(i, 0.30);
    vc.setWheelMaxSuspensionForce(i, 60000);
    vc.setWheelFrictionSlip(i, i < 2 ? 2.1 : 2.4);
    vc.setWheelSideFrictionStiffness(i, 1.0);
  }

  const notSelf = (c) => c.handle !== chassisCollider.handle;

  const st = {
    speed: 0, kmh: 0, rpm: 0, gear: 1, steer: 0, throttle: 0,
    handbrake: false, occupied: false, airborne: false, lastImpactSpeed: 0,
    skid: 0,
    /** Autopilot (the "call the car" summon). */
    auto: {
      active: false, waypoints: [], index: 0, arriveDist: 5.6,
      elapsed: 0, stuck: 0, reroutes: 0, reverseFor: 0,
      target: new THREE.Vector3(), goal: { x: 0, z: 0 },
      onArrive: null, getTarget: null,
    },
  };

  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _euler = new THREE.Euler();
  const _prevVel = new THREE.Vector3();
  const _vel = new THREE.Vector3();

  /* ── summon: route along the road grid, then drive it ──────────────────── */

  /**
   * Where to actually stop. Driving at the player's own feet does not work —
   * they are usually standing on a pavement behind a kerb the car cannot climb,
   * so it noses into the curb a few metres short and never "arrives". Pull the
   * destination onto the carriageway of whichever road runs closest to them.
   */
  function dropOffFor(to) {
    const lx = nearestLine(to.x), lz = nearestLine(to.z);
    const dx = Math.abs(to.x - lx), dz = Math.abs(to.z - lz);
    const along = (v) => clamp(v, -WORLD_EDGE + 12, WORLD_EDGE - 12);
    // ±5 m keeps us inside the 16 m carriageway with room to spare.
    return dz <= dx
      ? { x: along(to.x), z: lz + clamp(to.z - lz, -5, 5) }
      : { x: lx + clamp(to.x - lx, -5, 5), z: along(to.z) };
  }

  /**
   * L-shaped route that hugs road centre-lines: hop onto the nearer axis,
   * run along it to the junction beside the destination, then close in.
   */
  function buildRoute(from, to) {
    const fx = nearestLine(from.x), fz = nearestLine(from.z);
    const tx = nearestLine(to.x), tz = nearestLine(to.z);
    const clampEdge = (v) => clamp(v, -WORLD_EDGE + 12, WORLD_EDGE - 12);

    const pts = [];
    if (Math.abs(from.x - fx) <= Math.abs(from.z - fz)) {
      pts.push({ x: fx, z: clampEdge(from.z) });   // onto the north–south road
      pts.push({ x: fx, z: tz });                  // along it to the target's cross street
      pts.push({ x: clampEdge(to.x), z: tz });     // along the cross street
    } else {
      pts.push({ x: clampEdge(from.x), z: fz });
      pts.push({ x: tx, z: fz });
      pts.push({ x: tx, z: clampEdge(to.z) });
    }
    pts.push({ x: to.x, z: to.z });

    // Drop waypoints we are already effectively standing on.
    return pts.filter((p, i) => i === pts.length - 1
      || Math.hypot(p.x - from.x, p.z - from.z) > 7);
  }

  /**
   * Send the car driving to `getTarget()` from wherever it currently is.
   * `getTarget` is re-read each step so it tracks a moving player.
   */
  function summon(getTarget, onArrive) {
    const a = st.auto;
    const t = chassis.translation();
    a.getTarget = getTarget;
    a.onArrive = onArrive || null;
    a.target.copy(getTarget());
    a.goal = dropOffFor(a.target);
    a.waypoints = buildRoute({ x: t.x, z: t.z }, a.goal);
    a.index = 0;
    a.elapsed = 0;
    a.stuck = 0;
    a.reroutes = 0;
    a.reverseFor = 0;
    a.active = true;
    rightIfStuck();
  }

  function cancelSummon() {
    st.auto.active = false;
    st.auto.reverseFor = 0;
    st.auto.waypoints = [];
  }

  /** Where the summon is up to, for the HUD. */
  function summonProgress() {
    const a = st.auto;
    if (!a.active) return null;
    const t = chassis.translation();
    return {
      metres: Math.round(Math.hypot(a.target.x - t.x, a.target.z - t.z)),
      leg: a.index + 1,
      legs: a.waypoints.length,
    };
  }

  const _to = { x: 0, z: 0 };

  /** Turn the route into the same {moveX, moveY, handbrake} a player produces. */
  function autopilotCommand(dt) {
    const a = st.auto;
    const t = chassis.translation();
    a.elapsed += dt;

    // Refresh the goal — the player keeps walking.
    if (a.getTarget) {
      const g = a.getTarget();
      if (g.distanceToSquared(a.target) > 64) {
        a.target.copy(g);
        a.goal = dropOffFor(a.target);
        a.waypoints[a.waypoints.length - 1] = { x: a.goal.x, z: a.goal.z };
      }
    }

    const last = a.waypoints.length - 1;
    let wp = a.waypoints[Math.min(a.index, last)];
    _to.x = wp.x - t.x;
    _to.z = wp.z - t.z;
    let dist = Math.hypot(_to.x, _to.z);

    const isFinal = a.index >= last;
    const advanceAt = isFinal ? a.arriveDist : 8.5;

    if (dist < advanceAt && !isFinal) {
      a.index++;
      wp = a.waypoints[Math.min(a.index, last)];
      _to.x = wp.x - t.x;
      _to.z = wp.z - t.z;
      dist = Math.hypot(_to.x, _to.z);
    }

    const speed = st.speed;
    const err = angleDelta(heading(), Math.atan2(_to.x, _to.z));

    // Arrived: park it.
    if (isFinal && dist <= a.arriveDist && Math.abs(speed) < 0.8) {
      a.active = false;
      a.onArrive?.();
      return { moveX: 0, moveY: 0, handbrake: true };
    }

    // Give up rather than circle forever.
    if (a.elapsed > 60) {
      a.active = false;
      a.onArrive?.('timeout');
      return { moveX: 0, moveY: 0, handbrake: true };
    }

    // Backing out of a wedge: reverse away from whatever we are nosed into,
    // steering the opposite way so the nose swings clear.
    if (a.reverseFor > 0) {
      a.reverseFor -= dt;
      return { moveX: -Math.sign(err || 1) * 0.8, moveY: -0.75, handbrake: false };
    }

    // Wedged against something — reverse, re-route, and finally give up.
    if (Math.abs(speed) < 0.6) {
      a.stuck += dt;

      // Blocked but already within walking distance? That is an arrival, not a
      // failure. Anything else and the car re-routes around its own bumper
      // forever a few metres from the kerb.
      const toPlayer = Math.hypot(a.target.x - t.x, a.target.z - t.z);
      if (a.stuck > 1.0 && toPlayer < 15) {
        a.active = false;
        a.onArrive?.();
        return { moveX: 0, moveY: 0, handbrake: true };
      }

      if (a.stuck > 1.8) {
        a.stuck = 0;
        if (a.reroutes < 4) {
          a.reroutes++;
          rightIfStuck();
          a.reverseFor = 1.1;
          a.waypoints = buildRoute({ x: t.x, z: t.z }, a.target);
          a.index = 0;
          return { moveX: 0, moveY: -0.6, handbrake: false };
        }
        a.active = false;
        a.onArrive?.('stuck');
        return { moveX: 0, moveY: 0, handbrake: true };
      }
    } else {
      a.stuck = 0;
    }

    // err > 0 means the waypoint is to the right; moveX = +1 is right.
    const steer = clamp(err / 0.55, -1, 1);

    // Slow into corners and into the final approach.
    const braking = dist - a.arriveDist;
    const stopping = isFinal && braking < (speed * speed) / 9;
    const sharp = Math.abs(err) > 0.9;

    let throttle;
    if (Math.abs(err) > 2.2 && Math.abs(speed) < 2.5) {
      throttle = -0.55;                       // nose-in: back up and swing round
    } else if (stopping) {
      throttle = 0;                           // brakeOverride does the stopping
    } else {
      throttle = isFinal ? clamp(dist / 26, 0.28, 0.72) : (sharp ? 0.42 : 0.9);
    }

    return {
      moveX: steer,
      moveY: throttle,
      handbrake: false,
      // Hard stop if the player wanders into our path.
      brakeOverride: stopping || (isFinal && dist < a.arriveDist + 1.5),
    };
  }

  function fixedUpdate(dt, cmd) {
    const speed = vc.currentVehicleSpeed();
    st.speed = speed;

    let drivingInput;
    if (st.occupied) drivingInput = cmd;
    else if (st.auto.active) drivingInput = autopilotCommand(dt);
    else drivingInput = { moveX: 0, moveY: 0, handbrake: false };

    const forwardWanted = drivingInput.moveY;

    // steering falls off with speed so the car isn't twitchy at 120 km/h
    const steerLimit = MAX_STEER * lerp(1, 0.34, clamp(Math.abs(speed) / 26, 0, 1));
    const steerTarget = WHEEL_SIGN * drivingInput.moveX * steerLimit;
    st.steer = damp(st.steer, steerTarget, 11, dt);

    let engineForce = 0;
    let brake = 0;

    if (drivingInput.brakeOverride) {
      brake = BRAKE_FORCE;               // autopilot's final approach
    } else if (forwardWanted > 0.05) {
      if (speed < -0.8) brake = BRAKE_FORCE;
      else engineForce = ENGINE_FORCE * forwardWanted * clamp(1 - Math.abs(speed) / MAX_SPEED, 0, 1);
    } else if (forwardWanted < -0.05) {
      if (speed > 0.8) brake = BRAKE_FORCE;
      else engineForce = -REVERSE_FORCE * -forwardWanted * clamp(1 - Math.abs(speed) / 14, 0, 1);
    } else {
      brake = (st.occupied || st.auto.active) ? 240 : 900;   // engine braking / parked
    }

    st.handbrake = !!drivingInput.handbrake;

    for (let i = 0; i < 4; i++) {
      vc.setWheelSteering(i, i < 2 ? st.steer : 0);
      vc.setWheelEngineForce(i, i < 2 ? engineForce * 0.42 : engineForce * 0.58);
      const hb = st.handbrake && i >= 2 ? HANDBRAKE_FORCE : 0;
      vc.setWheelBrake(i, Math.max(brake, hb));
      vc.setWheelSideFrictionStiffness(i, st.handbrake && i >= 2 ? 0.32 : 1.0);
      vc.setWheelFrictionSlip(i, st.handbrake && i >= 2 ? 0.9 : (i < 2 ? 2.1 : 2.4));
    }

    vc.updateVehicle(dt, undefined, undefined, notSelf);

    // collision feel: a sudden velocity change is an impact
    const lv = chassis.linvel();
    _vel.set(lv.x, lv.y, lv.z);
    const dv = _vel.distanceTo(_prevVel);
    st.lastImpactSpeed = dv > 2.6 ? dv : 0;
    _prevVel.copy(_vel);

    let grounded = 0;
    for (let i = 0; i < 4; i++) if (vc.wheelIsInContact(i)) grounded++;
    st.airborne = grounded === 0;

    st.throttle = Math.abs(engineForce) / ENGINE_FORCE;
    st.kmh = Math.abs(speed) * 3.6;
    st.gear = clamp(Math.floor(st.kmh / 26) + 1, 1, 6);
    const gearSpan = 26;
    st.rpm = clamp((st.kmh % gearSpan) / gearSpan * 0.72 + 0.16 + st.throttle * 0.12, 0, 1);
    if (st.kmh < 1) st.rpm = 0.1 + st.throttle * 0.5;

    const slip = st.handbrake && Math.abs(speed) > 4 ? 1 : 0;
    st.skid = damp(st.skid, slip, 6, dt);
  }

  /* ── presentation ─────────────────────────────────────────────────────── */

  let skidTimer = 0;

  function render(dt, night) {
    const t = chassis.translation();
    const r = chassis.rotation();
    group.position.set(t.x, t.y, t.z);
    group.quaternion.set(r.x, r.y, r.z, r.w);

    for (let i = 0; i < 4; i++) {
      const conn = vc.wheelChassisConnectionPointCs(i);
      const susp = vc.wheelSuspensionLength(i) ?? SUSPENSION_REST;
      const w = wheels[i];
      if (conn) w.position.set(conn.x, conn.y - susp, conn.z);
      _euler.set(vc.wheelRotation(i) ?? 0, vc.wheelSteering(i) ?? 0, 0, 'YXZ');
      w.quaternion.setFromEuler(_euler);
    }

    // lights
    const lightsOn = night > 0.35;
    built.beamMat.opacity = lightsOn ? 0.018 + night * 0.032 : 0;
    built.pool.material.opacity = lightsOn ? 0.11 * night : 0;
    built.headlights.forEach((h) => h.material.color.setRGB(1, 0.94, 0.82).multiplyScalar(lightsOn ? 1 : 0.42));
    const braking = st.occupied && (st.handbrake || (st.speed > 0.5 && st.throttle < 0.05));
    built.tailMat.color.setHex(braking ? 0xff2b32 : (lightsOn ? 0x7d1620 : 0x390d11));

    if (st.skid > 0.4 && Math.abs(st.speed) > 5) {
      skidTimer -= dt;
      if (skidTimer <= 0) { audio.skid(); skidTimer = 0.22; }
    }
  }

  function setOccupied(on) {
    st.occupied = on;
    if (!on) { st.steer = 0; }
  }

  const _dir = new THREE.Vector3();
  const _from = new THREE.Vector3();

  /**
   * A clear spot beside the car to step out into. Tries the driver's door,
   * then the passenger side, then straight up onto the roof — so you can never
   * be deposited inside a wall.
   */
  function exitPoint(out) {
    const r = chassis.rotation();
    const t = chassis.translation();
    _quat.set(r.x, r.y, r.z, r.w);

    for (const side of [1, -1]) {
      _dir.set(side, 0, 0).applyQuaternion(_quat).normalize();
      _from.set(t.x, t.y + 0.35, t.z);
      const hit = physics.raycast(_from, _dir, 2.4, chassisCollider);
      if (!hit || hit.distance > 2.2) {
        out.set(_from.x + _dir.x * 1.9, t.y + 0.2, _from.z + _dir.z * 1.9);
        return out;
      }
    }
    out.set(t.x, t.y + 1.6, t.z);
    return out;
  }

  function heading() {
    const r = chassis.rotation();
    _quat.set(r.x, r.y, r.z, r.w);
    _pos.set(0, 0, 1).applyQuaternion(_quat);
    return Math.atan2(_pos.x, _pos.z);
  }

  function respawn(x, z, yaw = 0) {
    chassis.setTranslation({ x, y: 1.2, z }, true);
    chassis.setRotation(physics.quatY(yaw), true);
    chassis.setLinvel({ x: 0, y: 0, z: 0 }, true);
    chassis.setAngvel({ x: 0, y: 0, z: 0 }, true);
    _prevVel.set(0, 0, 0);
  }

  /** Flip an upside-down car back over. Also used when the autopilot re-routes. */
  function rightIfStuck() {
    const r = chassis.rotation();
    _quat.set(r.x, r.y, r.z, r.w);
    const up = _dir.set(0, 1, 0).applyQuaternion(_quat);
    if (up.y < 0.35) {
      const t = chassis.translation();
      chassis.setTranslation({ x: t.x, y: t.y + 1.4, z: t.z }, true);
      chassis.setRotation(physics.quatY(heading()), true);
      chassis.setAngvel({ x: 0, y: 0, z: 0 }, true);
      return true;
    }
    return false;
  }

  /**
   * Drive the car in a full-lock circle on an empty stretch of promenade and
   * see which way it actually turns, then fix `WHEEL_SIGN` so that `moveX = +1`
   * is "right". Cheaper than reasoning about Rapier's axle convention, and it
   * cannot silently rot if that convention ever changes.
   */
  function calibrateSteering(stepWorld) {
    const wasOccupied = st.occupied;
    const probeYaw = 0;
    const cmd = { moveX: 1, moveY: 1, handbrake: false };

    const run = () => {
      chassis.setTranslation({ x: 0, y: 1.0, z: -WORLD_EDGE + 7 }, true);
      chassis.setRotation(physics.quatY(probeYaw), true);
      chassis.setLinvel({ x: 0, y: 0, z: 0 }, true);
      chassis.setAngvel({ x: 0, y: 0, z: 0 }, true);
      st.steer = 0;
      st.occupied = true;                       // otherwise fixedUpdate ignores cmd
      for (let i = 0; i < 150; i++) { fixedUpdate(1 / 60, cmd); stepWorld(); }
      return angleDelta(probeYaw, heading());
    };

    let yawed = run();
    // atan2(x, z) grows as the nose swings toward +X, i.e. to the right.
    if (yawed < 0) { WHEEL_SIGN = -WHEEL_SIGN; yawed = run(); }

    st.occupied = wasOccupied;
    st.steer = 0;
    _prevVel.set(0, 0, 0);
    chassis.setLinvel({ x: 0, y: 0, z: 0 }, true);
    chassis.setAngvel({ x: 0, y: 0, z: 0 }, true);
    for (let i = 0; i < 4; i++) { vc.setWheelEngineForce(i, 0); vc.setWheelBrake(i, BRAKE_FORCE); }
    return { yawed: +yawed.toFixed(3), wheelSign: WHEEL_SIGN, trusted: Math.abs(yawed) > 0.15 };
  }

  return {
    group, seat, chassis, controller: vc, state: st,
    get position() { const t = chassis.translation(); return _pos.set(t.x, t.y, t.z); },
    get wheelSign() { return WHEEL_SIGN; },
    fixedUpdate, render, setOccupied, exitPoint, heading, respawn,
    summon, cancelSummon, buildRoute, calibrateSteering, rightIfStuck, summonProgress,
    dispose() {
      group.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
      built.materials.forEach((m) => m.dispose());
      world.removeVehicleController?.(vc);
      world.removeRigidBody(chassis);
    },
  };
}
