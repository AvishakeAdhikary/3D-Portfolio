import * as THREE from 'three';
import { clamp, damp, lerp, angleDelta } from '../core/math.js';
import { outOfBounds, recoveryPoint } from '../core/bounds.js';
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

/**
 * Cabin box. The greenhouse used to be a *solid* paint box with glass panes
 * glued onto its outside faces, so there was never an interior to look at from
 * any angle. It is an open cage now — pillars, roof panel, separate panes, and a
 * real interior behind them — which means the cabin has to be a space the
 * driver actually occupies rather than a decal on a slab.
 *
 * SILL_Y does double duty as the top of the body and the base of the glass, so
 * the two can never drift apart; the bonnet used to be a separate slab standing
 * proud of the windscreen because they were independent numbers.
 */
const FLOOR_Y = -0.05;        // cabin floor pan — inside the body, not on top of it
const SILL_Y = 0.36;          // shoulder line: body top and window base, exactly
const HEADLINER_Y = 0.94;     // underside of the roof panel
const CABIN_Z0 = -1.20;       // rear bulkhead
const CABIN_Z1 = 0.84;        // base of the windscreen
const CABIN_HW = 0.80;        // cabin half-width
const DRIVER_X = 0.36;        // right-hand drive, matching the steering wheel

/**
 * Seated, the character rig spans a fixed 0.66 m feet-to-hips plus
 * 0.935·cos(recline) hips-to-crown — 1.53 m unscaled, which is simply taller
 * than any car-shaped cabin. Rather than inflate the car into a van to fit a
 * full-size driver, the driver is scaled to the cabin: 0.62 × 1.53 = 0.95
 * against the 0.99 m between FLOOR_Y and HEADLINER_Y. Through tinted glass only
 * the head and shoulders read anyway, and the scale lives on the seat group so
 * stepping out restores full size. Change FLOOR_Y, HEADLINER_Y or the seated
 * recline in character.js and this sum has to be redone.
 */
const SEAT_SCALE = 0.62;
const SEATED_FEET = -0.12;    // rig's foot sole, root-relative, seated (hips 0.54 − 0.66)

