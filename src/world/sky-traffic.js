import * as THREE from 'three';
import { rng, range, damp, mergeGeometries, paintGeometry } from '../core/math.js';
import { WORLD_EDGE } from '../data/districts.js';

/**
 * Purely decorative long-distance movers: a handful of ships patrolling a
 * ring in the ocean beyond the sea wall, aircraft crossing high overhead, and
 * a helicopter or two circling the skyline. None of them carry a physics body
 * — they read as background life, not obstacles, and are cheap enough that
 * quality tier barely matters (a dozen low-poly instances between them).
 */

function box(parts, w, h, d, x, y, z, c, rx = 0, ry = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx || ry || rz) g.rotateX(rx), g.rotateY(ry), g.rotateZ(rz);
  g.translate(x, y, z);
  parts.push(paintGeometry(g, c));
}

/* ── ships ───────────────────────────────────────────────────────────────── */

function buildShip(kind, seed) {
  const r = rng(seed);
  const parts = [];
  if (kind === 'cargo') {
    const len = range(r, 22, 30), beam = range(r, 5, 6.5);
    box(parts, beam, 3.2, len, 0, 1.6, 0, '#8a4a3a');
    box(parts, beam * 0.9, 1.6, len * 0.18, 0, 4.0, -len * 0.34, '#c8ccd2');
    const CC = ['#c0392b', '#2e86c1', '#e0a800', '#27923f', '#8e44ad'];
    for (let i = 0; i < 5; i++) {
      const cx = (r() - 0.5) * (beam - 1.2), cz = -len * 0.05 + i * (len * 0.13);
      box(parts, beam - 1.2, 1.4, len * 0.11, 0, 3.2 + Math.floor(i / 3) * 1.5, cz, CC[i % CC.length]);
    }
    box(parts, 0.3, 3, 0.3, 0, 6.4, -len * 0.34, '#3a4048');
    return { geo: mergeGeometries(parts), len, lights: [[0, 2.2, len / 2 - 0.5], [0, 2.2, -len / 2 + 0.5]] };
  }
  const len = range(r, 8, 12), beam = range(r, 2.6, 3.4);
  box(parts, beam, 1.4, len, 0, 0.7, 0, '#2f6b8f');
  box(parts, beam * 0.7, 1.2, len * 0.3, 0, 1.9, -len * 0.22, '#e9e2d0');
  box(parts, 0.14, 3.6, 0.14, 0, 3.0, -len * 0.1, '#5c4a34');
  return { geo: mergeGeometries(parts), len, lights: [[0, 1.6, len / 2 - 0.4], [0, 1.6, -len / 2 + 0.4]] };
}

/* ── aircraft ────────────────────────────────────────────────────────────── */

function buildPlane(seed) {
  const r = rng(seed);
  const parts = [];
  const len = range(r, 16, 22), span = range(r, 16, 20);
  box(parts, 1.8, 1.8, len, 0, 0, 0, '#dfe3e8');
  box(parts, span, 0.3, 2.6, 0, -0.2, 0.5, '#c7ccd2');
  box(parts, 5.5, 0.24, 1.8, 0, 1.1, -len / 2 + 1.4, '#c7ccd2');
  box(parts, 0.24, 2.2, 1.8, 0, 1.1, -len / 2 + 1.2, '#c7ccd2');
  return { geo: mergeGeometries(parts), span };
}

function buildHeli(seed) {
  const r = rng(seed);
  const bodyParts = [];
  box(bodyParts, 2.0, 1.9, 3.6, 0, 0, 0, '#3a4048');
  box(bodyParts, 0.5, 0.5, 4.2, 0, 0.2, -3.2, '#3a4048');
  box(bodyParts, 0.14, 1.4, 0.14, 0, 1.0, -5.2, '#2a2f36');
  const bodyGeo = mergeGeometries(bodyParts);

  const rotorParts = [];
  box(rotorParts, 0.22, 0.08, 7.2, 0, 0, 0, '#20242a');
  box(rotorParts, 7.2, 0.08, 0.22, 0, 0, 0, '#20242a');
  const rotorGeo = mergeGeometries(rotorParts);

  const tailRotorGeo = new THREE.BoxGeometry(0.1, 1.1, 0.1);
  paintGeometry(tailRotorGeo, '#20242a');

  return { bodyGeo, rotorGeo, tailRotorGeo };
}

