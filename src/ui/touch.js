/**
 * Touch controls: a left thumb-stick, action buttons, and drag-to-look on the
 * right half of the screen. Only mounted on coarse pointers.
 */

const $ = (id) => document.getElementById(id);

export const isTouchDevice = () =>
  window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window;

export function createTouchControls(input) {
  const root = $('touch');
  const stick = $('stick');
  const knob = $('stick-knob');
  root.hidden = false;
  input.state.touchMode = true;

  const RADIUS = 52;
  let stickId = null;
  let ox = 0, oy = 0;

  function setKnob(dx, dy) {
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  stick.addEventListener('pointerdown', (e) => {
    stickId = e.pointerId;
    stick.setPointerCapture(e.pointerId);
    const r = stick.getBoundingClientRect();
    ox = r.left + r.width / 2;
    oy = r.top + r.height / 2;
    e.preventDefault();
  });

  stick.addEventListener('pointermove', (e) => {
    if (e.pointerId !== stickId) return;
    let dx = e.clientX - ox, dy = e.clientY - oy;
    const len = Math.hypot(dx, dy);
    if (len > RADIUS) { dx = (dx / len) * RADIUS; dy = (dy / len) * RADIUS; }
    setKnob(dx, dy);
    input.setVirtualMove(dx / RADIUS, -dy / RADIUS);
    input.setVirtualSprint(len > RADIUS * 0.82);
  });

  const endStick = (e) => {
    if (e.pointerId !== stickId) return;
    stickId = null;
    setKnob(0, 0);
    input.setVirtualMove(0, 0);
    input.setVirtualSprint(false);
  };
  stick.addEventListener('pointerup', endStick);
  stick.addEventListener('pointercancel', endStick);

  // Action buttons fire game actions, not key codes, so rebinding never
  // desynchronises the touch UI.
  const ACTION = { interact: 'interact', enter: 'enterCar', jump: 'jump', sprint: 'sprint', call: 'callCar', menu: 'pause' };
  root.querySelectorAll('[data-touch]').forEach((btn) => {
    const action = ACTION[btn.dataset.touch];
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (action === 'sprint') input.setVirtualSprint(true);
      else input.tapAction(action);
    });
    btn.addEventListener('pointerup', () => {
      if (action === 'sprint') input.setVirtualSprint(false);
    });
  });

  // drag anywhere on the right half to look around
  let lookId = null, lx = 0, ly = 0;
  const canvas = document.getElementById('viewport');
  canvas.addEventListener('pointerdown', (e) => {
    if (e.clientX < window.innerWidth * 0.4) return;
    lookId = e.pointerId; lx = e.clientX; ly = e.clientY;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== lookId) return;
    input.addLook((e.clientX - lx) * 0.0055, (e.clientY - ly) * 0.0055);
    lx = e.clientX; ly = e.clientY;
  });
  const endLook = (e) => { if (e.pointerId === lookId) lookId = null; };
  canvas.addEventListener('pointerup', endLook);
  canvas.addEventListener('pointercancel', endLook);

  return {
    setDriving(on) {
      root.querySelector('[data-touch="jump"]').textContent = on ? '⏻' : '▲';
    },
    hide() { root.hidden = true; },
  };
}
