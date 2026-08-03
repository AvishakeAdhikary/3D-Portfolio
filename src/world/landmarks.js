import * as THREE from 'three';
import { signTexture } from './textures.js';

/**
 * One builder per district landmark. Each is authored in a local frame whose
 * origin is the block centre and whose +Z points at the street the mission
 * marker sits on — `builder.setFrame()` does the placing.
 */

const BASE = 0.16;            // sidewalk top
const CORE = 38;              // buildable footprint inside a block

/* ── shared bits ─────────────────────────────────────────────────────────── */

function signBoard(B, d, out, { w, h, x = 0, y, z, rotY = 0, tall = false, word, sub }) {
  const map = signTexture(word ?? d.signage, sub ?? d.subsign, d.color, { tall });
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map, toneMapped: true, fog: true }),
  );
  const [wx, wz] = B.toWorld(x, z);
  mesh.position.set(wx, y, wz);
  mesh.rotation.y = B.frameRot() + rotY;
  mesh.userData.isSign = true;
  out.signs.push(mesh);
  return mesh;
}

/**
 * These three wrap or sit on a *specific* volume, so they take that volume's
 * centre (`cx`, `cz`) rather than assuming it is the frame origin. They used to
 * hardcode (0, 0), which silently misplaced every caller whose volume was
 * offset: the PTS slab is built at x = 3, so its parapet, accent band and roof
 * clutter all floated 3 m off the building, and the plaza's obelisk stands at
 * z = -13, so its band hovered over the fountain instead.
 */

/** Thin glowing band wrapped around a rectangular volume. */
function band(B, w, d, y, t, color, thickness = 0.34, cx = 0, cz = 0) {
  B.box('neon', w + 0.3, t, thickness, cx, y, cz + d / 2, { color });
  B.box('neon', w + 0.3, t, thickness, cx, y, cz - d / 2, { color });
  B.box('neon', thickness, t, d + 0.3, cx + w / 2, y, cz, { color });
  B.box('neon', thickness, t, d + 0.3, cx - w / 2, y, cz, { color });
}

/**
 * Flat parapet cap so the façade texture never shows on a roof. It collides:
 * a cap is what physically sits between two stacked volumes (the Minion tower's
 * three setbacks, the school's wings), and leaving it hollow put an unreachable
 * but real 0.8 m hole in each tower's load path.
 */
function cap(B, w, d, y, color = '#343b44', cx = 0, cz = 0) {
  B.box('concrete', w + 1.0, 0.8, d + 1.0, cx, y + 0.4, cz, { collide: true, color, tile: true, uPer: 5, vPer: 5 });
}

/** Rooftop clutter — AC boxes, a water tank, a vent. */
function rooftop(B, w, d, y, seed = 1, cx = 0, cz = 0) {
  const r = (n) => ((Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453) % 1 + 1) % 1;
  for (let i = 0; i < 3; i++) {
    const bw = 1.6 + r(i) * 2.4, bd = 1.4 + r(i + 9) * 2.0, bh = 0.9 + r(i + 3) * 1.3;
    B.box('metal', bw, bh, bd, cx + (r(i + 5) - 0.5) * (w - 6), y + bh / 2, cz + (r(i + 7) - 0.5) * (d - 6), { color: '#7b838d' });
  }
  const tankX = cx + w * 0.26, tankZ = cz - d * 0.24;
  B.cylinder('metal', 1.5, 1.5, 2.6, 10, tankX, y + 1.3 + 1.4, tankZ, { color: '#9aa2ac' });
  for (let l = 0; l < 4; l++) {
    B.box('metal', 0.22, 1.4, 0.22, tankX + (l % 2 ? 1 : -1) * 1.1, y + 0.7, tankZ + (l < 2 ? 1 : -1) * 1.1, { color: '#5c646e' });
  }
  B.box('metal', 0.5, 3.4, 0.5, cx - w * 0.3, y + 1.7, cz + d * 0.28, { color: '#8b939d' });
}

