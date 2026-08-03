import * as THREE from 'three';
import { rng, range, mergeGeometries, paintGeometry, clamp, lerp } from '../core/math.js';
import { createBuilder } from './builder.js';
import { inAirfield } from './airfield.js';
import { buildLandmark } from './landmarks.js';
import { CELL, BLOCK, GRID, HALF, WORLD_EDGE, cellCenter, districts, districtById, localToWorld } from '../data/districts.js';

/**
 * Procedural city. Roads, blocks, ~120 filler buildings, street furniture and
 * the nine landmarks all get merged down to a handful of draw calls.
 */

const SIDEWALK_H = 0.16;
const ROAD_HALF = 8;                     // 16 m carriageway
const CORE = BLOCK - 8;                  // buildable area inside the sidewalk ring
const LAMP_SPACING = 31;

/** Centrelines of every road, both axes. */
const ROAD_LINES = Array.from({ length: GRID + 1 }, (_, k) => (k - GRID / 2) * CELL);

const isDistrictCell = (() => {
  const set = new Set(districts.map((d) => `${d.cell[0]},${d.cell[1]}`));
  return (i, j) => set.has(`${i},${j}`);
})();

/* ── filler building blocks ──────────────────────────────────────────────── */

const STYLE_FOR = (h) => (h > 40 ? 'facadeGlass' : h > 22 ? 'facadeOffice' : h > 12 ? 'facadeConcrete' : 'facadeBrick');

/**
 * Zones. The grid used to run one height formula and one of four fixed layouts
 * over every cell, which is exactly why it read as a repeating block — the same
 * building, over and over, at slightly different heights.
 *
 * A zone is chosen per cell from its position and the seed, and then drives
 * everything: how tall, how dense, which façade family, and which roof kit. The
 * point is that two neighbouring cells now differ in *kind*, not just in scale.
 */
const ZONES = {
  downtown:    { hMul: 1.35, split: 'tower',     styles: ['facadeGlass', 'facadeOffice'], shops: 0.5, lots: 0.0 },
  midrise:     { hMul: 0.85, split: 'slabs',     styles: ['facadeOffice', 'facadeConcrete'], shops: 0.9, lots: 0.06 },
  market:      { hMul: 0.45, split: 'fine',      styles: ['facadeBrick', 'facadeConcrete'], shops: 1.0, lots: 0.1 },
  industrial:  { hMul: 0.40, split: 'sheds',     styles: ['facadeConcrete', 'facadeBrick'], shops: 0.15, lots: 0.22 },
  residential: { hMul: 0.55, split: 'terrace',   styles: ['facadeBrick'], shops: 0.35, lots: 0.08 },
  waterfront:  { hMul: 0.65, split: 'courtyard', styles: ['facadeConcrete', 'facadeBrick'], shops: 0.7, lots: 0.14 },
};

/**
 * Pick a zone for cell (i, j). Downtown clusters on the plaza, industry sits
 * inland on the south-west, the waterfront hugs the map edge, and the rest is
 * seeded so a given city always regenerates identically.
 */
function zoneFor(i, j, r) {
  const dx = i - 3, dz = j - 3;
  const ring = Math.max(Math.abs(dx), Math.abs(dz));
  const edge = ring >= 3;
  const roll = r();
  if (ring <= 1) return roll > 0.25 ? 'downtown' : 'midrise';
  if (edge) return roll > 0.45 ? 'waterfront' : (roll > 0.2 ? 'market' : 'industrial');
  if (dx < 0 && dz > 0) return roll > 0.5 ? 'industrial' : 'market';
  if (roll > 0.62) return 'midrise';
  if (roll > 0.3) return 'residential';
  return 'market';
}

const TINTS = {
  facadeGlass:    ['#8fb6d4', '#7fa4c4', '#9dc6de', '#75a8cc', '#a3c9dd'],
  facadeOffice:   ['#b6bcc4', '#a7aeb8', '#c3c8cf', '#9ea6b0', '#cdd2d8'],
  facadeConcrete: ['#cfc7b6', '#c2bba9', '#d8d1c1', '#b9b2a1', '#e0d9c9'],
  facadeBrick:    ['#d9a58e', '#c99680', '#e3b49d', '#bd8a75', '#cf9c85'],
};

