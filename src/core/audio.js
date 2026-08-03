/**
 * Every sound in the city is synthesised from scratch with the Web Audio API at
 * runtime: oscillators, a procedurally generated noise buffer, biquad filters
 * and gain envelopes.
 *
 * There are no samples, no loops and no audio files anywhere in this
 * repository, so there is nothing to license and no third-party copyright to
 * clear — engine note, footsteps, pickups, UI blips and the ambience bed are
 * all generated maths. Keep it that way: adding a downloaded sample would
 * introduce exactly the licensing problem this design avoids.
 */

export function createAudio() {
  let ctx = null;
  let master = null;
  let noiseBuf = null;
  let engine = null;
  let ambience = null;
  let rain = null;
  let enabled = true;
  let started = false;

  function makeNoise() {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;      // gently pinked
      d[i] = last * 3.2;
    }
    return buf;
  }

  function start() {
    if (started) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { enabled = false; return; }
    ctx = new AC();
    started = true;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12; comp.knee.value = 24; comp.ratio.value = 3.5;
    comp.attack.value = 0.006; comp.release.value = 0.22;

    master = ctx.createGain();
    master.gain.value = 0.0;
    master.connect(comp).connect(ctx.destination);
    master.gain.linearRampToValueAtTime(enabled ? 0.85 : 0, ctx.currentTime + 1.6);

    noiseBuf = makeNoise();
    buildAmbience();
    buildEngine();
    buildRain();
  }

  /* ── city bed: low rumble + airy wind + a slow filter sweep ───────────── */
  function buildAmbience() {
    const g = ctx.createGain(); g.gain.value = 0.11;

    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 340; lp.Q.value = 0.6;
    src.connect(lp).connect(g);

    const air = ctx.createBufferSource();
    air.buffer = noiseBuf; air.loop = true; air.playbackRate.value = 0.7;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1250; bp.Q.value = 0.5;
    const ag = ctx.createGain(); ag.gain.value = 0.16;
    air.connect(bp).connect(ag).connect(g);

    // very slow LFO on the low-pass so the bed never sits still
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.035;
    const lfoG = ctx.createGain(); lfoG.gain.value = 130;
    lfo.connect(lfoG).connect(lp.frequency);

    const sub = ctx.createOscillator(); sub.type = 'sine'; sub.frequency.value = 46;
    const subG = ctx.createGain(); subG.gain.value = 0.05;
    sub.connect(subG).connect(g);

    g.connect(master);
    src.start(); air.start(); lfo.start(); sub.start();
    ambience = { g };
  }

  /* ── rain: two filtered noise loops (hiss + a lower patter) ───────────── */
  function buildRain() {
    const g = ctx.createGain(); g.gain.value = 0;

    const hiss = ctx.createBufferSource();
    hiss.buffer = noiseBuf; hiss.loop = true; hiss.playbackRate.value = 1.15;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1900; hp.Q.value = 0.4;
    const hg = ctx.createGain(); hg.gain.value = 0.5;
    hiss.connect(hp).connect(hg).connect(g);

    const patter = ctx.createBufferSource();
    patter.buffer = noiseBuf; patter.loop = true; patter.playbackRate.value = 0.5;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 650; bp.Q.value = 0.7;
    const pg = ctx.createGain(); pg.gain.value = 0.6;
    patter.connect(bp).connect(pg).connect(g);

    g.connect(master);
    hiss.start(); patter.start();
    rain = { g };
  }

  /* ── car engine: detuned saws + intake noise, driven by rpm ───────────── */
  function buildEngine() {
    const out = ctx.createGain(); out.gain.value = 0;

    const oscA = ctx.createOscillator(); oscA.type = 'sawtooth';
    const oscB = ctx.createOscillator(); oscB.type = 'square';
    const oscC = ctx.createOscillator(); oscC.type = 'sawtooth';

    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 3.4;
    const mix = ctx.createGain(); mix.gain.value = 0.32;
    const bMix = ctx.createGain(); bMix.gain.value = 0.16;
    const cMix = ctx.createGain(); cMix.gain.value = 0.2;

    oscA.connect(mix).connect(lp);
    oscB.connect(bMix).connect(lp);
    oscC.connect(cMix).connect(lp);

    const intake = ctx.createBufferSource();
    intake.buffer = noiseBuf; intake.loop = true;
    const ibp = ctx.createBiquadFilter(); ibp.type = 'bandpass'; ibp.frequency.value = 700; ibp.Q.value = 1.1;
    const ig = ctx.createGain(); ig.gain.value = 0.1;
    intake.connect(ibp).connect(ig).connect(lp);

    lp.connect(out).connect(master);
    oscA.start(); oscB.start(); oscC.start(); intake.start();

    engine = { out, oscA, oscB, oscC, lp, ibp };
  }

  /* ── one-shots ────────────────────────────────────────────────────────── */

  function blip(freq, dur, type = 'square', vol = 0.13, detune = 0) {
    if (!ctx || !enabled) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.detune.value = detune;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t); o.stop(t + dur + 0.03);
  }

  function thump(freq = 130, dur = 0.16, vol = 0.3) {
    if (!ctx || !enabled) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.45, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  function noiseHit({ freq = 900, q = 1.2, dur = 0.09, vol = 0.16, type = 'bandpass' } = {}) {
    if (!ctx || !enabled) return;
    const t = ctx.currentTime;
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    s.playbackRate.value = 0.85 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(master);
    s.start(t, Math.random() * 1.4); s.stop(t + dur + 0.02);
  }

  function chord(freqs, dur = 0.9, vol = 0.08, type = 'triangle') {
    if (!ctx || !enabled) return;
    freqs.forEach((f, i) => setTimeout(() => blip(f, dur, type, vol), i * 55));
  }

  const api = {
    start,
    get ready() { return started; },

    setEnabled(v) {
      enabled = v;
      if (master) master.gain.linearRampToValueAtTime(v ? 0.85 : 0, ctx.currentTime + 0.25);
    },
    get enabled() { return enabled; },

    resume() { if (ctx && ctx.state === 'suspended') ctx.resume(); },

    footstep(run) {
      noiseHit({ freq: run ? 340 : 260, q: 1.5, dur: run ? 0.075 : 0.06, vol: run ? 0.11 : 0.065 });
    },
    jump()  { blip(430, 0.1, 'triangle', 0.09); },
    land(h) { thump(105, 0.17, Math.min(0.34, 0.1 + h * 0.05)); noiseHit({ freq: 420, dur: 0.07, vol: 0.07 }); },
    ui()    { blip(760, 0.06, 'square', 0.05); },
    uiBack(){ blip(320, 0.07, 'square', 0.05); },
    prompt(){ blip(1180, 0.05, 'sine', 0.045); },
    pickup(){ chord([784, 1046, 1318], 0.4, 0.07, 'triangle'); },
    discover() { chord([392, 523, 659, 784], 1.15, 0.075, 'triangle'); thump(78, 0.5, 0.2); },
    complete() { chord([523, 659, 784, 1046, 1318], 1.6, 0.085, 'triangle'); },
    carEnter() { noiseHit({ freq: 220, q: 2, dur: 0.14, vol: 0.2, type: 'lowpass' }); thump(90, 0.2, 0.18); },
    crash(v)   { noiseHit({ freq: 240, q: 0.7, dur: 0.22, vol: Math.min(0.3, 0.06 + v * 0.02), type: 'lowpass' }); thump(70, 0.24, Math.min(0.3, 0.08 + v * 0.02)); },
    skid()     { noiseHit({ freq: 1900, q: 3.2, dur: 0.16, vol: 0.07 }); },

    /** `v` 0..1 — 0 is dry, 1 is a downpour. Smoothed so it never clicks. */
    setRainLevel(v) {
      if (rain && ctx) rain.g.gain.setTargetAtTime(v * 0.22, ctx.currentTime, 1.2);
    },
    /** Distant rumble for a lightning strike; `near` 0..1 brightens and speeds it. */
    thunder(near = 0.3) {
      if (!ctx || !enabled) return;
      const t = ctx.currentTime;
      const s = ctx.createBufferSource();
      s.buffer = noiseBuf; s.playbackRate.value = 0.4;
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 220 + near * 500; f.Q.value = 0.8;
      const g = ctx.createGain();
      const dur = 1.4 + Math.random() * 1.2;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.22 + near * 0.18, t + 0.05 + near * 0.1);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f).connect(g).connect(master);
      s.start(t, Math.random() * 1.2); s.stop(t + dur + 0.05);

      const sub = ctx.createOscillator(); sub.type = 'sine'; sub.frequency.value = 55 + near * 20;
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.0001, t);
      sg.gain.exponentialRampToValueAtTime(0.16 + near * 0.14, t + 0.08);
      sg.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.8);
      sub.connect(sg).connect(master);
      sub.start(t); sub.stop(t + dur);
    },

    /** `rpm` 0..1, `load` 0..1, `on` gates the whole engine bus. */
    engineState(on, rpm, load) {
      if (!engine || !ctx) return;
      const t = ctx.currentTime;
      const target = on && enabled ? 0.17 + load * 0.1 : 0;
      engine.out.gain.setTargetAtTime(target, t, 0.09);
      if (!on) return;
      const base = 42 + rpm * 128;
      engine.oscA.frequency.setTargetAtTime(base, t, 0.05);
      engine.oscB.frequency.setTargetAtTime(base * 0.5, t, 0.05);
      engine.oscC.frequency.setTargetAtTime(base * 2.02, t, 0.05);
      engine.lp.frequency.setTargetAtTime(420 + rpm * 2600 + load * 700, t, 0.07);
      engine.ibp.frequency.setTargetAtTime(500 + rpm * 1700, t, 0.07);
    },

    /** Duck the ambience while an overlay is open. */
    duck(v) {
      if (ambience && ctx) ambience.g.gain.setTargetAtTime(v ? 0.035 : 0.11, ctx.currentTime, 0.2);
    },

    /**
     * Tear the graph down. An AudioContext is a real OS-level resource with its
     * own render thread, and this one holds several always-running oscillators
     * and noise loops — leaving it alive after teardown keeps them all going.
     */
    dispose() {
      if (!ctx) return;
      try { ctx.close(); } catch { /* already closed */ }
      ctx = null;
      engine = null;
      ambience = null;
      rain = null;
    },
  };

  return api;
}
