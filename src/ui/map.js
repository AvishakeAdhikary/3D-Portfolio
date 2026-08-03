import { CELL, BLOCK, GRID, HALF, WORLD_EDGE, cellCenter, districts } from '../data/districts.js';

const $ = (id) => document.getElementById(id);
const ROAD_LINES = Array.from({ length: GRID + 1 }, (_, k) => (k - GRID / 2) * CELL);

/** Full-screen city map: click a district to select it, then teleport or set a waypoint. */
export function createMap(hooks, onClose) {
  const root = $('map');
  const canvas = $('map-canvas');
  const ctx = canvas.getContext('2d');
  const legend = $('map-legend');
  const selBar = $('map-selection');
  const selName = $('map-sel-name');
  const S = canvas.width;
  const PAD = 22;
  const scale = (S - PAD * 2) / (WORLD_EDGE * 2);
  const toX = (wx) => S / 2 + wx * scale;
  const toZ = (wz) => S / 2 + wz * scale;

  legend.innerHTML = districts
    .map((d) => `<span><i style="background:${d.color}"></i>${d.name}</span>`)
    .join('');

  let open = false;
  let player = { x: 0, z: 0 };
  let pickups = [];
  let hover = -1;
  let selected = -1;

  function draw() {
    ctx.fillStyle = '#08131c';
    ctx.fillRect(0, 0, S, S);

    // land
    ctx.fillStyle = '#161e27';
    ctx.fillRect(toX(-WORLD_EDGE), toZ(-WORLD_EDGE), WORLD_EDGE * 2 * scale, WORLD_EDGE * 2 * scale);

    // blocks
    ctx.fillStyle = '#232d38';
    for (let i = 0; i < GRID; i++) {
      for (let j = 0; j < GRID; j++) {
        const [cx, cz] = cellCenter(i, j);
        ctx.fillRect(toX(cx - BLOCK / 2), toZ(cz - BLOCK / 2), BLOCK * scale, BLOCK * scale);
      }
    }

    // roads
    ctx.strokeStyle = '#313d48';
    ctx.lineWidth = 16 * scale;
    ctx.beginPath();
    for (const L of ROAD_LINES) {
      ctx.moveTo(toX(L), toZ(-WORLD_EDGE)); ctx.lineTo(toX(L), toZ(WORLD_EDGE));
      ctx.moveTo(toX(-WORLD_EDGE), toZ(L)); ctx.lineTo(toX(WORLD_EDGE), toZ(L));
    }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(232,223,190,.2)';
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    for (const L of ROAD_LINES) {
      ctx.moveTo(toX(L), toZ(-HALF)); ctx.lineTo(toX(L), toZ(HALF));
      ctx.moveTo(toX(-HALF), toZ(L)); ctx.lineTo(toX(HALF), toZ(L));
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // collectibles
    for (const it of pickups) {
      if (it.taken) continue;
      ctx.beginPath();
      ctx.arc(toX(it.node.position.x), toZ(it.node.position.z), 3.4, 0, Math.PI * 2);
      ctx.fillStyle = it.data.color;
      ctx.globalAlpha = 0.85;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    // districts
    districts.forEach((d, i) => {
      const x = toX(d.marker[0]), z = toZ(d.marker[1]);
      const active = hover === i || selected === i;
      const rad = active ? 14 : 10;
      ctx.beginPath();
      ctx.arc(x, z, rad + 6, 0, Math.PI * 2);
      ctx.fillStyle = `${d.color}22`;
      ctx.fill();
      if (selected === i) {
        ctx.beginPath();
        ctx.arc(x, z, rad + 9, 0, Math.PI * 2);
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(x, z, rad, 0, Math.PI * 2);
      ctx.fillStyle = d.color;
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = 'rgba(0,0,0,.55)';
      ctx.stroke();

      ctx.font = '600 15px ui-sans-serif, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = active ? '#ffffff' : 'rgba(226,235,245,.78)';
      ctx.fillText(d.short, x, z - rad - 9);
    });

    // player
    ctx.save();
    ctx.translate(toX(player.x), toZ(player.z));
    ctx.beginPath();
    ctx.arc(0, 0, 7, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#0b1016';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }

  function pick(ev) {
    const rect = canvas.getBoundingClientRect();
    const mx = ((ev.clientX - rect.left) / rect.width) * S;
    const mz = ((ev.clientY - rect.top) / rect.height) * S;
    let best = -1, bestD = 26 * 26;
    districts.forEach((d, i) => {
      const dx = mx - toX(d.marker[0]), dz = mz - toZ(d.marker[1]);
      const dist = dx * dx + dz * dz;
      if (dist < bestD) { bestD = dist; best = i; }
    });
    return best;
  }

  function select(i) {
    selected = i;
    if (i >= 0) {
      selName.textContent = districts[i].name;
      selBar.hidden = false;
    } else {
      selBar.hidden = true;
    }
    draw();
  }

  canvas.addEventListener('mousemove', (ev) => {
    const h = pick(ev);
    if (h !== hover) { hover = h; canvas.style.cursor = h >= 0 ? 'pointer' : 'crosshair'; draw(); }
  });
  canvas.addEventListener('click', (ev) => {
    const h = pick(ev);
    if (h >= 0) select(h);
  });

  selBar.addEventListener('click', (e) => {
    const act = e.target.closest('[data-map-act]')?.dataset.mapAct;
    if (!act || selected < 0) return;
    const d = districts[selected];
    if (act === 'teleport') hooks.onTeleport(d);
    else if (act === 'waypoint') hooks.onWaypoint(d);
  });

  root.addEventListener('click', (e) => {
    if (e.target === root || e.target.closest('[data-close]')) onClose();
  });

  return {
    get isOpen() { return open; },
    show(playerPos, items) {
      player = { x: playerPos.x, z: playerPos.z };
      pickups = items || [];
      open = true;
      root.hidden = false;
      hover = -1;
      select(-1);
      draw();
    },
    hide() { open = false; root.hidden = true; },
  };
}