function fillerBlock(B, r, cx, cz, downtown, zone) {
  const Z = ZONES[zone] ?? ZONES.midrise;
  const hi = lerp(13, 52, downtown) * Z.hMul * range(r, 0.72, 1.3);

  const put = (w, d, ox, oz, h) => {
    // Zone picks the façade family; height still decides within it, so a tall
    // building in a brick district still reads as that district.
    const style = Z.styles.includes(STYLE_FOR(h))
      ? STYLE_FOR(h)
      : Z.styles[(r() * Z.styles.length) | 0];
    const tint = TINTS[style][(r() * 5) | 0];
    const y = SIDEWALK_H + h / 2;
    const bx = cx + ox, bz = cz + oz;
    B.box(style, w, h, d, bx, y, bz, { tile: true, collide: true, color: tint });

    // Cornice: a thin overhang plus a parapet lip, so roofs read as edges
    // rather than as a cut-off texture.
    B.box('concrete', w + 1.1, 0.5, d + 1.1, bx, SIDEWALK_H + h + 0.25, bz, { color: '#3b414a', tile: true, uPer: 5, vPer: 5 });
    for (const [sx, sz, pw, pd] of [[0, 1, w + 0.6, 0.3], [0, -1, w + 0.6, 0.3], [1, 0, 0.3, d + 0.6], [-1, 0, 0.3, d + 0.6]]) {
      B.box('concrete', pw, 0.85, pd, bx + sx * (w / 2 + 0.28), SIDEWALK_H + h + 0.9, bz + sz * (d / 2 + 0.28), { color: '#464d57' });
    }

    // Mid-height banding breaks up tall flat façades.
    if (h > 26) {
      const bands = Math.floor(h / 13);
      for (let i = 1; i <= bands; i++) {
        const by = SIDEWALK_H + (h * i) / (bands + 1);
        B.box('concrete', w + 0.35, 0.4, d + 0.35, bx, by, bz, { color: '#4d545e' });
      }
    }

    // Setback penthouse on the taller ones. It visually rests on the parapet
    // lip, which is decorative and has no collider, so its own collider is
    // extended down to the roof slab that actually carries it — otherwise the
    // load path has a 1.35 m hole in it.
    if (h > 30 && r() > 0.4) {
      const w2 = w * 0.62, d2 = d * 0.62, h2 = range(r, 4, 11);
      const py = SIDEWALK_H + h + 1.35;
      const skirt = py - (SIDEWALK_H + h);
      B.box(style, w2, h2, d2, bx, py + h2 / 2, bz, { tile: true, color: tint });
      B.solid(w2, h2 + skirt, d2, bx, py + h2 / 2 - skirt / 2, bz);
      B.box('concrete', w2 + 0.8, 0.6, d2 + 0.8, bx, py + h2 + 0.3, bz, { color: '#3b414a' });
      B.box('metal', 0.3, 5 + r() * 6, 0.3, bx + w2 * 0.3, py + h2 + 3.5, bz, { color: '#8b939d' });
      if (r() > 0.55) B.sphere('neon', 0.34, 7, 5, bx + w2 * 0.3, py + h2 + 7, bz, { color: '#ff4f5e' });
    }

    // Ground-floor shopfront: canopy, glow strip and a slab of signage.
    if (h > 8 && r() < Z.shops) {
      const neon = ['#ff8a5c', '#46d4ff', '#ffd166', '#ff4f8b', '#7ad4b8', '#b18cff'][(r() * 6) | 0];
      B.box('neon', w * 0.72, 0.26, 0.14, bx, SIDEWALK_H + 4.2, bz + d / 2 + 0.09, { color: neon });
      B.box('neon', 0.14, 0.26, d * 0.72, bx + w / 2 + 0.09, SIDEWALK_H + 4.2, bz, { color: neon });
      B.box('metal', w + 0.5, 0.35, 1.6, bx, SIDEWALK_H + 5.0, bz + d / 2 + 0.7, { color: '#3e454e' });
      B.box('paint', w * 0.34, 1.5, 0.22, bx + w * 0.22, SIDEWALK_H + 6.6, bz + d / 2 + 0.16, { color: '#1c222a' });
      B.box('neon', w * 0.3, 1.1, 0.1, bx + w * 0.22, SIDEWALK_H + 6.6, bz + d / 2 + 0.28, { color: neon });
      // doorway recess
      B.box('paint', 2.2, 3.2, 0.2, bx - w * 0.24, SIDEWALK_H + 1.6, bz + d / 2 + 0.12, { color: '#141a21' });
      B.box('metal', 2.6, 0.18, 0.9, bx - w * 0.24, SIDEWALK_H + 3.4, bz + d / 2 + 0.42, { color: '#4b525b' });
    }

    // Rooftop plant, water tank and railings.
    if (h > 22) {
      const top = SIDEWALK_H + h + 1.35;
      for (let i = 0; i < 3; i++) {
        B.box('metal', 1.4 + r() * 1.8, 0.9 + r() * 1.1, 1.2 + r() * 1.6,
          bx + (r() - 0.5) * (w - 5), top + 0.6, bz + (r() - 0.5) * (d - 5), { color: '#767e88' });
      }
      if (r() > 0.45) {
        const tx = bx + (r() - 0.5) * (w - 6), tz = bz + (r() - 0.5) * (d - 6);
        B.cylinder('metal', 1.4, 1.4, 2.2, 10, tx, top + 2.6, tz, { color: '#9aa2ac' });
        for (let l = 0; l < 4; l++) {
          B.box('metal', 0.2, 1.5, 0.2, tx + (l % 2 ? 1 : -1) * 1.0, top + 0.75, tz + (l < 2 ? 1 : -1) * 1.0, { color: '#5c646e' });
        }
      }
      // fire escape on the street face of brick and concrete blocks
      if (style === 'facadeBrick' || style === 'facadeConcrete') {
        const landings = Math.min(5, Math.floor(h / 6));
        for (let l = 1; l <= landings; l++) {
          const ly = SIDEWALK_H + l * 5.6;
          if (ly > SIDEWALK_H + h - 2) break;
          B.box('metal', 3.4, 0.14, 1.3, bx + w * 0.3, ly, bz + d / 2 + 0.65, { color: '#4a5158' });
          B.box('metal', 3.4, 0.12, 0.1, bx + w * 0.3, ly + 0.55, bz + d / 2 + 1.25, { color: '#5b636b' });
          B.box('metal', 0.1, 1.1, 0.1, bx + w * 0.3 - 1.6, ly + 0.55, bz + d / 2 + 1.25, { color: '#5b636b' });
          B.box('metal', 0.1, 1.1, 0.1, bx + w * 0.3 + 1.6, ly + 0.55, bz + d / 2 + 1.25, { color: '#5b636b' });
        }
      }
    }
  };

  /**
   * Recursive subdivision. Cut the plot in two along its longer axis, with the
   * split point jittered so the halves are rarely equal, and recurse until the
   * pieces are about the size the zone wants. That is what produces terraces of
   * unequal widths, a corner shop beside a tall neighbour, and the occasional
   * gap — rather than the four hand-authored arrangements this replaces.
   */
  function subdivide(x0, z0, x1, z1, depth, minSize, onPlot) {
    const w = x1 - x0, d = z1 - z0;
    const small = Math.min(w, d) < minSize * 1.8 || depth <= 0;
    if (small || r() > 0.86) { onPlot(x0, z0, x1, z1); return; }
    if (w >= d) {
      const cut = x0 + w * range(r, 0.34, 0.66);
      subdivide(x0, z0, cut - 0.8, z1, depth - 1, minSize, onPlot);
      subdivide(cut + 0.8, z0, x1, z1, depth - 1, minSize, onPlot);
    } else {
      const cut = z0 + d * range(r, 0.34, 0.66);
      subdivide(x0, z0, x1, cut - 0.8, depth - 1, minSize, onPlot);
      subdivide(x0, cut + 0.8, x1, z1, depth - 1, minSize, onPlot);
    }
  }

  const H = CORE / 2;
  const plots = [];
  const kit = {
    tower:     { depth: 1, min: 20 },
    slabs:     { depth: 2, min: 15 },
    fine:      { depth: 3, min: 8 },
    sheds:     { depth: 2, min: 13 },
    terrace:   { depth: 3, min: 7 },
    courtyard: { depth: 2, min: 11 },
  }[Z.split];
  subdivide(-H, -H, H, H, kit.depth, kit.min, (ax, az, bx, bz) => plots.push([ax, az, bx, bz]));

  // A courtyard zone hollows its middle out; an industrial one leaves yards.
  const cutMiddle = Z.split === 'courtyard';

  for (const [ax, az, bx, bz] of plots) {
    const pw = bx - ax, pd = bz - az;
    if (pw < 4 || pd < 4) continue;
    const ox = (ax + bx) / 2, oz = (az + bz) / 2;
    if (cutMiddle && Math.abs(ox) < H * 0.4 && Math.abs(oz) < H * 0.4) continue;
    // Vacant lots: a fenced gap reads as a real city far more than another box.
    if (r() < Z.lots) { vacantLot(B, r, cx + ox, cz + oz, pw, pd); continue; }
    // Height varies per plot, and small plots stay small — a 6 m frontage with a
    // 40 m tower on it looks like a glitch, not a city.
    const scale = clamp(Math.min(pw, pd) / 20, 0.28, 1);
    const h = hi * range(r, 0.55, 1.15) * lerp(0.4, 1, scale);
    put(pw - 1.4, pd - 1.4, ox, oz, Math.max(5, h));
  }
}

