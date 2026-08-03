import * as THREE from 'three';
import { rng } from '../core/math.js';

/**
 * Every map in the game is drawn into a <canvas> at load time. Total cost is
 * a couple of megabytes of VRAM and zero network requests.
 */

function cv(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function tex(canvas, { repeat = 1, srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Speckle noise used by nearly every surface below. */
function grain(ctx, w, h, amount, alpha, seed = 7) {
  const r = rng(seed);
  ctx.save();
  for (let i = 0; i < amount; i++) {
    const x = r() * w, y = r() * h, s = 0.6 + r() * 2.2;
    const v = Math.floor(r() * 255);
    ctx.fillStyle = `rgba(${v},${v},${v},${alpha * (0.3 + r() * 0.7)})`;
    ctx.fillRect(x, y, s, s);
  }
  ctx.restore();
}

/* ── Ground surfaces ─────────────────────────────────────────────────────── */

function asphalt() {
  const S = 512, c = cv(S), x = c.getContext('2d');
  x.fillStyle = '#3f464f'; x.fillRect(0, 0, S, S);

  const r = rng(11);
  // patchy resurfacing
  for (let i = 0; i < 26; i++) {
    const w = 60 + r() * 190, h = 40 + r() * 150;
    x.fillStyle = `rgba(${48 + r() * 30 | 0},${53 + r() * 30 | 0},${60 + r() * 30 | 0},.55)`;
    x.fillRect(r() * S, r() * S, w, h);
  }
  // cracks
  x.strokeStyle = 'rgba(26,29,34,.5)'; x.lineWidth = 1.3;
  for (let i = 0; i < 18; i++) {
    x.beginPath();
    let px = r() * S, py = r() * S;
    x.moveTo(px, py);
    for (let k = 0; k < 5; k++) { px += (r() - 0.5) * 90; py += (r() - 0.5) * 90; x.lineTo(px, py); }
    x.stroke();
  }
  grain(x, S, S, 14000, 0.055, 3);
  return c;
}

function sidewalk() {
  const S = 256, c = cv(S), x = c.getContext('2d');
  x.fillStyle = '#6f7681'; x.fillRect(0, 0, S, S);
  const r = rng(23);
  const n = 4, s = S / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const v = 104 + r() * 26;
    x.fillStyle = `rgb(${v | 0},${v * 1.02 | 0},${v * 1.08 | 0})`;
    x.fillRect(i * s + 1.5, j * s + 1.5, s - 3, s - 3);
  }
  x.strokeStyle = 'rgba(40,44,50,.5)'; x.lineWidth = 2.5;
  for (let i = 0; i <= n; i++) {
    x.beginPath(); x.moveTo(i * s, 0); x.lineTo(i * s, S); x.stroke();
    x.beginPath(); x.moveTo(0, i * s); x.lineTo(S, i * s); x.stroke();
  }
  grain(x, S, S, 5200, 0.07, 5);
  return c;
}

function grass() {
  const S = 256, c = cv(S), x = c.getContext('2d');
  x.fillStyle = '#31502f'; x.fillRect(0, 0, S, S);
  const r = rng(31);
  for (let i = 0; i < 4200; i++) {
    const g = 58 + r() * 52;
    x.fillStyle = `rgba(${34 + r() * 26 | 0},${g | 0},${34 + r() * 22 | 0},.75)`;
    x.fillRect(r() * S, r() * S, 1 + r() * 2.6, 1 + r() * 3.4);
  }
  for (let i = 0; i < 22; i++) {
    x.fillStyle = `rgba(${60 + r() * 30 | 0},${86 + r() * 40 | 0},${50 + r() * 26 | 0},.28)`;
    x.beginPath(); x.ellipse(r() * S, r() * S, 18 + r() * 40, 14 + r() * 32, r() * 3, 0, 7); x.fill();
  }
  return c;
}

function concrete(base = '#8b8f96', seed = 41) {
  const S = 256, c = cv(S), x = c.getContext('2d');
  x.fillStyle = base; x.fillRect(0, 0, S, S);
  const r = rng(seed);
  for (let i = 0; i < 40; i++) {
    x.fillStyle = `rgba(255,255,255,${r() * 0.05})`;
    x.beginPath(); x.ellipse(r() * S, r() * S, 12 + r() * 60, 10 + r() * 50, r() * 3, 0, 7); x.fill();
  }
  grain(x, S, S, 9000, 0.06, seed);
  return c;
}

function metal() {
  const S = 256, c = cv(S), x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, S);
  g.addColorStop(0, '#59616d'); g.addColorStop(0.5, '#454c56'); g.addColorStop(1, '#5c646f');
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  const r = rng(53);
  x.globalAlpha = 0.16;
  for (let i = 0; i < 220; i++) {
    x.strokeStyle = r() > 0.5 ? '#fff' : '#1d2229';
    x.beginPath(); x.moveTo(0, r() * S); x.lineTo(S, r() * S + (r() - 0.5) * 6); x.stroke();
  }
  x.globalAlpha = 1;
  // rivets
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    x.fillStyle = 'rgba(28,32,38,.55)';
    x.beginPath(); x.arc(24 + i * 69, 24 + j * 69, 3.4, 0, 7); x.fill();
  }
  return c;
}

