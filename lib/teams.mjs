// The five teams (plus the Promoter, not built yet), what each one hands over, and how the
// courier decides that a handoff is finished and valid. Sources of truth, in each team's repo:
// docs/contracts/output.md (what it hands over), docs/contracts/input.md (what it reads) and
// docs/contracts/VERSIONS.md (the registry). Scout: docs/SCOUT.md.
import path from 'node:path';
import {
  exists, readText, readJSON, frontMatter, parseVersion, hashMatches, findPlaceholders, listFiles, JUNK, lf, sha256File, cleanHash,
} from './util.mjs';

export const TEAMS = {
  scout:          { label: 'Scout',        contract: 'scout-pack',      newBook: null },
  architect:      { label: 'Architect',    contract: 'architect-plan',  newBook: '/new-book <slug>', next: '/intake' },
  'writing-team': { label: 'Writing Team', contract: 'writing-handoff', newBook: '/new-book <slug>', next: '/intake' },
  designer:       { label: 'Designer',     contract: 'design-package',  newBook: '/new-book <slug>', next: '/intake' },
  shopkeeper:     { label: 'Shopkeeper',   contract: 'store-package',   newBook: '/new-book <slug>', next: '/intake' },
  promoter:       { label: 'Promoter',     contract: null,              newBook: '/new-book <slug>', next: '/intake' },
};
export const ORDER = ['scout', 'architect', 'writing-team', 'designer', 'shopkeeper', 'promoter'];

export const projectDir = (roots, team, slug) => (roots[team] ? path.join(roots[team], 'projects', slug) : null);

// Has the team set this book up yet (its own /new-book)? The courier never creates a team's
// project: the Writing Team's /new-book refuses an existing folder, so we wait for it instead.
export function consumerReady(roots, team, slug) {
  const dir = projectDir(roots, team, slug);
  if (!dir) return false;
  if (team === 'scout') return exists(path.join(dir, 'scout.json'));
  if (team === 'writing-team') return exists(path.join(dir, 'project-state.md'));
  if (team === 'promoter') return exists(dir);
  return exists(path.join(dir, 'state.json'));
}

// ---------------------------------------------------------------------------------------------
// Readiness of each producer's main handoff. Returns
//   { state: 'ready' | 'waiting' | 'blocked', status, version, contract, problems[], warnings[] }
// 'waiting' = not handed off yet (normal). 'blocked' = handed off, but something is wrong.