/* ── Minion Technologies — the tallest tower in the city ─────────────────── */

function tower(B, d, out) {
  const acc = d.color;

  B.box('facadeGlass', 34, 9, 28, 0, BASE + 4.5, 0, { tile: true, collide: true, color: '#93b8d2' });
  cap(B, 34, 28, BASE + 9);
  B.box('facadeGlass', 25, 36, 22, 0, BASE + 9.8 + 18, 0, { tile: true, collide: true, color: '#7fa8c6' });
  cap(B, 25, 22, BASE + 45.8);
  B.box('facadeGlass', 19, 26, 17, 0, BASE + 46.6 + 13, 0, { tile: true, collide: true, color: '#8ec0dd' });
  cap(B, 19, 17, BASE + 72.6);
  B.box('facadeGlass', 13, 10, 12, 0, BASE + 73.4 + 5, 0, { tile: true, collide: true, color: '#addcf5' });
  cap(B, 13, 12, BASE + 83.4);

  band(B, 34, 28, BASE + 8.4, 0.5, acc);
  band(B, 25, 22, BASE + 45.2, 0.45, acc);
  band(B, 19, 17, BASE + 72.0, 0.4, acc);

  // corner mullions, floor to crown
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    B.box('metal', 0.6, 36, 0.6, sx * 12.2, BASE + 27.8, sz * 10.8, { color: '#39424d' });
  }

  // spire + aircraft beacon
  B.cylinder('metal', 0.3, 1.0, 20, 8, 0, BASE + 84.2 + 10, 0, { color: '#9aa4b0' });
  B.sphere('neon', 1.0, 10, 8, 0, BASE + 105.4, 0, { color: '#ff4f5e' });
  rooftop(B, 13, 12, BASE + 84.2, 3);

  // entrance
  B.box('metal', 15, 0.4, 4.4, 0, BASE + 5.4, 12.4, { color: '#5f6873' });
  for (const sx of [-6.6, 6.6]) B.box('paint', 0.35, 5.2, 0.35, sx, BASE + 2.6, 14.3, { collide: true, color: '#232a32' });
  B.box('neon', 13, 0.24, 0.24, 0, BASE + 5.2, 14.4, { color: acc });
  B.quad('plaza', 18, 10, 0, BASE + 0.02, 18, { tile: true, color: '#b9bfc7' });

  signBoard(B, d, out, { w: 20, h: 5, y: BASE + 7.2, z: 14.15 });
  signBoard(B, d, out, { w: 14, h: 3.5, y: BASE + 78, z: 6.2, word: 'MINION', sub: 'MEDICAL AI' });
  signBoard(B, d, out, { w: 14, h: 3.5, y: BASE + 78, z: -6.2, rotY: Math.PI, word: 'MINION', sub: 'MEDICAL AI' });
}

/* ── Bharatiya Vidya Bhavan — teaching block with a portico ──────────────── */

