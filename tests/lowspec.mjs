// Low-spec performance harness for Playwright (Chromium). Canonical copy:
// design-language/templates/tests/lowspec.mjs: copy it into a repo's tests, don't import across repos.
//
//   import { LOW_SPEC_LAUNCH, prepare, measure, assertBudget } from "./lowspec.mjs";
//   use: { launchOptions: LOW_SPEC_LAUNCH }
//   const probe = await prepare(page, { cpu: 4 });   // before page.goto
//   ... navigate, interact ...
//   const m = await measure(page, probe);            // { lcp, inp, longTasks, maxLongTask, webglContexts, heapMB, domNodes }
//   assertBudget(m, { lcp: 2500, inp: 200, heapMB: 40, domNodes: 1500, webglContexts: 1 });
//   expect(probe.console).toEqual([]);              // zero console noise
//
// What "low spec" means here: CPU slowed 4-6x through the DevTools protocol and
// WebGL rendered in software (SwiftShader), the way a GPU-less laptop or a
// blocklisted driver runs it. Numbers are lab numbers: budgets catch regressions,
// they do not replace field data.

/** Chromium launch options: software GL, no audio device. */
export const LOW_SPEC_LAUNCH = {
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-audio-output"],
};

// Performance hints the browser's software GL driver (SwiftShader) prints
// itself, e.g. "GPU stall due to ReadPixels" while generating environment maps.
// They describe the emulated driver, not the page; GL errors still fail.
const DRIVER_HINTS = [/^\[\.WebGL-[0-9a-fx]+\]GL Driver Message \(OpenGL, Performance,/];

/** Install observers and throttling. Call before the first navigation. */
export async function prepare(page, { cpu = 4, ignoreConsole = [] } = {}) {
  ignoreConsole = [...DRIVER_HINTS, ...ignoreConsole];
  const probe = { console: [], cdp: null };
  page.on("console", (msg) => {
    if (msg.type() !== "error" && msg.type() !== "warning") return;
    const text = msg.text();
    if (ignoreConsole.some((re) => re.test(text))) return;
    probe.console.push(`${msg.type()}: ${text}`);
  });
  page.on("pageerror", (err) => probe.console.push(`pageerror: ${err.message}`));

  await page.addInitScript(() => {
    const m = (window.__lowspec = { lcp: 0, inp: 0, longTasks: [], gl: [] });
    const observe = (type, fn) => {
      try {
        // durationThreshold 16: the default (104 ms) would hide every fast interaction.
        new PerformanceObserver((list) => list.getEntries().forEach(fn)).observe({ type, buffered: true, durationThreshold: 16 });
      } catch {
        /* entry type unsupported in this engine */
      }
    };
    observe("largest-contentful-paint", (e) => (m.lcp = Math.max(m.lcp, e.startTime)));
    // INP: the slowest interaction (event-timing entries that carry an interactionId).
    observe("event", (e) => {
      if (e.interactionId) m.inp = Math.max(m.inp, e.duration);
    });
    observe("longtask", (e) => m.longTasks.push({ start: e.startTime, duration: e.duration }));
    const getContext = HTMLCanvasElement.prototype.getContext;
    // Every WebGL context ever created; measure() counts the ones still alive,
    // so a capability probe that releases its context (WEBGL_lose_context) is fine.
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
      const ctx = getContext.call(this, kind, ...rest);
      if (ctx && /webgl/.test(String(kind)) && !m.gl.includes(ctx)) m.gl.push(ctx);
      return ctx;
    };
  });

  probe.cdp = await page.context().newCDPSession(page);
  await probe.cdp.send("Performance.enable");
  if (cpu > 1) await probe.cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  return probe;
}

/** Read the collected metrics. `sinceMs` limits long tasks to those after a moment (e.g. after load). */
export async function measure(page, probe, { sinceMs = 0 } = {}) {
  const lab = await page.evaluate(() => {
    const m = window.__lowspec;
    return {
      lcp: m.lcp,
      inp: m.inp,
      longTasks: m.longTasks,
      webgl: m.gl.filter((gl) => !gl.isContextLost()).length,
      domNodes: document.getElementsByTagName("*").length,
    };
  });
  const { metrics } = await probe.cdp.send("Performance.getMetrics");
  const heap = metrics.find((x) => x.name === "JSHeapUsedSize")?.value ?? 0;
  const longTasks = lab.longTasks.filter((t) => t.start >= sinceMs).map((t) => Math.round(t.duration));
  return {
    lcp: Math.round(lab.lcp),
    inp: Math.round(lab.inp),
    longTasks,
    maxLongTask: longTasks.length ? Math.max(...longTasks) : 0,
    webglContexts: lab.webgl,
    heapMB: Math.round((heap / 1048576) * 10) / 10,
    domNodes: lab.domNodes,
  };
}

/** Throw one readable error listing every exceeded budget. */
export function assertBudget(m, budget) {
  const over = Object.entries(budget)
    .filter(([k, limit]) => typeof m[k] === "number" && m[k] > limit)
    .map(([k, limit]) => `${k} ${m[k]} > ${limit}`);
  if (over.length) throw new Error(`low-spec budget exceeded: ${over.join(", ")}\nmeasured: ${JSON.stringify(m)}`);
}
