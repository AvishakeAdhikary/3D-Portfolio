/**
 * City layout: each CV entry becomes a district with a landmark, a mission
 * marker and a dossier. Grid coordinates map 1:1 to world coordinates so the
 * radar, the pause map and the physics world all read from this one file.
 */

import {
  profile, experience, education, certificates, certificateTotal, projects,
  publications, skills, languages, CONTACT_VISIBILITY, esc,
} from './profile.js';

export const CELL = 62;          // block pitch (46 block + 16 road)
export const BLOCK = 46;         // buildable block footprint
export const ROAD = CELL - BLOCK;
export const GRID = 7;           // 7 × 7 cells
export const HALF = (GRID * CELL) / 2;             // 217
export const RING = 18;          // perimeter ring road width
export const WORLD_EDGE = HALF + RING;             // 235

/** World-space centre of grid cell (i, j). */
export const cellCenter = (i, j) => [(i - (GRID - 1) / 2) * CELL, (j - (GRID - 1) / 2) * CELL];

const byId = (list, id) => list.find((e) => e.id === id);
const now = experience.find((e) => e.current);
const years = [Math.min(...education.map((d) => Number(String(d.start).slice(0, 4)))), Math.max(...education.map((d) => Number(String(d.end).slice(0, 4))))];
const ul = (items) => `<ul>${items.map((t) => `<li>${t}</li>`).join('')}</ul>`;
const tagList = (t) => t.map((x) => `<span class="tag">${x}</span>`).join('');

/**
 * Landmarks face one cardinal direction — the one pointing back toward the
 * plaza — so a rotated footprint never overhangs its block.
 */
function facingFor(i, j) {
  if (j < 3) return [0, 1];
  if (j > 3) return [0, -1];
  if (i < 3) return [1, 0];
  return [-1, 0];
}

function jobDossier(id) {
  const e = byId(experience, id);
  return {
    kind: 'Employment',
    title: esc(e.company),
    sub: esc(e.role),
    date: esc(e.period + (e.place ? ` · ${e.place}` : '')),
    tags: e.tags.map(esc),
    body: `<h3>On the job</h3>${ul(e.bullets)}`,
  };
}

/* ── The nine districts ─────────────────────────────────────────────────── */

