import * as THREE from 'three';
import { profile, GITHUB_EXCLUDE } from '../data/profile.js';
import { districtById } from '../data/districts.js';
import { labelTexture } from './textures.js';

/**
 * Live GitHub repositories, gamified.
 *
 * The public REST API is queried at runtime (no token, no backend), the result
 * is cached in localStorage for six hours, and each surviving repo becomes a
 * collectible shard placed along the streets. Push a new repo and it appears on
 * the next visit; delete one and its shard is simply never created. Everything
 * degrades quietly: rate limits, offline, blocked requests and empty results
 * all just mean "no shards this time".
 */

const CACHE_KEY = 'aa3d.repos.v2';
const CACHE_TTL = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT = 7000;
const MAX_SHARDS = 48;

/** GitHub's own language colours for the ones that show up most. */
const LANG_COLOURS = {
  Python: '#3572A5', JavaScript: '#f1e05a', TypeScript: '#3178c6', Java: '#b07219',
  'Jupyter Notebook': '#DA5B0B', HTML: '#e34c26', CSS: '#563d7c', Dart: '#00B4AB',
  'C++': '#f34b7d', C: '#555555', 'C#': '#178600', Kotlin: '#A97BFF', Swift: '#F05138',
  Go: '#00ADD8', Rust: '#dea584', PHP: '#4F5D95', Ruby: '#701516', Shell: '#89e051',
  Vue: '#41b883', Svelte: '#ff3e00', GLSL: '#5686a5', CMake: '#DA3434', Lua: '#000080',
  Solidity: '#AA6746', R: '#198CE7', MATLAB: '#e16737', Batchfile: '#C1F12E',
};
const LANG_FALLBACK = '#8b96a5';

const norm = (s) => String(s || '').toLowerCase();

/* ── data ────────────────────────────────────────────────────────────────── */

function readCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if (raw && Array.isArray(raw.repos)) return raw;
  } catch { /* unreadable — treat as a miss */ }
  return null;
}

function writeCache(repos) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ fetchedAt: Date.now(), repos }));
  } catch { /* private mode or quota — the game does not care */ }
}

function shape(raw) {
  return {
    name: raw.name,
    full: raw.full_name,
    url: raw.html_url,
    pages: raw.has_pages ? `https://${profile.github.handle.toLowerCase()}.github.io/${raw.name}/` : '',
    homepage: raw.homepage || '',
    description: raw.description || '',
    language: raw.language || '',
    stars: raw.stargazers_count || 0,
    forks: raw.forks_count || 0,
    topics: Array.isArray(raw.topics) ? raw.topics.slice(0, 6) : [],
    updated: raw.pushed_at || raw.updated_at || '',
    archived: !!raw.archived,
    isFork: !!raw.fork,
  };
}

function keep(repo) {
  if (repo.isFork) return false;
  const excluded = GITHUB_EXCLUDE.some((e) => norm(e) === norm(repo.name));
  return !excluded;
}

function rank(a, b) {
  if (b.stars !== a.stars) return b.stars - a.stars;
  return String(b.updated).localeCompare(String(a.updated));
}

/**
 * @returns {Promise<{repos: Array, source: 'network'|'cache'|'none', error?: string}>}
 */
export async function fetchRepos() {
  const cache = readCache();
  const fresh = cache && Date.now() - cache.fetchedAt < CACHE_TTL;
  if (fresh) return { repos: cache.repos, source: 'cache' };

  const url = `https://api.github.com/users/${profile.github.handle}/repos`
    + '?per_page=100&sort=pushed&direction=desc';

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT);
  try {
    const res = await fetch(url, {
      signal: ctl.signal,
      headers: { Accept: 'application/vnd.github+json' },
      // Let the browser cache help too, but never send credentials.
      credentials: 'omit',
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`GitHub returned ${res.status}`);
    const json = await res.json();
    if (!Array.isArray(json)) throw new Error('unexpected payload');

    const repos = json.map(shape).filter(keep).sort(rank);
    writeCache(repos);
    return { repos, source: 'network' };
  } catch (err) {
    clearTimeout(timer);
    // A stale cache still beats an empty city.
    if (cache) return { repos: cache.repos, source: 'cache', error: String(err.message || err) };
    return { repos: [], source: 'none', error: String(err.message || err) };
  }
}