function school(B, d, out) {
  B.box('facadeConcrete', 34, 12, 15, 0, BASE + 6, -5, { tile: true, collide: true, color: '#d9cfbb' });
  cap(B, 34, 15, BASE + 12, '#7a6f5c', 0, -5);
  rooftop(B, 34, 15, BASE + 12.8, 11, 0, -5);

  for (const sx of [-14, 14]) {
    B.box('facadeConcrete', 9, 9, 13, sx, BASE + 4.5, 4, { tile: true, collide: true, color: '#cfc4ae' });
    cap(B, 9, 13, BASE + 9, '#7a6f5c', sx, 4);
  }

  // portico — the columns are solid stone, so they collide
  B.box('concrete', 19, 0.9, 6, 0, BASE + 9.4, 5, { color: '#e4dbc9' });
  B.box('concrete', 15, 1.0, 5, 0, BASE + 10.3, 5, { color: '#efe6d4' });
  for (let i = 0; i < 6; i++) {
    B.cylinder('concrete', 0.55, 0.62, 9, 12, -7.5 + i * 3, BASE + 4.5, 7.4, { collide: true, color: '#efe6d4' });
    B.box('concrete', 1.6, 0.4, 1.6, -7.5 + i * 3, BASE + 9.1, 7.4, { color: '#e4dbc9' });
  }
  B.quad('plaza', 20, 8, 0, BASE + 0.02, 12, { tile: true, color: '#c2b9a6' });
  for (let s = 0; s < 3; s++) B.box('concrete', 20 - s * 1.2, 0.16, 1.4 - s * 0.1, 0, BASE + 0.08 + s * 0.16, 9.6 - s * 1.1, { color: '#d6ccb8' });

  // clock
  B.cylinder('paint', 2.1, 2.1, 0.4, 20, 0, BASE + 14.6, 2.6, { rotX: Math.PI / 2, color: '#1c2129' });
  B.cylinder('neon', 1.85, 1.85, 0.44, 20, 0, BASE + 14.6, 2.7, { rotX: Math.PI / 2, color: '#f3ead4' });
  B.box('paint', 0.16, 1.3, 0.14, 0, BASE + 15.2, 2.95, { color: '#1c2129' });
  B.box('paint', 1.0, 0.14, 0.14, 0.42, BASE + 14.6, 2.95, { color: '#1c2129' });
  B.box('facadeConcrete', 7, 5, 1.2, 0, BASE + 14.4, 2.2, { tile: true, uPer: 6, vPer: 6, color: '#d9cfbb' });

  // flagpole
  B.cylinder('metal', 0.14, 0.18, 14, 8, -12, BASE + 7, 13, { color: '#b7bec6' });
  B.box('neon', 2.4, 1.5, 0.08, -10.7, BASE + 13, 13, { color: '#ffa557' });

  signBoard(B, d, out, { w: 18, h: 4.5, y: BASE + 11.6, z: 2.3 });
}

/* ── Amity University — U-shaped academic block with a dome ──────────────── */

function campus(B, d, out) {
  B.box('facadeConcrete', 34, 14, 11, 0, BASE + 7, -13, { tile: true, collide: true, color: '#e6ddcb' });
  cap(B, 34, 11, BASE + 14, '#6f6552', 0, -13);
  for (const sx of [-12.5, 12.5]) {
    B.box('facadeConcrete', 9, 12, 22, sx, BASE + 6, 0, { tile: true, collide: true, color: '#ddd3c0' });
    cap(B, 9, 22, BASE + 12, '#6f6552', sx, 0);
    rooftop(B, 9, 22, BASE + 12.8, sx, sx, 0);
  }

  // drum + dome over the central hall
  B.cylinder('concrete', 6.2, 6.6, 8, 20, 0, BASE + 14 + 4, -13, { collide: true, color: '#efe7d6' });
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    B.box('neon', 0.9, 3.2, 0.2, Math.sin(a) * 6.4, BASE + 18.4, -13 + Math.cos(a) * 6.4, { rotY: a, color: '#d8ffe8' });
  }
  B.sphere('paint', 6.4, 22, 12, 0, BASE + 22, -13, { phi: Math.PI / 2, color: '#5ef2a0' });
  B.cylinder('metal', 0.16, 0.5, 4.5, 8, 0, BASE + 29.2, -13, { color: '#cfd6de' });
  B.sphere('neon', 0.7, 8, 6, 0, BASE + 31.8, -13, { color: '#5ef2a0' });

  // courtyard
  B.quad('grass', 20, 18, 0, BASE + 0.02, 1, { tile: true });
  B.quad('plaza', 5, 18, 0, BASE + 0.03, 1, { tile: true, color: '#c8cdd4' });
  for (const sx of [-7.5, 7.5]) for (const sz of [-5, 3]) {
    B.cylinder('paint', 0.34, 0.4, 3.6, 8, sx, BASE + 1.8, sz, { collide: true, data: { kind: 'tree' }, color: '#4a3626' });
    B.sphere('paint', 2.3, 8, 6, sx, BASE + 4.4, sz, { color: '#3f7a42' });
  }

  // gate
  for (const sx of [-8, 8]) B.box('concrete', 2.2, 8, 2.2, sx, BASE + 4, 16, { collide: true, color: '#efe7d6' });
  B.box('concrete', 18.5, 1.6, 2.0, 0, BASE + 8.8, 16, { color: '#efe7d6' });
  B.box('neon', 15, 0.22, 0.2, 0, BASE + 7.9, 17.1, { color: d.color });

  signBoard(B, d, out, { w: 15, h: 3.75, y: BASE + 9.8, z: 17.15 });
  signBoard(B, d, out, { w: 20, h: 5, y: BASE + 16.5, z: -7.3, word: 'AMITY', sub: 'MCA 8.28 · BCA 8.21' });
}