function buildBody(textures, paint = 0xb2333a) {
  const g = new THREE.Group();

  const paintMat = new THREE.MeshStandardMaterial({ color: paint, roughness: 0.28, metalness: 0.62 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x14181d, roughness: 0.55, metalness: 0.35 });
  // Lighter and thinner than before: with a real interior behind it, the old
  // near-black 0.62 tint hid everything the open cabin exists to show.
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x2a4a5c, roughness: 0.08, metalness: 0.25, transparent: true, opacity: 0.4,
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

  // Main volume: front and rear masses plus door skins around an *open* cabin,
  // rather than one solid slab straight through the car. The masses are sized so
  // their tops land exactly on SILL_Y, which is also the base of the glass — the
  // bonnet used to be a separate slab standing proud of the windscreen.
  const BODY_H = SILL_Y + 0.18;                     // −0.18 … SILL_Y
  const BODY_Y = SILL_Y - BODY_H / 2;
  const cabinD = CABIN_Z1 - CABIN_Z0, cabinMidZ = (CABIN_Z0 + CABIN_Z1) / 2;
  add(paintMat, 1.88, BODY_H, 2.12 - CABIN_Z1, 0, BODY_Y, (CABIN_Z1 + 2.12) / 2);
  add(paintMat, 1.88, BODY_H, 2.12 + CABIN_Z0, 0, BODY_Y, (CABIN_Z0 - 2.12) / 2);
  for (const s of [1, -1]) add(paintMat, 0.14, BODY_H, cabinD, s * 0.87, BODY_Y, cabinMidZ);
  // Near-full-width so these read as a crowned bonnet and boot lid rather than
  // an inset tray sitting on the body.
  add(paintMat, 1.84, 0.05, 1.20, 0, SILL_Y + 0.02, 1.46);    // bonnet crown
  add(paintMat, 1.84, 0.05, 0.90, 0, SILL_Y + 0.02, -1.62);   // boot lid
  add(darkMat, 1.92, 0.20, 4.28, 0, -0.16, 0);                // sill / underbody
  add(darkMat, 1.72, 0.08, cabinD, 0, FLOOR_Y - 0.04, cabinMidZ);   // cabin floor pan

  // Greenhouse: an open cage. Pillars carry the roof, glass fills the gaps.
  const winH = HEADLINER_Y - SILL_Y;
  const winY = (SILL_Y + HEADLINER_Y) / 2;
  const B_Z = -0.16;                                          // B-pillar / door split
  for (const s of [1, -1]) {
    for (const pz of [CABIN_Z1 - 0.08, B_Z, CABIN_Z0 + 0.08]) {
      add(darkMat, 0.13, winH, 0.15, s * (CABIN_HW - 0.055), winY, pz);
    }
    // side glass, one pane per door
    add(glassMat, 0.07, winH - 0.08, (CABIN_Z1 - 0.11) - (B_Z + 0.05),
      s * (CABIN_HW - 0.005), winY, ((CABIN_Z1 - 0.11) + (B_Z + 0.05)) / 2);
    add(glassMat, 0.07, winH - 0.08, (B_Z - 0.05) - (CABIN_Z0 + 0.11),
      s * (CABIN_HW - 0.005), winY, ((B_Z - 0.05) + (CABIN_Z0 + 0.11)) / 2);
    add(darkMat, 0.10, 0.07, cabinD, s * (CABIN_HW - 0.02), HEADLINER_Y - 0.04, cabinMidZ);  // drip rail
  }
  add(glassMat, 1.50, winH, 0.07, 0, winY, CABIN_Z1 - 0.015);       // windscreen
  add(glassMat, 1.46, winH - 0.04, 0.07, 0, winY, CABIN_Z0 + 0.015); // rear glass
  // Header rails tie the roof into the pillars — without them the thin panel on
  // thin posts reads as a golf-cart canopy rather than a roof.
  add(darkMat, 1.62, 0.10, 0.16, 0, HEADLINER_Y - 0.05, CABIN_Z1 - 0.08);
  add(darkMat, 1.62, 0.10, 0.16, 0, HEADLINER_Y - 0.05, CABIN_Z0 + 0.08);
  add(paintMat, 1.66, 0.09, cabinD + 0.14, 0, HEADLINER_Y + 0.045, cabinMidZ);  // roof panel

  // bumpers, arches, details
  add(darkMat, 1.94, 0.30, 0.26, 0, -0.02, 2.14);
  add(darkMat, 1.94, 0.30, 0.26, 0, -0.02, -2.14);
  add(chromeMat, 1.30, 0.12, 0.10, 0, 0.14, 2.20);            // grille bar
  add(darkMat, 1.44, 0.20, 0.14, 0, -0.06, 2.22);
  for (const s of [1, -1]) {
    add(darkMat, 0.18, 0.42, 1.12, s * 0.96, -0.02, 1.45);    // arches
    add(darkMat, 0.18, 0.42, 1.12, s * 0.96, -0.02, -1.42);
    add(darkMat, 0.07, 0.05, 0.10, s * 0.93, SILL_Y + 0.09, 0.66);   // mirror stalk
    add(darkMat, 0.15, 0.11, 0.06, s * 1.03, SILL_Y + 0.12, 0.66);   // mirror head
  }
  add(paintMat, 1.16, 0.06, 0.34, 0, SILL_Y + 0.10, -2.02);   // ducktail spoiler
  add(darkMat, 0.10, 0.10, 0.10, 0.50, SILL_Y + 0.03, -2.02);
  add(darkMat, 0.10, 0.10, 0.10, -0.50, SILL_Y + 0.03, -2.02);

  const headlights = [
    add(lightMat, 0.46, 0.15, 0.10, 0.60, 0.20, 2.19),
    add(lightMat, 0.46, 0.15, 0.10, -0.60, 0.20, 2.19),
  ];
  const taillights = [
    add(tailMat, 0.50, 0.15, 0.10, 0.62, 0.26, -2.19),
    add(tailMat, 0.50, 0.15, 0.10, -0.62, 0.26, -2.19),
  ];

  // Interior — now genuinely visible through the glass, so it is a real cabin
  // rather than the two flat panels that used to be sealed inside a solid box.
  // Mid-greys, not near-blacks: these are read through tinted glass in a
  // shadowed cabin, so anything darker just looks like the old sealed box.
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x555e69, roughness: 0.72, metalness: 0.08 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x6b5c48, roughness: 0.84, metalness: 0.02 });
  const CUSHION_Y = FLOOR_Y + 0.36;                                  // top lands on SILL_Y
  for (const sx of [DRIVER_X, -DRIVER_X]) {
    add(seatMat, 0.44, 0.10, 0.46, sx, CUSHION_Y, -0.26);            // cushion
    add(seatMat, 0.44, 0.42, 0.10, sx, CUSHION_Y + 0.26, -0.50);     // backrest
    add(seatMat, 0.26, 0.13, 0.10, sx, CUSHION_Y + 0.50, -0.49);     // headrest
  }
  add(seatMat, 1.42, 0.10, 0.42, 0, CUSHION_Y, -0.90);               // rear bench
  add(seatMat, 1.42, 0.36, 0.10, 0, CUSHION_Y + 0.22, -1.12);
  add(trimMat, 1.54, 0.24, 0.22, 0, FLOOR_Y + 0.32, 0.62);           // dash
  add(trimMat, 1.48, 0.05, 0.32, 0, FLOOR_Y + 0.44, 0.52);           // dash top
  add(trimMat, 0.24, 0.20, 0.80, 0, FLOOR_Y + 0.28, 0.08);           // centre console
  const wheelRim = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.026, 6, 16), chromeMat);
  wheelRim.position.set(DRIVER_X, FLOOR_Y + 0.50, 0.48);
  wheelRim.rotation.x = -1.05;
  g.add(wheelRim);
  add(trimMat, 0.06, 0.06, 0.18, DRIVER_X, FLOOR_Y + 0.45, 0.56);    // steering column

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

  return {
    group: g, headlights, taillights, beamMat, tailMat, pool, paintMat,
    materials: [paintMat, darkMat, glassMat, chromeMat, lightMat, tailMat, beamMat, trimMat, seatMat],
  };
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

  // Driver anchor. The character's root is at its feet, so this sits on the
  // cabin floor and the seated rig's own hip height (~0.56 × SEAT_SCALE) lands
  // it on the cushion, with the head just under HEADLINER_Y.
  const seat = new THREE.Group();
  seat.position.set(DRIVER_X, FLOOR_Y - SEATED_FEET * SEAT_SCALE, -0.24);
  seat.scale.setScalar(SEAT_SCALE);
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

  // The main collider stays exactly as tuned (its density sets the car's mass
  // and inertia). The raised cabin gets its own *massless* collider on the same
  // body so the roof can hit an overhang instead of clipping through it —
  // density 0 keeps the driving feel byte-for-byte identical.
  physics.tag(world.createCollider(
    RAPIER.ColliderDesc
      .cuboid(CABIN_HW + 0.07, (HEADLINER_Y + 0.10 - SILL_Y) / 2, (CABIN_Z1 - CABIN_Z0) / 2 + 0.08)
      .setTranslation(0, (SILL_Y + HEADLINER_Y + 0.10) / 2, (CABIN_Z0 + CABIN_Z1) / 2)
      .setDensity(0)
      .setFriction(0.4)
      .setRestitution(0.05),
    chassis,
  ), { kind: 'vehicle' });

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

  const notSelf = (c) => c.parent()?.handle !== chassis.handle;

  const st = {
    speed: 0, kmh: 0, rpm: 0, gear: 1, steer: 0, throttle: 0,
    handbrake: false, occupied: false, airborne: false, lastImpactSpeed: 0,
    skid: 0, recoveries: 0,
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
  const _recover = { x: 0, z: 0 };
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

    // Out of the world — over the sea wall, off the bridge, or through the
    // floor. The car had no bounds check at all before.
    const t = chassis.translation();
    if (outOfBounds(t.x, t.y, t.z)) {
      recoveryPoint(t.x, t.z, _recover);
      respawn(_recover.x, _recover.z, heading());
      st.recoveries++;
      cancelSummon();
    }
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
      // Exclude the whole body, not one collider — the cabin collider sits at
      // exactly this ray height, so a per-collider filter would report the car
      // blocking its own door and always dump the player onto the roof.
      const hit = physics.raycast(_from, _dir, 2.4, undefined, chassis);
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
    kind: 'car',
    group, seat, chassis, controller: vc, state: st,
    get position() { const t = chassis.translation(); return _pos.set(t.x, t.y, t.z); },
    get wheelSign() { return WHEEL_SIGN; },
    fixedUpdate, render, setOccupied, exitPoint, heading, respawn,
    summon, cancelSummon, buildRoute, calibrateSteering, rightIfStuck, summonProgress,
    dispose() {
      group.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
      built.materials.forEach((m) => m.dispose());
      world.removeVehicleController?.(vc);
      physics.removeBody(chassis);
    },
  };
}
