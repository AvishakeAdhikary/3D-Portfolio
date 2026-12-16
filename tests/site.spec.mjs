import { expect, test } from "@playwright/test";
import { assertBudget, measure, prepare } from "./lowspec.mjs";
import { VENDOR_MANIFEST } from "../vendor/manifest.js";
import { checkSocialCard } from "./og.mjs";

// The city fetches public repos from the GitHub API at runtime; tests answer
// with a fixed list so they never depend on the network or its rate limit.
const REPOS = Array.from({ length: 8 }, (_, i) => ({
  name: `fixture-repo-${i}`,
  full_name: `AvishakeAdhikary/fixture-repo-${i}`,
  html_url: `https://github.com/AvishakeAdhikary/fixture-repo-${i}`,
  has_pages: i % 2 === 0,
  homepage: "",
  description: `Fixture repository ${i}`,
  language: ["Python", "TypeScript", "C++", "JavaScript"][i % 4],
  stargazers_count: 8 - i,
  forks_count: i,
  topics: ["fixture"],
  pushed_at: "2026-11-01T00:00:00Z",
  archived: false,
  fork: false,
}));

// Low-spec budgets (CPU 4x slower + software WebGL). Loading a real-time 3D city
// in software GL is the worst case this site has; the numbers keep headroom over
// the measured baseline so only real regressions fail.
const BUDGET = {
  readyMs: 60_000, // load to the "Enter the city" button (about 17 s locally, slower on CI runners)
  heapMB: 80, // measured 20-31 MB
  domNodes: 1500,
  webglContexts: 1,
};

async function boot(page) {
  await page.route("https://api.github.com/**", (route) => route.fulfill({ json: REPOS }));
  const probe = await prepare(page, { cpu: 4 });
  const t0 = Date.now();
  await page.goto("./");
  await expect(page.locator("#start-btn")).toBeVisible({ timeout: BUDGET.readyMs });
  return { probe, readyMs: Date.now() - t0 };
}

test("vendored libraries are served with the sizes the loader expects", async ({ request }) => {
  for (const [pkg, entry] of Object.entries(VENDOR_MANIFEST)) {
    for (const [file, bytes] of Object.entries(entry.files)) {
      const res = await request.get(`./${file}`);
      expect(res.ok(), `${pkg} ${file}`).toBe(true);
      expect((await res.body()).length, `${pkg} ${file}`).toBe(bytes);
    }
  }
});

test("boots to the start screen on a low-spec machine without console noise", async ({ page }) => {
  const { probe, readyMs } = await boot(page);
  await expect(page.locator("#fatal")).toBeHidden();
  const m = await measure(page, probe);
  console.log(`low-spec boot: ready ${readyMs} ms`, JSON.stringify(m));
  assertBudget({ ...m, readyMs }, BUDGET);
  expect(probe.console).toEqual([]);
});

test("enters the city and keeps running", async ({ page }) => {
  const { probe } = await boot(page);
  await page.locator("#start-btn").click();
  await expect(page.locator("body")).toHaveClass(/playing/);
  // Let the simulation, crowd and streaming run for a while.
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(4000);
  await page.keyboard.up("KeyW");
  await page.waitForTimeout(1000);
  await expect(page.locator("#fatal")).toBeHidden();
  const m = await measure(page, probe);
  console.log("low-spec play:", JSON.stringify(m));
  assertBudget(m, { heapMB: BUDGET.heapMB, domNodes: BUDGET.domNodes, webglContexts: BUDGET.webglContexts });
  expect(probe.console).toEqual([]);
});

// Facts come from the knowledge export (src/data/knowledge.js, written by scripts/knowledge.mjs).
test("the city's facts are the knowledge base's, escaped, and the page title follows the headline", async () => {
  const { readFileSync: read } = await import("node:fs");
  const json = (f) => JSON.parse(read(new URL(`../.knowledge/v1/${f}`, import.meta.url), "utf8"));
  const kb = { person: json("person.json").item, publications: json("publications.json").items };
  const profile = await import("../src/data/profile.js");
  const { districts, pickups, PICKUP_TOTALS } = await import("../src/data/districts.js");
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  expect(html).toContain(`<title>${kb.person.name.full} — ${kb.person.headline}</title>`);
  // The social card titles follow the page title.
  for (const k of ['property="og:title"', 'name="twitter:title"']) expect(html).toContain(`<meta ${k} content="${kb.person.name.full} — ${kb.person.headline}" />`);
  expect(profile.profile.role).toBe(kb.person.headline);
  expect(profile.publications.length).toBe(kb.publications.length);
  expect(profile.experience.map((e) => e.id)).toEqual(["minion", "bhavan", "pts", "travarsa-2022", "travarsa-2020"]);
  for (const kind of ["cert", "pub", "proj"]) expect(PICKUP_TOTALS[kind]).toBe(pickups.filter((p) => p.kind === kind).length);
  for (const p of pickups) expect(p.pos, p.id).toBeTruthy();
  // Escaping: knowledge text never becomes markup.
  expect(profile.esc('<img src=x onerror=1> & "q"')).toBe("&lt;img src=x onerror=1&gt; &amp; &quot;q&quot;");
  // No hard-coded counts or retired claims survive in the dossiers.
  const text = districts.map((d) => JSON.stringify(d.dossier ? d.dossier() : {})).join(" ");
  expect(text).not.toMatch(/industry trainer|Microsoft Certified|39 students/i);
  expect(text).toContain(`${kb.publications.length} published works`);
});

test("the page has a social card", async ({ request }) => {
  await checkSocialCard(request, "./", { site: "https://avishakeadhikary.github.io/3D-Portfolio" });
});
