const $ = (id) => document.getElementById(id);

/** Objective strip, stat counters, context prompt, toasts and the big banner. */
export function createHUD() {
  const root = $('hud');
  const objText = $('obj-text');
  const objBar = $('obj-progress').firstElementChild;
  const xpEl = $('stat-xp');
  const clockEl = $('clock');
  const promptEl = $('prompt');
  const promptKey = $('prompt-key');
  const promptText = $('prompt-text');
  const toasts = $('toasts');
  const banner = $('banner');
  const bannerSub = $('banner-sub');
  const bannerMain = $('banner-main');
  const speedo = $('speedo');
  const speedoV = $('speedo-v');
  const speedoG = $('speedo-g');
  const speedoU = $('speedo-u');
  const speedoGear = $('speedo-gear');
  const instr = $('instr');
  const instrAlt = $('instr-alt');
  const instrThr = $('instr-thr');
  const instrWarn = $('instr-warn');
  const cheats = $('cheats');
  const wpChip = $('waypoint-chip');
  const wpArrow = $('wp-arrow');
  const wpLabel = $('wp-label');
  const wpDist = $('wp-dist');
  const wpClear = $('wp-clear');

  const counters = {
    dist: $('stat-dist'),
    cert: $('stat-cert'),
    pub: $('stat-pub'),
    proj: $('stat-proj'),
    repo: $('stat-repo'),
  };
  const repoChip = $('stat-repo-chip');

  let shownXp = 0;
  let bannerTimer = 0;
  let promptSig = '';

  const api = {
    show() { root.hidden = false; },
    hide() { root.hidden = true; },

    setObjective(text, progress = 0) {
      if (objText.textContent !== text) objText.textContent = text;
      objBar.style.width = `${Math.round(progress * 100)}%`;
    },

    setXp(value) {
      if (value === shownXp) return;
      shownXp = value;
      xpEl.textContent = value.toLocaleString('en-US');
      xpEl.classList.remove('bump');
      void xpEl.offsetWidth;                 // restart the animation
      xpEl.classList.add('bump');
    },

    setCounter(kind, have, total) {
      const el = counters[kind];
      if (!el) return;
      el.textContent = `${have}/${total}`;
      el.parentElement.classList.toggle('done', have >= total);
    },

    /** The GitHub chip only appears once we know there is something to collect. */
    showRepoCounter(show) { repoChip.hidden = !show; },

    setClock(str) { if (clockEl.textContent !== str) clockEl.textContent = str; },

    prompt(key, text) {
      const sig = `${key}|${text}`;
      if (sig === promptSig) return;
      promptSig = sig;
      promptKey.textContent = key;
      promptText.textContent = text;
      promptEl.hidden = false;
    },

    hidePrompt() {
      if (!promptSig) return;
      promptSig = '';
      promptEl.hidden = true;
    },

    toast({ icon = '◈', title, sub = '', tone = '' }) {
      const el = document.createElement('div');
      el.className = `toast ${tone}`;
      el.innerHTML = `<span class="t-ic">${icon}</span><div><b></b>${sub ? '<small></small>' : ''}</div>`;
      el.querySelector('b').textContent = title;
      if (sub) el.querySelector('small').textContent = sub;
      toasts.appendChild(el);
      setTimeout(() => {
        el.classList.add('out');
        setTimeout(() => el.remove(), 420);
      }, 3600);
      while (toasts.children.length > 4) toasts.firstElementChild.remove();
    },

    banner(sub, main) {
      bannerSub.textContent = sub;
      bannerMain.textContent = main;
      banner.hidden = true;
      void banner.offsetWidth;
      banner.hidden = false;
      clearTimeout(bannerTimer);
      bannerTimer = setTimeout(() => { banner.hidden = true; }, 3500);
    },

    speedo(kmh, gear) {
      speedo.hidden = false;
      instr.hidden = true;
      instrWarn.hidden = true;
      speedoGear.hidden = false;
      if (speedoU.textContent !== 'km/h') speedoU.textContent = 'km/h';
      const v = String(Math.round(kmh));
      const g = kmh < 2 ? 'N' : String(gear);
      if (speedoV.textContent !== v) speedoV.textContent = v;
      if (speedoG.textContent !== g) speedoG.textContent = g;
    },

    /**
     * Aircraft and boat panel: the same readout reused, with altitude and
     * throttle instead of a gear, and a stall warning. `alt` of null hides the
     * altitude row, which is what the boat wants.
     */
    instruments({ speed, unit, alt, throttle, warn }) {
      speedo.hidden = false;
      speedoGear.hidden = true;
      instr.hidden = false;
      if (speedoU.textContent !== unit) speedoU.textContent = unit;
      const v = String(Math.round(speed));
      if (speedoV.textContent !== v) speedoV.textContent = v;
      const a = alt == null ? '—' : String(Math.round(alt));
      if (instrAlt.textContent !== a) instrAlt.textContent = a;
      const t = String(Math.round(throttle * 100));
      if (instrThr.textContent !== t) instrThr.textContent = t;
      instrWarn.hidden = !warn;
    },
    hideSpeedo() { speedo.hidden = true; instr.hidden = true; instrWarn.hidden = true; },

    fadeCheats(faded) { cheats.classList.toggle('faded', faded); },

    /** `bearing` is radians relative to the way the player/car is facing — 0 is straight ahead. */
    setWaypoint(label, metres, bearing) {
      wpChip.hidden = false;
      if (wpLabel.textContent !== label) wpLabel.textContent = label;
      wpDist.textContent = metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`;
      wpArrow.style.transform = `rotate(${bearing}rad)`;
    },
    hideWaypoint() { wpChip.hidden = true; },
    onClearWaypoint(fn) { wpClear.addEventListener('click', fn); },
  };

  return api;
}
