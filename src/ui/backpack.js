import { PALETTE_COUNT } from '../actors/character.js';

const $ = (id) => document.getElementById(id);

const SKIN_NAMES = ['Navy jacket', 'Maroon jacket', 'Forest jacket'];
const KIND_LABEL = { cert: 'Certificate', pub: 'Publication', proj: 'Project', repo: 'GitHub repo' };

/** Backpack screen: everything collected so far, plus a skin picker. */
export function createBackpack(onClose, onSkinChange) {
  const root = $('backpack');
  const grid = $('pack-grid');
  const totalEl = $('pack-total');
  const skinsEl = $('pack-skins');

  root.addEventListener('click', (e) => {
    if (e.target === root || e.target.closest('[data-close]')) onClose();
  });

  skinsEl.innerHTML = Array.from({ length: PALETTE_COUNT }, (_, i) => `
    <button class="skin-swatch" data-i="${i}" type="button" style="--sw:${['#36485e', '#4a3636', '#2d4a42'][i % 3]}">
      <span class="skin-dot"></span><span>${SKIN_NAMES[i] ?? `Look ${i + 1}`}</span>
    </button>`).join('');

  skinsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.skin-swatch');
    if (!btn) return;
    const i = Number(btn.dataset.i);
    onSkinChange(i);
    highlightSkin(i);
  });

  function highlightSkin(i) {
    skinsEl.querySelectorAll('.skin-swatch').forEach((b) => b.classList.toggle('sel', Number(b.dataset.i) === i));
  }

  function show(game) {
    const items = game.taken;
    totalEl.textContent = `(${items.length})`;
    grid.innerHTML = items.length
      ? items.map((it) => `
        <div class="pack-item" data-kind="${it.kind}">
          <span class="pack-ic">${it.icon}</span>
          <div><b>${it.title}</b><small>${KIND_LABEL[it.kind] ?? it.kind} · ${it.sub}</small></div>
        </div>`).join('')
      : `<p class="pack-empty">Nothing collected yet — walk the districts and drive over the glowing shards.</p>`;
    highlightSkin(game.skin);
    root.hidden = false;
  }

  function hide() { root.hidden = true; }

  return { show, hide };
}