/* ── Building façades ────────────────────────────────────────────────────── */

// Albedo, not final pixels: these get multiplied by a per-building vertex tint
// and then by the lighting, so anything genuinely dark here reads as black on
// the shadowed side of a street.
const FACADES = {
  glass:    { base: '#5a7d99', frame: '#7799b2', glass: ['#6b8fab', '#5f8299', '#78a0ba', '#557a94'], mid: '#375a75', gloss: 0.72, bays: 4 },
  office:   { base: '#98a0a9', frame: '#aab2bb', glass: ['#5d7286', '#69808f', '#54687a'],            mid: '#3d5060', gloss: 0.34, bays: 4 },
  concrete: { base: '#c1b9a8', frame: '#d0c8b7', glass: ['#66717e', '#5b6673', '#707d8b'],            mid: '#414c58', gloss: 0.2,  bays: 3 },
  brick:    { base: '#a4674f', frame: '#b4775c', glass: ['#5c6874', '#515c67'],                       mid: '#3a434c', gloss: 0.18, bays: 3 },
};

/** Daylight albedo for a façade style. */
function facadeMap(style, seed) {
  const cfg = FACADES[style];
  const S = 512, c = cv(S), x = c.getContext('2d');
  const r = rng(seed);
  const n = cfg.bays, cell = S / n;

  x.fillStyle = cfg.base; x.fillRect(0, 0, S, S);

  if (style === 'brick') {
    const bh = 11, bw = 30;
    for (let row = 0; row * bh < S; row++) {
      const off = (row % 2) * (bw / 2);
      for (let col = -1; col * bw < S + bw; col++) {
        const v = r();
        x.fillStyle = `rgba(${166 + v * 44 | 0},${102 + v * 30 | 0},${80 + v * 24 | 0},.9)`;
        x.fillRect(col * bw + off + 1, row * bh + 1, bw - 2.5, bh - 2.5);
      }
    }
  }

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const px = i * cell, py = j * cell;
      const inset = cell * (style === 'glass' ? 0.055 : 0.17);
      const w = cell - inset * 2;
      const h = cell * (style === 'glass' ? 0.78 : 0.5);
      const gy = py + inset;

      // recessed frame
      x.fillStyle = cfg.frame;
      x.fillRect(px + inset - 3, gy - 3, w + 6, h + 6);

      // pane
      const gcol = cfg.glass[(r() * cfg.glass.length) | 0];
      const grd = x.createLinearGradient(px, gy, px, gy + h);
      grd.addColorStop(0, gcol);
      grd.addColorStop(0.42, cfg.mid);
      grd.addColorStop(1, gcol);
      x.fillStyle = grd;
      x.fillRect(px + inset, gy, w, h);

      // sky reflection streak
      x.fillStyle = `rgba(190,220,250,${0.12 + r() * cfg.gloss * 0.26})`;
      x.beginPath();
      x.moveTo(px + inset, gy + h * 0.62);
      x.lineTo(px + inset + w, gy + h * 0.1);
      x.lineTo(px + inset + w, gy);
      x.lineTo(px + inset, gy + h * 0.4);
      x.closePath(); x.fill();

      // mullions
      x.strokeStyle = `rgba(0,0,0,.35)`; x.lineWidth = 1.6;
      x.beginPath(); x.moveTo(px + inset + w / 2, gy); x.lineTo(px + inset + w / 2, gy + h); x.stroke();
      x.beginPath(); x.moveTo(px + inset, gy + h / 2); x.lineTo(px + inset + w, gy + h / 2); x.stroke();

      // sill / spandrel band
      if (style !== 'glass') {
        x.fillStyle = 'rgba(0,0,0,.14)';
        x.fillRect(px + inset - 4, gy + h + 3, w + 8, 5);
      }
    }
  }

  // floor separator lines
  x.strokeStyle = 'rgba(0,0,0,.22)'; x.lineWidth = 2;
  for (let j = 0; j <= n; j++) { x.beginPath(); x.moveTo(0, j * cell); x.lineTo(S, j * cell); x.stroke(); }

  grain(x, S, S, 6000, 0.05, seed + 3);
  return c;
}

