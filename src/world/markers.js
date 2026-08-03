import * as THREE from 'three';
import { districts, pickups as pickupData } from '../data/districts.js';
import { labelTexture } from './textures.js';

/**
 * Mission markers (the yellow pillars of light) and collectibles.
 * Pure presentation + proximity queries — the game rules live in main.js.
 */

export const INTERACT_RADIUS = 4.2;
export const DISCOVER_RADIUS = 24;
export const PICKUP_RADIUS = 2.4;

const BEAM_VERT = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const BEAM_FRAG = /* glsl */`
precision mediump float;
uniform vec3 uColor;
uniform float uTime, uOpacity;
varying vec2 vUv;
void main() {
  float fade  = pow(1.0 - vUv.y, 1.7);
  float bands = 0.72 + 0.28 * sin(vUv.y * 26.0 - uTime * 3.4);
  // brighter at the silhouette edges so the column reads as a hollow shaft
  float edge  = 0.45 + 0.55 * abs(sin((vUv.x + uTime * 0.06) * 3.1416 * 2.0));
  gl_FragColor = vec4(uColor * bands * 1.35, fade * uOpacity * edge);
}`;

function beamMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uTime: { value: 0 },
      uOpacity: { value: 0.55 },
    },
    vertexShader: BEAM_VERT,
    fragmentShader: BEAM_FRAG,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending, fog: false,
  });
}

function glowSprite(textures, color, scale) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: textures.glow, color, transparent: true, opacity: 0.85,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  }));
  s.scale.setScalar(scale);
  return s;
}

