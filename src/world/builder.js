import * as THREE from 'three';
import { mergeGeometries, paintGeometry, tileBoxUVs } from '../core/math.js';
import { WORLD_EDGE } from '../data/districts.js';

/**
 * Collects every static piece of the city into geometry buckets, then merges
 * each bucket into one mesh.
 *
 * Buckets are keyed by *material × spatial chunk*, not by material alone. One
 * city-wide mesh per material is the fewest possible draw calls, but its
 * bounding sphere covers the whole map, so neither the main camera nor the
 * shadow camera can cull any of it — every frame re-rasterises all 120k
 * triangles into the shadow map. Chunking to 124 m tiles costs a few more draw
 * calls and buys back roughly half the frame.
 */

const WHITE = '#ffffff';
const CHUNK = 124;                                  // two block-pitches
const chunkIndex = (v) => Math.floor((v + WORLD_EDGE) / CHUNK);
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

export function createBuilder(textures, physics) {
  const buckets = new Map();
  const finalized = [];         // merged meshes, kept so dispose can free them
  const T = textures;

  /**
   * `normalMap`/`roughnessMap` come from textures.js, derived from each albedo's
   * own luminance — so the bumps land exactly on the drawn detail. `normalScale`
   * is kept modest: these are inferred surfaces, not measured ones, and pushing
   * them hard makes flat walls look like crumpled foil.
   */
  function mat(map, o = {}) {
    const m = new THREE.MeshStandardMaterial({
      map: map ?? null,
      normalMap: o.normalMap ?? null,
      roughnessMap: o.roughnessMap ?? null,
      vertexColors: true,
      roughness: o.roughness ?? 0.85,
      metalness: o.metalness ?? 0.04,
      emissive: o.emissiveMap ? 0xffffff : (o.emissive ?? 0x000000),
      emissiveMap: o.emissiveMap ?? null,
      emissiveIntensity: 0,
      envMapIntensity: o.envMapIntensity ?? 1,
      flatShading: !!o.flat,
    });
    // Set after construction: passing `normalScale: undefined` to the
    // constructor makes three warn about an undefined parameter.
    if (o.normalMap) m.normalScale.setScalar(o.normalStrength ?? 0.7);
    return m;
  }

  const F = (style, o) => mat(T.facade[style], {
    ...o,
    normalMap: T.facadeNormal?.[style] ?? null,
    roughnessMap: T.facadeRough?.[style] ?? null,
    emissiveMap: T.facadeEmissive[style],
  });
  const materials = {
    facadeGlass:    F('glass',    { roughness: 0.26, metalness: 0.62, normalStrength: 0.45, envMapIntensity: 1.5 }),
    facadeOffice:   F('office',   { roughness: 0.70, metalness: 0.14, normalStrength: 0.7 }),
    facadeConcrete: F('concrete', { roughness: 0.90, metalness: 0.02, normalStrength: 0.85 }),
    facadeBrick:    F('brick',    { roughness: 0.95, metalness: 0.00, normalStrength: 1.0 }),
    road:           mat(T.asphalt,  { roughness: 0.94, normalMap: T.normal?.asphalt, roughnessMap: T.rough?.asphalt, normalStrength: 0.55 }),
    concrete:       mat(T.concrete, { roughness: 0.92, normalMap: T.normal?.concrete, roughnessMap: T.rough?.concrete, normalStrength: 0.6 }),
    plaza:          mat(T.plaza,    { roughness: 0.86, normalMap: T.normal?.concrete, normalStrength: 0.5 }),
    sidewalk:       mat(T.sidewalk, { roughness: 0.94, normalMap: T.normal?.sidewalk, roughnessMap: T.rough?.sidewalk, normalStrength: 0.7 }),
    grass:          mat(T.grass,    { roughness: 1.0 }),
    metal:          mat(T.metal,    { roughness: 0.45, metalness: 0.72, normalMap: T.normal?.metal, roughnessMap: T.rough?.metal, normalStrength: 0.5, envMapIntensity: 1.4 }),
    paint:          mat(null,              { roughness: 0.62, metalness: 0.08 }),
    dark:           mat(null,              { roughness: 0.78, metalness: 0.22 }),
    markings:       mat(null,              { roughness: 0.68 }),
    neon:           new THREE.MeshBasicMaterial({ vertexColors: true, fog: true }),
  };

  const EMISSIVE_MATS = ['facadeGlass', 'facadeOffice', 'facadeConcrete', 'facadeBrick'];

  /**
   * `bucket` names the material; `wx`/`wz` decide which spatial tile it lands
   * in. Pass `spanAll` for pieces that genuinely cover the map (the ground
   * plane) so they are not split.
   */
  function push(bucket, geo, wx = 0, wz = 0, spanAll = false) {
    const key = spanAll ? `${bucket}|all` : `${bucket}|${chunkIndex(wx)}_${chunkIndex(wz)}`;
    let entry = buckets.get(key);
    if (!entry) { entry = { material: bucket, geos: [] }; buckets.set(key, entry); }
    entry.geos.push(geo);
  }

  /**
   * Local frame. Landmarks are authored facing +Z around the origin, then
   * dropped onto their block with one `setFrame` call.
   */
  let frame = null;
  function setFrame(x0, z0, rot) {
    frame = (x0 === null) ? null : { x0, z0, rot, c: Math.cos(rot), s: Math.sin(rot) };
  }
  function fx(x, z) { return frame ? frame.x0 + x * frame.c + z * frame.s : x; }
  function fz(x, z) { return frame ? frame.z0 - x * frame.s + z * frame.c : z; }
  function fr(r) { return frame ? r + frame.rot : r; }

  function place(geo, x, y, z, rotY = 0, rotX = 0, rotZ = 0) {
    if (rotY || rotX || rotZ) {
      _e.set(rotX, rotY, rotZ, 'YXZ');
      _q.setFromEuler(_e);
      _m.makeRotationFromQuaternion(_q);
    } else {
      _m.identity();
    }
    _m.setPosition(x, y, z);
    geo.applyMatrix4(_m);
    return geo;
  }

  const api = {
    materials,
    buckets,
    setFrame,
    /** Local → world helpers, for callers that need the mapped position. */
    toWorld: (x, z) => [fx(x, z), fz(x, z)],
    frameRot: () => (frame ? frame.rot : 0),

    /**
     * Axis-aligned-ish box. `collide` adds a matching static Rapier cuboid.
     * `tile` rescales UVs so texture density is size-independent.
     */
    box(bucket, w, h, d, x, y, z, o = {}) {
      const g = new THREE.BoxGeometry(w, h, d);
      if (o.tile) tileBoxUVs(g, w, h, d, o.uPer ?? 12, o.vPer ?? 14.4);
      paintGeometry(g, o.color ?? WHITE);
      const wx = fx(x, z), wz = fz(x, z), ry = fr(o.rotY ?? 0);
      place(g, wx, y, wz, ry, o.rotX ?? 0, o.rotZ ?? 0);
      push(bucket, g, wx, wz, o.spanAll);
      if (o.collide) {
        physics.staticBox(wx, y, wz, w / 2, h / 2, d / 2, o.data ?? { kind: 'building' }, ry);
      }
      return g;
    },

    /**
     * A collider with no geometry, in the local frame. For things whose solid
     * volume is not one of their visual boxes — a run of fence posts, a gantry
     * leg pair, a colonnade — where matching a collider to each little box would
     * leave gaps you can walk straight through.
     */
    solid(w, h, d, x, y, z, o = {}) {
      const wx = fx(x, z), wz = fz(x, z);
      physics.staticBox(wx, y, wz, w / 2, h / 2, d / 2, o.data ?? { kind: 'building' }, fr(o.rotY ?? 0));
    },

    /** Flat horizontal quad (roads, markings, grass patches, light pools). */
    quad(bucket, w, d, x, y, z, o = {}) {
      const g = new THREE.PlaneGeometry(w, d, o.segs ?? 1, o.segs ?? 1);
      if (o.tile) {
        const uv = g.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (w / (o.uPer ?? 4)), uv.getY(i) * (d / (o.vPer ?? 4)));
      }
      paintGeometry(g, o.color ?? WHITE);
      const qx = fx(x, z), qz = fz(x, z);
      place(g, qx, y, qz, fr(o.rotY ?? 0), -Math.PI / 2, 0);
      push(bucket, g, qx, qz, o.spanAll);
      return g;
    },

    cylinder(bucket, rTop, rBot, h, seg, x, y, z, o = {}) {
      const g = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, !!o.open);
      paintGeometry(g, o.color ?? WHITE);
      const wx = fx(x, z), wz = fz(x, z);
      place(g, wx, y, wz, fr(o.rotY ?? 0), o.rotX ?? 0, o.rotZ ?? 0);
      push(bucket, g, wx, wz, o.spanAll);
      if (o.collide) {
        // A real cylinder, not a box at r × 0.85 — that under-covered wide drums
        // and domes and over-covered slim columns. `rotZ` is the only tilt any
        // caller uses (barrel roofs), and Rapier's cylinder is Y-up like ours.
        physics.staticCylinder(wx, y, wz, h / 2, Math.max(rTop, rBot), o.data ?? { kind: 'building' }, o.rotZ ?? 0);
      }
      return g;
    },

    sphere(bucket, r, wSeg, hSeg, x, y, z, o = {}) {
      const g = new THREE.SphereGeometry(r, wSeg, hSeg, 0, Math.PI * 2, 0, o.phi ?? Math.PI);
      paintGeometry(g, o.color ?? WHITE);
      const wx = fx(x, z), wz = fz(x, z);
      place(g, wx, y, wz, fr(o.rotY ?? 0), o.rotX ?? 0, o.rotZ ?? 0);
      push(bucket, g, wx, wz, o.spanAll);
      return g;
    },

    cone(bucket, r, h, seg, x, y, z, o = {}) {
      const g = new THREE.ConeGeometry(r, h, seg);
      paintGeometry(g, o.color ?? WHITE);
      const wx = fx(x, z), wz = fz(x, z);
      place(g, wx, y, wz, fr(o.rotY ?? 0), o.rotX ?? 0, o.rotZ ?? 0);
      push(bucket, g, wx, wz, o.spanAll);
      return g;
    },

    /** Push a pre-built, already-positioned geometry. */
    raw(bucket, geo, color, wx = 0, wz = 0) {
      paintGeometry(geo, color ?? WHITE);
      push(bucket, geo, wx, wz);
      return geo;
    },

    /**
     * Merge each material×tile bucket into one mesh. Flat surfaces skip shadow
     * casting — a road cannot shade anything, and every caster costs a draw
     * call in the shadow pass.
     */
    finalize(parent) {
      const meshes = {};
      const NO_CAST = new Set(['markings', 'grass', 'neon', 'road', 'sidewalk']);
      for (const [key, entry] of buckets) {
        const material = materials[entry.material];
        if (!material || !entry.geos.length) continue;
        const mesh = new THREE.Mesh(mergeGeometries(entry.geos), material);
        finalized.push(mesh);
        mesh.name = `city:${key}`;
        mesh.castShadow = !NO_CAST.has(entry.material);
        mesh.receiveShadow = entry.material !== 'neon';
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        parent.add(mesh);
        (meshes[entry.material] ||= []).push(mesh);
        entry.geos.forEach((g) => g.dispose());
      }
      buckets.clear();
      return meshes;
    },

    /** Time-of-day hook: window glow, neon punch. */
    setNight(n) {
      const glow = n * n;
      for (const key of EMISSIVE_MATS) materials[key].emissiveIntensity = glow * 2.4;
      materials.neon.color.setScalar(0.42 + n * 0.58);
    },

    dispose() {
      Object.values(materials).forEach((m) => m.dispose());
      // The merged geometries are the bulk of the city's VRAM — `finalize`
      // disposes the *source* geometries it merged from, but the merged results
      // it hands to the meshes were never freed by anyone.
      finalized.forEach((m) => {
        m.geometry.dispose();
        m.removeFromParent();
      });
      finalized.length = 0;
    },
  };

  return api;
}