/* ── Travarsa — low studio with a rooftop billboard ──────────────────────── */

function studio(B, d, out) {
  B.box('facadeBrick', 30, 10, 20, 0, BASE + 5, 0, { tile: true, collide: true, color: '#e2b8a4' });
  cap(B, 30, 20, BASE + 10, '#4b3229');
  rooftop(B, 30, 20, BASE + 10.8, 7);

  // storefront
  B.box('facadeGlass', 24, 4.4, 0.5, 0, BASE + 3.0, 10.1, { tile: true, uPer: 6, vPer: 5, color: '#9fd2e8' });
  B.box('metal', 26, 0.35, 3.4, 0, BASE + 5.6, 11.6, { color: '#3d4650' });
  for (const sx of [-11, 11]) B.box('paint', 0.3, 5.4, 0.3, sx, BASE + 2.7, 13.1, { collide: true, color: '#262d35' });
  B.box('neon', 22, 0.2, 0.2, 0, BASE + 5.4, 13.2, { color: d.color });

  // rooftop billboard
  for (const sx of [-9, 9]) B.box('metal', 0.55, 7, 0.55, sx, BASE + 13.5, -1, { collide: true, color: '#59616b' });
  B.box('metal', 22.6, 0.5, 0.8, 0, BASE + 13.2, -1, { color: '#59616b' });
  signBoard(B, d, out, { w: 22, h: 5.5, y: BASE + 16.2, z: -0.6 });
  signBoard(B, d, out, { w: 22, h: 5.5, y: BASE + 16.2, z: -1.4, rotY: Math.PI });

  B.quad('plaza', 26, 9, 0, BASE + 0.02, 15, { tile: true, color: '#b3bac2' });
  signBoard(B, d, out, { w: 12, h: 3, y: BASE + 7.6, z: 10.4, word: 'TRAVARSA', sub: 'EST. 2020' });
}

/* ── Skill Foundry — barrel-roofed hall with five certificate stacks ─────── */

function foundry(B, d, out) {
  B.box('facadeOffice', 32, 13, 24, 0, BASE + 6.5, 0, { tile: true, collide: true, color: '#9aa3ad' });
  // Barrel roof: a real tilted cylinder collider now, so the hall reads solid
  // right up over its curve instead of only where the box below it reached.
  B.cylinder('metal', 12, 12, 32, 24, 0, BASE + 13, 0, { rotZ: Math.PI / 2, collide: true, color: '#8f98a3', open: false });
  B.box('metal', 32.6, 0.5, 0.6, 0, BASE + 25.2, 0, { color: '#616973' });

  // five stacks, one per certificate
  for (let i = 0; i < 5; i++) {
    const x = -12 + i * 6;
    B.cylinder('concrete', 1.3, 1.6, 13, 12, x, BASE + 19.5, -9, { collide: true, color: '#b7bcc3' });
    B.cylinder('neon', 1.7, 1.7, 0.5, 12, x, BASE + 25.4, -9, { color: d.color });
    B.cylinder('metal', 1.75, 1.75, 0.6, 12, x, BASE + 26.1, -9, { color: '#5c646e' });
  }

  // loading bays
  for (const sx of [-9, 0, 9]) {
    B.box('metal', 6.6, 5.6, 0.5, sx, BASE + 2.8, 12.2, { color: '#41484f' });
    for (let r = 0; r < 6; r++) B.box('metal', 6.4, 0.12, 0.6, sx, BASE + 0.5 + r * 0.95, 12.35, { color: '#6b7079' });
  }
  B.box('metal', 32, 0.6, 3.2, 0, BASE + 6.4, 13.6, { color: '#4d545c' });
  B.box('neon', 30, 0.22, 0.22, 0, BASE + 6.0, 15.1, { color: d.color });
  B.quad('plaza', 30, 10, 0, BASE + 0.02, 17, { tile: true, color: '#aab1b9' });

  // hazard chevrons on the apron
  for (let i = 0; i < 10; i++) B.quad('markings', 1.4, 8, -13.5 + i * 3, BASE + 0.05, 17, { color: i % 2 ? '#f5c518' : '#22262c', rotY: 0.5 });

  signBoard(B, d, out, { w: 22, h: 5.5, y: BASE + 10.4, z: 12.3 });
}