/** Matching emissive map: the same bays, most of them dark. */
function facadeEmissive(style, seed) {
  const cfg = FACADES[style];
  const S = 512, c = cv(S), x = c.getContext('2d');
  const r = rng(seed * 7 + 1);
  const n = cfg.bays, cell = S / n;

  x.fillStyle = '#000'; x.fillRect(0, 0, S, S);

  const warm = ['#ffd79a', '#ffc477', '#ffe6bb', '#ffb865'];
  const cool = ['#8fd8ff', '#b9ecff', '#6fc6f2'];

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (r() > (style === 'glass' ? 0.46 : 0.4)) continue;
      const px = i * cell, py = j * cell;
      const inset = cell * (style === 'glass' ? 0.055 : 0.17);
      const w = cell - inset * 2;
      const h = cell * (style === 'glass' ? 0.78 : 0.5);
      const gy = py + inset;

      x.fillStyle = r() > 0.78 ? cool[(r() * cool.length) | 0] : warm[(r() * warm.length) | 0];
      x.globalAlpha = 0.55 + r() * 0.45;
      x.fillRect(px + inset, gy, w, h);
      x.globalAlpha = 1;

      // silhouette of a ceiling light / desk, breaks up the flat rectangle
      x.fillStyle = 'rgba(0,0,0,.35)';
      x.fillRect(px + inset, gy + h * (0.55 + r() * 0.2), w, h * 0.16);
      x.strokeStyle = 'rgba(0,0,0,.5)'; x.lineWidth = 1.6;
      x.beginPath(); x.moveTo(px + inset + w / 2, gy); x.lineTo(px + inset + w / 2, gy + h); x.stroke();
    }
  }
  return c;
}

/* ── Text & signage ──────────────────────────────────────────────────────── */

const DISPLAY = '"Haettenschweiler","Arial Narrow Bold","Franklin Gothic Heavy",Impact,sans-serif';

/**
 * A lit sign board: big display word plus a small subtitle. Used for every
 * district landmark and for the plaza hologram.
 */
