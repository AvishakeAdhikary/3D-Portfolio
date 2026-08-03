import * as THREE from 'three';
import { clamp, damp, dampAngle, angleDelta } from '../core/math.js';

/**
 * Third-person spring arm: mouse-driven orbit, damped follow, a physics
 * raycast so the camera never clips through a building, speed FOV kick and a
 * detachable photo mode.
 */

const PITCH_MIN = -0.62;
const PITCH_MAX = 1.15;

export function createCameraRig(engine, physics, excludeCollider) {
  const cam = engine.camera;

  const st = {
    yaw: Math.PI,
    pitch: 0.18,
    dist: 6.2,
    distTarget: 6.2,
    fov: 58,
    yawRate: 0,
    shake: 0,
    photo: false,
  };

  const target = new THREE.Vector3(0, 1.4, 0);
  const smoothTarget = new THREE.Vector3(0, 1.4, 0);
  const desired = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  const lookAt = new THREE.Vector3();
  const photoVel = new THREE.Vector3();
  // Scratch. `update` and `updatePhoto` run every frame and used to mint one to
  // three fresh Vector3s each time between them.
  const _right = new THREE.Vector3();
  const _fwd = new THREE.Vector3();

  let initialised = false;

  const PROFILE = {
    foot:  { height: 1.52, dist: 6.0,  sideOffset: 0.55, fovBase: 58, fovKick: 0.85, follow: 13 },
    car:   { height: 2.05, dist: 9.4,  sideOffset: 0.0,  fovBase: 62, fovKick: 0.55, follow: 9.5 },
    // Aircraft need a longer boom and a slacker follow so the horizon does not
    // whip about, and no terrain pull-in — see `noClip` below.
    plane: { height: 3.0,  dist: 20.0, sideOffset: 0.0,  fovBase: 66, fovKick: 0.5,  follow: 5.0, noClip: true },
    heli:  { height: 3.0,  dist: 15.0, sideOffset: 0.0,  fovBase: 64, fovKick: 0.4,  follow: 6.0, noClip: true },
    boat:  { height: 2.6,  dist: 12.5, sideOffset: 0.0,  fovBase: 62, fovKick: 0.5,  follow: 8.0 },
  };
  let profile = PROFILE.foot;

  function setMode(mode) { profile = PROFILE[mode] || PROFILE.foot; }

  /**
   * Vertical FOV is fixed, so a portrait phone shows a much narrower slice of
   * the street than a desktop. Widen it as the viewport gets taller than it is
   * wide — capped so it never goes fisheye.
   */
  function portraitFov() {
    return 1 + clamp(1 - cam.aspect, 0, 0.62) * 0.55;
  }

  function applyLook(look) {
    const prevYaw = st.yaw;
    st.yaw -= look.x;
    st.pitch = clamp(st.pitch + look.y, PITCH_MIN, PITCH_MAX);
    st.yawRate = angleDelta(prevYaw, st.yaw);
  }

  /**
   * Swing the camera around to sit *behind* something travelling along
   * `heading`, so you look down the road ahead rather than at your own bonnet.
   * The rig orbits half a turn from the direction it faces — see snapBehind.
   */
  function autoAlign(heading, strength, dt) {
    if (strength <= 0) return;
    st.yaw = dampAngle(st.yaw, heading + Math.PI, strength, dt);
  }

  function shake(amount) { st.shake = Math.min(1.4, st.shake + amount); }

  function update(dt, focus, opts = {}) {
    target.set(focus.x, focus.y + profile.height, focus.z);

    if (!initialised) { smoothTarget.copy(target); initialised = true; }
    const follow = opts.snap ? 1000 : profile.follow;
    smoothTarget.x = damp(smoothTarget.x, target.x, follow, dt);
    smoothTarget.y = damp(smoothTarget.y, target.y, follow * 0.72, dt);
    smoothTarget.z = damp(smoothTarget.z, target.z, follow, dt);

    st.distTarget = profile.dist * (opts.distScale ?? 1);
    st.dist = damp(st.dist, st.distTarget, 6, dt);

    const cp = Math.cos(st.pitch);
    dir.set(Math.sin(st.yaw) * cp, Math.sin(st.pitch), Math.cos(st.yaw) * cp);

    // shoulder offset, so the character isn't dead-centre on foot
    _right.set(Math.cos(st.yaw), 0, -Math.sin(st.yaw));
    const anchor = desired.copy(smoothTarget).addScaledVector(_right, profile.sideOffset);

    // Pull in on anything between the subject and the camera. Skipped while
    // flying: an aircraft's boom is 20 m and it spends its time over rooftops,
    // so the pull-in would slam the camera into the cockpit on every pass over a
    // building. Colliding with the world matters for the aircraft, not its
    // camera.
    let dist = st.dist;
    if (!profile.noClip) {
      const hit = physics.raycast(anchor, dir, dist + 0.6, excludeCollider);
      if (hit && hit.distance < dist + 0.6) dist = Math.max(1.25, hit.distance - 0.42);
    }

    camPos.copy(anchor).addScaledVector(dir, dist);
    if (camPos.y < 0.55) camPos.y = 0.55;

    if (st.shake > 0.002) {
      const s = st.shake * 0.32;
      camPos.x += (Math.random() - 0.5) * s;
      camPos.y += (Math.random() - 0.5) * s;
      camPos.z += (Math.random() - 0.5) * s;
      st.shake = damp(st.shake, 0, 6, dt);
    }

    cam.position.copy(camPos);
    lookAt.copy(anchor).addScaledVector(dir, -0.4);
    lookAt.y += 0.28;
    cam.lookAt(lookAt);

    const kick = clamp((opts.speed ?? 0) / 26, 0, 1);
    const wanted = (profile.fovBase + kick * kick * 14 * profile.fovKick) * portraitFov();
    st.fov = damp(st.fov, wanted, 4.5, dt);
    if (Math.abs(cam.fov - st.fov) > 0.01) { cam.fov = st.fov; cam.updateProjectionMatrix(); }

    st.yawRate = damp(st.yawRate, 0, 8, dt);
  }

  /* ── photo mode: detach and fly ───────────────────────────────────────── */

  function updatePhoto(dt, input) {
    applyLook(input.state.look);
    const cp = Math.cos(st.pitch);
    dir.set(Math.sin(st.yaw) * cp, Math.sin(st.pitch), Math.cos(st.yaw) * cp);
    const fwd = _fwd.set(-dir.x, -dir.y, -dir.z).normalize();
    _right.set(Math.cos(st.yaw), 0, -Math.sin(st.yaw));

    const boost = input.act('sprint') ? 3.2 : 1;
    const accel = 46 * boost;
    photoVel.addScaledVector(fwd, input.state.move.y * accel * dt);
    photoVel.addScaledVector(_right, input.state.move.x * accel * dt);
    if (input.act('jump')) photoVel.y += accel * dt;
    // Descend is fixed rather than rebindable — it has no on-foot equivalent.
    if (input.rawDown('ControlLeft') || input.rawDown('KeyQ')) photoVel.y -= accel * dt;
    photoVel.multiplyScalar(Math.exp(-6 * dt));

    cam.position.addScaledVector(photoVel, dt);
    cam.position.y = clamp(cam.position.y, 0.6, 260);
    lookAt.copy(cam.position).add(fwd);
    cam.lookAt(lookAt);

    st.fov = damp(st.fov, 52 * portraitFov(), 5, dt);
    cam.fov = st.fov;
    cam.updateProjectionMatrix();
  }

  function enterPhoto() {
    st.photo = true;
    photoVel.set(0, 0, 0);
  }
  function exitPhoto() {
    st.photo = false;
    initialised = false;
  }

  return {
    state: st, camera: cam,
    get yaw() { return st.yaw; },
    set yaw(v) { st.yaw = v; },
    get pitch() { return st.pitch; },
    get yawRate() { return st.yawRate; },
    setMode, applyLook, autoAlign, update, updatePhoto, enterPhoto, exitPhoto, shake,
    /** `facing` is the direction the subject looks; the rig ends up opposite it. */
    snapBehind(facing) { st.yaw = facing + Math.PI; initialised = false; },
  };
}