/* ── Publication House — a small classical library ───────────────────────── */

function library(B, d, out) {
  // Every step collides. Only the bottom one used to, so at knee height the
  // whole plot was hollow — you walked through the podium and ended up inside
  // the building's base, and the colonnade above had nothing under it. An audit
  // sweep at 0.9 m found this plot just 6% solid against ~100% everywhere else.
  for (let s = 0; s < 4; s++) B.box('concrete', 32 - s * 1.4, 0.4, 24 - s * 1.4, 0, BASE + 0.2 + s * 0.4, 0, { collide: true, color: '#cdd2d8' });
  const podium = BASE + 1.6;

  B.box('facadeConcrete', 26, 14, 16, 0, podium + 7, -3, { tile: true, collide: true, color: '#dfe3e8' });
  // The entablature is what the cap above actually sits on, so it collides too.
  B.box('concrete', 29, 1.8, 19, 0, podium + 14.9, -3, { collide: true, color: '#eef1f4' });
  cap(B, 29, 19, podium + 15.8, '#5d646c', 0, -3);
  B.box('concrete', 18, 1.4, 3.4, 0, podium + 16.8, 4.2, { color: '#eef1f4' });
  B.box('concrete', 12, 1.2, 3.0, 0, podium + 18.0, 4.2, { color: '#f6f8fa' });

  for (let i = 0; i < 8; i++) {
    const x = -12.25 + i * 3.5;
    B.cylinder('concrete', 0.75, 0.85, 13.5, 14, x, podium + 6.75, 5.6, { collide: true, color: '#f2f5f8' });
    B.box('concrete', 2.1, 0.5, 2.1, x, podium + 13.75, 5.6, { color: '#e6eaee' });
    B.box('concrete', 2.4, 0.4, 2.4, x, podium + 0.2, 5.6, { color: '#e6eaee' });
  }

  // four glowing volumes on the roof, one per publication
  for (let i = 0; i < 4; i++) {
    B.box('paint', 2.6, 3.6, 0.9, -6 + i * 4, podium + 17.6, -6, { rotZ: (i - 1.5) * 0.06, color: ['#7ad4b8', '#9ad8ff', '#ffd166', '#ff9ec0'][i] });
    B.box('neon', 2.7, 0.24, 1.0, -6 + i * 4, podium + 19.2, -6, { color: '#ffffff' });
  }

  B.quad('plaza', 26, 10, 0, BASE + 0.02, 17, { tile: true, color: '#c4c9d0' });
  B.box('neon', 20, 0.24, 0.24, 0, podium + 16.0, 6.0, { color: d.color });
  signBoard(B, d, out, { w: 17, h: 4.25, y: podium + 12.4, z: 5.1 });
}

/* ── PTS Consulting — mid-rise office slab ───────────────────────────────── */

