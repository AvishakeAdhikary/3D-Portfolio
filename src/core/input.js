/**
 * Keyboard + mouse-look + virtual (touch) input.
 *
 * Nothing here knows about `KeyW`. Callers ask for actions — `act('forward')`,
 * `pressed('interact')` — and the keybinds module resolves them, so remapping a
 * key at runtime needs no changes anywhere else.
 */

export function createInput(canvas, keybinds) {
  const held = new Set();
  const edges = new Set();          // pressed-this-frame, cleared by endFrame()
  const releases = new Set();

  const state = {
    move: { x: 0, y: 0 },           // -1..1, y = forward
    look: { x: 0, y: 0 },           // accumulated mouse delta, consumed per frame
    sprint: false,
    locked: false,
    enabled: true,                  // false while an overlay owns the screen
    sensitivity: 1,
    invertY: false,
    touchMode: false,
    capturing: false,               // true while the rebind UI is listening
  };

  const virt = { x: 0, y: 0, sprint: false };
  const virtActions = new Set();

  /* ── action helpers ───────────────────────────────────────────────────── */

  const actDown = (id) => keybinds.codesFor(id).some((c) => held.has(c));
  const actPressed = (id) => virtActions.has(id) || keybinds.codesFor(id).some((c) => edges.has(c));
  const actReleased = (id) => keybinds.codesFor(id).some((c) => releases.has(c));

  /* ── keyboard ─────────────────────────────────────────────────────────── */

  // Codes we must swallow when bound, or the browser does something unhelpful
  // (scroll, focus ring, quick-find).
  const SWALLOW = new Set([
    'Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Slash', 'Quote',
  ]);

  function onKeyDown(e) {
    if (state.capturing) return;                 // the rebind dialog owns the keyboard
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;

    // Movement keys repeat harmlessly; one-shots must not.
    const repeatSafe = actDown('forward') || actDown('back') || actDown('left') || actDown('right');
    if (e.repeat && !repeatSafe) return;
    if (!e.repeat) edges.add(e.code);
    held.add(e.code);

    if (SWALLOW.has(e.code) || keybinds.isBound(e.code)) e.preventDefault();
  }
  function onKeyUp(e) {
    held.delete(e.code);
    releases.add(e.code);
  }
  function blur() { held.clear(); state.move.x = state.move.y = 0; }

  /**
   * Every listener goes through here so `dispose` can actually remove them.
   * These sit on `window` and `document`, which outlive the game, so an
   * un-torn-down input layer keeps the whole closure — and the scene graph it
   * transitively reaches — alive after teardown.
   */
  const bound = [];
  function on(target, type, fn, opts) {
    target.addEventListener(type, fn, opts);
    bound.push([target, type, fn, opts]);
  }

  on(window, 'keydown', onKeyDown);
  on(window, 'keyup', onKeyUp);
  on(window, 'blur', blur);

  /* ── mouse look ───────────────────────────────────────────────────────── */

  let dragging = false;

  function onMouseMove(e) {
    if (!state.enabled) return;
    if (state.locked) {
      state.look.x += e.movementX * 0.0022 * state.sensitivity;
      state.look.y += e.movementY * 0.0022 * state.sensitivity * (state.invertY ? -1 : 1);
    } else if (dragging) {
      state.look.x += e.movementX * 0.0030 * state.sensitivity;
      state.look.y += e.movementY * 0.0030 * state.sensitivity * (state.invertY ? -1 : 1);
    }
  }
  on(canvas, 'mousemove', onMouseMove);
  on(document, 'mousemove', (e) => { if (state.locked) onMouseMove(e); });

  on(canvas, 'mousedown', (e) => { if (e.button === 0) dragging = true; });
  on(window, 'mouseup', () => { dragging = false; });

  let onLock = () => {};
  let onUnlock = () => {};

  on(document, 'pointerlockchange', () => {
    state.locked = document.pointerLockElement === canvas;
    document.body.classList.toggle('cursor-free', !state.locked);
    if (state.locked) onLock();
    else onUnlock();
  });

  function requestLock() {
    if (state.touchMode) return;
    if (document.pointerLockElement !== canvas) {
      const p = canvas.requestPointerLock?.({ unadjustedMovement: true });
      // Some browsers reject the options form; fall back to the plain call.
      if (p && typeof p.catch === 'function') p.catch(() => { try { canvas.requestPointerLock(); } catch { /* cooldown */ } });
    }
  }
  function exitLock() { if (document.pointerLockElement === canvas) document.exitPointerLock(); }

  /* ── per-frame plumbing ───────────────────────────────────────────────── */

  function update() {
    if (!state.enabled) {
      state.move.x = state.move.y = 0;
      state.sprint = false;
      return;
    }
    let x = 0, y = 0;
    if (actDown('forward')) y += 1;
    if (actDown('back')) y -= 1;
    if (actDown('right')) x += 1;
    if (actDown('left')) x -= 1;

    x += virt.x; y += virt.y;

    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    state.move.x = x;
    state.move.y = y;
    state.sprint = actDown('sprint') || virt.sprint;
  }

  function endFrame() {
    edges.clear();
    releases.clear();
    virtActions.clear();
    state.look.x = 0;
    state.look.y = 0;
  }

  return {
    state,

    /* action-level queries — what the game uses */
    act: actDown,
    pressed: actPressed,
    released: actReleased,

    /* raw code queries — only for things that are not rebindable, like photo-mode
       ascend/descend and the wheel's number shortcuts */
    rawDown: (code) => held.has(code),
    rawPressed: (code) => edges.has(code),

    clearHeld: blur,
    update, endFrame,
    requestLock, exitLock,
    onLock: (fn) => { onLock = fn; },
    onUnlock: (fn) => { onUnlock = fn; },

    setVirtualMove: (x, y) => { virt.x = x; virt.y = y; },
    setVirtualSprint: (v) => { virt.sprint = v; },
    /** Fire an action from a touch button. */
    tapAction: (id) => virtActions.add(id),
    addLook: (dx, dy) => {
      if (!state.enabled) return;
      state.look.x += dx * state.sensitivity;
      state.look.y += dy * state.sensitivity * (state.invertY ? -1 : 1);
    },

    /**
     * Grab the next keypress for the rebind UI. Resolves with a code, or null
     * if the player cancels with Escape.
     */
    captureKey() {
      state.capturing = true;
      held.clear();
      return new Promise((resolve) => {
        const done = (code) => {
          state.capturing = false;
          window.removeEventListener('keydown', handler, true);
          window.removeEventListener('mousedown', cancel, true);
          resolve(code);
        };
        const handler = (e) => {
          e.preventDefault();
          e.stopPropagation();
          done(e.code === 'Escape' ? null : e.code);
        };
        const cancel = () => done(null);
        window.addEventListener('keydown', handler, true);
        window.addEventListener('mousedown', cancel, true);
      });
    },

    dispose() {
      for (const [target, type, fn, opts] of bound) target.removeEventListener(type, fn, opts);
      bound.length = 0;
      held.clear();
    },
  };
}
