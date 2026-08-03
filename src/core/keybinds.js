/**
 * Action-based key bindings. Nothing in the game refers to a raw `KeyW`; it
 * asks for the `forward` action and this module resolves it. Custom bindings
 * live in localStorage and merge over the defaults, so adding a new action
 * later never invalidates someone's saved setup.
 */

const STORE = 'aa3d.keybinds.v1';

/** Every rebindable action, in the order the UI lists them. */
export const ACTIONS = [
  { id: 'forward',   label: 'Move forward',    group: 'Movement', defaults: ['KeyW', 'ArrowUp'] },
  { id: 'back',      label: 'Move back',       group: 'Movement', defaults: ['KeyS', 'ArrowDown'] },
  { id: 'left',      label: 'Move left',       group: 'Movement', defaults: ['KeyA', 'ArrowLeft'] },
  { id: 'right',     label: 'Move right',      group: 'Movement', defaults: ['KeyD', 'ArrowRight'] },
  { id: 'sprint',    label: 'Sprint',          group: 'Movement', defaults: ['ShiftLeft', 'ShiftRight'] },
  { id: 'jump',      label: 'Jump / handbrake', group: 'Movement', defaults: ['Space'] },

  { id: 'interact',  label: 'Open district file', group: 'Actions', defaults: ['KeyE'] },
  { id: 'enterCar',  label: 'Enter / exit vehicle', group: 'Actions', defaults: ['KeyF'] },
  { id: 'flipCar',   label: 'Flip the car over',  group: 'Actions', defaults: ['KeyR'] },
  { id: 'callCar',   label: 'Call the car',       group: 'Actions', defaults: ['KeyG'] },

  // Throttle and collective. Sprint doubles as throttle-up so a plane is
  // flyable before you have read any of the controls.
  { id: 'throttleUp',   label: 'Throttle / climb', group: 'Flying', defaults: ['ShiftLeft', 'ShiftRight'] },
  { id: 'throttleDown', label: 'Throttle / descend', group: 'Flying', defaults: ['ControlLeft', 'KeyQ'] },

  { id: 'skills',    label: 'Skill wheel (hold)', group: 'Interface', defaults: ['Tab'] },
  { id: 'map',       label: 'City map',           group: 'Interface', defaults: ['KeyM'] },
  { id: 'phone',     label: 'Phone',              group: 'Interface', defaults: ['KeyP'] },
  { id: 'backpack',  label: 'Backpack',           group: 'Interface', defaults: ['KeyB'] },
  { id: 'photo',     label: 'Photo mode',         group: 'Interface', defaults: ['KeyC'] },
  { id: 'pause',     label: 'Pause',              group: 'Interface', defaults: ['Escape'] },
];

const BY_ID = Object.fromEntries(ACTIONS.map((a) => [a.id, a]));

/** Codes the player may not steal — the game would become unrecoverable. */
const RESERVED = new Set(['Escape', 'F5', 'F11', 'F12', 'MetaLeft', 'MetaRight']);

/** Human-readable name for a KeyboardEvent.code. */
export function prettyKey(code) {
  if (!code) return '—';
  const map = {
    Space: 'Space', Escape: 'Esc', Tab: 'Tab', Enter: 'Enter', Backspace: 'Bksp',
    ShiftLeft: 'L Shift', ShiftRight: 'R Shift',
    ControlLeft: 'L Ctrl', ControlRight: 'R Ctrl',
    AltLeft: 'L Alt', AltRight: 'R Alt',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Minus: '−', Equal: '=', BracketLeft: '[', BracketRight: ']',
    Semicolon: ';', Quote: "'", Backquote: '`', Backslash: '\\',
    Comma: ',', Period: '.', Slash: '/',
  };
  if (map[code]) return map[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code;
}

export function createKeybinds() {
  /** id → array of codes. */
  let binds = {};

  function resetAll() {
    binds = {};
    for (const a of ACTIONS) binds[a.id] = a.defaults.slice();
  }

  function load() {
    resetAll();
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) || '{}');
      for (const id in saved) {
        if (BY_ID[id] && Array.isArray(saved[id]) && saved[id].length) {
          binds[id] = saved[id].filter((c) => typeof c === 'string' && !RESERVED.has(c) || c === BY_ID[id].defaults[0]);
          if (!binds[id].length) binds[id] = BY_ID[id].defaults.slice();
        }
      }
    } catch { /* corrupt or unavailable storage — defaults are fine */ }
  }

  function save() {
    // Only persist what actually differs from the defaults.
    const diff = {};
    for (const a of ACTIONS) {
      const cur = binds[a.id];
      if (cur.length !== a.defaults.length || cur.some((c, i) => c !== a.defaults[i])) diff[a.id] = cur;
    }
    try {
      if (Object.keys(diff).length) localStorage.setItem(STORE, JSON.stringify(diff));
      else localStorage.removeItem(STORE);
    } catch { /* private mode */ }
  }

  load();

  /** code → Set of action ids, rebuilt whenever bindings change. */
  let reverse = new Map();
  function reindex() {
    reverse = new Map();
    for (const id in binds) {
      for (const code of binds[id]) {
        let set = reverse.get(code);
        if (!set) { set = new Set(); reverse.set(code, set); }
        set.add(id);
      }
    }
  }
  reindex();

  return {
    ACTIONS, prettyKey,

    codesFor: (id) => binds[id] || [],
    actionsFor: (code) => reverse.get(code),

    /** True if `code` is bound to anything (used to decide preventDefault). */
    isBound: (code) => reverse.has(code),

    /** Primary key label, for the HUD cheat sheet and prompts. */
    label(id) { return prettyKey((binds[id] || [])[0]); },
    labels(id) { return (binds[id] || []).map(prettyKey); },

    /**
     * Assign `code` as the primary key for `id`. Any other action holding that
     * code loses it (falling back to its default if that empties it).
     * @returns {{ok: boolean, reason?: string, stolenFrom?: string}}
     */
    assign(id, code) {
      if (!BY_ID[id]) return { ok: false, reason: 'unknown action' };
      if (RESERVED.has(code) && !BY_ID[id].defaults.includes(code)) {
        return { ok: false, reason: `${prettyKey(code)} is reserved by the browser` };
      }
      let stolenFrom = null;
      for (const other in binds) {
        if (other === id) continue;
        if (binds[other].includes(code)) {
          binds[other] = binds[other].filter((c) => c !== code);
          if (!binds[other].length) binds[other] = BY_ID[other].defaults.slice();
          stolenFrom = BY_ID[other].label;
        }
      }
      binds[id] = [code];
      reindex();
      save();
      return { ok: true, stolenFrom };
    },

    reset(id) {
      if (!BY_ID[id]) return;
      binds[id] = BY_ID[id].defaults.slice();
      reindex();
      save();
    },

    resetAll() { resetAll(); reindex(); save(); },

    /** Bindings that are not at their factory value. */
    changedCount() {
      return ACTIONS.filter((a) => {
        const c = binds[a.id];
        return c.length !== a.defaults.length || c.some((x, i) => x !== a.defaults[i]);
      }).length;
    },
  };
}
