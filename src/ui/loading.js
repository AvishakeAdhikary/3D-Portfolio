/**
 * Loading poster controller. Zero dependencies so it can run before the
 * engine (or anything heavy) has been parsed.
 */

import { loadingTips } from '../data/profile.js';

const $ = (id) => document.getElementById(id);

export function createLoader() {
  const root = $('loader');
  const fill = $('load-fill');
  const pct = $('load-pct');
  const stageEl = $('load-stage');
  const tipEl = $('load-tip');
  const startBtn = $('start-btn');
  const startHint = $('start-hint');
  const startDisclaimer = $('start-disclaimer');

  let shown = 0;
  let target = 0;
  let raf = 0;
  let tipTimer = 0;

  // Shuffle so repeat visitors see a different fact first.
  const tips = loadingTips.slice().sort(() => Math.random() - 0.5);
  let tipIdx = 0;

  function paintTip() {
    tipEl.style.opacity = '0';
    setTimeout(() => {
      tipEl.innerHTML = tips[tipIdx % tips.length];
      tipEl.style.opacity = '1';
      tipIdx++;
    }, 340);
  }
  paintTip();
  tipTimer = setInterval(paintTip, 4600);

  // Ease the bar toward the target so byte-bursts don't look janky.
  function tick() {
    shown += (target - shown) * 0.18;
    if (Math.abs(target - shown) < 0.0008) shown = target;
    fill.style.width = `${(shown * 100).toFixed(1)}%`;
    pct.textContent = `${Math.round(shown * 100)}%`;
    raf = shown === target && target >= 1 ? 0 : requestAnimationFrame(tick);
  }
  raf = requestAnimationFrame(tick);

  const api = {
    /** Absolute progress, 0..1. */
    set(p, label) {
      target = Math.max(target, Math.min(1, p));
      if (label) stageEl.textContent = label;
      if (!raf) raf = requestAnimationFrame(tick);
    },

    /**
     * Returns a reporter for one weighted slice of the bar.
     * `stage('Baking textures', .58, .70)` → call the result with 0..1.
     */
    stage(label, from, to) {
      stageEl.textContent = label;
      api.set(from);
      return (local) => api.set(from + (to - from) * Math.min(1, Math.max(0, local)));
    },

    /** Swap the bar for the "Enter the city" button and wait for the click. */
    waitForStart() {
      api.set(1, 'Ready');
      return new Promise((resolve) => {
        startBtn.hidden = false;
        startHint.hidden = false;
        startDisclaimer.hidden = false;
        const go = () => {
          startBtn.removeEventListener('click', go);
          window.removeEventListener('keydown', onKey);
          resolve();
        };
        const onKey = (e) => {
          if (e.code === 'Enter' || e.code === 'Space' || e.code === 'NumpadEnter') { e.preventDefault(); go(); }
        };
        startBtn.addEventListener('click', go);
        window.addEventListener('keydown', onKey);
        startBtn.focus({ preventScroll: true });
      });
    },

    hide() {
      clearInterval(tipTimer);
      root.classList.add('gone');
      setTimeout(() => { root.hidden = true; }, 800);
    },

    fail(message, detail) {
      clearInterval(tipTimer);
      root.hidden = true;
      const f = $('fatal');
      f.hidden = false;
      f.querySelector('h1').textContent = message;
      $('fatal-msg').textContent = detail || '';
    },
  };

  return api;
}

/**
 * Fetch a module ahead of `import()` purely to report byte-accurate progress.
 * The bytes land in the HTTP cache, so the real import resolves instantly.
 * `expected` is the uncompressed size — Content-Length reports the *compressed*
 * length when the host gzips, which would make the bar overshoot.
 */
export async function prefetch(url, expected, onProgress) {
  try {
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok || !res.body) { onProgress(1); return; }
    const reader = res.body.getReader();
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      onProgress(Math.min(0.995, received / expected));
    }
    onProgress(1);
  } catch {
    // Offline, blocked, or a host that dislikes range-less streaming —
    // the import below will surface any real failure.
    onProgress(1);
  }
}