/* ── placement ───────────────────────────────────────────────────────────── */

/**
 * Point at distance `t` along the perimeter of an axis-aligned rectangle,
 * walked clockwise from (x0, z0) and pulled `inset` metres inside each edge.
 */
function perimeterPoint(x0, x1, z0, z1, t, inset) {
  const w = x1 - x0, d = z1 - z0;
  const per = 2 * (w + d);
  let q = ((t % per) + per) % per;
  if (q < w) return [x0 + q, z0 + inset];          // south edge, heading +X
  q -= w;
  if (q < d) return [x1 - inset, z0 + q];          // east edge, heading +Z
  q -= d;
  if (q < w) return [x1 - q, z1 - inset];          // north edge, heading −X
  q -= w;
  return [x0 + inset, z1 - q];                     // west edge, heading −Z
}

/**
 * Shards sit on the carriageway near the kerb, on loops that widen as the repo
 * count grows — starting with the block ring around the Project Yard.
 */
function shardSpots(n) {
  // [x0, x1, z0, z1] — road centre-lines bounding progressively bigger loops.
  const LOOPS = [
    [93, 155, 93, 155],
    [31, 217, 31, 217],
    [-31, 217, -31, 217],
    [-155, 155, -155, 155],
  ];
  const out = [];
  for (const [x0, x1, z0, z1] of LOOPS) {
    if (out.length >= n) break;
    const per = 2 * ((x1 - x0) + (z1 - z0));
    const slots = Math.max(1, Math.floor(per / 13));
    const take = Math.min(slots, n - out.length);
    for (let k = 0; k < take; k++) {
      out.push(perimeterPoint(x0, x1, z0, z1, ((k + 0.5) / take) * per, 5.4));
    }
  }
  // Anything left over piles up in the yard forecourt.
  const yard = districtById.yard.center;
  let k = 0;
  while (out.length < n) {
    const ring = Math.floor(k / 8) + 1;
    const a = ((k % 8) / 8) * Math.PI * 2;
    out.push([yard[0] + Math.cos(a) * (7 + ring * 3), yard[1] + Math.sin(a) * (7 + ring * 3)]);
    k++;
  }
  return out;
}

/* ── world objects ───────────────────────────────────────────────────────── */