export function signTexture(word, sub, color = '#ff4b3e', opts = {}) {
  const W = 1024, H = opts.tall ? 512 : 256;
  const c = cv(W, H), x = c.getContext('2d');

  x.fillStyle = opts.bg ?? '#0a0e14';
  x.fillRect(0, 0, W, H);

  if (opts.bg !== 'transparent') {
    const g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgba(255,255,255,.06)');
    g.addColorStop(1, 'rgba(0,0,0,.4)');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
  }

  x.strokeStyle = color; x.lineWidth = 6;
  x.globalAlpha = 0.55; x.strokeRect(14, 14, W - 28, H - 28); x.globalAlpha = 1;

  x.textAlign = 'center';
  x.textBaseline = 'middle';

  const bigY = sub ? H * 0.42 : H * 0.5;
  const bigSize = Math.min(H * (sub ? 0.52 : 0.62), (W * 1.55) / Math.max(6, word.length));
  x.font = `${bigSize}px ${DISPLAY}`;
  x.shadowColor = color; x.shadowBlur = 46;
  x.fillStyle = '#fffdf4';
  x.fillText(word, W / 2, bigY);
  x.shadowBlur = 0;

  x.fillStyle = color;
  x.globalAlpha = 0.35;
  x.fillText(word, W / 2, bigY);
  x.globalAlpha = 1;

  if (sub) {
    x.font = `${Math.round(H * 0.11)}px ui-monospace,Consolas,monospace`;
    x.fillStyle = color;
    x.letterSpacing = '8px';
    x.fillText(sub, W / 2, H * 0.76);
  }

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * A round map-blip badge: dark disc, glowing ring, glyph. The canvas stays
 * transparent outside the disc so it floats instead of reading as a sticker.
 */
export function labelTexture(glyph, color = '#ff4b3e', bg = 'rgba(8,10,14,.88)') {
  const S = 256, c = cv(S), x = c.getContext('2d');
  const R = S / 2 - 14;

  x.beginPath(); x.arc(S / 2, S / 2, R, 0, Math.PI * 2);
  x.fillStyle = bg; x.fill();

  x.lineWidth = 11;
  x.strokeStyle = color;
  x.shadowColor = color; x.shadowBlur = 26;
  x.stroke();
  x.shadowBlur = 0;

  x.beginPath(); x.arc(S / 2, S / 2, R - 12, 0, Math.PI * 2);
  x.strokeStyle = 'rgba(255,255,255,.22)'; x.lineWidth = 2; x.stroke();

  x.fillStyle = color;
  x.font = `126px ${DISPLAY}`;
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.shadowColor = color; x.shadowBlur = 22;
  x.fillText(glyph, S / 2, S / 2 + 5);

  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Soft radial falloff — marker beams, light pools, particle sprites. */
function radialAlpha(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const S = 128, c = cv(S), x = c.getContext('2d');
  const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, inner); g.addColorStop(0.45, 'rgba(255,255,255,.42)'); g.addColorStop(1, outer);
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  return c;
}


/**
 * Derive a tangent-space normal map from an albedo canvas.
 *
 * These surfaces are all drawn procedurally, so there is no authored height
 * data — but the albedo's own luminance is a decent stand-in for it: mortar
 * lines are darker than brick, panel gaps darker than panel. A Sobel gradient
 * over luminance therefore lands bumps exactly where the drawn detail is, which
 * is what makes a flat painted façade catch light like a surface.
 *
 * Generated at half the albedo resolution: a normal map carries low-frequency
 * information and nobody can tell, and it keeps the bake cost down.
 */
function normalFromLuma(canvas, strength = 2.2) {
  const S = Math.max(64, canvas.width >> 1);
  const src = cv(S);
  const sx = src.getContext('2d');
  sx.drawImage(canvas, 0, 0, S, S);
  const data = sx.getImageData(0, 0, S, S).data;

  const luma = new Float32Array(S * S);
  for (let i = 0; i < S * S; i++) {
    luma[i] = (data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114) / 255;
  }

  const out = cv(S);
  const ox = out.getContext('2d');
  const img = ox.createImageData(S, S);
  const at = (x, y) => luma[((y + S) % S) * S + ((x + S) % S)];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // Sobel, wrapping at the edges so the map tiles like its albedo does.
      const gx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1))
               - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const gy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1))
               - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      const nx = -gx * strength, ny = -gy * strength, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const k = (y * S + x) * 4;
      img.data[k] = ((nx / len) * 0.5 + 0.5) * 255;
      img.data[k + 1] = ((ny / len) * 0.5 + 0.5) * 255;
      img.data[k + 2] = ((nz / len) * 0.5 + 0.5) * 255;
      img.data[k + 3] = 255;
    }
  }
  ox.putImageData(img, 0, 0);
  return out;
}

/**
 * Roughness from albedo luminance. Darker patches on these materials are
 * grouting, tar, dirt and shadowed recesses, all of which are rougher than the
 * bright faces around them — so an inverted, compressed luminance is a usable
 * roughness channel and costs one pass over the pixels.
 */
function roughFromLuma(canvas, lo = 0.55, hi = 1.0) {
  const S = Math.max(64, canvas.width >> 1);
  const src = cv(S);
  const sx = src.getContext('2d');
  sx.drawImage(canvas, 0, 0, S, S);
  const d = sx.getImageData(0, 0, S, S);
  for (let i = 0; i < S * S; i++) {
    const l = (d.data[i * 4] * 0.299 + d.data[i * 4 + 1] * 0.587 + d.data[i * 4 + 2] * 0.114) / 255;
    const v = Math.round((hi - (hi - lo) * l) * 255);
    d.data[i * 4] = v; d.data[i * 4 + 1] = v; d.data[i * 4 + 2] = v; d.data[i * 4 + 3] = 255;
  }
  sx.putImageData(d, 0, 0);
  return src;
}

/* ── Public factory ──────────────────────────────────────────────────────── */

