<p align="center"><img src=".github/banner.svg" alt="3D-Portfolio: An interactive, open-world career sandbox: walk or drive between districts built from a real CV." width="100%"></p>

# Avishake Adhikary — 3D Career Sandbox

An interactive, open-world portfolio. Nine city districts, nine entries from a real CV, plus
every public GitHub repository pulled live and scattered through the streets as collectibles.
Walk or drive between them, step into a beam of light, read the file.

**Live:** <https://avishakeadhikary.github.io/3D-Portfolio/>

**Stack:** [three.js](https://threejs.org) for rendering, [Rapier](https://rapier.rs)
(WebAssembly) for physics. No framework, no build step, no backend, no art assets — every
mesh, texture, sound and animation in the city is generated in the browser at load time.

---

## Run it locally

The page uses ES modules and an import map, so it must be served over HTTP (opening
`index.html` from the filesystem will not work).

```bash
node scripts/knowledge.mjs   # facts from the knowledge export → src/data/knowledge.js (needed once)
npx serve .                  # or: python -m http.server 8000
```

## Deploy

The repository *is* the site — there is nothing to compile.
[`.github/workflows/pages.yml`](.github/workflows/pages.yml) uploads it as-is on every push
to `main`; set **Settings → Pages → Source: GitHub Actions**.

All paths are relative, so it works from the `/3D-Portfolio/` sub-path as happily as from a
custom domain. `.nojekyll` keeps Pages from filtering anything out.

---

## Controls

Every binding below is **remappable in-game** — pause, then **Controls & keybinds**. Custom
bindings persist in `localStorage`; the HUD cheat sheet and every on-screen prompt re-render
to match whatever you choose.

| Default | Action |
|---|---|
| `W` `A` `S` `D` | Move (camera-relative) |
| `Shift` | Sprint |
| `Space` | Jump — or handbrake while driving |
| Mouse | Look. Click the world to capture the pointer, `Esc` to release |
| `E` | Open the district file you are standing in |
| `F` | Get in / out of the car |
| `G` | **Call the car** — it drives itself to you |
| `R` | Flip the car back over |
| `Tab` (hold) | Skill wheel — sweep the mouse across the skill families |
| `M` | City map (click a marker to fast-travel) |
| `P` | Phone — contact details, one click to copy, keyboard-navigable |
| `C` | Photo mode (free-fly; `Shift` boost, `Space`/`Q` up and down) |
| `Esc` | Pause and settings |

On touch devices a thumbstick and action buttons appear automatically; drag the right half
of the screen to look around.

---

## What is in the city

| District | CV entry |
|---|---|
| **Central Plaza** | Overview, languages, contact |
| **Minion Technologies** | Machine Learning Engineer, June 2025 – present |
| **Bharatiya Vidya Bhavan** | Computer Science Faculty, Feb – May 2025 |
| **Amity University Kolkata** | MCA (8.28) and BCA (8.21) |
| **Travarsa Private Limited** | Web Developer Intern (2022) and Web Designer / Digital Marketing Analyst (2020) |
| **Skill Foundry** | Five certificates and six skill families |
| **Publication House** | Four published works |
| **PTS Consulting Services** | Machine Learning Engineer \| Graduate Engineer |
| **Project Yard** | Seven shipped projects |

Collectibles: 5 certificates, 4 publications, 7 project crates — and one **live GitHub
shard per public repository**. Everything is worth XP; clearing the board pays a bonus.

### The live GitHub feed

On load, [`src/world/repos.js`](src/world/repos.js) queries the public GitHub REST API for
`AvishakeAdhikary`'s repositories — no token, no backend, entirely at runtime — then:

- drops forks and the three repos listed in `GITHUB_EXCLUDE` (the original portfolio, the
  profile-readme repo, and this project itself);
- ranks what is left by stars, then by most recent push;
- places one glowing shard per repo along widening street loops out from the Project Yard,
  colour-coded by primary language;
- lists them all, with descriptions, languages, star counts and live links, inside the
  Project Yard dossier.

Push a new repo and its shard appears on the next visit. Delete one and it is simply never
created. Nothing is hardcoded. The response is cached in `localStorage` for six hours so
repeat visits do not spend the unauthenticated API's 60-requests-per-hour budget, and every
failure mode — rate limit, offline, blocked request — degrades to "no shards this time"
with the CV content untouched.

---

## Editing the content

All copy lives in two files.

- **[`src/data/profile.js`](src/data/profile.js)** — the CV: roles, bullets, education,
  certificates, projects, publications, skills, languages, loading-screen trivia, the
  scoring table and `GITHUB_EXCLUDE`.
- **[`src/data/districts.js`](src/data/districts.js)** — the city layout: which grid cell
  each district occupies, its colour, landmark type and signage, and where the collectibles
  sit. The world, radar, pause map and dossiers all read from here.

### On the phone number

It is **not in this repository**, deliberately — a public page and its git history are a
scraper's first stop. `profile.phone` is an empty string and `CONTACT_VISIBILITY.phone` is
`false`. Every consumer is guarded by both, so a private build only needs:

```js
export const CONTACT_VISIBILITY = { email: true, phone: true, linkedin: true, github: true };
export const profile = { /* … */ phone: '…' };
```

---

## How it is put together

```
index.html              shell, import map, all HUD/overlay markup
styles/game.css         every pixel of UI — no webfonts, no images
vendor/                 three.js and Rapier, vendored so there are zero external requests
src/
  boot.js               WebGL check, byte-accurate preload, hand-off to main
  main.js               game loop, state machine, scoring, interaction rules
  core/                 engine · physics · input · keybinds · audio · math
  world/                textures · sky · builder · landmarks · city · props · markers
                        · traffic · crowd · repos
  actors/               character rig · player controller · camera rig · vehicle
  ui/                   loading · hud · radar · dossier · phone · wheel · map · touch
                        · keybind editor
```

Things worth knowing before extending it:

- **The city merges by material × 124 m tile**, not by material alone. One mesh per material
  is the fewest draw calls possible, but its bounding sphere covers the whole map, so
  nothing can be frustum-culled and the shadow pass re-rasterises all 120k triangles every
  frame. Tiling costs some draw calls and buys back roughly half the frame.
- **Landmarks are authored facing `+Z`** around the origin and dropped onto their block with
  one `builder.setFrame(x, z, rotation)` call.
- **The loading bar is real.** `boot.js` streams the two vendor bundles with `fetch` and a
  `ReadableStream` reader, so the percentage tracks actual bytes; they land in the HTTP
  cache and the subsequent `import()` resolves instantly.
- **Steering is calibrated, not assumed.** Which way a positive Rapier wheel-steering angle
  turns the chassis depends on the axle convention, so `vehicle.calibrateSteering()` drives
  a full-lock circle on an empty stretch of promenade at load and flips the sign if needed.
  This caught a genuine inverted-steering bug.
- **The car can drive itself.** `Call the car` picks a road spot outside the camera frustum,
  builds an L-shaped route along road centre-lines, and drives in with speed-scaled
  steering, corner braking, a reverse-out-of-a-wedge recovery and a hard stop 5.5 m short of
  the player.
- **Pedestrians stream.** A pool of figures is recycled around the player — retired past
  104 m, respawned on a pavement 34–76 m out — so the whole map feels populated for the cost
  of a dozen actors. Only the merged torso casts a shadow; five casters per person × a dozen
  people is a shadow pass nobody can afford.
- **Nothing is downloaded as an asset.** Façades, asphalt, paving, the ocean normal map,
  district signage and the marker badges are drawn into `<canvas>` at load time.

### Audio licensing

There isn't any to do. Every sound is synthesised at runtime from oscillators, a
procedurally generated noise buffer, biquad filters and gain envelopes — see
[`src/core/audio.js`](src/core/audio.js). No samples, no loops, no audio files, so no
third-party copyright to clear. Please keep it that way.

## Weight

First load transfers about **1.0 MB gzipped**, all cacheable and none of it art:

| | gzipped |
|---|---|
| Rapier (WebAssembly physics) | 754 KB |
| three.js | 168 KB |
| Everything else — 33 modules, CSS, HTML | ~95 KB |

## Performance

Measured at 1366×800 on Intel Iris Xe integrated graphics with everything on High:
**≈32 fps on foot, ≈48 driving, ≈50 at night**, 135–240 draw calls, ~125k triangles, 520
rigid bodies. Discrete GPUs sit at the refresh-rate cap.

Three presets (High / Medium / Low) live in the pause menu. The first guess comes from
`navigator.deviceMemory` and `hardwareConcurrency`, then **the game measures its own frame
time and steps the preset down** if frames are consistently over 30 ms — a portfolio has to
behave on whatever machine a recruiter happens to open it on. Changing the preset by hand
switches the automatic behaviour off. Pixel ratio, shadow resolution and shadow range apply
immediately; prop and crowd counts are fixed at load. Settings persist in `localStorage`.

Day/night has three modes: an in-game cycle (3 min – 1 hour per day), locked to the
visitor's own wall clock, or frozen at a time you pick.

## Browser support

Requires WebGL 2 and WebAssembly — every current desktop and mobile browser. If WebGL 2 is
unavailable the page shows a plain fallback card with direct contact links instead of a
blank canvas.

## Licence

Application code: MIT. The CV content is Avishake Adhikary's and is not covered by it.
`vendor/` ships three.js (MIT) and Rapier (Apache-2.0) under their own licences, included
alongside the bundles.