export function createRepoShards(engine, textures, repos) {
  const group = new THREE.Group();
  group.name = 'repo-shards';
  engine.scene.add(group);

  const list = repos.slice(0, MAX_SHARDS);
  const spots = shardSpots(list.length);

  const coreGeo = new THREE.IcosahedronGeometry(0.46, 0);
  const cageGeo = new THREE.OctahedronGeometry(0.78, 0);
  const ringGeo = new THREE.TorusGeometry(0.95, 0.035, 5, 24);

  const badgeTex = labelTexture('⑂', '#c9a4ff', 'rgba(10,14,20,.9)');

  const items = list.map((repo, i) => {
    const colour = new THREE.Color(LANG_COLOURS[repo.language] || LANG_FALLBACK);
    const node = new THREE.Group();
    node.position.set(spots[i][0], 1.45, spots[i][1]);

    const core = new THREE.Mesh(coreGeo, new THREE.MeshStandardMaterial({
      color: colour, emissive: colour, emissiveIntensity: 0.9,
      roughness: 0.24, metalness: 0.55, flatShading: true,
    }));
    // Deliberately no shadow: these read as holograms, and 48 extra casters
    // would show up in the shadow pass every frame.
    core.castShadow = false;
    node.add(core);

    const cage = new THREE.Mesh(cageGeo, new THREE.MeshBasicMaterial({
      color: colour, wireframe: true, transparent: true, opacity: 0.55, fog: true,
    }));
    node.add(cage);

    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: colour, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: true,
    }));
    ring.rotation.x = Math.PI / 2;
    node.add(ring);

    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: textures.glow, color: colour, transparent: true, opacity: 0.45,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    }));
    halo.scale.setScalar(3.2);
    node.add(halo);

    const badge = new THREE.Sprite(new THREE.SpriteMaterial({
      map: badgeTex, transparent: true, depthWrite: false, depthTest: false, fog: false,
    }));
    badge.scale.setScalar(1.25);
    badge.position.y = 1.9;
    badge.renderOrder = 6;
    node.add(badge);

    group.add(node);
    return { repo, node, core, cage, ring, halo, badge, colour, phase: i * 0.83, taken: false };
  });

  const PICK_RADIUS = 2.6;

  return {
    group, items, repos: list,
    get total() { return items.length; },

    collidingShards(pos) {
      const hit = [];
      for (const it of items) {
        if (it.taken) continue;
        const dx = pos.x - it.node.position.x, dz = pos.z - it.node.position.z;
        if (dx * dx + dz * dz < PICK_RADIUS * PICK_RADIUS && Math.abs(pos.y + 1 - it.node.position.y) < 3.4) {
          hit.push(it);
        }
      }
      return hit;
    },

    take(item) {
      item.taken = true;
      item.node.visible = false;
    },

    reset() { items.forEach((it) => { it.taken = false; it.node.visible = true; }); },

    update(dt, t) {
      for (const it of items) {
        if (it.taken) continue;
        it.core.rotation.y += dt * 1.1;
        it.core.rotation.x += dt * 0.5;
        it.cage.rotation.y -= dt * 0.7;
        it.cage.rotation.z += dt * 0.35;
        it.ring.rotation.z += dt * 0.9;
        it.node.position.y = 1.45 + Math.sin(t * 1.6 + it.phase) * 0.22;
      }
    },

    setNight(n) {
      for (const it of items) {
        it.core.material.emissiveIntensity = 0.55 + n * 1.15;
        it.cage.material.opacity = 0.4 + n * 0.3;
        it.halo.material.opacity = 0.32 + n * 0.3;
      }
    },

    /** Radar/map blips. */
    blips() {
      return items.filter((it) => !it.taken).map((it) => ({
        x: it.node.position.x, z: it.node.position.z, color: `#${it.colour.getHexString()}`,
      }));
    },

    dispose() {
      coreGeo.dispose(); cageGeo.dispose(); ringGeo.dispose(); badgeTex.dispose();
      items.forEach((it) => {
        it.core.material.dispose(); it.cage.material.dispose();
        it.ring.material.dispose(); it.halo.material.dispose(); it.badge.material.dispose();
      });
    },
  };
}

/* ── copy ────────────────────────────────────────────────────────────────── */

/** HTML block for the Project Yard dossier's live section. */
export function reposDossierSection(repos, meta) {
  if (!repos.length) {
    return `<h3>Live from GitHub</h3>
      <p style="color:#8c9bb0">Could not reach the GitHub API just now${
        meta?.error ? ` (${meta.error})` : ''}. Everything above is still accurate —
      the live repository list simply needs a working connection.
      <a href="${profile.github.url}" target="_blank" rel="noopener">Browse it directly.</a></p>`;
  }

  const rows = repos.map((r) => {
    const bits = [
      r.language && `<span style="color:${LANG_COLOURS[r.language] || LANG_FALLBACK}">${r.language}</span>`,
      r.stars ? `★ ${r.stars}` : '',
      r.forks ? `⑂ ${r.forks}` : '',
      r.archived ? 'archived' : '',
    ].filter(Boolean).join(' · ');
    const link = r.pages || r.homepage;
    return `<li><a href="${r.url}" target="_blank" rel="noopener"><b>${r.name}</b></a>
      ${link ? `— <a href="${link}" target="_blank" rel="noopener">live</a>` : ''}
      <br /><span style="color:#8c9bb0">${r.description || 'No description'}</span>
      ${bits ? `<br /><span style="color:#6f7d90;font-size:12px">${bits}</span>` : ''}</li>`;
  }).join('');

  return `<h3>Live from GitHub — ${repos.length} public ${repos.length === 1 ? 'repo' : 'repos'}</h3>
    <p style="color:#8c9bb0;font-size:13px">Pulled straight from the GitHub API when the city
    loaded${meta?.source === 'cache' ? ' (from a local cache)' : ''}. Each one is a shard out on
    the streets — collect them all.</p>
    <ul>${rows}</ul>`;
}
