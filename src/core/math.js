import * as THREE from 'three';

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => (v - a) / (b - a);
export const smoothstep = (t) => t * t * (3 - 2 * t);
export const TAU = Math.PI * 2;

/** Frame-rate independent exponential smoothing. `l` ≈ how fast, in 1/s. */
export const damp = (a, b, l, dt) => lerp(a, b, 1 - Math.exp(-l * dt));

/** Shortest signed angular difference, wrapped to (-π, π]. */
export function angleDelta(from, to) {
  let d = (to - from) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

export function dampAngle(a, b, l, dt) {
  return a + angleDelta(a, b) * (1 - Math.exp(-l * dt));
}

/** mulberry32 — small, fast, and identical across reloads so the city is stable. */
export function rng(seed = 1337) {
  let s = seed >>> 0;
  return function next() {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = (r, arr) => arr[Math.floor(r() * arr.length) % arr.length];
export const range = (r, a, b) => a + r() * (b - a);

/**
 * Concatenate BufferGeometries that share an attribute set into one buffer.
 * three's BufferGeometryUtils lives in /addons; this keeps the bundle to the
 * single vendored core file.
 */
export function mergeGeometries(geos) {
  const list = geos.filter((g) => g && g.attributes.position);
  if (!list.length) return new THREE.BufferGeometry();

  const names = Object.keys(list[0].attributes);
  let vCount = 0, iCount = 0;
  for (const g of list) {
    vCount += g.attributes.position.count;
    iCount += g.index ? g.index.count : g.attributes.position.count;
  }

  const buffers = {};
  for (const n of names) {
    buffers[n] = {
      itemSize: list[0].attributes[n].itemSize,
      data: new Float32Array(vCount * list[0].attributes[n].itemSize),
      off: 0,
    };
  }
  const index = new (vCount > 65535 ? Uint32Array : Uint16Array)(iCount);

  let vOff = 0, iOff = 0;
  for (const g of list) {
    for (const n of names) {
      const src = g.attributes[n];
      if (!src) continue;
      buffers[n].data.set(src.array, buffers[n].off);
      buffers[n].off += src.array.length;
    }
    const c = g.attributes.position.count;
    if (g.index) {
      const ia = g.index.array;
      for (let k = 0; k < ia.length; k++) index[iOff++] = ia[k] + vOff;
    } else {
      for (let k = 0; k < c; k++) index[iOff++] = vOff + k;
    }
    vOff += c;
  }

  const out = new THREE.BufferGeometry();
  for (const n of names) out.setAttribute(n, new THREE.BufferAttribute(buffers[n].data, buffers[n].itemSize));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  out.computeBoundingSphere();
  return out;
}

/** Paint a flat colour into a geometry's `color` attribute (for merged meshes). */
export function paintGeometry(geo, hex) {
  const c = new THREE.Color(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/**
 * Rescale a box geometry's UVs so texture density stays constant regardless of
 * building size. Assumes a BoxGeometry vertex order (6 faces × 4 verts).
 */
export function tileBoxUVs(geo, w, h, d, uPer = 3.2, vPer = 3.4) {
  const uv = geo.attributes.uv;
  const faceScale = [
    [d / uPer, h / vPer], [d / uPer, h / vPer],   // +x, -x
    [w / uPer, d / uPer], [w / uPer, d / uPer],   // +y, -y
    [w / uPer, h / vPer], [w / uPer, h / vPer],   // +z, -z
  ];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = faceScale[f];
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
    }
  }
  uv.needsUpdate = true;
  return geo;
}
