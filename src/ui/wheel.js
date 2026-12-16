import { esc, skills } from '../data/profile.js';

const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';

/**
 * The weapon wheel, except the weapons are skill families.
 * Hold Tab, sweep the mouse, read the stack.
 */
export function createSkillWheel(audio) {
  const root = $('wheel');
  const svg = $('wheel-svg');
  const catEl = $('wheel-cat');
  const listEl = $('wheel-list');

  const N = skills.length;
  const STEP = (Math.PI * 2) / N;
  const RI = 62, RO = 150;

  const segs = skills.map((s, i) => {
    const a0 = -Math.PI / 2 + i * STEP + 0.018;
    const a1 = -Math.PI / 2 + (i + 1) * STEP - 0.018;
    const pt = (a, r) => `${(Math.cos(a) * r).toFixed(2)} ${(Math.sin(a) * r).toFixed(2)}`;

    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'wheel-seg');

    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d',
      `M ${pt(a0, RI)} L ${pt(a0, RO)} A ${RO} ${RO} 0 0 1 ${pt(a1, RO)} L ${pt(a1, RI)} A ${RI} ${RI} 0 0 0 ${pt(a0, RI)} Z`);
    g.appendChild(path);

    const mid = (a0 + a1) / 2;
    const label = document.createElementNS(NS, 'text');
    label.setAttribute('x', (Math.cos(mid) * (RI + RO) / 2).toFixed(1));
    label.setAttribute('y', (Math.sin(mid) * (RI + RO) / 2 + 3).toFixed(1));
    label.textContent = s.key;
    g.appendChild(label);

    g.addEventListener('mouseenter', () => select(i));
    svg.appendChild(g);
    return g;
  });

  let sel = -1;
  let open = false;
  const aim = { x: 0, y: -1 };

  function select(i) {
    if (i === sel) return;
    sel = i;
    audio.prompt();
    segs.forEach((g, k) => g.classList.toggle('on', k === i));
    const s = skills[i];
    catEl.textContent = s.key;
    catEl.style.color = s.color;
    listEl.innerHTML = s.items.map((x) => `<span class="tag">${esc(x)}</span>`).join('');
  }

  function aimTo(x, y) {
    const len = Math.hypot(x, y);
    if (len < 0.22) return;
    // 0 rad points up; segments start at −π/2 and run clockwise
    let a = Math.atan2(x, -y);
    if (a < 0) a += Math.PI * 2;
    select(Math.floor(a / STEP) % N);
  }

  function onMouseMove(e) {
    if (!open) return;
    if (document.pointerLockElement) {
      aim.x += e.movementX * 0.012;
      aim.y += e.movementY * 0.012;
      const len = Math.hypot(aim.x, aim.y);
      if (len > 1) { aim.x /= len; aim.y /= len; }
    } else {
      aim.x = (e.clientX - window.innerWidth / 2) / (window.innerHeight * 0.28);
      aim.y = (e.clientY - window.innerHeight / 2) / (window.innerHeight * 0.28);
    }
    aimTo(aim.x, aim.y);
  }
  window.addEventListener('mousemove', onMouseMove);

  return {
    get isOpen() { return open; },
    open() {
      if (open) return;
      open = true;
      root.hidden = false;
      aim.x = 0; aim.y = -1;
      sel = -1;
      select(0);
    },
    close() {
      if (!open) return;
      open = false;
      root.hidden = true;
    },
    /** Arrow keys / number keys work too, for keyboard-only visitors. */
    step(delta) { select(((sel + delta) % N + N) % N); },
    pick(i) { if (i >= 0 && i < N) select(i); },
  };
}
