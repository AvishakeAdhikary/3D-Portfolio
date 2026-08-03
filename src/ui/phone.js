import { profile, CONTACT_VISIBILITY } from '../data/profile.js';

const $ = (id) => document.getElementById(id);

/**
 * GTA-style pull-up phone: contact card, car summon, one tap to copy.
 * Fully keyboard-drivable — the pointer is released while an overlay is open,
 * and a mouse that has not moved yet can be hard to spot on a dark screen.
 */
export function createPhone(audio, hooks = {}) {
  const root = $('phone');
  const apps = $('phone-apps');
  const timeEl = $('phone-time');
  const closeKey = $('phone-close-key');

  const COLS = 3;

  function contactBlock() {
    return [
      profile.name,
      profile.role,
      CONTACT_VISIBILITY.email && profile.email,
      CONTACT_VISIBILITY.phone && profile.phone,
      CONTACT_VISIBILITY.linkedin && profile.linkedin.url,
      CONTACT_VISIBILITY.github && profile.github.url,
      profile.location,
    ].filter(Boolean).join('\n');
  }

  const entries = [];
  if (CONTACT_VISIBILITY.email) {
    entries.push({ ic: '✉', label: 'Email', href: `mailto:${profile.email}`, copy: profile.email });
  }
  if (CONTACT_VISIBILITY.linkedin) {
    entries.push({ ic: 'in', label: 'LinkedIn', href: profile.linkedin.url, copy: profile.linkedin.url });
  }
  if (CONTACT_VISIBILITY.github) {
    entries.push({ ic: '⌥', label: 'GitHub', href: profile.github.url, copy: profile.github.url });
  }
  if (CONTACT_VISIBILITY.phone && profile.phone) {
    entries.push({ ic: '✆', label: 'Phone', href: `tel:${profile.phone}`, copy: profile.phone });
  }
  entries.push({ ic: '⛭', label: 'Call car', action: 'callCar' });
  entries.push({ ic: '⌖', label: 'Kolkata', href: 'https://maps.google.com/?q=Kolkata,India', copy: profile.location });
  entries.push({ ic: '↧', label: 'Copy all', copy: contactBlock() });

  apps.innerHTML = entries.map((e, i) => `
    <${e.href ? 'a' : 'button'} class="app" data-i="${i}" tabindex="-1"
      ${e.href ? `href="${e.href}" target="_blank" rel="noopener"` : 'type="button"'}>
      <span class="app-ic">${e.ic}</span><span>${e.label}</span>
    </${e.href ? 'a' : 'button'}>`).join('');

  const tiles = [...apps.querySelectorAll('.app')];
  let sel = 0;

  function highlight(i) {
    sel = ((i % tiles.length) + tiles.length) % tiles.length;
    tiles.forEach((t, k) => t.classList.toggle('sel', k === sel));
    tiles[sel].focus({ preventScroll: true });
  }

  function flash(el, text) {
    const label = el.querySelector('span:last-child');
    const prev = label.textContent;
    label.textContent = text;
    el.classList.add('copied');
    setTimeout(() => { label.textContent = prev; el.classList.remove('copied'); }, 1300);
  }

  async function activate(i, ev) {
    const entry = entries[i];
    const el = tiles[i];
    audio.ui();

    if (entry.action === 'callCar') {
      const msg = hooks.onCallCar?.();
      flash(el, msg || 'Calling…');
      return;
    }
    if (!entry.copy) return;

    // Modifier-click opens the link; a plain activation copies it.
    if (entry.href && ev && (ev.metaKey || ev.ctrlKey)) return;
    if (entry.href && ev) ev.preventDefault();

    try {
      await navigator.clipboard.writeText(entry.copy);
      flash(el, 'Copied');
    } catch {
      if (entry.href) window.open(entry.href, '_blank', 'noopener');
    }
  }

  apps.addEventListener('click', (ev) => {
    const el = ev.target.closest('.app');
    if (!el) return;
    const i = Number(el.dataset.i);
    highlight(i);
    activate(i, ev);
  });

  apps.addEventListener('mousemove', (ev) => {
    const el = ev.target.closest('.app');
    if (el) sel = Number(el.dataset.i);
  });

  let open = false;

  /**
   * Called by main.js while the phone owns the screen.
   * @returns true if the key was consumed.
   */
  function handleKey(code) {
    if (!open) return false;
    switch (code) {
      case 'ArrowRight': case 'KeyD': highlight(sel + 1); audio.prompt(); return true;
      case 'ArrowLeft':  case 'KeyA': highlight(sel - 1); audio.prompt(); return true;
      case 'ArrowDown':  case 'KeyS': highlight(sel + COLS); audio.prompt(); return true;
      case 'ArrowUp':    case 'KeyW': highlight(sel - COLS); audio.prompt(); return true;
      case 'Enter': case 'NumpadEnter': case 'Space': case 'KeyE':
        activate(sel, null);
        return true;
      default: return false;
    }
  }

  return {
    get isOpen() { return open; },
    setTime(str) { if (timeEl.textContent !== str) timeEl.textContent = str; },
    /** Keep the footer hint honest when the player rebinds the phone key. */
    setCloseKey(label) { if (closeKey) closeKey.textContent = label; },
    handleKey,
    open() {
      open = true;
      root.hidden = false;
      highlight(0);
      audio.ui();
      hooks.onToggle?.(true);
    },
    close() {
      if (!open) return;
      open = false;
      root.hidden = true;
      audio.uiBack();
      hooks.onToggle?.(false);
    },
    toggle() { open ? this.close() : this.open(); },
  };
}
