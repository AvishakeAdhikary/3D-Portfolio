import { CELL, BLOCK, GRID, HALF, WORLD_EDGE, cellCenter, districts } from '../data/districts.js';

/**
 * Rotating minimap. Redrawn on a 2D canvas at ~30 Hz — cheaper and crisper
 * than a second WebGL pass, and it reads straight off the district data.
 */

const ROAD_LINES = Array.from({ length: GRID + 1 }, (_, k) => (k - GRID / 2) * CELL);
const VIEW_RADIUS = 118;          // metres shown from the centre to the edge

export function createRadar() {
  const canvas = document.getElementById('radar');
  const ctx = canvas.getContext('2d');
  const S = canvas.width;
  const C = S / 2;
  const scale = C / VIEW_RADIUS;

  let acc = 0;

  function draw(playerPos, yaw, opts = {}) {
    const px = playerPos.x, pz = playerPos.z;
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const toScreen = (wx, wz, out) => {
      const dx = wx - px, dz = wz - pz;
      out[0] = C + (dx * cos - dz * sin) * scale;
      out[1] = C + (dx * sin + dz * cos) * scale;
      return out;
    };
    const p = [0, 0];

    ctx.save();
    ctx.beginPath();
    ctx.arc(C, C, C - 1, 0, Math.PI * 2);
    ctx.clip();

    // water / ground
    ctx.fillStyle = '#0a1a26';
    ctx.fillRect(0, 0, S, S);

    ctx.save();
    ctx.translate(C, C);
    ctx.rotate(yaw);
    ctx.translate(-px * scale, -pz * scale);

    // land mass
    ctx.fillStyle = '#1a222c';
    ctx.fillRect(-WORLD_EDGE * scale, -WORLD_EDGE * scale, WORLD_EDGE * 2 * scale, WORLD_EDGE * 2 * scale);

    // city blocks
    ctx.fillStyle = '#2c3742';
    for (let i = 0; i < GRID; i++) {
      for (let j = 0; j < GRID; j++) {
        const [cx, cz] = cellCenter(i, j);
        ctx.fillRect((cx - BLOCK / 2) * scale, (cz - BLOCK / 2) * scale, BLOCK * scale, BLOCK * scale);
      }
    }

    // roads
    ctx.strokeStyle = '#39454f';
    ctx.lineWidth = 16 * scale;
    ctx.beginPath();
    for (const L of ROAD_LINES) {
      ctx.moveTo(L * scale, -WORLD_EDGE * scale); ctx.lineTo(L * scale, WORLD_EDGE * scale);
      ctx.moveTo(-WORLD_EDGE * scale, L * scale); ctx.lineTo(WORLD_EDGE * scale, L * scale);
    }
    ctx.stroke();

    ctx.strokeStyle = 'rgba(225,215,170,.22)';
    ctx.lineWidth = Math.max(0.7, 0.7 * scale);
    ctx.setLineDash([5 * scale, 5 * scale]);
    ctx.beginPath();
    for (const L of ROAD_LINES) {
      ctx.moveTo(L * scale, -HALF * scale); ctx.lineTo(L * scale, HALF * scale);
      ctx.moveTo(-HALF * scale, L * scale); ctx.lineTo(HALF * scale, L * scale);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // district blips
    for (const d of districts) {
      toScreen(d.marker[0], d.marker[1], p);
      const edge = Math.hypot(p[0] - C, p[1] - C);
      let [bx, by] = p;
      const clamped = edge > C - 12;
      if (clamped) {
        const k = (C - 12) / edge;
        bx = C + (p[0] - C) * k;
        by = C + (p[1] - C) * k;
      }
      ctx.beginPath();
      ctx.arc(bx, by, clamped ? 5.5 : 8, 0, Math.PI * 2);
      ctx.fillStyle = d.color;
      ctx.globalAlpha = clamped ? 0.55 : 1;
      ctx.fill();
      ctx.globalAlpha = 1;
      if (!clamped) {
        ctx.strokeStyle = 'rgba(0,0,0,.6)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // collectibles still in the world
    if (opts.pickups) {
      for (const it of opts.pickups) {
        if (it.taken) continue;
        toScreen(it.node.position.x, it.node.position.z, p);
        if (Math.hypot(p[0] - C, p[1] - C) > C - 8) continue;
        ctx.beginPath();
        ctx.arc(p[0], p[1], 3.2, 0, Math.PI * 2);
        ctx.fillStyle = it.data.color;
        ctx.fill();
      }
    }

    // live GitHub shards, drawn as small diamonds so they read differently
    if (opts.shards) {
      for (const s of opts.shards) {
        toScreen(s.x, s.z, p);
        if (Math.hypot(p[0] - C, p[1] - C) > C - 8) continue;
        ctx.save();
        ctx.translate(p[0], p[1]);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = s.color;
        ctx.fillRect(-2.6, -2.6, 5.2, 5.2);
        ctx.restore();
      }
    }

    // the car — clamped to the rim while it drives itself to you, so the blip
    // never disappears mid-summon
    if (opts.car) {
      toScreen(opts.car.x, opts.car.z, p);
      const edge = Math.hypot(p[0] - C, p[1] - C);
      const inbound = !!opts.carInbound;
      let visible = edge < C - 8;
      let [bx, by] = p;
      if (!visible && inbound) {
        const k = (C - 11) / (edge || 1);
        bx = C + (p[0] - C) * k;
        by = C + (p[1] - C) * k;
        visible = true;
      }
      if (visible) {
        ctx.save();
        ctx.translate(bx, by);
        if (inbound) {
          ctx.beginPath();
          ctx.arc(0, 0, 8.5, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(70,212,255,.22)';
          ctx.fill();
        }
        ctx.fillStyle = inbound ? '#46d4ff' : '#ffffff';
        ctx.fillRect(-3.2, -5, 6.4, 10);
        ctx.fillStyle = '#111';
        ctx.fillRect(-3.2, -1.4, 6.4, 2.8);
        ctx.restore();
      }
    }

    // waypoint set from the map — always visible, clamped to the rim like the car
    if (opts.waypoint) {
      const wp = opts.waypoint;
      toScreen(wp.x, wp.z, p);
      const edge = Math.hypot(p[0] - C, p[1] - C);
      let [bx, by] = p;
      if (edge > C - 10) {
        const k = (C - 10) / edge;
        bx = C + (p[0] - C) * k;
        by = C + (p[1] - C) * k;
      }
      ctx.save();
      ctx.translate(bx, by);
      const pulse = 1 + Math.sin(performance.now() * 0.006) * 0.12;
      ctx.beginPath();
      ctx.arc(0, 0, 7 * pulse, 0, Math.PI * 2);
      ctx.strokeStyle = wp.color || '#f5c518';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -4); ctx.lineTo(4, 3); ctx.lineTo(-4, 3);
      ctx.closePath();
      ctx.fillStyle = wp.color || '#f5c518';
      ctx.fill();
      ctx.restore();
    }

    // player arrow, always dead centre
    ctx.save();
    ctx.translate(C, C);
    ctx.beginPath();
    ctx.moveTo(0, -13);
    ctx.lineTo(9, 10);
    ctx.lineTo(0, 5.5);
    ctx.lineTo(-9, 10);
    ctx.closePath();
    ctx.fillStyle = opts.driving ? '#46d4ff' : '#f5c518';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.75)';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  return {
    /** Throttled to ~30 fps; the radar does not need 144. */
    update(dt, playerPos, yaw, opts) {
      acc += dt;
      if (acc < 1 / 30) return;
      acc = 0;
      draw(playerPos, yaw, opts);
    },
    draw,
  };
}
