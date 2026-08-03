import * as THREE from 'three';
import { rng, range, mergeGeometries, paintGeometry, dampAngle, clamp } from '../core/math.js';
import { CELL, GRID, HALF, cellCenter } from '../data/districts.js';

/**
 * Streaming pedestrian crowd. A fixed pool of figures is recycled around the
 * player: anyone who drifts past the cull radius is retired and respawned on a
 * pavement just outside view, so the whole 434 m city feels populated for the
 * cost of a handful of actors.
 *
 * Each pedestrian is five meshes (merged torso+head, two legs, two arms) — a
 * full character rig is ~25 draw calls and a crowd cannot afford that.
 */

const RING = 21;              // walking radius inside a block, on the pavement
const SPAWN_MIN = 34;         // never pop in closer than this
const SPAWN_MAX = 76;
const CULL = 104;

const COATS = [
  0x2f3a4a, 0x7a3b3b, 0x2f5647, 0x4a3f60, 0x8a6a2f, 0x33566e,
  0x53324a, 0x2b4a5e, 0x6d5330, 0x394254, 0x7c4a2e, 0x1f4340,
];
const TROUSERS = [0x1f2630, 0x2a2f37, 0x24282f, 0x1b2028, 0x252a31, 0x343b46, 0x4a4038];
const SKINS = [0xb07a52, 0xd7a878, 0x8c5c38, 0xc2926a, 0x6f472c, 0xa4744d, 0xe0bb93];
const HAIRS = [0x1a120c, 0x2f2118, 0x4a3628, 0x151312, 0x5a4a3a, 0x0f0d0b];
const SHOES = [0x14181e, 0x22262c, 0x1b1f25, 0x2e2419];
const BAGS = [0xb5352f, 0x2d6ca6, 0x3f8558, 0xd4a12e, 0x6b4b8f];

/** Build and life stage, which drive proportions rather than just colour. */
const BUILDS = ['thin', 'average', 'average', 'heavy'];
const BEARDS = [0x2a1c12, 0x1a120c, 0x4a3628, 0x5a4a3a];

const GREETINGS = [
  'Nice ride!', 'Hey, welcome!', 'Good luck out there!', 'Love the jacket!',
  "Beautiful day, isn't it?", 'Off exploring the city?', "You've got this!",
  'Safe travels!', 'Great to see you!', 'This city suits you!',
];
const GREET_RADIUS = 5.5;
const GREET_DURATION = 2.6;

/** A little rounded speech bubble, baked once per phrase and reused. */
function bubbleTexture(text) {
  const W = 320, H = 140;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const r = 22, bw = W - 20, bh = H - 34;
  const bx = 10, by = 8;

  x.beginPath();
  x.moveTo(bx + r, by);
  x.arcTo(bx + bw, by, bx + bw, by + bh, r);
  x.arcTo(bx + bw, by + bh, bx, by + bh, r);
  x.arcTo(bx, by + bh, bx, by, r);
  x.arcTo(bx, by, bx + bw, by, r);
  x.closePath();
  x.fillStyle = 'rgba(12,16,22,.92)';
  x.fill();
  x.lineWidth = 3;
  x.strokeStyle = 'rgba(255,75,62,.85)';
  x.stroke();
  // tail
  x.beginPath();
  x.moveTo(W / 2 - 14, by + bh - 2);
  x.lineTo(W / 2, by + bh + 22);
  x.lineTo(W / 2 + 14, by + bh - 2);
  x.closePath();
  x.fillStyle = 'rgba(12,16,22,.92)';
  x.fill();

  x.fillStyle = '#fff';
  x.font = '600 34px "Segoe UI", system-ui, sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  const words = text.split(' ');
  let line = '', lines = [];
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (x.measureText(test).width > bw - 24 && line) { lines.push(line); line = w; }
    else line = test;
  }
  lines.push(line);
  const lh = 38;
  const top = by + bh / 2 - ((lines.length - 1) * lh) / 2;
  lines.forEach((ln, i) => x.fillText(ln, W / 2, top + i * lh));

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/* One-time geometry: five slots, all vertex-coloured so a single material and
   a per-instance palette swap is enough. */
function limbGeometry(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(0, -h / 2, 0);
  return g;
}