/** A fenced vacant plot: hoarding, a bit of rubble, weeds. */
function vacantLot(B, r, x, z, w, d) {
  B.quad('road', w - 1, d - 1, x, SIDEWALK_H + 0.02, z, { tile: true, uPer: 6, vPer: 6, color: '#6f6a60' });
  const hw = (w - 1) / 2, hd = (d - 1) / 2;
  for (const s of [-1, 1]) {
    B.box('metal', w - 1, 2.2, 0.16, x, SIDEWALK_H + 1.1, z + s * hd, { color: '#7d858f', collide: true, data: { kind: 'fence' } });
    B.box('metal', 0.16, 2.2, d - 1, x + s * hw, SIDEWALK_H + 1.1, z, { color: '#7d858f', collide: true, data: { kind: 'fence' } });
  }
  for (let i = 0; i < 3; i++) {
    B.box('concrete', range(r, 1.2, 2.6), range(r, 0.4, 1.1), range(r, 1.2, 2.4),
      x + range(r, -hw * 0.6, hw * 0.6), SIDEWALK_H + 0.5, z + range(r, -hd * 0.6, hd * 0.6),
      { color: '#8b8f96', rotY: r() * 3 });
  }
}

/* ── instanced street furniture ──────────────────────────────────────────── */

function lampGeometry() {
  const parts = [];
  const add = (g, c) => { paintGeometry(g, c); parts.push(g); };
  const base = new THREE.CylinderGeometry(0.42, 0.5, 0.5, 10); base.translate(0, 0.25, 0);
  add(base, '#2c333b');
  const pole = new THREE.CylinderGeometry(0.14, 0.2, 8.4, 8); pole.translate(0, 4.4, 0);
  add(pole, '#48515c');
  const arm = new THREE.CylinderGeometry(0.11, 0.12, 2.4, 6);
  arm.rotateZ(Math.PI / 2); arm.translate(1.1, 8.4, 0);
  add(arm, '#48515c');
  const head = new THREE.BoxGeometry(1.5, 0.34, 0.7); head.translate(2.1, 8.24, 0);
  add(head, '#39414a');
  return mergeGeometries(parts);
}