export function createMarkers(engine, textures) {
  const group = new THREE.Group();
  group.name = 'markers';
  engine.scene.add(group);

  const beamGeo = new THREE.CylinderGeometry(1.7, 1.7, 9, 22, 1, true);
  const ringGeo = new THREE.RingGeometry(2.0, 2.55, 40);
  ringGeo.rotateX(-Math.PI / 2);

  /* ── district markers ─────────────────────────────────────────────────── */

  const markers = districts.map((d) => {
    const node = new THREE.Group();
    node.position.set(d.marker[0], 0.18, d.marker[1]);

    const mat = beamMaterial(d.color);
    const beam = new THREE.Mesh(beamGeo, mat);
    beam.position.y = 4.5;
    beam.renderOrder = 4;
    node.add(beam);

    const ringMat = new THREE.MeshBasicMaterial({
      color: d.color, transparent: true, opacity: 0.7,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.03;
    ring.renderOrder = 3;
    node.add(ring);

    const iconTex = labelTexture(d.icon, d.color, '#0a0e14');
    const icon = new THREE.Sprite(new THREE.SpriteMaterial({
      map: iconTex, transparent: true, depthWrite: false, depthTest: false, fog: false,
    }));
    icon.scale.setScalar(1.85);
    icon.position.y = 6.4;
    icon.renderOrder = 6;
    node.add(icon);

    const halo = glowSprite(textures, d.color, 5.6);
    halo.position.y = 6.4;
    halo.material.opacity = 0.42;
    node.add(halo);

    group.add(node);
    return { district: d, node, beam, ring, icon, halo, mat, ringMat, iconTex, visited: false };
  });

  /* ── collectibles ─────────────────────────────────────────────────────── */

  const GEO = {
    cert: new THREE.OctahedronGeometry(0.52, 0),
    pub: new THREE.BoxGeometry(0.62, 0.86, 0.18),
    proj: new THREE.BoxGeometry(0.66, 0.66, 0.66),
  };
  const MAT = {
    cert: new THREE.MeshStandardMaterial({ color: 0xffd166, emissive: 0xffb020, emissiveIntensity: 0.8, roughness: 0.25, metalness: 0.7 }),
    pub: new THREE.MeshStandardMaterial({ color: 0x7ad4b8, emissive: 0x1c8f74, emissiveIntensity: 0.7, roughness: 0.45, metalness: 0.25 }),
    proj: new THREE.MeshStandardMaterial({ color: 0xff8a5c, emissive: 0xc74a1c, emissiveIntensity: 0.7, roughness: 0.5, metalness: 0.2 }),
  };

  const items = pickupData.map((p, i) => {
    const node = new THREE.Group();
    node.position.set(p.pos[0], 1.5, p.pos[1]);

    const mesh = new THREE.Mesh(GEO[p.kind], MAT[p.kind]);
    mesh.castShadow = true;
    node.add(mesh);

    const halo = glowSprite(textures, p.color, 3.4);
    halo.material.opacity = 0.5;
    node.add(halo);

    const pip = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: p.color, transparent: true, opacity: 0.4,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    pip.scale.setScalar(0.42);
    pip.position.y = -1.32;
    node.add(pip);

    group.add(node);
    return { data: p, node, mesh, halo, pip, phase: i * 0.7, taken: false };
  });

  /* ── queries + animation ──────────────────────────────────────────────── */

  const _p = new THREE.Vector3();

  return {
    group, markers, items,

    /** Nearest district marker within `radius`, or null. */
    nearestMarker(pos, radius = INTERACT_RADIUS) {
      let best = null, bestD = radius * radius;
      for (const m of markers) {
        const dx = pos.x - m.node.position.x, dz = pos.z - m.node.position.z;
        const d = dx * dx + dz * dz;
        if (d < bestD) { bestD = d; best = m; }
      }
      return best;
    },

    /** Every district whose discovery radius contains `pos`. */
    withinDiscovery(pos) {
      const hit = [];
      for (const m of markers) {
        if (m.visited) continue;
        const dx = pos.x - m.node.position.x, dz = pos.z - m.node.position.z;
        if (dx * dx + dz * dz < DISCOVER_RADIUS * DISCOVER_RADIUS) hit.push(m);
      }
      return hit;
    },

    /** Collectibles overlapping `pos` this frame. */
    collidingPickups(pos) {
      const hit = [];
      for (const it of items) {
        if (it.taken) continue;
        const dx = pos.x - it.node.position.x, dz = pos.z - it.node.position.z;
        const dy = pos.y + 1.0 - it.node.position.y;
        if (dx * dx + dz * dz < PICKUP_RADIUS * PICKUP_RADIUS && Math.abs(dy) < 3.2) hit.push(it);
      }
      return hit;
    },

    take(item) {
      item.taken = true;
      item.node.visible = false;
    },

    markVisited(marker) {
      marker.visited = true;
      marker.mat.uniforms.uOpacity.value = 0.24;
      marker.ringMat.opacity = 0.3;
      marker.halo.material.opacity = 0.2;
    },

    reset() {
      items.forEach((it) => { it.taken = false; it.node.visible = true; });
      markers.forEach((m) => {
        m.visited = false;
        m.mat.uniforms.uOpacity.value = 0.55;
        m.ringMat.opacity = 0.7;
        m.halo.material.opacity = 0.42;
      });
    },

    update(dt, t, camera) {
      camera.getWorldPosition(_p);
      for (const m of markers) {
        m.mat.uniforms.uTime.value = t;
        const s = 1 + Math.sin(t * 2.2) * 0.07;
        m.ring.scale.set(s, 1, s);
        m.icon.position.y = 6.4 + Math.sin(t * 1.5 + m.node.position.x) * 0.28;
        m.halo.position.y = m.icon.position.y;
        // all but disappear once the camera is inside the column
        const d = Math.hypot(_p.x - m.node.position.x, _p.z - m.node.position.z);
        const near = Math.min(1, Math.max(0, (d - 2.4) / 5));
        const base = m.visited ? 0.22 : 0.5;
        m.mat.uniforms.uOpacity.value = base * (0.08 + near * 0.92);
      }
      for (const it of items) {
        if (it.taken) continue;
        it.mesh.rotation.y += dt * 1.6;
        it.mesh.rotation.x = Math.sin(t * 1.1 + it.phase) * 0.3;
        it.node.position.y = 1.5 + Math.sin(t * 1.8 + it.phase) * 0.24;
        it.pip.rotation.z += dt * 0.8;
      }
    },

    setNight(n) {
      for (const k in MAT) MAT[k].emissiveIntensity = 0.45 + n * 0.9;
    },

    dispose() {
      beamGeo.dispose(); ringGeo.dispose();
      Object.values(GEO).forEach((g) => g.dispose());
      Object.values(MAT).forEach((m) => m.dispose());
      markers.forEach((m) => { m.mat.dispose(); m.ringMat.dispose(); m.iconTex.dispose(); m.icon.material.dispose(); m.halo.material.dispose(); });
      items.forEach((i) => { i.halo.material.dispose(); i.pip.material.dispose(); });
    },
  };
}