export function createCrowd(engine, physics, quality, seed = 5150) {
  const { RAPIER, world } = physics;
  const group = new THREE.Group();
  group.name = 'crowd';
  engine.scene.add(group);

  const r = rng(seed);
  const count = quality.peds;

  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.86 });

  const legGeo = limbGeometry(0.15, 0.78, 0.17);
  const armGeo = limbGeometry(0.12, 0.56, 0.13);

  /**
   * Rebuild a pedestrian's merged torso with a fresh palette. Male and female
   * builds get their own proportions — broader shoulders and thicker limbs
   * (limbs are scaled separately, see repaint) for men, a narrower waist, a
   * modest chest and long hair for women — rather than the one unisex block
   * everyone used to share.
   */
  /**
   * Build the torso for one pedestrian's palette. Proportions come from gender,
   * build and life stage rather than colour alone: shoulder, chest, waist and hip
   * widths move together, children get a larger head on a shorter body, and
   * heavier builds carry it at the waist. The art style is blocky, so what reads
   * at street distance is the silhouette rather than any detail.
   */
  function torsoGeometry(p) {
    const parts = [];
    const chunk = (w, h, d, x, y, z, c) => {
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x, y, z);
      parts.push(paintGeometry(g, c));
    };
    const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
    const male = p.gender === 'm';
    const child = p.age === 'child';
    const g = p.build === 'heavy' ? 1.22 : p.build === 'thin' ? 0.86 : 1;
    const headScale = child ? 1.22 : 1;
    const shoulderW = (male ? 0.49 : 0.40) * g;
    const chestW = (male ? 0.43 : 0.375) * g;
    const waistW = (male ? 0.38 : 0.33) * (p.build === 'heavy' ? 1.34 : g);
    const hipW = (male ? 0.33 : 0.385) * g;
    chunk(chestW, 0.30, 0.24 * g, 0, 1.24, 0, hex(p.coat));                  // chest
    chunk(waistW, 0.22, 0.235 * g, 0, 1.03, 0, hex(p.coat));                 // waist
    chunk(shoulderW, 0.10, 0.26 * g, 0, 1.39, 0, hex(p.coat));               // shoulders
    chunk(0.16, 0.30, 0.05, 0, 1.14, 0.125 * g, hex(p.shirt));               // open collar
    chunk(0.12, 0.09, 0.12, 0, 1.46, 0, hex(p.skin));                        // neck
    chunk(0.22 * headScale, 0.24 * headScale, 0.21 * headScale, 0, 1.62, 0, hex(p.skin));
    chunk(0.235 * headScale, 0.10, 0.225 * headScale, 0, 1.73, -0.005, hex(p.hair));
    if (p.hairLong) {
      chunk(0.22, 0.46, 0.11, 0, 1.42, -0.13, hex(p.hair));                  // to the shoulder blades
    } else {
      chunk(0.235 * headScale, 0.05, 0.09, 0, 1.68, -0.075, hex(p.hair));    // short nape
    }
    if (p.beard) chunk(0.19, 0.10, 0.06, 0, 1.53, 0.085, hex(p.beard));      // jaw
    if (!male && !child) chunk(chestW * 0.72, 0.13, 0.10, 0, 1.30, 0.135, hex(p.coat));
    chunk(hipW, 0.13, 0.25 * g, 0, 0.87, 0, hex(p.trouser));                 // hips / seat
    if (p.bag) {
      chunk(0.26, 0.30, 0.13, 0, 1.16, -0.19, hex(p.bag));     // backpack
      chunk(0.06, 0.34, 0.05, 0.13, 1.26, -0.06, hex(p.bag));  // straps
      chunk(0.06, 0.34, 0.05, -0.13, 1.26, -0.06, hex(p.bag));
    }
    return mergeGeometries(parts);
  }

  // Baked once, shared by every pedestrian — swapping which one a sprite
  // points at is free, generating a fresh canvas per greeting is not.
  const bubbleTextures = GREETINGS.map(bubbleTexture);

  const peds = [];
  for (let i = 0; i < count; i++) {
    const root = new THREE.Group();
    root.visible = false;

    // Only the torso casts: it is the whole readable silhouette, and every
    // extra caster is another draw call in the shadow pass ×10 pedestrians.
    const torso = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    torso.castShadow = true;
    root.add(torso);

    const bubble = new THREE.Sprite(new THREE.SpriteMaterial({
      map: bubbleTextures[0], transparent: true, opacity: 0, depthTest: false, fog: false,
    }));
    bubble.scale.set(1.5, 0.66, 1);
    bubble.position.set(0, 2.05, 0);
    bubble.renderOrder = 10;
    bubble.visible = false;
    root.add(bubble);

    const mk = (geo, x, pivotY) => {
      const g = new THREE.Group();
      g.position.set(x, pivotY, 0);
      const m = new THREE.Mesh(geo.clone(), mat);
      m.castShadow = false;
      g.add(m);
      root.add(g);
      return g;
    };
    const legL = mk(legGeo, 0.11, 0.86);
    const legR = mk(legGeo, -0.11, 0.86);
    const armL = mk(armGeo, 0.26, 1.35);
    const armR = mk(armGeo, -0.26, 1.35);

    group.add(root);

    // Kinematic body so the player and traffic can bump into a pedestrian —
    // previously these were pure decoration and everything passed straight
    // through them. Parked far below the map and disabled until spawn().
    const bd = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -50, 0);
    const body = world.createRigidBody(bd);
    const cd = RAPIER.ColliderDesc.capsule(0.5, 0.3).setTranslation(0, 0.95, 0);
    const collider = world.createCollider(cd, body);
    collider.setEnabled(false);
    physics.tag(collider, { kind: 'ped' });

    peds.push({
      root, torso, legL, legR, armL, armR, body, collider, bubble,
      cx: 0, cz: 0, s: 0, speed: 1.4, dir: 1, phase: 0, yaw: 0,
      alive: false, palette: null, scale: 1,
      greetTimer: 0, greetCooldown: 0,
      // AI
      idleTimer: 0, idleCooldown: 0, crossing: null, crossT: 0, startled: 0,
    });
  }

  /* ── spawning ─────────────────────────────────────────────────────────── */

  const pick = (arr) => arr[Math.floor(r() * arr.length) % arr.length];

  function repaint(p) {
    const male = r() > 0.5;
    const child = r() > 0.86;
    const pal = {
      gender: male ? 'm' : 'f',
      age: child ? 'child' : 'adult',
      build: child ? 'thin' : pick(BUILDS),
      // Long hair is decoupled from gender so it reads as a hairstyle rather
      // than a gender flag: common on women, occasional on men.
      hairLong: male ? r() > 0.85 : r() > 0.25,
      beard: (!male || child) ? 0 : (r() > 0.55 ? pick(BEARDS) : 0),
      coat: pick(COATS),
      trouser: pick(TROUSERS),
      skin: pick(SKINS),
      hair: pick(HAIRS),
      shoes: pick(SHOES),
      shirt: r() > 0.55 ? 0xd9d3c6 : pick(COATS),
      bag: r() > 0.68 ? pick(BAGS) : 0,
    };
    p.palette = pal;
    p.torso.geometry.dispose();
    p.torso.geometry = torsoGeometry(pal);

    // Limbs are shared geometry, so build is expressed as a per-instance
    // scale rather than a rebuild: broader and thicker for men, slimmer for
    // women. Only X/Z scale — Y stays 1 so nobody's height changes.
    const bulk = (pal.gender === 'm' ? 1.14 : 0.92)
      * (pal.build === 'heavy' ? 1.2 : pal.build === 'thin' ? 0.85 : 1);
    p.armL.scale.set(bulk, 1, bulk);
    p.armR.scale.set(bulk, 1, bulk);
    p.legL.scale.set(bulk, 1, bulk);
    p.legR.scale.set(bulk, 1, bulk);

    const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;
    const paint = (grp, colour) => {
      const mesh = grp.children[0];
      paintGeometry(mesh.geometry, colour);
      mesh.geometry.attributes.color.needsUpdate = true;
    };
    paint(p.legL, hex(pal.trouser));
    paint(p.legR, hex(pal.trouser));
    paint(p.armL, hex(pal.coat));
    paint(p.armR, hex(pal.coat));
  }

  /** Block cells that are inside the map and hold a pavement ring. */
  function randomBlockNear(px, pz, minD, maxD) {
    for (let attempt = 0; attempt < 24; attempt++) {
      const i = Math.floor(r() * GRID);
      const j = Math.floor(r() * GRID);
      const [cx, cz] = cellCenter(i, j);
      const d = Math.hypot(cx - px, cz - pz);
      if (d > minD - RING && d < maxD + RING) return [cx, cz];
    }
    // Fall back to the block nearest a random bearing at mid-range.
    const a = r() * Math.PI * 2;
    const rad = (minD + maxD) / 2;
    const gx = clamp(Math.round((px + Math.cos(a) * rad) / CELL) * CELL, -HALF + CELL, HALF - CELL);
    const gz = clamp(Math.round((pz + Math.sin(a) * rad) / CELL) * CELL, -HALF + CELL, HALF - CELL);
    return [gx, gz];
  }

  function spawn(p, px, pz) {
    const [cx, cz] = randomBlockNear(px, pz, SPAWN_MIN, SPAWN_MAX);
    p.cx = cx;
    p.cz = cz;
    p.s = r() * RING * 8;
    p.speed = range(r, 1.0, 1.95);
    p.dir = r() > 0.5 ? 1 : -1;
    p.phase = r() * 6.28;
    repaint(p);
    // A small height bias on top of the per-person spread — men trend a
    // little taller, women a little shorter, never enough to look uniform.
    // Children are markedly shorter; adults get a small gendered bias on top of
    // the individual spread so a crowd never looks uniform.
    p.scale = p.palette.age === 'child'
      ? range(r, 0.62, 0.76)
      : range(r, 0.92, 1.08) + (p.palette.gender === 'm' ? 0.02 : -0.02);
    p.root.scale.setScalar(p.scale);
    p.alive = true;
    p.root.visible = true;
    p.greetTimer = 0;
    p.greetCooldown = range(r, 1, 6);
    p.bubble.visible = false;
    p.bubble.material.opacity = 0;
    ringPoint(cx, cz, p.s, _p);
    p.body.setTranslation({ x: _p.x, y: 0, z: _p.z }, true);
    p.collider.setEnabled(true);
  }

  function retire(p) {
    p.alive = false;
    p.root.visible = false;
    p.collider.setEnabled(false);
    p.body.setTranslation({ x: 0, y: -50, z: 0 }, true);
  }

  /* ── walking ──────────────────────────────────────────────────────────── */

  const _p = new THREE.Vector3();
  const _prev = new THREE.Vector3();
  const _bodyQ = new THREE.Quaternion();
  const _up = new THREE.Vector3(0, 1, 0);

  /** Map a perimeter parameter onto the block's pavement ring. */
  function ringPoint(cx, cz, s, out) {
    const side = RING * 2;
    const q = ((s % (side * 4)) + side * 4) % (side * 4);
    const k = Math.floor(q / side);
    const f = (q % side) / side;
    if (k === 0) out.set(cx - RING + f * side, 0, cz - RING);
    else if (k === 1) out.set(cx + RING, 0, cz - RING + f * side);
    else if (k === 2) out.set(cx + RING - f * side, 0, cz + RING);
    else out.set(cx - RING, 0, cz + RING - f * side);
    return out;
  }

  /**
   * Corner of the block ring nearest a perimeter parameter, which is where a
   * pedestrian can legitimately step off to cross. Blocks are CELL apart, so the
   * neighbour's ring is reached by walking straight across one road.
   */
  const SIDE = RING * 2;
  const CORNERS = [0, SIDE, SIDE * 2, SIDE * 3];

  /** Which way a given side of the ring faces, as a unit step in world space. */
  const SIDE_NORMAL = [
    [0, -1],   // k = 0 → the −Z edge
    [1, 0],    // k = 1 → +X
    [0, 1],    // k = 2 → +Z
    [-1, 0],   // k = 3 → −X
  ];

  /**
   * Begin crossing the road to the neighbouring block. The pedestrian leaves the
   * ring, walks a straight line over the carriageway, and picks up the ring on
   * the far side — which is what makes the crowd feel like it is going somewhere
   * rather than pacing the same block forever.
   */
  function beginCrossing(p) {
    const q = ((p.s % (SIDE * 4)) + SIDE * 4) % (SIDE * 4);
    const k = Math.floor(q / SIDE);
    const [nx, nz] = SIDE_NORMAL[k];
    ringPoint(p.cx, p.cz, p.s, _p);
    const toCx = p.cx + nx * CELL, toCz = p.cz + nz * CELL;
    // Do not walk off the edge of the built grid.
    if (Math.abs(toCx) > HALF || Math.abs(toCz) > HALF) return false;
    /**
     * Distance to the *near* edge of the neighbour's ring, not to its centre
     * plus a ring — i.e. CELL minus both rings, which is the road plus its two
     * pavements. Using the full CELL sent pedestrians 62 m, straight through the
     * neighbouring block's buildings and out the far side, after which they were
     * culled for being nowhere near the player.
     */
    const span = CELL - RING * 2;
    p.crossing = {
      fromX: _p.x, fromZ: _p.z,
      toX: _p.x + nx * span, toZ: _p.z + nz * span,
      cx: toCx, cz: toCz,
      span,
    };
    p.crossT = 0;
    return true;
  }

  /**
   * Inverse of `ringPoint`: the perimeter parameter closest to a world point on
   * (or near) a given block's ring. Used to rejoin the ring on the far side of a
   * crossing, so a pedestrian carries on from where it actually arrived rather
   * than snapping to a corner.
   */
  function nearestRingParam(cx, cz, x, z) {
    const dx = x - cx, dz = z - cz;
    if (dz <= -Math.abs(dx)) return ((x - (cx - RING)) / SIDE) * SIDE;
    if (dx >= Math.abs(dz)) return SIDE + ((z - (cz - RING)) / SIDE) * SIDE;
    if (dz >= Math.abs(dx)) return SIDE * 2 + (((cx + RING) - x) / SIDE) * SIDE;
    return SIDE * 3 + (((cz + RING) - z) / SIDE) * SIDE;
  }

  let respawnBudget = 0;

  /**
   * @param threat optional `{ x, z, speed }` for whatever the player is driving.
   *   A vehicle bearing down at speed startles pedestrians into backing off,
   *   which is the difference between a crowd and a conveyor belt.
   */
  function update(dt, playerPos, threat) {
    // Cap churn so a fast drive doesn't rebuild the whole crowd in one frame.
    respawnBudget += dt * 6;

    for (const p of peds) {
      if (!p.alive) {
        if (respawnBudget >= 1) { respawnBudget -= 1; spawn(p, playerPos.x, playerPos.z); }
        continue;
      }

      const greeting = p.greetTimer > 0;
      p.greetCooldown -= dt;
      p.idleCooldown -= dt;
      p.startled = Math.max(0, p.startled - dt);
      const idling = p.idleTimer > 0;
      if (idling) p.idleTimer -= dt;

      _prev.copy(p.root.position);

      if (p.crossing) {
        // Straight line over the carriageway, then rejoin the far ring.
        const cr = p.crossing;
        p.crossT += (p.speed * 1.15 * dt) / cr.span;
        if (p.crossT >= 1) {
          p.cx = cr.cx;
          p.cz = cr.cz;
          // Re-enter the ring at the point we arrived at.
          p.s = nearestRingParam(p.cx, p.cz, cr.toX, cr.toZ);
          p.crossing = null;
          ringPoint(p.cx, p.cz, p.s, _p);
        } else {
          _p.set(cr.fromX + (cr.toX - cr.fromX) * p.crossT, 0,
            cr.fromZ + (cr.toZ - cr.fromZ) * p.crossT);
        }
      } else {
        if (!greeting && !idling) {
          // A startled pedestrian backs off rather than walking on.
          p.s += p.speed * p.dir * (p.startled > 0 ? -1.6 : 1) * dt;
        }
        ringPoint(p.cx, p.cz, p.s, _p);

        // At a corner, sometimes step off and cross to the next block; other
        // times stop for a moment and look around.
        if (!greeting && !idling && p.idleCooldown <= 0) {
          const q = ((p.s % (SIDE * 4)) + SIDE * 4) % (SIDE * 4);
          const nearCorner = CORNERS.some((c) => Math.abs(q - c) < 0.5)
            || Math.abs(q - SIDE * 4) < 0.5;
          if (nearCorner) {
            const roll = r();
            if (roll > 0.72 && beginCrossing(p)) {
              p.idleCooldown = range(r, 6, 14);
            } else if (roll < 0.16) {
              p.idleTimer = range(r, 1.8, 5.0);
              p.idleCooldown = range(r, 8, 20);
            } else {
              p.idleCooldown = range(r, 3, 8);
            }
          }
        }
      }

      p.root.position.set(_p.x,
        0.16 + (greeting || idling ? 0 : Math.abs(Math.cos(p.phase)) * 0.03), _p.z);

      const distToPlayer = Math.hypot(_p.x - playerPos.x, _p.z - playerPos.z);

      if (threat && threat.speed > 6) {
        const dth = Math.hypot(_p.x - threat.x, _p.z - threat.z);
        if (dth < 9) {
          p.startled = 1.1;
          p.idleTimer = 0;
          p.crossing = null;      // do not stroll into the road in front of it
        }
      }

      if (greeting) {
        // Face the player rather than the walking path while chatting.
        const toPlayer = Math.atan2(playerPos.x - _p.x, playerPos.z - _p.z);
        p.yaw = dampAngle(p.yaw, toPlayer, 7, dt);
      } else {
        const dx = _p.x - _prev.x, dz = _p.z - _prev.z;
        if (dx * dx + dz * dz > 1e-6) p.yaw = dampAngle(p.yaw, Math.atan2(dx, dz), 9, dt);
      }
      p.root.rotation.y = p.yaw;

      p.body.setNextKinematicTranslation({ x: _p.x, y: 0, z: _p.z });
      _bodyQ.setFromAxisAngle(_up, p.yaw);
      p.body.setNextKinematicRotation({ x: _bodyQ.x, y: _bodyQ.y, z: _bodyQ.z, w: _bodyQ.w });

      if (greeting) {
        // Ease out of the current stride into a relaxed standing pose.
        const k = 1 - Math.exp(-8 * dt);
        p.legL.rotation.x += (0 - p.legL.rotation.x) * k;
        p.legR.rotation.x += (0 - p.legR.rotation.x) * k;
        p.armL.rotation.x += (-0.18 - p.armL.rotation.x) * k;
        p.armR.rotation.x += (0.18 - p.armR.rotation.x) * k;

        p.greetTimer -= dt;
        const fade = Math.min(1, (GREET_DURATION - p.greetTimer) * 4) * Math.min(1, p.greetTimer * 3);
        p.bubble.material.opacity = fade;
        if (p.greetTimer <= 0) { p.bubble.visible = false; p.greetCooldown = range(r, 22, 45); }
      } else if (idling) {
        // Standing about: settle the limbs and glance around.
        const k = 1 - Math.exp(-7 * dt);
        p.legL.rotation.x += (0 - p.legL.rotation.x) * k;
        p.legR.rotation.x += (0 - p.legR.rotation.x) * k;
        p.armL.rotation.x += (-0.1 - p.armL.rotation.x) * k;
        p.armR.rotation.x += (0.1 - p.armR.rotation.x) * k;
        p.yaw = dampAngle(p.yaw, p.yaw + Math.sin(p.phase * 0.35) * 0.02, 3, dt);
        p.phase += dt;
      } else {
        p.phase += dt * p.speed * 3.1;
        const sw = Math.sin(p.phase);
        p.legL.rotation.x = sw * 0.74;
        p.legR.rotation.x = -sw * 0.74;
        p.armL.rotation.x = -sw * 0.52;
        p.armR.rotation.x = sw * 0.52;
        p.armL.rotation.z = -0.07;
        p.armR.rotation.z = 0.07;

        if (p.greetCooldown <= 0 && distToPlayer < GREET_RADIUS) {
          p.greetTimer = GREET_DURATION;
          p.bubble.material.map = pick(bubbleTextures);
          p.bubble.material.needsUpdate = true;
          p.bubble.visible = true;
          p.bubble.material.opacity = 0;
        }
      }

      if (distToPlayer > CULL) retire(p);
    }
  }

  /** Fill the streets before the first frame so nothing pops in on arrival. */
  function prime(playerPos) {
    for (const p of peds) spawn(p, playerPos.x, playerPos.z);
    for (let i = 0; i < 40; i++) update(1 / 30, playerPos);
  }

  return {
    group, peds, update, prime,
    get alive() { return peds.filter((p) => p.alive).length; },
    setNight(n) { mat.roughness = 0.86 - n * 0.1; },
    dispose() {
      peds.forEach((p) => {
        p.torso.geometry.dispose();
        [p.legL, p.legR, p.armL, p.armR].forEach((g) => g.children[0].geometry.dispose());
        p.bubble.material.dispose();
        physics.removeBody(p.body);
      });
      bubbleTextures.forEach((t) => t.dispose());
      legGeo.dispose(); armGeo.dispose(); mat.dispose();
    },
  };
}