const LEAF = ['#2f6e35', '#3b7d3e', '#488a44', '#2a5f30', '#54934a', '#356b3a'];
const BARK = ['#43301f', '#4e3a26', '#3a2b1c', '#584330'];

/**
 * Three silhouettes so a street of trees does not read as one cloned prop:
 * a broad deciduous canopy, a narrow conifer, and a palm.
 *
 * Returns `{ geo, radius }`. `radius` is the real horizontal reach of the
 * foliage, so placement can keep the canopy clear of buildings and carriageway
 * instead of assuming a trunk is a point — a broad canopy used to reach 3.8 m
 * before instance scaling on a sidewalk band only 4 m wide.
 */
function treeGeometry(seed, kind) {
  const r = rng(seed);
  const parts = [];
  const add = (g, c) => { paintGeometry(g, c); parts.push(g); };
  const bark = BARK[(r() * BARK.length) | 0];

  if (kind === 'conifer') {
    const h = range(r, 5.4, 7.4);
    const base = h * 0.26;                     // bare trunk below the first branches
    // The trunk stops inside the canopy. It used to run the full height while
    // the cone stack bottomed out near the ground and topped out at ~0.7h, so
    // the widest ring sat below the first branches and bare trunk stuck out of
    // the top. Tier apexes now march from just above `base` to exactly h.
    const trunkH = base + 0.7;
    const trunk = new THREE.CylinderGeometry(0.15, 0.30, trunkH, 6);
    trunk.translate(0, trunkH / 2, 0);
    add(trunk, bark);

    const TIERS = 5;
    let widest = 0;
    for (let i = 0; i < TIERS; i++) {
      const f = i / (TIERS - 1);                // 0 at the lowest skirt, 1 at the apex
      const rad = lerp(1.85, 0.42, f);
      const ch = lerp(2.0, 1.1, f);
      const apexY = lerp(base + 1.9, h, f);
      const cone = new THREE.ConeGeometry(rad, ch, 8);
      cone.translate(0, apexY - ch / 2, 0);     // ConeGeometry is centred, so bias by half
      add(cone, LEAF[(r() * LEAF.length) | 0]);
      widest = Math.max(widest, rad);
    }
    return { geo: mergeGeometries(parts), radius: widest };
  }

  if (kind === 'palm') {
    const h = range(r, 5.5, 7.4);
    const seg = 7;
    // Gentle lean with small per-segment steps. The old curve shifted up to
    // 0.23 m between neighbouring 0.15 m-radius segments, which left the trunk
    // as a staircase of visibly disconnected chunks, and planted the crown at a
    // different offset again from the top segment.
    const lean = (t) => Math.sin(t * 1.25) * 0.34;
    for (let i = 0; i < seg; i++) {
      const t = i / seg;
      const c = new THREE.CylinderGeometry(0.15 - t * 0.04, 0.19 - t * 0.04, h / seg + 0.06, 6);
      c.translate(lean(t), (h / seg) * (i + 0.5), 0);
      add(c, '#6b5638');
    }
    const crownX = lean(1);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const frond = new THREE.BoxGeometry(0.16, 0.06, 2.6);
      frond.translate(0, 0, 1.3);
      frond.rotateX(0.42);
      frond.rotateY(a);
      frond.translate(crownX, h, 0);
      add(frond, LEAF[(r() * LEAF.length) | 0]);
    }
    const nut = new THREE.SphereGeometry(0.34, 6, 5);
    nut.translate(crownX, h, 0);
    add(nut, '#5b4a2c');
    // Fronds droop, so their horizontal reach is 2.6 · cos(0.42) / 2 plus lean.
    return { geo: mergeGeometries(parts), radius: crownX + 1.3 * Math.cos(0.42) };
  }

  // deciduous: tapered trunk, two forks, layered canopy
  const h = range(r, 3.8, 5.4);
  const trunk = new THREE.CylinderGeometry(0.2, 0.38, h, 8); trunk.translate(0, h / 2, 0);
  add(trunk, bark);
  for (const s of [-1, 1]) {
    const fork = new THREE.CylinderGeometry(0.1, 0.16, 1.5, 5);
    fork.rotateZ(s * 0.55);
    fork.translate(s * 0.45, h * 0.86, 0);
    add(fork, bark);
  }
  // Tighter and higher than before: ±1.3 offsets with 2.5 m blobs reached 3.8 m
  // sideways and hung down to 1.4 m, which clipped façades, overhung the kerb
  // and swallowed anyone walking underneath.
  const blobs = 4 + Math.floor(r() * 2);
  let reach = 0;
  for (let i = 0; i < blobs; i++) {
    const rad = range(r, 1.1, 1.8);
    const ox = range(r, -0.9, 0.9), oz = range(r, -0.9, 0.9);
    const s = new THREE.SphereGeometry(rad, 8, 6);
    s.translate(ox, h + range(r, 0.3, 1.6), oz);
    add(s, LEAF[(r() * LEAF.length) | 0]);
    reach = Math.max(reach, Math.hypot(ox, oz) + rad);
  }
  return { geo: mergeGeometries(parts), radius: reach };
}