export function createSkyTraffic(engine, quality) {
  const group = new THREE.Group();
  group.name = 'sky-traffic';
  engine.scene.add(group);

  const r = rng(4242);
  const lightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const ORIGIN = new THREE.Vector3();

  /* ships — patrol a ring just outside the sea wall */
  const SHIP_N = Math.max(3, Math.round(6 * (quality.props ?? 1)));
  const shipMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.1 });
  const ships = [];
  for (let i = 0; i < SHIP_N; i++) {
    const kind = r() > 0.45 ? 'cargo' : 'fishing';
    const built = buildShip(kind, 5000 + i * 37);
    const mesh = new THREE.Mesh(built.geo, shipMat);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
    const lights = built.lights.map(([x, y, z]) => {
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.22, 6, 5), lightMat.clone());
      s.position.set(x, y, z);
      mesh.add(s);
      return s;
    });
    ships.push({
      mesh, lights,
      // Clear of the little island north of the city (its shore reaches out
      // to WORLD_EDGE + ~127) so a patrolling hull never sails through it.
      radius: range(r, WORLD_EDGE + 135, WORLD_EDGE + 205),
      speed: range(r, 0.006, 0.014) * (r() > 0.5 ? 1 : -1),
      angle: r() * Math.PI * 2,
      bobPhase: r() * Math.PI * 2,
    });
  }

  /* planes — straight crossings high overhead, respawn near the camera */
  const PLANE_N = 3;
  const planeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.3 });
  const planes = [];
  for (let i = 0; i < PLANE_N; i++) {
    const built = buildPlane(6100 + i * 51);
    const mesh = new THREE.Mesh(built.geo, planeMat);
    mesh.castShadow = false;
    group.add(mesh);
    const navL = new THREE.Mesh(new THREE.SphereGeometry(0.3, 6, 5), lightMat.clone());
    navL.material.color.setHex(0xff3b30);
    navL.position.set(-built.span / 2, 0, 1);
    const navR = new THREE.Mesh(new THREE.SphereGeometry(0.3, 6, 5), lightMat.clone());
    navR.material.color.setHex(0x33ff66);
    navR.position.set(built.span / 2, 0, 1);
    const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.26, 6, 5), lightMat.clone());
    mesh.add(navL, navR, strobe);
    planes.push({ mesh, navL, navR, strobe, strobeT: r() * 2, dir: new THREE.Vector3(), bank: 0 });
    resetPlane(planes[i], ORIGIN, true);
  }

  function resetPlane(p, camPos, initial) {
    const bearing = r() * Math.PI * 2;
    const perp = bearing + Math.PI / 2;
    const dist = 340;
    const side = initial ? range(r, -dist, dist) : -dist;
    p.mesh.position.set(
      camPos.x + Math.cos(perp) * side,
      range(r, 130, 210),
      camPos.z + Math.sin(perp) * side,
    );
    // Reuse the vector — resetPlane runs whenever a plane leaves the area, and
    // this used to mint a fresh one each time.
    p.dir.set(Math.cos(bearing), 0, Math.sin(bearing));
    // The fuselage's long axis is local +Z, so the yaw that points the nose
    // along `dir` is atan2(dir.x, dir.z) — for dir = (cos b, sin b) that is
    // π/2 − b, not −b, which is why planes used to fly sideways. Derived from
    // the direction vector rather than from `bearing` so the two cannot drift.
    p.mesh.rotation.y = Math.atan2(p.dir.x, p.dir.z);
    p.speed = range(r, 24, 40);
    p.travelled = 0;
    p.bank = range(r, -0.35, 0.35);
  }

  /* helicopter — circles a fixed point over the skyline */
  const HELI_N = 2;
  const helis = [];
  for (let i = 0; i < HELI_N; i++) {
    const built = buildHeli(7200 + i * 61);
    const mesh = new THREE.Mesh(built.bodyGeo, planeMat);
    const rotor = new THREE.Mesh(built.rotorGeo, planeMat);
    rotor.position.y = 1.05;
    mesh.add(rotor);
    const tailRotor = new THREE.Mesh(built.tailRotorGeo, planeMat);
    tailRotor.position.set(0, 1.0, -5.2);
    mesh.add(tailRotor);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.18, 6, 5), lightMat.clone());
    beacon.material.color.setHex(0xff3b30);
    beacon.position.set(0, 1.2, 0);
    mesh.add(beacon);
    group.add(mesh);
    helis.push({
      mesh, rotor, tailRotor, beacon,
      radius: range(r, 70, 140),
      speed: range(r, 0.09, 0.16) * (r() > 0.5 ? 1 : -1),
      angle: r() * Math.PI * 2,
      alt: range(r, 62, 95),
      cx: range(r, -60, 60), cz: range(r, -60, 60),
    });
  }

  let elapsed = 0;
  let night = 0;

  function update(dt, camPos) {
    elapsed += dt;

    for (const s of ships) {
      s.angle += s.speed * dt;
      const bob = Math.sin(elapsed * 0.6 + s.bobPhase);
      s.mesh.position.set(Math.cos(s.angle) * s.radius, -1.3 + bob * 0.18, Math.sin(s.angle) * s.radius);
      // Tangent to the circle at `angle`, walking in the direction `angle`
      // itself is changing, is (-sin,cos)·sign(speed) — yaw = -angle gets the
      // hull pointing that way, plus a half-turn when travelling the other way.
      s.mesh.rotation.y = -s.angle + (s.speed < 0 ? Math.PI : 0);
      s.mesh.rotation.z = Math.cos(elapsed * 0.5 + s.bobPhase) * 0.025;
      const on = night > 0.3 ? 1 : 0.15;
      s.lights.forEach((l) => l.material.color.setScalar(on));
    }

    for (const p of planes) {
      p.mesh.position.addScaledVector(p.dir, p.speed * dt);
      p.travelled += p.speed * dt;
      if (p.travelled > 900 || Math.hypot(p.mesh.position.x - camPos.x, p.mesh.position.z - camPos.z) > 420) {
        resetPlane(p, camPos, false);
      }
      // A touch of bank while a plane settles onto a fresh heading, so a
      // crossing does not read as a flat cardboard cut-out sliding across.
      p.bank = damp(p.bank, 0, 1.4, dt);
      p.mesh.rotation.z = p.bank;
      p.strobeT += dt;
      const blink = (p.strobeT % 2.2) < 0.12;
      p.strobe.material.color.setScalar(blink ? 3 : 0);
      const navOn = night > 0.15 ? 1 : 0.5;
      p.navL.material.color.setRGB(navOn, 0.1 * navOn, 0.08 * navOn);
      p.navR.material.color.setRGB(0.1 * navOn, navOn, 0.25 * navOn);
    }

    for (const h of helis) {
      h.angle += h.speed * dt;
      h.mesh.position.set(h.cx + Math.cos(h.angle) * h.radius, h.alt, h.cz + Math.sin(h.angle) * h.radius);
      h.mesh.rotation.y = -h.angle + (h.speed < 0 ? Math.PI : 0);
      h.rotor.rotation.y += dt * 34;
      h.tailRotor.rotation.x += dt * 40;
      h.beacon.material.color.setScalar(((elapsed * 2) % 1) < 0.5 ? 2.4 : 0.1);
    }
  }

  return {
    group, ships, planes, helis, update,
    setNight(n) { night = n; },
    dispose() {
      shipMat.dispose(); planeMat.dispose(); lightMat.dispose();
      ships.forEach((s) => s.mesh.geometry.dispose());
      planes.forEach((p) => p.mesh.geometry.dispose());
      helis.forEach((h) => { h.mesh.geometry.dispose(); h.rotor.geometry.dispose(); h.tailRotor.geometry.dispose(); });
    },
  };
}
