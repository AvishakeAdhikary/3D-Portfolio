const $ = (id) => document.getElementById(id);

/** The mission-briefing card that opens when you step into a district marker. */
export function createDossier(onClose) {
  const root = $('dossier');
  const kind = $('dsr-kind');
  const date = $('dsr-date');
  const title = $('dsr-title');
  const sub = $('dsr-sub');
  const body = $('dsr-body');
  const tags = $('dsr-tags');

  let open = false;

  function close() {
    if (!open) return;
    open = false;
    root.hidden = true;
    onClose?.();
  }

  root.addEventListener('click', (e) => {
    if (e.target === root || e.target.closest('[data-close]')) close();
  });

  return {
    get isOpen() { return open; },

    show(content) {
      kind.textContent = content.kind || '';
      date.textContent = content.date || '';
      title.textContent = content.title || '';
      sub.textContent = content.sub || '';
      body.innerHTML = content.body || '';
      body.scrollTop = 0;
      tags.innerHTML = (content.tags || []).map((t) => `<span class="tag">${t}</span>`).join('');
      root.hidden = false;
      open = true;
    },

    close,
  };
}