/* ── main entry ──────────────────────────────────────────────────────────── */

export async function buildCity(engine, physics, textures, report = () => {}, yieldFrame = async () => {}) {
  const root = new THREE.Group();
  root.name = 'city';
  engine.scene.add(root);

  const B = createBuilder(textures, physics);
  const out = { signs: [] };
  const r = rng(20260315);

  /* ground + collider ---------------------------------------------------- */
  // `spanAll` keeps map-wide pieces out of the spatial tiles — a 470 m quad
  // would inflate its tile's bounding sphere and defeat frustum culling.
  B.quad('road', WORLD_EDGE * 2, WORLD_EDGE * 2, 0, 0, 0, { tile: true, uPer: 9, vPer: 9, color: '#c9ced4', spanAll: true });
  physics.staticBox(0, -2, 0, WORLD_EDGE, 2, WORLD_EDGE, { kind: 'ground' });

  // Seabed: a wide catch-all well under the ocean so nothing that gets past the
  // sea wall or the bridge can fall forever. bounds.js recovers anything that
  // reaches FLOOR_Y anyway; this is the belt to that pair of braces.
  physics.staticBox(0, -20, 0, WORLD_EDGE * 3, 2, WORLD_EDGE * 3, { kind: 'ground' });

  // rock skirt so the map edge isn't a floating slab
  for (const [ax, az, w, d] of [
    [0, WORLD_EDGE + 3, WORLD_EDGE * 2 + 12, 6],
    [0, -WORLD_EDGE - 3, WORLD_EDGE * 2 + 12, 6],
    [WORLD_EDGE + 3, 0, 6, WORLD_EDGE * 2 + 12],
    [-WORLD_EDGE - 3, 0, 6, WORLD_EDGE * 2 + 12],
  ]) B.box('concrete', w, 8, d, ax, -3.9, az, { color: '#3c4048', tile: true, uPer: 6, vPer: 6, spanAll: true });

  report(0.05);
  await yieldFrame();

  /* sidewalks ------------------------------------------------------------ */
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      const [cx, cz] = cellCenter(i, j);
      // The airfield paves its own apron across the whole j = 0 row, so no
      // sidewalk, kerb, marking, lamp, tree or filler building goes there.
      if (inAirfield(cx, cz)) continue;
      B.box('sidewalk', BLOCK, SIDEWALK_H, BLOCK, cx, SIDEWALK_H / 2, cz, { tile: true, uPer: 3.4, vPer: 3.4, color: '#c8ccd2' });
      physics.staticBox(cx, SIDEWALK_H / 2, cz, BLOCK / 2, SIDEWALK_H / 2, BLOCK / 2, { kind: 'ground' });
      // kerb lip
      for (const s of [-1, 1]) {
        B.box('concrete', BLOCK, 0.2, 0.5, cx, SIDEWALK_H - 0.02, cz + s * (BLOCK / 2 - 0.25), { color: '#9aa0a7' });
        B.box('concrete', 0.5, 0.2, BLOCK, cx + s * (BLOCK / 2 - 0.25), SIDEWALK_H - 0.02, cz, { color: '#9aa0a7' });
      }
    }
  }

  // promenade ring outside the grid
  for (const [ax, az, w, d] of [
    [0, HALF + 13, WORLD_EDGE * 2, 10],
    [0, -HALF - 13, WORLD_EDGE * 2, 10],
    [HALF + 13, 0, 10, WORLD_EDGE * 2],
    [-HALF - 13, 0, 10, WORLD_EDGE * 2],
  ]) {
    B.box('sidewalk', w, SIDEWALK_H, d, ax, SIDEWALK_H / 2, az, { tile: true, uPer: 3.4, vPer: 3.4, color: '#c4c9cf', spanAll: true });
    physics.staticBox(ax, SIDEWALK_H / 2, az, w / 2, SIDEWALK_H / 2, d / 2, { kind: 'ground' });
  }
  // sea wall — keeps the player and the car on the island
  for (const [ax, az, w, d] of [
    [0, WORLD_EDGE - 1, WORLD_EDGE * 2, 1.2],
    [0, -WORLD_EDGE + 1, WORLD_EDGE * 2, 1.2],
    [WORLD_EDGE - 1, 0, 1.2, WORLD_EDGE * 2],
    [-WORLD_EDGE + 1, 0, 1.2, WORLD_EDGE * 2],
  ]) B.box('concrete', w, 1.7, d, ax, 0.85, az, { collide: true, color: '#b3b8bf', tile: true, uPer: 4, vPer: 2, data: { kind: 'wall' }, spanAll: true });

  report(0.18);
  await yieldFrame();

  /* road markings -------------------------------------------------------- */
  const nearAnyLine = (v) => ROAD_LINES.some((L) => Math.abs(v - L) < ROAD_HALF + 2);

  const EDGE_SEGS = 8;
  const SEG_LEN = (WORLD_EDGE * 2) / EDGE_SEGS;

  for (const L of ROAD_LINES) {
    // Solid edge lines, cut into segments so each lands in its own tile.
    for (let s = 0; s < EDGE_SEGS; s++) {
      const c = -WORLD_EDGE + SEG_LEN * (s + 0.5);
      if (inAirfield(L, c) || inAirfield(c, L)) continue;
      B.quad('markings', 0.22, SEG_LEN, L - ROAD_HALF + 0.7, 0.03, c, { color: '#d9d4c4' });
      B.quad('markings', 0.22, SEG_LEN, L + ROAD_HALF - 0.7, 0.03, c, { color: '#d9d4c4' });
      B.quad('markings', SEG_LEN, 0.22, c, 0.031, L - ROAD_HALF + 0.7, { color: '#d9d4c4' });
      B.quad('markings', SEG_LEN, 0.22, c, 0.031, L + ROAD_HALF - 0.7, { color: '#d9d4c4' });
    }

    // dashed centre lines, skipped through junctions
    for (let t = -WORLD_EDGE + 3; t < WORLD_EDGE; t += 7) {
      if (!nearAnyLine(t)) {
        if (!inAirfield(L, t)) B.quad('markings', 0.26, 3.6, L, 0.032, t, { color: '#e8dfbe' });
        if (!inAirfield(t, L)) B.quad('markings', 3.6, 0.26, t, 0.033, L, { color: '#e8dfbe' });
      }
    }
  }

  // zebra crossings on every junction approach
  for (const LX of ROAD_LINES) {
    for (const LZ of ROAD_LINES) {
      if (Math.abs(LX) > HALF || Math.abs(LZ) > HALF) continue;
      if (inAirfield(LX, LZ)) continue;
      for (const s of [-1, 1]) {
        for (let k = 0; k < 6; k++) {
          const o = -6.2 + k * 2.5;
          B.quad('markings', 1.3, 3.2, LX + o, 0.036, LZ + s * (ROAD_HALF + 1.9), { color: '#e9e6da' });
          B.quad('markings', 3.2, 1.3, LX + s * (ROAD_HALF + 1.9), 0.037, LZ + o, { color: '#e9e6da' });
        }
      }
    }
  }

  report(0.34);
  await yieldFrame();

  /* filler blocks -------------------------------------------------------- */
  const maxD = Math.hypot(3, 3);
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      if (isDistrictCell(i, j)) continue;
      const [cx, cz] = cellCenter(i, j);
      if (inAirfield(cx, cz)) continue;
      const downtown = clamp(1 - Math.hypot(i - 3, j - 3) / maxD, 0, 1);
      fillerBlock(B, r, cx, cz, downtown * downtown, zoneFor(i, j, r));
    }
    report(0.34 + (i / GRID) * 0.3);
    await yieldFrame();
  }

  /* landmarks ------------------------------------------------------------ */
  for (const d of districts) {
    buildLandmark(B, d, out);
    await yieldFrame();
  }
  report(0.76);

  /* traffic lights at the four plaza junctions --------------------------- */
  // The junction itself (road centre-lines cross at ±31) is carriageway — a
  // pole planted there stands in the middle of the driving lane. Pull each
  // one back onto the plaza-side kerb (same ROAD_HALF + margin the lamps use)
  // so it stands on the corner instead of in the road.
  const TL_CORNER = 31 - ROAD_HALF - 1.5;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * TL_CORNER, z = sz * TL_CORNER;
    B.cylinder('metal', 0.16, 0.22, 6.4, 8, x, 3.2, z, { color: '#39414a' });
    B.cylinder('metal', 0.12, 0.12, 3.2, 6, x + sx * 1.6, 6.2, z, { rotZ: Math.PI / 2, color: '#39414a' });
    B.box('metal', 0.5, 1.5, 0.5, x + sx * 3.1, 5.7, z, { color: '#242a31' });
    B.sphere('neon', 0.17, 6, 5, x + sx * 3.1, 6.2, z + 0.28, { color: '#e74c3c' });
    B.sphere('neon', 0.17, 6, 5, x + sx * 3.1, 5.7, z + 0.28, { color: '#4d3a10' });
    B.sphere('neon', 0.17, 6, 5, x + sx * 3.1, 5.2, z + 0.28, { color: '#123a1c' });
    physics.staticBox(x, 3.2, z, 0.3, 3.2, 0.3, { kind: 'signpost' });
  }

  const meshes = B.finalize(root);

  /* signs ---------------------------------------------------------------- */
  const signGroup = new THREE.Group();
  out.signs.forEach((s) => signGroup.add(s));
  root.add(signGroup);

  report(0.84);
  await yieldFrame();

  /* street lamps (instanced) --------------------------------------------- */
  // Lamps live on the pavement (road half-width + 1.5 m) with the arm
  // overhanging the carriageway. Local +X is the arm, so world arm direction
  // is (cos rot, −sin rot).
  const onPavement = (t) => !ROAD_LINES.some((L) => Math.abs(t - L) < ROAD_HALF + 3);
  const lampPositions = [];
  for (const L of ROAD_LINES) {
    for (let t = -HALF + 12; t <= HALF - 12; t += LAMP_SPACING) {
      if (!onPavement(t)) continue;
      if (!inAirfield(L + ROAD_HALF + 1.5, t)) lampPositions.push([L + ROAD_HALF + 1.5, t, Math.PI]);
      if (!inAirfield(t, L - ROAD_HALF - 1.5)) lampPositions.push([t, L - ROAD_HALF - 1.5, -Math.PI / 2]);
    }
  }

  const lampGeo = lampGeometry();
  const lampMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.45 });
  const lamps = new THREE.InstancedMesh(lampGeo, lampMat, lampPositions.length);
  lamps.castShadow = true;
  lamps.receiveShadow = false;

  const bulbGeo = new THREE.BoxGeometry(1.15, 0.14, 0.5);
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, fog: true });
  const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, lampPositions.length);

  const poolGeo = new THREE.PlaneGeometry(16, 16);
  poolGeo.rotateX(-Math.PI / 2);
  const poolMat = new THREE.MeshBasicMaterial({
    map: textures.glow, color: 0xffc073, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: true,
  });
  const pools = new THREE.InstancedMesh(poolGeo, poolMat, lampPositions.length);
  pools.renderOrder = 2;

  const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1), pv = new THREE.Vector3();
  lampPositions.forEach(([x, z, rot], k) => {
    qq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot);
    m4.compose(pv.set(x, SIDEWALK_H, z), qq, sc);
    lamps.setMatrixAt(k, m4);
    // bulb + light pool sit at the end of the 2.1 m arm
    const ax = x + Math.cos(rot) * 2.1;
    const az = z - Math.sin(rot) * 2.1;
    m4.compose(pv.set(ax, SIDEWALK_H + 8.1, az), qq, sc);
    bulbs.setMatrixAt(k, m4);
    m4.compose(pv.set(ax, 0.07, az), qq, sc);
    pools.setMatrixAt(k, m4);
  });
  lamps.instanceMatrix.needsUpdate = bulbs.instanceMatrix.needsUpdate = pools.instanceMatrix.needsUpdate = true;
  root.add(lamps, bulbs, pools);

  // lamp poles are thin — one slim collider each so you can't walk through
  lampPositions.forEach(([x, z]) => physics.staticBox(x, 4, z, 0.3, 4, 0.3, { kind: 'lamp' }));

  report(0.9);
  await yieldFrame();

  /* street trees (three instanced species) ------------------------------- */
  const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });

  /**
   * Trees stand on the 4 m sidewalk band between the kerb and the building
   * line. Road centre-line L → kerb at L ± ROAD_HALF, façade at L ± (ROAD_HALF
   * + 4). TREE_INSET puts the trunk 1 m inside the kerb, so a canopy up to
   * CANOPY_MAX may overhang the carriageway (which is what street trees do, and
   * it clears the tallest vehicle) while staying clear of the façade.
   */
  const TREE_INSET = ROAD_HALF + 1.0;
  const FACADE_GAP = 4.0;
  const CANOPY_MAX = TREE_INSET + FACADE_GAP - 0.3;

  const treeSpots = [];
  for (const L of ROAD_LINES) {
    for (let t = -HALF + 22; t <= HALF - 22; t += 21) {
      if (!onPavement(t) || Math.abs(t) < 30) continue;
      if (!inAirfield(L - TREE_INSET, t)) treeSpots.push([L - TREE_INSET, t]);
      if (!inAirfield(t, L + TREE_INSET)) treeSpots.push([t, L + TREE_INSET]);
    }
  }
  // Promenade trees. This used to be a *circle* of radius HALF + 12 laid over a
  // square map, so at 45° it landed at (162, 162) — a road junction deep inside
  // the grid. Walk the four promenade strips instead, which is what the circle
  // was approximating, and keep off the bridge mouth at x ≈ 0.
  const PROM = HALF + 12;
  for (let t = -HALF + 10; t <= HALF - 10; t += 21) {
    if (Math.abs(t) > 7) treeSpots.push([t, PROM]);      // north — bridge is at x ≈ 0
    if (!inAirfield(t, -PROM)) treeSpots.push([t, -PROM]);
    if (!inAirfield(PROM, t)) treeSpots.push([PROM, t]);
    if (!inAirfield(-PROM, t)) treeSpots.push([-PROM, t]);
  }

  // Split the spots between species, then one InstancedMesh per species.
  const SPECIES = [
    { kind: 'deciduous', seed: 99, share: 0.6 },
    { kind: 'conifer', seed: 131, share: 0.25 },
    { kind: 'palm', seed: 173, share: 0.15 },
  ];
  const assigned = treeSpots.map(() => {
    const roll = r();
    let acc = 0;
    for (const s of SPECIES) { acc += s.share; if (roll <= acc) return s.kind; }
    return 'deciduous';
  });

  const treeGeos = [];
  const treeMeshes = [];
  const upAxis = new THREE.Vector3(0, 1, 0);
  for (const spec of SPECIES) {
    const idx = treeSpots.map((_, i) => i).filter((i) => assigned[i] === spec.kind);
    if (!idx.length) continue;
    const { geo, radius } = treeGeometry(spec.seed, spec.kind);
    treeGeos.push(geo);
    // Cap the scale by the species' own canopy reach rather than using one
    // magic range for all three: a broad deciduous at 1.32 × overhung both the
    // façade and the road, while a palm had headroom to spare.
    const maxS = Math.min(1.25, CANOPY_MAX / Math.max(0.5, radius));
    const mesh = new THREE.InstancedMesh(geo, treeMat, idx.length);
    mesh.castShadow = true;
    idx.forEach((spotIndex, n) => {
      const [x, z] = treeSpots[spotIndex];
      const s = range(r, Math.min(0.85, maxS), maxS);
      qq.setFromAxisAngle(upAxis, r() * Math.PI * 2);
      m4.compose(pv.set(x, SIDEWALK_H, z), qq, sc.set(s, s * (0.9 + r() * 0.3), s));
      mesh.setMatrixAt(n, m4);
      // Trunk collider. Every street tree used to be scenery you walked and
      // drove straight through, unlike the lamp posts right beside them.
      physics.staticBox(x, SIDEWALK_H + 2.0, z, 0.42, 2.0, 0.42, { kind: 'tree' });
    });
    mesh.instanceMatrix.needsUpdate = true;
    root.add(mesh);
    treeMeshes.push(mesh);
  }
  sc.set(1, 1, 1);

  /* ocean ---------------------------------------------------------------- */
  const waterA = textures.water;
  const ocean = new THREE.Mesh(
    new THREE.PlaneGeometry(2600, 2600, 1, 1),
    new THREE.MeshStandardMaterial({
      color: 0x11314a, roughness: 0.08, metalness: 0.16,
      normalMap: waterA, normalScale: new THREE.Vector2(0.55, 0.55),
      fog: true,
    }),
  );
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.y = -1.6;
  ocean.receiveShadow = false;
  waterA.repeat.set(90, 90);
  root.add(ocean);

  /* plaza hologram ring --------------------------------------------------- */
  const holo = new THREE.Group();
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xff4b3e, transparent: true, opacity: 0.5,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: true,
  });
  for (let i = 0; i < 3; i++) {
    const t = new THREE.Mesh(new THREE.TorusGeometry(3.4 + i * 1.5, 0.06 + i * 0.02, 6, 48), ringMat);
    t.rotation.x = Math.PI / 2;
    t.position.y = 5.6 + i * 2.4;
    t.userData.spin = (i % 2 ? -1 : 1) * (0.32 - i * 0.07);
    holo.add(t);
  }
  // The rings wrap the plaza's obelisk, which park() authors at landmark-local
  // (0, −13). Map through the district's own frame rather than reusing those
  // numbers as world coordinates.
  const [holoX, holoZ] = localToWorld(districtById.plaza, 0, -13);
  holo.position.set(holoX, SIDEWALK_H, holoZ);
  root.add(holo);

  report(1);

  /* ── runtime hooks ────────────────────────────────────────────────────── */
  const oceanDay = new THREE.Color(0x1c4f74);
  const oceanNight = new THREE.Color(0x061320);
  let scroll = 0;

  return {
    root, meshes, signs: out.signs, ocean, holo, trees: treeMeshes,
    setNight(n) {
      B.setNight(n);
      bulbMat.color.setRGB(1, 0.85 + n * 0.05, 0.62 + n * 0.06).multiplyScalar(0.35 + n * 0.65);
      // Wider, stronger pools: they are the only thing that reads as a light
      // source at street level, since 200 point lights is not an option.
      poolMat.opacity = n * 0.62;
      pools.visible = n > 0.03;
      ocean.material.color.copy(oceanDay).lerp(oceanNight, n);
      ocean.material.roughness = lerp(0.08, 0.03, n);
      ringMat.opacity = 0.34 + n * 0.4;
    },
    update(dt, t, camPos) {
      scroll += dt * 0.014;
      waterA.offset.set(scroll, scroll * 0.63);
      ocean.position.x = camPos.x;
      ocean.position.z = camPos.z;
      for (const ring of holo.children) ring.rotation.z += ring.userData.spin * dt;
      holo.children[1].position.y = 8.0 + Math.sin(t * 0.9) * 0.32;
    },
    dispose() {
      B.dispose();
      lampGeo.dispose(); lampMat.dispose(); bulbGeo.dispose(); bulbMat.dispose();
      poolGeo.dispose(); poolMat.dispose(); treeMat.dispose();
      treeGeos.forEach((g) => g.dispose());
      ringMat.dispose();
      out.signs.forEach((s) => { s.geometry.dispose(); s.material.map?.dispose(); s.material.dispose(); });
    },
  };
}