function office(B, d, out) {
  // The slab is offset to x = 3 to leave room for the glass wing, so every
  // feature that belongs to it has to be told so.
  const SLAB_X = 3;
  B.box('facadeOffice', 26, 42, 16, SLAB_X, BASE + 21, 0, { tile: true, collide: true, color: '#aab4c0' });
  cap(B, 26, 16, BASE + 42, '#343b44', SLAB_X, 0);
  rooftop(B, 26, 16, BASE + 42.8, 5, SLAB_X, 0);

  B.box('facadeGlass', 12, 20, 14, -13, BASE + 10, 1, { tile: true, collide: true, color: '#93b6d0' });
  cap(B, 12, 14, BASE + 20, '#343b44', -13, 1);

  // vertical light fin up the slab's front-left corner (x = −10, z = 8)
  B.box('neon', 0.7, 40, 0.7, -9.6, BASE + 21, 8.4, { color: d.color });
  band(B, 26, 16, BASE + 41.4, 0.5, d.color, 0.34, SLAB_X, 0);

  // lobby
  B.box('facadeGlass', 24, 5.4, 0.5, 3, BASE + 2.7, 8.2, { tile: true, uPer: 6, vPer: 6, color: '#a9cbe2' });
  B.box('metal', 26, 0.4, 4.2, 3, BASE + 5.8, 10, { color: '#454d57' });
  for (const sx of [-8, 14]) B.box('paint', 0.34, 5.6, 0.34, sx, BASE + 2.8, 11.9, { collide: true, color: '#242b33' });
  B.quad('plaza', 30, 10, 0, BASE + 0.02, 15, { tile: true, color: '#b6bcc4' });
  B.cylinder('metal', 0.2, 0.2, 7, 8, 15, BASE + 3.5, 13, { color: '#c3c9d0' });

  signBoard(B, d, out, { w: 16, h: 4, y: BASE + 7.6, z: 8.4, x: 3 });
  signBoard(B, d, out, { w: 18, h: 4.5, y: BASE + 37, z: 8.15, x: 3, word: 'PTS', sub: 'CONSULTING SERVICES' });
}

/* ── Project Yard — fenced lot, warehouse, containers, gantry ────────────── */

