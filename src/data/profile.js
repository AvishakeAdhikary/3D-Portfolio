/**
 * Everything the city says about Avishake, adapted from the knowledge base's approved public
 * export (src/data/knowledge.js, written by scripts/knowledge.mjs; never committed). This file
 * holds only presentation: which role a district shows, colors, how many collectibles fit.
 * Facts are never typed here: change them in personal-knowledge-base and publish.
 * Every knowledge string is HTML-escaped before it reaches a dossier.
 */
import kb from './knowledge.js';

export const CONTACT_VISIBILITY = {
  email: true,
  phone: false,      // the phone is private in the knowledge base and never exported
  linkedin: true,
  github: true,
};

/** Repositories to keep out of the live GitHub feed (see `world/repos.js`). */
export const GITHUB_EXCLUDE = [
  'avishakeadhikary.github.io',   // the original portfolio
  'AvishakeAdhikary',             // profile-readme repo
  '3D-Portfolio',                 // this project
];

function need(value, what) {
  if (value === undefined || value === null || value === '') throw new Error(`knowledge: missing ${what}`);
  return value;
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (d) => {
  if (!d) return '';
  const [y, m] = String(d).split('-');
  return m ? `${MONTHS[Number(m) - 1]} ${y}` : y;
};
/** A role whose end date is still ahead (a notice period) reads as Present until it passes. */
const isCurrent = (end) => !end || new Date(`${String(end).length === 7 ? `${end}-28` : end}T23:59:59+05:30`).getTime() >= Date.now();
const period = (start, end) => `${monthName(start)} – ${isCurrent(end) ? 'Present' : monthName(end)}`;

const orgName = new Map(kb.organizations.map((o) => [o.id, o.name]));
const skillName = new Map(kb.skills.map((s) => [s.id, s.name]));
const P = need(kb.person, 'person');
const email = need((kb.contact.find((c) => c.kind === 'email' && c.preferred) ?? kb.contact.find((c) => c.kind === 'email'))?.value, 'email');
const name = need(P.name?.full, 'name');

export const profile = {
  name,
  initials: name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase(),
  role: need(P.headline, 'headline'),
  location: [P.location?.city, P.location?.country].filter(Boolean).join(', '),
  dob: P.birth_date?.display ?? '',
  email,
  phone: '',
  focus: P.focus ?? [],
  linkedin: { handle: need(P.profiles?.linkedin?.handle, 'LinkedIn handle'), url: P.profiles.linkedin.url },
  github: { handle: need(P.profiles?.github?.handle, 'GitHub handle'), url: P.profiles.github.url },
};

/* ── Employment ─────────────────────────────────────────────────────────── */

/** District id → knowledge record. An id missing from the export fails loudly. */
const ROLE_KEYS = {
  minion: 'experience:minion-ml-engineer',
  bhavan: 'experience:bvb-cs-teacher',
  pts: 'experience:pts-ml-engineer',
  'travarsa-2022': 'experience:travarsa-web-developer-2022',
  'travarsa-2020': 'experience:travarsa-web-designer-2020',
};

export const experience = Object.entries(ROLE_KEYS).map(([id, kbId]) => {
  const e = need(kb.experience.find((x) => x.id === kbId), kbId);
  return {
    id,
    company: orgName.get(e.organization) ?? e.organization,
    role: e.role,
    start: e.start,
    end: e.end ?? null,
    current: isCurrent(e.end),
    period: period(e.start, e.end),
    place: String(e.location ?? '').split(' · ')[0],
    bullets: (e.highlights ?? []).map(esc),
    tags: (e.skills ?? []).map((s) => skillName.get(s) ?? s).slice(0, 9),
  };
});

/* ── Education ──────────────────────────────────────────────────────────── */

export const education = kb.education
  .filter((d) => d.level === 'degree')
  .sort((a, b) => String(b.start).localeCompare(String(a.start)))
  .map((d) => ({
    degree: d.credential?.name ?? '',
    short: d.credential?.short ?? '',
    school: orgName.get(d.institution) ?? '',
    start: d.start,
    end: d.end,
    period: period(d.start, d.end),
    place: d.location ?? '',
    cgpa: d.grades?.cgpa != null ? String(d.grades.cgpa) : '',
    roles: d.roles ?? [],
  }));

/* ── Certificates (the ones the owner highlights) ───────────────────────── */

export const certificates = kb.certifications
  .filter((c) => c.highlight)
  .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
  .map((c) => ({ name: c.name, issuer: c.issuer, url: c.url }));
export const certificateTotal = kb.certifications.length;

/* ── Projects (featured, own work; company projects belong to their role) ── */

export const projects = kb.projects
  .filter((p) => p.featured && !p.context)
  .sort((a, b) => String(b.start ?? '').localeCompare(String(a.start ?? '')))
  .map((p) => ({
    name: p.title,
    period: p.start ? period(p.start, p.end) : '',
    bullets: [p.description, ...(p.highlights ?? [])].filter(Boolean).slice(0, 3).map(esc),
    tags: (p.tech ?? []).slice(0, 5),
    url: p.links?.live ?? p.links?.repo,
  }));

/* ── Publications ───────────────────────────────────────────────────────── */

const DAY = (d) => {
  if (!d) return '';
  const [y, m, day] = String(d).split('-');
  return day ? `${Number(day)} ${MONTHS[Number(m) - 1]} ${y}` : monthName(d);
};
export const publications = kb.publications
  .slice()
  .sort((a, b) => String(b.published ?? '').localeCompare(String(a.published ?? '')))
  .map((p) => ({ title: p.title, publisher: p.publisher ?? p.venue ?? '', date: DAY(p.published), url: p.doi ? `https://doi.org/${p.doi}` : undefined }));

/* ── Skills (one wheel segment per knowledge-base category) ─────────────── */

const PALETTE = ['#f5c518', '#46d4ff', '#5ef2a0', '#ff4f8b', '#b18cff', '#ffa557', '#7ad4b8', '#ff8a5c', '#ffd166', '#8ab4ff', '#ff6b6b', '#c6f36b'];
export const skills = kb.skillCategories
  .slice()
  .sort((a, b) => (a.order ?? 99) - (b.order ?? 99))
  .map((c) => ({
    key: c.title,
    items: kb.skills.filter((s) => s.category === c.id).sort((a, b) => (a.order ?? 999) - (b.order ?? 999)).map((s) => s.name),
  }))
  .filter((c) => c.items.length)
  .map((c, i) => ({ ...c, color: PALETTE[i % PALETTE.length] }));

export const languages = (P.languages ?? []).map((l) => ({ name: l.name, level: l.level ?? '' }));

/* ── Loading-screen trivia: site facts + knowledge facts with numbers ───── */

const SITE_TIPS = [
  'Every building, texture and sound in this city is generated in your browser at runtime. Nothing is downloaded as an art asset.',
  'Physics here is Rapier compiled to WebAssembly. Push a crate — it is a real rigid body.',
];
const measured = experience.flatMap((e) => e.bullets.filter((b) => /\d/.test(b)).map((b) => `${esc(e.company)}: ${b}`));
export const loadingTips = [
  ...SITE_TIPS,
  ...measured,
  `${publications.length} published works, from ${esc([...new Set(publications.map((p) => p.publisher).filter(Boolean))].slice(0, 3).join(', '))} and more.`,
  ...education.filter((d) => d.cgpa).map((d) => `${esc(d.degree)}, ${esc(d.school)}: CGPA ${esc(d.cgpa)}.`),
  languages.length ? `Languages: ${esc(languages.map((l) => l.name).join(', '))}.` : '',
].filter(Boolean);

/* ── Scoring ────────────────────────────────────────────────────────────── */

export const SCORE = {
  district: 500,
  pickup: 250,
  shard: 150,          // live GitHub repositories
  completionBonus: 1500,
};
