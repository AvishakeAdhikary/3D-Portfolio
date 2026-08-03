const $ = (id) => document.getElementById(id);

/**
 * Rebind panel. Click a key, press the new one. Anything that differs from the
 * factory binding is tinted, and the HUD cheat sheet redraws on every change.
 */
export function createKeybindUI(keybinds, input, audio, onChange, onClose) {
  const root = $('keybinds');
  const body = $('keys-body');
  const status = $('keys-status');
  const resetBtn = $('keys-reset');

  let listening = null;

  function say(msg, tone = '') {
    status.textContent = msg;
    status.className = `keys-status ${tone}`;
  }

  function build() {
    body.innerHTML = '';
    let group = null;
    for (const a of keybinds.ACTIONS) {
      if (a.group !== group) {
        group = a.group;
        const h = document.createElement('div');
        h.className = 'keys-group';
        h.textContent = group;
        body.appendChild(h);
      }
      const row = document.createElement('div');
      row.className = 'keys-row';

      const label = document.createElement('span');
      label.textContent = a.label;

      const btn = document.createElement('button');
      btn.className = 'key-btn';
      btn.type = 'button';
      btn.dataset.action = a.id;
      row.append(label, btn);
      body.appendChild(row);
    }
    paint();
  }

  function paint() {
    for (const btn of body.querySelectorAll('.key-btn')) {
      const id = btn.dataset.action;
      const codes = keybinds.codesFor(id);
      const def = keybinds.ACTIONS.find((a) => a.id === id).defaults;
      btn.textContent = keybinds.labels(id).join('  /  ') || '—';
      const custom = codes.length !== def.length || codes.some((c, i) => c !== def[i]);
      btn.classList.toggle('custom', custom);
    }
    const n = keybinds.changedCount();
    say(n ? `${n} custom binding${n > 1 ? 's' : ''}` : 'All defaults');
  }

  async function rebind(btn) {
    if (listening) return;
    listening = btn;
    btn.classList.add('listening');
    btn.textContent = 'Press a key…';
    say('Listening — Esc to cancel');

    const code = await input.captureKey();
    btn.classList.remove('listening');
    listening = null;

    if (!code) { paint(); say('Cancelled'); audio.uiBack(); return; }

    const res = keybinds.assign(btn.dataset.action, code);
    if (!res.ok) {
      paint();
      say(res.reason, 'warn');
      audio.uiBack();
      return;
    }
    paint();
    audio.ui();
    if (res.stolenFrom) say(`Taken from “${res.stolenFrom}”`, 'ok');
    else say(`Bound to ${keybinds.prettyKey(code)}`, 'ok');
    onChange?.();
  }

  body.addEventListener('click', (e) => {
    const btn = e.target.closest('.key-btn');
    if (btn) rebind(btn);
  });

  resetBtn.addEventListener('click', () => {
    keybinds.resetAll();
    paint();
    say('Restored factory bindings', 'ok');
    audio.uiBack();
    onChange?.();
  });

  root.addEventListener('click', (e) => {
    if (listening) return;
    if (e.target === root || e.target.closest('[data-close]')) onClose();
  });

  build();

  return {
    get isOpen() { return !root.hidden; },
    get isListening() { return !!listening; },
    show() { root.hidden = false; paint(); },
    hide() { root.hidden = true; },
    refresh: paint,
  };
}

/** Rebuild the bottom-right cheat sheet from the current bindings. */
export function renderCheatSheet(keybinds) {
  const el = $('cheats');
  if (!el) return;
  const k = (id) => `<kbd>${keybinds.label(id)}</kbd>`;
  el.innerHTML = [
    `${k('forward')}${k('left')}${k('back')}${k('right')} move`,
    `${k('sprint')} sprint · ${k('jump')} jump`,
    `${k('enterCar')} car · ${k('callCar')} call car · ${k('interact')} interact`,
    `${k('skills')} skills · ${k('map')} map · ${k('phone')} phone`,
    `${k('backpack')} backpack · ${k('photo')} photo · ${k('pause')} pause`,
  ].map((line) => `<div>${line}</div>`).join('');
}