export const districts = [
  {
    id: 'plaza',
    cell: [3, 3],
    name: 'Central Plaza',
    short: 'PLAZA',
    color: '#ff4b3e',
    icon: '★',
    landmark: 'park',
    height: 0,
    // Explicit override. facingFor() falls through to [-1, 0] for the centre
    // cell, which spun the whole plaza a quarter turn: the obelisk and its two
    // sign boards ended up facing west while SPAWN puts every visitor south of
    // the plaza looking north, and city.js's hologram rings — positioned in
    // world space, assuming an identity frame — landed 18 m from the obelisk
    // they wrap. Facing +Z fixes both at once.
    facing: [0, 1],
    signage: profile.name.toUpperCase(),
    subsign: profile.role.toUpperCase(),
    markerOffset: [0, 15],
    dossier: () => ({
      kind: 'Overview',
      title: esc(profile.name),
      sub: esc(profile.role),
      date: esc([profile.location, profile.dob && `born ${profile.dob}`].filter(Boolean).join(' · ')),
      tags: profile.focus.map(esc),
      body: `
        <div class="stat-grid">
          <div class="stat-cell"><b>${experience.length}</b><span>Roles held</span></div>
          <div class="stat-cell"><b>${projects.length}</b><span>Featured projects</span></div>
          <div class="stat-cell"><b>${publications.length}</b><span>Publications</span></div>
          <div class="stat-cell"><b>${certificateTotal}</b><span>Certificates</span></div>
        </div>
        ${now ? `<h3>Where he works now</h3>
        <p>${esc(now.role)} at <b>${esc(now.company)}</b> since ${esc(now.period.split(' – ')[0])}.</p>` : ''}
        <h3>Languages</h3>
        ${ul(languages.map((l) => `<b>${esc(l.name)}</b>${l.level ? ` — ${esc(l.level)}` : ''}`))}
        <h3>Reach him</h3>
        <p>${[
          CONTACT_VISIBILITY.email && `<a href="mailto:${profile.email}">${profile.email}</a>`,
          CONTACT_VISIBILITY.phone && profile.phone,
          CONTACT_VISIBILITY.linkedin && `<a href="${profile.linkedin.url}" target="_blank" rel="noopener">linkedin.com/in/${profile.linkedin.handle}</a>`,
          CONTACT_VISIBILITY.github && `<a href="${profile.github.url}" target="_blank" rel="noopener">github.com/${profile.github.handle}</a>`,
        ].filter(Boolean).join(' &nbsp;·&nbsp; ')}</p>
        <p style="color:#8c9bb0;font-size:13px">Press <kbd>P</kbd> anywhere in the city to open the phone
        and copy any of these in one click.</p>`,
    }),
  },
  {
    id: 'minion',
    cell: [1, 1],
    name: 'Minion Technologies',
    short: 'MINION',
    color: '#46d4ff',
    icon: '⌬',
    landmark: 'tower',
    height: 84,
    signage: 'MINION',
    subsign: byId(experience, 'minion').current ? 'MEDICAL AI · CURRENT ROLE' : 'MEDICAL AI',
    dossier: () => jobDossier('minion'),
  },
  {
    id: 'bhavan',
    cell: [3, 1],
    name: 'Bharatiya Vidya Bhavan',
    short: 'BHAVAN',
    color: '#ffa557',
    icon: '✎',
    landmark: 'school',
    height: 22,
    signage: 'BHAVAN',
    subsign: 'TEACHING',
    dossier: () => jobDossier('bhavan'),
  },
  {
    id: 'amity',
    cell: [5, 1],
    name: 'Amity University Kolkata',
    short: 'AMITY',
    color: '#5ef2a0',
    icon: '⌂',
    landmark: 'campus',
    height: 30,
    signage: 'AMITY',
    subsign: education.filter((d) => d.cgpa).map((d) => `${d.short} ${d.cgpa}`).join(' · ').toUpperCase(),
    dossier: () => ({
      kind: 'Education',
      title: esc(education[0]?.school ?? ''),
      sub: esc(education[0]?.place ?? ''),
      date: `${years[0]} – ${years[1]}`,
      tags: [...new Set(education.flatMap((d) => [d.short, ...d.roles]))].map(esc),
      body: `
        <div class="stat-grid">
          ${education.filter((d) => d.cgpa).map((d) => `<div class="stat-cell"><b>${esc(d.cgpa)}</b><span>${esc(d.short)} CGPA</span></div>`).join('')}
          <div class="stat-cell"><b>${years[1] - years[0]} yrs</b><span>On campus</span></div>
        </div>
        ${education.map((d) => `
          <h3>${esc(d.degree)}</h3>
          <p><b>${esc(d.school)}</b> · ${esc(d.period)}${d.place ? ` · ${esc(d.place)}` : ''}<br />
          ${d.cgpa ? `CGPA <b>${esc(d.cgpa)}</b>` : ''}${d.roles.length ? ` — roles: ${esc(d.roles.join(', '))}.` : ''}</p>`).join('')}`,
    }),
  },
  {
    id: 'travarsa',
    cell: [1, 3],
    name: 'Travarsa Private Limited',
    short: 'TRAVARSA',
    color: '#ff4fa3',
    icon: '◫',
    landmark: 'studio',
    height: 16,
    signage: 'TRAVARSA',
    subsign: 'WEB · DIGITAL MARKETING',
    dossier: () => {
      const a = byId(experience, 'travarsa-2022');
      const b = byId(experience, 'travarsa-2020');
      return {
        kind: 'Employment · two stints',
        title: 'Travarsa',
        sub: esc(`${a.role} → earlier: ${b.role}`),
        date: esc(`${String(b.start).slice(0, 4)} and ${String(a.start).slice(0, 4)}${a.place ? ` · ${a.place}` : ''}`),
        tags: [...new Set([...a.tags, ...b.tags])].map(esc),
        body: `
          <h3>${esc(a.role)} — ${esc(a.period)}</h3>${ul(a.bullets)}
          <h3>${esc(b.role)} — ${esc(b.period)}</h3>${ul(b.bullets)}`,
      };
    },
  },
  {
    id: 'certs',
    cell: [5, 3],
    name: 'Skill Foundry',
    short: 'FOUNDRY',
    color: '#ffd166',
    icon: '★',
    landmark: 'foundry',
    height: 26,
    signage: 'FOUNDRY',
    subsign: 'CERTIFICATES · CORE SKILLS',
    dossier: () => ({
      kind: 'Certificates & skills',
      title: 'Skill Foundry',
      sub: `${certificateTotal} certificates, ${skills.length} skill families`,
      date: esc([...new Set(certificates.map((c) => c.issuer.split(' · ')[0]))].slice(0, 4).join(' · ')),
      tags: skills.slice(0, 5).map((s) => esc(s.key)),
      body: `
        <h3>Highlighted certificates</h3>
        ${ul(certificates.map((c) => `<b>${esc(c.name)}</b> <span style="color:#8c9bb0">— ${esc(c.issuer)}</span>`))}
        <h3>Skills</h3>
        ${skills.map((s) => `
          <p><b style="color:${s.color}">${esc(s.key)}</b><br />${esc(s.items.join(' · '))}</p>`).join('')}
        <p style="color:#8c9bb0;font-size:13px">Hold <kbd>Tab</kbd> anywhere in the city for the skill wheel.</p>`,
    }),
  },
  {
    id: 'press',
    cell: [1, 5],
    name: 'Publication House',
    short: 'PRESS',
    color: '#7ad4b8',
    icon: '▤',
    landmark: 'library',
    height: 24,
    signage: 'PRESS',
    subsign: `${publications.length} PUBLISHED WORKS`,
    dossier: () => ({
      kind: 'Publications',
      title: 'Publication House',
      sub: `${publications.length} published works`,
      date: esc([...new Set(publications.map((p) => p.publisher).filter(Boolean))].join(' · ')),
      tags: [],
      body: `
        <h3>Published</h3>
        ${ul(publications.map((p) => `<b>${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.title)}</a>` : esc(p.title)}</b><br /><span style="color:#8c9bb0">${esc(p.publisher)}${p.date ? ` · ${esc(p.date)}` : ''}</span>`))}`,
    }),
  },
  {
    id: 'pts',
    cell: [3, 5],
    name: 'PTS Consulting Services',
    short: 'PTS',
    color: '#b18cff',
    icon: '◈',
    landmark: 'office',
    height: 46,
    signage: 'PTS',
    subsign: 'VGG16 · OKTA SSO · KOYOX',
    dossier: () => jobDossier('pts'),
  },
  {
    id: 'yard',
    cell: [5, 5],
    name: 'Project Yard',
    short: 'YARD',
    color: '#ff8a5c',
    icon: '▣',
    landmark: 'yard',
    height: 14,
    signage: 'YARD',
    subsign: `${projects.length} FEATURED PROJECTS`,
    dossier: () => ({
      kind: 'Projects',
      title: 'Project Yard',
      sub: `${projects.length} featured projects`,
      date: '',
      tags: [...new Set(projects.flatMap((p) => p.tags))].slice(0, 10).map(esc),
      body: projects.map((p) => `
        <h3>${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.name)}</a>` : esc(p.name)}${p.period ? ` <span style="color:#8c9bb0;letter-spacing:.06em;text-transform:none">— ${esc(p.period)}</span>` : ''}</h3>
        ${ul(p.bullets)}`).join(''),
    }),
  },
];

