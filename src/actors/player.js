import * as THREE from 'three';
import { clamp, dampAngle } from '../core/math.js';
import { outOfBounds, recoveryPoint } from '../core/bounds.js';
import { createCharacter } from './character.js';

/**
 * On-foot movement built on Rapier's kinematic character controller:
 * capsule sweep, autostep, slope limits, snap-to-ground and impulse transfer
 * into dynamic props.
 */

const RADIUS = 0.32;
const HALF_HEIGHT = 0.58;          // capsule cylinder half-length
const EYE = RADIUS + HALF_HEIGHT;  // capsule centre above the feet = 0.90
const WALK = 3.5;
const RUN = 7.4;
const ACCEL_GROUND = 42;
const ACCEL_AIR = 9;
const GRAVITY = 24;
const JUMP_V = 8.6;
const COYOTE = 0.12;
const TERMINAL = -45;

export function createPlayer(engine, physics, audio, spawn) {
  const { RAPIER, world } = physics;

  const character = createCharacter(0, 1);
  character.root.position.set(spawn.x, 0, spawn.z);
  character.root.rotation.y = spawn.yaw ?? 0;
  engine.scene.add(character.root);

  const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased()
    .setTranslation(spawn.x, spawn.y + EYE, spawn.z);
  const body = world.createRigidBody(bodyDesc);

  const colliderDesc = RAPIER.ColliderDesc.capsule(HALF_HEIGHT, RADIUS)
    .setFriction(0.2)
    .setRestitution(0);
  const collider = world.createCollider(colliderDesc, body);
  physics.tag(collider, { kind: 'player' });

  const cc = world.createCharacterController(0.02);
  cc.setUp({ x: 0, y: 1, z: 0 });
  cc.enableAutostep(0.42, 0.22, true);
  cc.enableSnapToGround(0.45);
  cc.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
  cc.setMinSlopeSlideAngle((38 * Math.PI) / 180);
  cc.setApplyImpulsesToDynamicBodies(true);
  cc.setCharacterMass(78);
  cc.setSlideEnabled(true);

  const pos = new THREE.Vector3(spawn.x, spawn.y, spawn.z);
  const vel = new THREE.Vector3();
  const desired = { x: 0, y: 0, z: 0 };

  const state = {
    grounded: true,
    coyote: 0,
    speed: 0,
    yaw: spawn.yaw ?? 0,
    airTime: 0,
    fallStart: 0,
    active: true,          // false while driving
    seated: false,
    stepCooldown: 0,
    lastLandImpact: 0,
    recoveries: 0,         // bumped whenever we get pulled back in bounds
  };

  let jumpQueued = 0;
  const _recover = { x: 0, z: 0 };

  /* ── fixed-rate physics ───────────────────────────────────────────────── */

  function fixedUpdate(dt, cmd) {
    if (!state.active) return;

    const camYaw = cmd.camYaw;
    const sin = Math.sin(camYaw), cos = Math.cos(camYaw);
    // camera-relative basis: forward = (−sin, −cos), right = (cos, −sin)
    let dx = cos * cmd.moveX - sin * cmd.moveY;
    let dz = -sin * cmd.moveX - cos * cmd.moveY;

    const inputLen = Math.hypot(dx, dz);
    const target = inputLen > 0.001 ? (cmd.sprint ? RUN : WALK) : 0;
    if (inputLen > 0.001) { dx /= inputLen; dz /= inputLen; }

    const accel = state.grounded ? ACCEL_GROUND : ACCEL_AIR;
    const tx = dx * target, tz = dz * target;
    vel.x += clamp(tx - vel.x, -accel * dt, accel * dt);
    vel.z += clamp(tz - vel.z, -accel * dt, accel * dt);

    // gravity + jump
    if (state.grounded) {
      state.coyote = COYOTE;
      if (vel.y < 0) vel.y = -3;
    } else {
      state.coyote = Math.max(0, state.coyote - dt);
      vel.y = Math.max(TERMINAL, vel.y - GRAVITY * dt);
    }

    if (jumpQueued > 0) {
      jumpQueued -= dt;
      if (state.coyote > 0) {
        vel.y = JUMP_V;
        state.coyote = 0;
        state.grounded = false;
        jumpQueued = 0;
        audio.jump();
      }
    }

    desired.x = vel.x * dt;
    desired.y = vel.y * dt;
    desired.z = vel.z * dt;

    cc.computeColliderMovement(collider, desired);
    const mv = cc.computedMovement();
    const wasGrounded = state.grounded;
    state.grounded = cc.computedGrounded();

    // A blocked vertical move means we hit a ceiling — kill upward velocity.
    if (vel.y > 0 && mv.y < desired.y - 1e-4) vel.y = 0;

    const t = body.translation();
    const nx = t.x + mv.x, ny = t.y + mv.y, nz = t.z + mv.z;
    body.setNextKinematicTranslation({ x: nx, y: ny, z: nz });

    pos.set(nx, ny - EYE, nz);

    if (!wasGrounded && state.grounded) {
      const impact = Math.max(0, state.fallStart - pos.y);
      if (impact > 0.9) audio.land(clamp(impact * 0.4, 0, 4));
      state.lastLandImpact = impact;
      state.airTime = 0;
    }
    if (state.grounded) state.fallStart = pos.y;
    else state.airTime += dt;

    // Out of the world entirely — through the floor, over the wall, or off the
    // bridge. This used to test only `y < -25`, with no horizontal bound at all.
    if (outOfBounds(pos.x, pos.y, pos.z)) {
      recoveryPoint(pos.x, pos.z, _recover);
      respawn(_recover.x, _recover.z, 1.6);
      state.recoveries++;
    }

    state.speed = Math.hypot(vel.x, vel.z);
  }

  /* ── per-frame presentation ───────────────────────────────────────────── */

  function render(dt, time, cam) {
    // While seated the root is parented to the car's seat, so `pos` — which is
    // frozen at wherever we got in, since fixedUpdate returns early — would be
    // read as a *local* offset and fling the driver out of the car. The seat
    // owns the transform for the whole time we are in it.
    if (!state.seated) {
      character.root.position.set(pos.x, pos.y, pos.z);

      if (state.speed > 0.35) {
        const moveYaw = Math.atan2(vel.x, vel.z);
        state.yaw = dampAngle(state.yaw, moveYaw, 13, dt);
      }
      character.root.rotation.y = state.yaw;
    }

    const stepped = character.update(dt, {
      speed: state.speed,
      grounded: state.grounded,
      seated: state.seated,
      time,
      lookPitch: cam ? cam.pitch : 0,
      leanSide: state.seated ? 0 : clamp(-(cam ? cam.yawRate : 0) * 0.16, -0.5, 0.5),
    });

    state.stepCooldown -= dt;
    if (stepped && state.grounded && state.speed > 0.6 && state.stepCooldown <= 0) {
      audio.footstep(state.speed > 5);
      state.stepCooldown = 0.11;
    }
  }

  /* ── control surface ──────────────────────────────────────────────────── */

  function jump() { jumpQueued = 0.16; }

  function respawn(x, z, y = 1.4) {
    vel.set(0, 0, 0);
    pos.set(x, y, z);
    body.setTranslation({ x, y: y + EYE, z }, true);
    body.setNextKinematicTranslation({ x, y: y + EYE, z });
    character.root.position.copy(pos);
    state.grounded = false;
    state.airTime = 0;
  }

  /** Hand the body over to (or take it back from) the car. */
  function setActive(on, seat) {
    state.active = on;
    state.seated = !on;
    collider.setEnabled(on);
    if (on) {
      if (character.root.parent !== engine.scene) engine.scene.add(character.root);
      character.root.scale.setScalar(1);
      character.root.rotation.set(0, state.yaw, 0);
      vel.set(0, 0, 0);
    } else if (seat) {
      seat.add(character.root);
      character.root.position.set(0, 0, 0);
      character.root.rotation.set(0, 0, 0);
    }
  }

  return {
    character, body, collider, controller: cc,
    position: pos, velocity: vel, state,
    get yaw() { return state.yaw; },
    set yaw(v) { state.yaw = v; },
    fixedUpdate, render, jump, respawn, setActive,
    dispose() {
      character.dispose();
      world.removeCharacterController(cc);
      physics.removeBody(body);
    },
  };
}