function yard(B, d, out) {
  B.quad('plaza', CORE, CORE, 0, BASE + 0.02, 0, { tile: true, color: '#9aa0a8' });

  B.box('metal', 24, 11, 15, -5, BASE + 5.5, -10, { tile: true, uPer: 8, vPer: 8, collide: true, color: '#8d97a2' });
  B.cylinder('metal', 7.6, 7.6, 24, 16, -5, BASE + 11, -10, { rotZ: Math.PI / 2, color: '#7c8691' });
  B.box('metal', 10, 6.4, 0.4, -5, BASE + 3.2, -2.4, { color: '#3f464e' });
  for (let r = 0; r < 7; r++) B.box('metal', 9.8, 0.14, 0.5, -5, BASE + 0.6 + r * 0.92, -2.2, { color: '#666e78' });

  // Perimeter fence. One long collider per run rather than one per post: a
  // fence you can walk between the posts of is not a fence.
  const F = CORE / 2 - 0.8;
  for (let i = -6; i <= 6; i++) {
    B.box('metal', 0.24, 3.2, 0.24, i * 3, BASE + 1.6, F, { color: '#6d757f' });
    B.box('metal', 0.24, 3.2, 0.24, i * 3, BASE + 1.6, -F, { color: '#6d757f' });
    B.box('metal', 0.24, 3.2, 0.24, F, BASE + 1.6, i * 3, { color: '#6d757f' });
    B.box('metal', 0.24, 3.2, 0.24, -F, BASE + 1.6, i * 3, { color: '#6d757f' });
  }
  for (const s of [-1, 1]) {
    B.box('metal', CORE - 1.6, 0.18, 0.14, 0, BASE + 3.1, s * F, { color: '#7d858f' });
    B.box('metal', 0.14, 0.18, CORE - 1.6, s * F, BASE + 3.1, 0, { color: '#7d858f' });
    // Full-height barriers spanning each run, not one collider per post.
    B.solid(CORE - 1.6, 3.2, 0.24, 0, BASE + 1.6, s * F, { data: { kind: 'fence' } });
    B.solid(0.24, 3.2, CORE - 1.6, s * F, BASE + 1.6, 0, { data: { kind: 'fence' } });
  }

  // stacked containers
  const CC = ['#c0392b', '#2e86c1', '#e0a800', '#27923f', '#8e44ad', '#16a085'];
  const put = (x, y, z, c, rot = 0) => {
    B.box('metal', 6.1, 2.6, 2.5, x, y + 1.3, z, { rotY: rot, collide: true, color: c, tile: true, uPer: 3, vPer: 3 });
    B.box('neon', 4.2, 0.16, 0.1, x, y + 2.1, z, { rotY: rot, color: '#f2f5f8' });
  };
  put(10, BASE, -12, CC[0]); put(10, BASE + 2.6, -12, CC[1]);
  put(10, BASE, -8.6, CC[2]);
  put(-14, BASE, 6, CC[3], Math.PI / 2);
  put(-14, BASE + 2.6, 6, CC[4], Math.PI / 2);
  put(13, BASE, 8, CC[5], 0.28);

  // gantry crane — the legs are structural steel, so they stop a car
  for (const sx of [-3, 15]) {
    B.box('metal', 0.8, 12, 0.8, sx, BASE + 6, 14, { collide: true, color: '#f0a52c' });
    B.box('metal', 0.8, 12, 0.8, sx, BASE + 6, 4, { collide: true, color: '#f0a52c' });
    B.box('metal', 0.7, 0.7, 10.8, sx, BASE + 11.6, 9, { color: '#f0a52c' });
  }
  B.box('metal', 19, 0.9, 0.9, 6, BASE + 12.4, 14, { color: '#f0a52c' });
  B.box('metal', 19, 0.9, 0.9, 6, BASE + 12.4, 4, { color: '#f0a52c' });
  B.box('metal', 2.4, 1.6, 2.4, 6, BASE + 11.2, 9, { color: '#4d545c' });
  B.box('metal', 0.16, 4.5, 0.16, 6, BASE + 8.2, 9, { color: '#2b3138' });
  B.box('metal', 2.0, 0.6, 1.6, 6, BASE + 5.8, 9, { color: '#f0a52c' });

  // painted lot markings
  for (let i = 0; i < 5; i++) B.quad('markings', 0.22, 8, -2 + i * 4.5, BASE + 0.05, 14, { color: '#e8e4d8' });

  signBoard(B, d, out, { w: 20, h: 5, y: BASE + 15.6, z: -2.6, rotY: Math.PI });
  signBoard(B, d, out, { w: 14, h: 3.5, y: BASE + 8.6, z: -2.3 });
}

/* ── Central Plaza — park, fountain, obelisk ─────────────────────────────── */