// First clause of a free-text stage line, e.g. "Stage 3 — drafting chapter 1 (...)" -> "Stage 3, drafting chapter 1".
const shortStage = (t) => {
  let x = t.replace(/`/g, '').replace(/\s*\([^)]*\)?/g, '').replace(/\s+/g, ' ').trim();
  x = x.split(/(?<=\w)[.;:](?:\s|$)/)[0].replace(/\s+[—–-]\s+/g, ', ');
  return x.length > 70 ? `${x.slice(0, 69).trimEnd()}…` : x;
};

const result = () => ({ state: 'ready', status: '', version: '', contract: null, problems: [], warnings: [] });
const finish = (r) => { if (r.problems.length) r.state = 'blocked'; return r; };

function checkSlug(r, label, value, slug, { required = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) r.problems.push(`${label} has no slug`);
    else r.warnings.push(`${label} has no slug (older contract); the folder name "${slug}" is used`);
  } else if (value !== slug) r.problems.push(`${label} slug "${value}" differs from the book's slug "${slug}"`);
}

function checkMajor(r, label, v, expectedName) {
  const pv = parseVersion(v);
  if (!pv) { r.warnings.push(`${label}: no contract version (older package)`); return null; }
  if (expectedName && pv.name && pv.name !== expectedName) r.problems.push(`${label}: contract "${pv.name}", expected "${expectedName}"`);
  if (pv.major !== 1) r.problems.push(`${label}: contract version ${pv.text} is a new major version the courier does not know yet`);
  return pv;
}

function scanPlaceholders(r, dir, rels, { storeLinkOnly = false } = {}) {
  for (const rel of rels) {
    const t = readText(path.join(dir, ...rel.split('/')));
    if (t === null) continue;
    for (const p of findPlaceholders(t, { markdown: /\.md$/i.test(rel) })) {
      if (storeLinkOnly && p.name !== 'STORE-LINK') continue;
      r.problems.push(`placeholder ${p.text} in ${rel}:${p.line}${p.name === 'STORE-LINK' ? ' ([STORE-LINK] belongs only on the sample\'s last page)' : ''}`);
    }
  }
}

function requireFiles(r, dir, rels) {
  for (const rel of rels) if (!exists(path.join(dir, ...rel.split('/')))) r.problems.push(`${rel} is missing`);
}

const PRODUCERS = {
  scout(dir, slug) {
    const r = result();
    const sj = readJSON(path.join(dir, 'scout.json'));
    if (sj.missing) return { ...r, state: 'waiting', status: 'not started' };
    if (sj.error) return { ...r, state: 'waiting', status: `scout.json is being written (${sj.error})` };
    const s = sj.data;
    r.status = s.stage ?? '(no stage)';
    if (s.stage !== 'ready-for-architect') return { ...r, state: 'waiting' };
    r.contract = checkMajor(r, 'scout.json', s.contract, 'scout-pack');
    r.version = `${s.contract ?? 'scout-pack (no version)'}${s.pack_version !== undefined ? ` · pack v${s.pack_version}` : ''}`;
    checkSlug(r, 'scout.json', s.slug ?? s.book, slug, { required: (r.contract?.minor ?? 0) >= 2 });
    if (s.slug && s.book && s.slug !== s.book) r.problems.push(`scout.json slug "${s.slug}" and book "${s.book}" differ`);
    requireFiles(r, dir, ['brief.md', 'source-pack.md', 'demand-report.md']);
    for (const f of ['brief.md', 'source-pack.md']) {
      const fm = frontMatter(readText(path.join(dir, f)));
      if (fm?.slug) checkSlug(r, f, fm.slug, slug);
    }
    const top = listFiles(dir, (rel, d) => (d ? !/^author-input$/.test(rel) : !/\.(md|json)$/i.test(rel)));
    scanPlaceholders(r, dir, top);
    return finish(r);
  },

  architect(dir, slug) {
    const r = result();
    const st = readJSON(path.join(dir, 'state.json'));
    if (st.missing) return { ...r, state: 'waiting', status: exists(dir) ? 'no state.json' : 'not started' };
    if (st.error) return { ...r, state: 'waiting', status: 'state.json is being written' };
    r.status = st.data.step ?? '(no step)';
    if (st.data.step !== 'handed-off') return { ...r, state: 'waiting' };
    const out = path.join(dir, 'outbox');
    requireFiles(r, out, ['book-plan.md', 'positioning.md', 'plan-summary.json', 'coverage-matrix.md']);
    const ps = readJSON(path.join(out, 'plan-summary.json'));
    const fm = frontMatter(readText(path.join(out, 'book-plan.md')));
    if (ps.error) r.problems.push(`plan-summary.json is not valid JSON (${ps.error})`);
    const sum = ps.data ?? {};
    r.contract = checkMajor(r, 'plan-summary.json', sum.contract ?? fm?.contract, 'architect-plan');
    r.version = `${sum.contract ?? fm?.contract ?? 'architect-plan'} · plan v${sum.version ?? fm?.version ?? '?'}`;
    if (ps.data) checkSlug(r, 'plan-summary.json', sum.slug, slug, { required: (r.contract?.minor ?? 0) >= 2 });
    if (fm?.slug) checkSlug(r, 'book-plan.md', fm.slug, slug);
    const plan = path.join(out, 'book-plan.md');
    if (exists(plan)) {
      if (sum.plan_sha256 && !hashMatches(plan, sum.plan_sha256)) r.problems.push('book-plan.md differs from plan-summary.json plan_sha256 (changed after handoff?)');
      const handed = st.data.handoff?.plan_sha256;
      if (handed && !hashMatches(plan, handed)) r.problems.push('book-plan.md differs from the plan the Architect handed off (state.json handoff.plan_sha256)');
    }
    const pos = readText(path.join(out, 'positioning.md'));
    if (pos !== null && (r.contract?.minor ?? 0) >= 2 && !(/^\s*-\s*Author\s*:/mi.test(pos) && /^\s*-\s*Tone\s*:/mi.test(pos)))
      r.warnings.push('positioning.md has no Author: or Tone: line (architect-plan 1.2)');
    scanPlaceholders(r, out, ['book-plan.md', 'positioning.md', 'author-notes.md']);
    return finish(r);
  },

  'writing-team'(dir, slug) {
    const r = result();
    const state = readText(path.join(dir, 'project-state.md'));
    const stage = state ? shortStage(/^##\s+Current stage\s*\n+([^\n]+)/m.exec(lf(state))?.[1] ?? '') : '';
    const out = path.join(dir, 'outbox');
    const hj = readJSON(path.join(out, 'handoff.json'));
    if (hj.missing) return { ...r, state: 'waiting', status: stage || (exists(dir) ? 'writing' : 'not started') };
    if (hj.error) return { ...r, state: 'waiting', status: 'handoff.json is being written' };
    const h = hj.data;
    r.status = 'handed off';
    r.contract = checkMajor(r, 'handoff.json', h.contract_version, null);
    r.version = `writing-handoff/${h.contract_version ?? '?'} · v${h.version ?? '?'}${h.scope === 'partial' ? ' (partial)' : ''}`;
    checkSlug(r, 'handoff.json', h.slug, slug, { required: (r.contract?.minor ?? 0) >= 1 });
    const files = ['manuscript.md', 'front-matter.md', 'back-matter.md', 'image-requests.md', 'design-notes.md', 'approved-claims.md', 'fact-check-report.md', 'handoff.json'];
    requireFiles(r, out, files);
    for (const k of ['title', 'version', 'scope', 'manuscript_sha256', 'word_count', 'chapters', 'approval_date'])
      if (h[k] === undefined) r.problems.push(`handoff.json has no "${k}"`);
    const ms = path.join(out, 'manuscript.md');
    if (h.outbox_manuscript_sha256) {
      if (exists(ms) && !hashMatches(ms, h.outbox_manuscript_sha256)) r.problems.push('manuscript.md differs from handoff.json outbox_manuscript_sha256');
    } else if ((r.contract?.minor ?? 0) >= 1) r.problems.push('handoff.json has no "outbox_manuscript_sha256" (writing-handoff 1.1)');
    if (h.scope === 'partial') r.warnings.push('partial handoff: the Designer will ask you before laying out some chapters only');
    // [STORE-LINK] is never in the Writing Team's package; any other placeholder only in the handoff files.
    scanPlaceholders(r, out, listFiles(out, (rel, d) => !d && !/\.(md|json)$/i.test(rel)).filter((f) => !files.includes(f)), { storeLinkOnly: true });
    scanPlaceholders(r, out, files);
    return finish(r);
  },

  designer(dir, slug) {
    const r = result();
    const st = readJSON(path.join(dir, 'state.json'));
    const out = path.join(dir, 'outbox');
    const dj = readJSON(path.join(out, 'design-handoff.json'));
    const step = st.data?.step;
    if (dj.missing) return { ...r, state: 'waiting', status: step ?? (exists(dir) ? 'designing' : 'not started') };
    if (dj.error) return { ...r, state: 'waiting', status: 'design-handoff.json is being written' };
    const d = dj.data;
    r.status = step ?? 'handed off';
    if (d.contract !== 'design-package') r.problems.push(`design-handoff.json contract is "${d.contract}", not "design-package"`);
    r.contract = checkMajor(r, 'design-handoff.json', d.contract_version, null);
    r.version = `design-package/${d.contract_version ?? '?'} · design v${d.version ?? '?'}`;
    checkSlug(r, 'design-handoff.json', d.slug, slug, { required: (r.contract?.minor ?? 0) >= 1 });
    requireFiles(r, out, ['book.pdf', 'sample.pdf', 'store-assets/cover.png']);
    const book = path.join(out, d.book_pdf?.file ?? 'book.pdf');
    const sample = path.join(out, d.sample_pdf?.file ?? 'sample.pdf');
    if (exists(book) && !hashMatches(book, d.book_pdf?.sha256)) r.problems.push('book.pdf differs from design-handoff.json book_pdf.sha256');
    if (exists(sample) && !hashMatches(sample, d.sample_pdf?.sha256)) r.problems.push('sample.pdf differs from design-handoff.json sample_pdf.sha256');
    const handed = st.data?.handoff?.book_sha256;
    if (handed && exists(book) && cleanHash(handed) !== sha256File(book)) r.problems.push('book.pdf differs from the one the Designer handed off (state.json handoff.book_sha256): a new handoff may be in progress');
    for (const img of d.images ?? []) if (img.placeholder === true) r.problems.push(`image ${img.id ?? img.file} is a grey placeholder (test package)`);
    scanPlaceholders(r, out, listFiles(path.join(out, 'store-assets'), (rel, dd) => !dd && !/\.md$/i.test(rel)).map((f) => `store-assets/${f}`));
    return finish(r);
  },

  shopkeeper(dir, slug) {
    const r = result();
    const st = readJSON(path.join(dir, 'state.json'));
    const out = path.join(dir, 'outbox');
    const sj = readJSON(path.join(out, 'store-handoff.json'));
    if (sj.missing) return { ...r, state: 'waiting', status: st.data?.step ?? (exists(dir) ? 'working' : 'not started') };
    if (sj.error) return { ...r, state: 'waiting', status: 'store-handoff.json is being written' };
    const s = sj.data;
    r.status = `${st.data?.step ?? 'handed off'}, store ${s.store_status ?? '?'}`;
    if (s.contract !== 'store-package') r.problems.push(`store-handoff.json contract is "${s.contract}", not "store-package"`);
    r.contract = checkMajor(r, 'store-handoff.json', s.contract_version, null);
    r.version = `store-package/${s.contract_version ?? '?'} · store v${s.version ?? '?'}`;
    checkSlug(r, 'store-handoff.json', s.slug, slug, { required: true });
    requireFiles(r, out, ['listing.md', 'messaging.md', 'offer.md', 'price.md', 'faq.md', 'sample-final.pdf', 'platform-notes.md']);
    const listing = path.join(out, 'listing.md');
    if (exists(listing) && !hashMatches(listing, s.listing_sha256)) r.problems.push('listing.md differs from store-handoff.json listing_sha256');
    if (s.store_status === 'draft') r.warnings.push('store is still a draft: the Promoter must not post links yet');
    scanPlaceholders(r, out, ['listing.md', 'messaging.md', 'offer.md', 'price.md', 'faq.md', 'platform-notes.md']);
    return finish(r);
  },

  promoter() { return { ...result(), state: 'waiting', status: 'not built yet' }; },
};

export function producerStatus(roots, team, slug) {
  const dir = projectDir(roots, team, slug);
  if (!dir) return { ...result(), state: 'waiting', status: 'not set up in courier.config.json' };
  try { return PRODUCERS[team](dir, slug); } catch (e) { return { ...result(), state: 'waiting', status: `could not read (${e.code ?? e.message})` }; }
}

// ---------------------------------------------------------------------------------------------
// Routes. Each route owns one destination folder: <to>/projects/<slug>/inbox/<sub>/, and replaces
// its whole content on delivery (the old content is archived in the courier, never lost).
//   kind 'handoff': waits for the producer's main handoff to be ready (above).
//   kind 'notes':   upstream notes; carried whenever the file has entries.
// pick(dir) lists the files to carry, relative to the producer's project folder.

const fixed = (base, names, optional = []) => (dir) =>
  [...names, ...optional.filter((n) => exists(path.join(dir, base, n)))].map((n) => (base ? `${base}/${n}` : n));
const scoutFolder = (dir) => listFiles(dir, (rel) => /^(inbox|build)$/.test(rel) || /(^|\/)\./.test(rel) || JUNK(rel));
const tree = (base) => (dir) => listFiles(path.join(dir, base), (rel) => JUNK(rel)).map((f) => `${base}/${f}`);

export const ROUTES = [
  // Scout: its whole projects/<slug>/ folder (never inbox/ or build/) to the Architect and Writing Team.
  { id: 'scout>architect', from: 'scout', to: 'architect', sub: 'scout', kind: 'handoff', base: '', pick: scoutFolder },
  { id: 'scout>writing-team', from: 'scout', to: 'writing-team', sub: 'scout', kind: 'handoff', base: '', pick: scoutFolder },
  { id: 'scout>designer', from: 'scout', to: 'designer', sub: 'scout', kind: 'handoff', base: '', pick: fixed('', ['demand-report.md'], ['demand.json']) },
  { id: 'scout>shopkeeper', from: 'scout', to: 'shopkeeper', sub: 'scout', kind: 'handoff', base: '', pick: fixed('', ['demand-report.md', 'scout.json'], ['demand.json']) },

  { id: 'architect>writing-team', from: 'architect', to: 'writing-team', sub: 'architect', kind: 'handoff', base: 'outbox',
    pick: fixed('outbox', ['book-plan.md', 'coverage-matrix.md', 'positioning.md', 'plan-summary.json'], ['author-notes.md', 'source-requests.md']) },
  { id: 'architect>designer', from: 'architect', to: 'designer', sub: 'architect', kind: 'handoff', base: 'outbox', pick: fixed('outbox', ['positioning.md', 'plan-summary.json']) },
  { id: 'architect>shopkeeper', from: 'architect', to: 'shopkeeper', sub: 'architect', kind: 'handoff', base: 'outbox', pick: fixed('outbox', ['positioning.md', 'plan-summary.json', 'book-plan.md']) },

  { id: 'writing-team>designer', from: 'writing-team', to: 'designer', sub: 'writing-team', kind: 'handoff', base: 'outbox',
    pick: fixed('outbox', ['manuscript.md', 'front-matter.md', 'back-matter.md', 'image-requests.md', 'design-notes.md', 'handoff.json', 'approved-claims.md', 'fact-check-report.md']) },
  { id: 'writing-team>shopkeeper', from: 'writing-team', to: 'shopkeeper', sub: 'writing-team', kind: 'handoff', base: 'outbox', pick: fixed('outbox', ['approved-claims.md', 'front-matter.md', 'handoff.json']) },

  { id: 'designer>shopkeeper', from: 'designer', to: 'shopkeeper', sub: 'designer', kind: 'handoff', base: 'outbox',
    pick: (dir) => [...fixed('outbox', ['book.pdf', 'sample.pdf', 'design-handoff.json'])(dir), ...tree('outbox/store-assets')(dir)] },

  { id: 'shopkeeper>promoter', from: 'shopkeeper', to: 'promoter', sub: 'shopkeeper', kind: 'handoff', base: 'outbox', pick: tree('outbox') },

  // Upstream notes (carried any time the file has entries).
  { id: 'notes:architect>scout', from: 'architect', to: 'scout', sub: 'architect', kind: 'notes', base: 'outbox', pick: fixed('outbox', ['source-requests.md']) },
  { id: 'notes:writing-team>scout', from: 'writing-team', to: 'scout', sub: 'writing-team', kind: 'notes', base: 'outbox', pick: fixed('outbox', ['evidence-gaps.md']) },
  { id: 'notes:writing-team>architect', from: 'writing-team', to: 'architect', sub: 'writing-team', kind: 'notes', base: 'outbox', pick: fixed('outbox', ['plan-issues.md']) },
  { id: 'notes:designer>writing-team', from: 'designer', to: 'writing-team', sub: 'designer', kind: 'notes', base: 'outbox/notes', pick: fixed('outbox/notes', ['text-issues.md']) },
  { id: 'notes:shopkeeper>architect', from: 'shopkeeper', to: 'architect', sub: 'shopkeeper', kind: 'notes', base: 'notes', pick: fixed('notes', ['for-architect.md']) },
  { id: 'notes:shopkeeper>designer', from: 'shopkeeper', to: 'designer', sub: 'shopkeeper', kind: 'notes', base: 'notes', pick: fixed('notes', ['for-designer.md']) },
  { id: 'notes:shopkeeper>writing-team', from: 'shopkeeper', to: 'writing-team', sub: 'shopkeeper', kind: 'notes', base: 'notes', pick: fixed('notes', ['for-writing-team.md']) },
];