// Resolve world positions, facing and marker spots once.
for (const d of districts) {
  const [cx, cz] = cellCenter(d.cell[0], d.cell[1]);
  const [fx, fz] = d.facing ?? facingFor(d.cell[0], d.cell[1]);
  d.center = [cx, cz];
  d.facing = [fx, fz];
  d.rot = Math.atan2(fx, fz);          // local +Z maps onto the facing vector
  d.marker = d.markerOffset
    ? [cx + d.markerOffset[0], cz + d.markerOffset[1]]
    : [cx + fx * 21, cz + fz * 21];
}

/**
 * Landmark-local (x, z) → world, matching builder.js's `setFrame` exactly.
 * Anything positioned in world space that has to line up with frame-authored
 * landmark geometry must go through here rather than assuming the frame is the
 * identity — that assumption is what put the plaza's hologram rings in the
 * wrong quadrant.
 */
export function localToWorld(d, x, z) {
  const c = Math.cos(d.rot), s = Math.sin(d.rot);
  return [d.center[0] + x * c + z * s, d.center[1] - x * s + z * c];
}

export const districtById = Object.fromEntries(districts.map((d) => [d.id, d]));

/* ── Collectibles ───────────────────────────────────────────────────────── */

const CERT_SPOTS = [[124, 12], [136, -12], [108, -14], [-52, -62], [62, 176]];
const PUB_SPOTS  = [[-124, 112], [-108, 136], [-140, 136], [-14, -180], [-140, 112], [-108, 112]];
const PROJ_SPOTS = [[112, 112], [136, 112], [112, 136], [136, 136], [124, 150], [-176, -52], [52, 52]];

// One collectible per spot: the lists come from the knowledge base and can be longer than the
// spots this map has room for (dossiers still list everything).
export const pickups = [
  ...certificates.slice(0, CERT_SPOTS.length).map((c, i) => ({
    id: `cert-${i}`, kind: 'cert', color: '#ffd166', icon: '★',
    title: c.name, sub: c.issuer, pos: CERT_SPOTS[i],
  })),
  ...publications.slice(0, PUB_SPOTS.length).map((p, i) => ({
    id: `pub-${i}`, kind: 'pub', color: '#7ad4b8', icon: '▤',
    title: p.title, sub: p.publisher, pos: PUB_SPOTS[i],
  })),
  ...projects.slice(0, PROJ_SPOTS.length).map((p, i) => ({
    id: `proj-${i}`, kind: 'proj', color: '#ff8a5c', icon: '▣',
    title: p.name, sub: p.period, pos: PROJ_SPOTS[i],
  })),
];

export const PICKUP_TOTALS = {
  cert: pickups.filter((p) => p.kind === 'cert').length,
  pub: pickups.filter((p) => p.kind === 'pub').length,
  proj: pickups.filter((p) => p.kind === 'proj').length,
};

/** Player spawn — south side of the plaza, looking north at the statue. */
export const SPAWN = { x: 0, y: 1.2, z: 30, yaw: Math.PI };

/** Where the starter car waits. */
export const CAR_SPAWN = { x: 20, y: 1.0, z: 34, yaw: Math.PI };