function park(B, d, out) {
  B.quad('grass', CORE, CORE, 0, BASE + 0.02, 0, { tile: true });
  B.quad('plaza', 8, CORE, 0, BASE + 0.04, 0, { tile: true, color: '#c1c7ce' });
  B.quad('plaza', CORE, 8, 0, BASE + 0.04, 0, { tile: true, color: '#c1c7ce' });
  B.cylinder('plaza', 12, 12, 0.12, 40, 0, BASE + 0.08, 0, { color: '#ccd2d9' });

  // fountain
  B.cylinder('concrete', 6.4, 6.8, 1.1, 32, 0, BASE + 0.65, 0, { collide: true, color: '#dfe4ea' });
  B.cylinder('concrete', 5.7, 5.9, 0.9, 32, 0, BASE + 0.75, 0, { color: '#aeb6bf' });
  B.cylinder('neon', 5.6, 5.6, 0.12, 32, 0, BASE + 1.06, 0, { color: '#3fa9d8' });
  B.cylinder('concrete', 0.9, 1.5, 3.4, 16, 0, BASE + 2.5, 0, { color: '#e6eaef' });
  B.cylinder('concrete', 2.6, 0.6, 0.5, 20, 0, BASE + 4.4, 0, { color: '#eff3f7' });

  // obelisk
  B.box('concrete', 5.2, 1.0, 5.2, 0, BASE + 0.5, -13, { collide: true, color: '#d3d9df' });
  // Second plinth course — the shaft above rests on this, not on the base.
  B.box('concrete', 4.0, 0.7, 4.0, 0, BASE + 1.35, -13, { collide: true, color: '#e2e7ec' });
  B.box('paint', 2.4, 13, 1.5, 0, BASE + 8.2, -13, { collide: true, color: '#1b222b' });
  B.cone('neon', 1.5, 2.4, 4, 0, BASE + 15.9, -13, { rotY: Math.PI / 4, color: d.color });
  // The obelisk stands at z = −13; this band belongs to it, not to the origin,
  // where it used to hover over the fountain.
  band(B, 2.5, 1.6, BASE + 3.4, 0.2, d.color, 0.16, 0, -13);

  // benches, bins, trees — all solid; you used to walk through every one
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.39;
    const x = Math.cos(a) * 14.5, z = Math.sin(a) * 14.5;
    B.box('paint', 2.6, 0.2, 1.0, x, BASE + 0.62, z, { rotY: -a, color: '#6b4a2f' });
    B.box('paint', 2.6, 0.9, 0.16, x, BASE + 1.05, z, { rotY: -a, color: '#6b4a2f' });
    for (const s of [-1, 1]) B.box('metal', 0.14, 0.62, 0.9, x + Math.cos(-a) * 1.1 * s, BASE + 0.31, z - Math.sin(-a) * 1.1 * s, { rotY: -a, color: '#3a424b' });
    B.solid(2.6, 1.2, 1.0, x, BASE + 0.6, z, { rotY: -a, data: { kind: 'bench' } });
  }
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + 0.2;
    const r = 15.5 + (i % 2) * 2.4;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (Math.abs(x) < 5.2 && Math.abs(z) < 5.2) continue;
    B.cylinder('paint', 0.36, 0.46, 4.2, 8, x, BASE + 2.1, z, { collide: true, data: { kind: 'tree' }, color: '#45301f' });
    B.sphere('paint', 2.7, 9, 7, x, BASE + 5.2, z, { color: i % 3 ? '#3d7a3f' : '#4d8c46' });
    B.sphere('paint', 1.9, 8, 6, x + 1.1, BASE + 6.6, z - 0.7, { color: '#4a8a4a' });
  }

  // corner info plinths
  for (const [sx, sz] of [[-15, 15], [15, 15], [-15, -15], [15, -15]]) {
    B.box('concrete', 1.8, 1.1, 0.5, sx, BASE + 0.55, sz, { color: '#c8ced5' });
    B.box('paint', 1.7, 1.0, 0.14, sx, BASE + 1.1, sz + 0.2, { rotX: -0.5, color: '#161c24' });
  }

  signBoard(B, d, out, { w: 8.4, h: 4.2, y: BASE + 10.5, z: -12.1, tall: true, word: 'AA', sub: 'PORTFOLIO' });
  signBoard(B, d, out, { w: 8.4, h: 4.2, y: BASE + 10.5, z: -13.9, rotY: Math.PI, tall: true, word: 'AA', sub: 'PORTFOLIO' });
}

/* ── dispatch ────────────────────────────────────────────────────────────── */

const BUILDERS = { tower, school, campus, studio, foundry, library, office, yard, park };

export function buildLandmark(B, district, out) {
  const fn = BUILDERS[district.landmark];
  if (!fn) return;
  B.setFrame(district.center[0], district.center[1], district.rot);
  fn(B, district, out);
  B.setFrame(null);
}