function crate() {
  const S = 256, c = cv(S), x = c.getContext('2d');
  const r = rng(77);
  x.fillStyle = '#8a5f34'; x.fillRect(0, 0, S, S);
  for (let i = 0; i < 9; i++) {
    const y = i * 28;
    x.fillStyle = `rgba(${120 + r() * 50 | 0},${82 + r() * 34 | 0},${44 + r() * 24 | 0},.95)`;
    x.fillRect(0, y + 1.5, S, 25);
    x.strokeStyle = 'rgba(48,30,14,.5)'; x.lineWidth = 1.4;
    x.strokeRect(0, y + 1.5, S, 25);
  }
  // corner braces + diagonal
  x.fillStyle = 'rgba(58,38,18,.85)';
  x.fillRect(0, 0, 16, S); x.fillRect(S - 16, 0, 16, S);
  x.fillRect(0, 0, S, 16); x.fillRect(0, S - 16, S, 16);
  x.save();
  x.strokeStyle = 'rgba(58,38,18,.7)'; x.lineWidth = 15;
  x.beginPath(); x.moveTo(14, 14); x.lineTo(S - 14, S - 14); x.stroke();
  x.restore();
  grain(x, S, S, 6000, 0.08, 9);
  return c;
}

/** Tangent-space normal map for the ocean: two crossed sine wave trains. */
function waterNormal() {
  const S = 256, c = cv(S), x = c.getContext('2d');
  const img = x.createImageData(S, S);
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const u = (i / S) * Math.PI * 2, v = (j / S) * Math.PI * 2;
      // height field, then its analytic gradient
      const dx = 0.55 * Math.cos(u * 3) + 0.3 * Math.cos(u * 7 + v * 2) + 0.16 * Math.cos(u * 13 - v * 5);
      const dy = 0.42 * Math.cos(v * 4) + 0.26 * Math.cos(v * 9 - u * 3) + 0.14 * Math.cos(v * 15 + u * 4);
      const nx = -dx * 0.42, ny = -dy * 0.42, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const k = (j * S + i) * 4;
      img.data[k] = ((nx / len) * 0.5 + 0.5) * 255;
      img.data[k + 1] = ((ny / len) * 0.5 + 0.5) * 255;
      img.data[k + 2] = ((nz / len) * 0.5 + 0.5) * 255;
      img.data[k + 3] = 255;
    }
  }
  x.putImageData(img, 0, 0);
  return c;
}

export function createTextures(renderer) {
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const T = {};

  // Tiling is driven by geometry UVs everywhere, so every texture stays at 1:1.
  T.asphalt = tex(asphalt(), { aniso });
  T.sidewalk = tex(sidewalk(), { aniso });
  T.grass = tex(grass(), { aniso });
  T.concrete = tex(concrete('#8b8f96', 41), { aniso });
  T.plaza = tex(concrete('#9aa0a8', 67), { aniso });
  T.metal = tex(metal(), { aniso });
  T.crate = tex(crate(), { aniso });
  T.water = tex(waterNormal(), { srgb: false, aniso });

  T.facade = {};
  T.facadeEmissive = {};
  T.facadeNormal = {};
  T.facadeRough = {};
  Object.keys(FACADES).forEach((style, i) => {
    const albedo = facadeMap(style, 100 + i * 17);
    T.facade[style] = tex(albedo, { aniso });
    T.facadeEmissive[style] = tex(facadeEmissive(style, 100 + i * 17), { aniso });
    // Non-colour data, so these must stay in linear space.
    T.facadeNormal[style] = tex(normalFromLuma(albedo, style === 'brick' ? 3.2 : 2.0), { srgb: false, aniso });
    T.facadeRough[style] = tex(roughFromLuma(albedo, style === 'glass' ? 0.12 : 0.6), { srgb: false, aniso });
  });

  // Ground and structural surfaces get the same treatment.
  const surfaceSources = {
    asphalt: [asphalt(), 2.6, 0.72],
    sidewalk: [sidewalk(), 2.4, 0.78],
    concrete: [concrete('#8b8f96', 41), 2.0, 0.74],
    metal: [metal(), 1.6, 0.30],
    crate: [crate(), 2.8, 0.8],
  };
  T.normal = {};
  T.rough = {};
  for (const [k, [canvas, strength, roughHi]] of Object.entries(surfaceSources)) {
    T.normal[k] = tex(normalFromLuma(canvas, strength), { srgb: false, aniso });
    T.rough[k] = tex(roughFromLuma(canvas, 0.45, roughHi), { srgb: false, aniso });
  }

  T.glow = tex(radialAlpha(), { srgb: false, aniso: 1 });
  T.glow.wrapS = T.glow.wrapT = THREE.ClampToEdgeWrapping;

  T.signTexture = signTexture;
  T.labelTexture = labelTexture;

  T.dispose = () => {
    const seen = new Set();
    const walk = (o) => {
      if (!o || seen.has(o)) return;
      seen.add(o);
      if (o.isTexture) o.dispose();
      else if (typeof o === 'object') Object.values(o).forEach(walk);
    };
    walk(T);
  };

  return T;
}
