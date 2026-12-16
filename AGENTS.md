# AGENTS.md

Guide for any AI coding agent and human maintainer working on **3D-Portfolio**: an open-world
3D city (three.js + Rapier, vendored) where each district is a part of Avishake Adhikary's
career. `CLAUDE.md` imports this file.

## Shape of the code

- No framework and no build step: `index.html` + ES modules under `src/` + `styles/`, served as
  they are. Vendored libraries live in `vendor/` with `vendor/manifest.js` (integrity checked by
  `scripts/check-syntax.mjs`); updates go through `maintenance.yml` (policy `vendored`).
- `src/main.js` game loop; `src/world/*` city, landmarks, physics; `src/actors/*` player, car,
  crowd; `src/ui/*` HUD, dossier, map, radar, phone, skill wheel, loading screen.
- `src/data/districts.js`: layout, landmarks, dossiers and collectibles (one per spot in
  `CERT_SPOTS`/`PUB_SPOTS`/`PROJ_SPOTS`; the totals follow the pickups).

## Facts come from the knowledge base

- `node scripts/knowledge.mjs` fetches the approved public export (sha256-checked by
  `scripts/sync-knowledge.mjs`) and writes `src/data/knowledge.js` (git-ignored, with the raw
  JSON in `.knowledge/`). Local sources: `PKB_SOURCE=../personal-knowledge-public`, or an
  unapproved preview with `PKB_SOURCE=../personal-knowledge-base/.cache/preview PKB_ALLOW_PREVIEW=1`
  (refused in CI).
- `src/data/profile.js` adapts it and holds only presentation (`ROLE_KEYS` district → KB id,
  colors, visibility flags, site-only loading tips). An id missing from the export throws.
- Every knowledge string goes through `esc()` before it reaches `innerHTML`.
- Never type a fact, count or date into `districts.js` or a UI file: derive it. Wrong facts are
  fixed in `personal-knowledge-base` and published; ask the owner instead of guessing.
- `index.html`'s `<title>` must equal `<name> — <headline>` from the KB (tested).
- The phone is private: `CONTACT_VISIBILITY.phone` stays false and the export never has it.

## Commands and checks

- `node scripts/check-syntax.mjs`: module syntax + vendor integrity.
- `npm --prefix tests test`: Playwright on a low-spec profile (CPU 4x slower, software WebGL):
  boot, enter and play, zero console noise, one WebGL context, heap/DOM budgets, and the
  knowledge test. `npm --prefix tests audit` stays at zero.
- `pages.yml`: knowledge → syntax → tests → deploy with the same `knowledge.js` artifact.
  Motion is Full by default; the city's quality tiers degrade effects, never content.

<!-- ecosystem:start -->
## Ecosystem (shared by every repo; edit the canonical copy in design-language/templates/ECOSYSTEM.md)

This repo is one of ten owned by Avishake Adhikary (GitHub id 32614982). Each repo works on
its own; this section is the shared map, so a session opened in any single repo knows how it
fits. When all repos are cloned side by side in one folder, relative paths such as
`../personal-knowledge-public` work as written.

| Repo | Visibility | Role |
|---|---|---|
| `personal-knowledge-base` | private | Canonical facts (YAML entities + JSON Schemas), `pkb` CLI, MCP server, owner dashboard and contact gate (Cloudflare Workers). The only place facts change. |
| `personal-knowledge-public` | public, generated | Fail-closed export of approved public facts: `/v1/*.json`, `v1/llms/*.md`, schemas, types, sync client. One orphan commit; never edited by hand. Served at https://avishakeadhikary.github.io/personal-knowledge-public/ |
| `career-documents` | private | Tailored CVs and cover letters generated from the knowledge graph (Markdown, HTML, PDF, DOCX); every bullet cites fact ids. |
| `design-language` | public | Design system from the portfolio: tokens, foundations, recipes, templates (`maintenance.yml`, tests), agent skills. |
| `avishakeadhikary.github.io` | public | Portfolio and design authority. Owns the origin root: `robots.txt`, `/llms.txt`, `/.well-known/`, `/design/tokens.json`. |
| `Neural-Nexus-Studios` | public | The owner's one-person studio site (products, Store listings, legal pages). |
| `blog` | public | "monolog" blog; posts are Markdown, edited locally or in the dashboard's blog editor. |
| `OS-Portfolio` | public | Desktop-OS-style portfolio (Vue). |
| `3D-Portfolio` | public | Physics-driven 3D portfolio (vanilla ES modules, vendored three.js + Rapier). |
| `steam-profile-enhancer` | public | Standalone tool. Never consumes knowledge; only dependency updates are allowed. |

How facts flow:
1. The owner edits `personal-knowledge-base` (dashboard, CLI, or an AI change proposed as a PR).
2. `pkb publish` runs every gate: schema validation, visibility allowlist, the owner's approval
   hash, embargo dates, leak scan. Any failure publishes nothing.
3. Sites fetch only what they need at build time with `scripts/sync-knowledge.mjs`
   (sha256-checked against the manifest; failure fails the build, so the last deploy stays live).
   `PKB_SOURCE` overrides the source (a URL or a local folder). Fetched files are git-ignored.
4. A local preview export (`pkb preview`) skips only the approval gate; the sync client refuses it
   in CI and unless `PKB_ALLOW_PREVIEW=1`, so unapproved data never ships.

How design flows: the portfolio's `globals.css` → `/design/tokens.json` → `design-language`
token files → each site adapts them (recorded divergences allowed). The portfolio's look never
changes without the owner's approval.

Rules that hold in every repo:
- Never invent facts (dates, metrics, employers, titles, skills). Facts come from the knowledge
  base; a site-only fact needs the owner's confirmation. Ask instead of guessing.
- Unknown visibility is private. The phone number and birth year never appear in public output.
  Photos may be shown but not used for AI training or likeness generation.
- Only the owner modifies or approves anything. Being signed in to GitHub as the owner is the
  approval; agents never record approvals and never push to `main` of the knowledge base.
- Free tiers only, no databases: Git is the database and the audit trail.
- Zero console errors or warnings, `npm audit` at zero, every bug gets a regression test.
- Motion is Full by default; only an explicit Performance/Reduced setting reduces it.
- How things are built: `design-language/PRINCIPLES.md` (security, then truth, then a working
  product, then performance and motion; SVG first, no GIFs; loading screens measure real work;
  every resource released; GPU first with CPU fallback; work off the UI thread). New or
  existing repo, and ready-made agent prompts: `design-language/GUIDE.md`.
- Every website has a social card (Open Graph image made from SVG, `components/opengraph.md`).
- Dependencies: `.github/update-policy.json` + `maintenance.yml` (owner or the fleet button only).
- Funding: `.github/FUNDING.yml` is identical in every repo; the canonical copy is
  `design-language/templates/github/FUNDING.yml` (never edit a copy).
- Community health files (code of conduct, contributing guide, security policy, support, issue
  and pull request templates) come from the public `AvishakeAdhikary/.github` repository, which
  GitHub applies to every repo without its own; add one to a repo only to override it.
<!-- ecosystem:end -->
