// End-to-end tests on a SIMULATED sandbox of five team folders. Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pass } from '../lib/engine.mjs';
import { createLog, readEvents } from '../lib/booklog.mjs';
import { findPlaceholders, notesHaveEntries } from '../lib/util.mjs';

const SLUG = 'calm-client-calls';
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const REGISTRY = (over = {}) => {
  const v = { 'scout-pack': '1.2', 'architect-plan': '1.2', 'writing-handoff': '1.1', 'design-package': '1.1', 'store-package': '1.0', ...over };
  return ['# Pipeline contracts · registry', '', '| Contract | Producer | Version is in | Consumers | Version | Since |', '|---|---|---|---|---|---|',
    ...Object.entries(v).map(([k, ver]) => `| ${k} | x | x | x | ${ver} | 2026-11-23 |`), ''].join('\n');
};

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'courier-'));
  const teams = { scout: 'owl-sources', architect: 'ebook-architect', 'writing-team': 'ebook-factory', designer: 'ebook-designer', shopkeeper: 'ebook-shopkeeper' };
  const roots = {};
  for (const [t, d] of Object.entries(teams)) {
    roots[t] = path.join(root, d);
    write(roots[t], 'docs/contracts/VERSIONS.md', REGISTRY());
  }
  roots.promoter = null;
  const home = path.join(root, 'ebook-courier');
  fs.mkdirSync(home);
  return { root, roots, home, cfg: { roots, home, extra_books: [], skip_books: [] } };
}
function write(base, rel, content) {
  const f = path.join(base, ...rel.split('/'));
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
  return f;
}
const P = (s, team, rel = '') => path.join(s.roots[team], 'projects', SLUG, ...rel.split('/').filter(Boolean));
const has = (s, team, rel) => fs.existsSync(P(s, team, rel));
const read = (s, team, rel) => fs.readFileSync(P(s, team, rel), 'utf8');

function scoutReady(s, { stage = 'ready-for-architect', extra = '' } = {}) {
  const d = P(s, 'scout');
  write(d, 'scout.json', JSON.stringify({ contract: 'scout-pack/1.2', slug: SLUG, book: SLUG, stage, pack_version: 1 }));
  write(d, 'brief.md', `---\nslug: ${SLUG}\n---\n# Brief\nSIMULATED\n`);
  write(d, 'source-pack.md', `---\nslug: ${SLUG}\n---\n# Pack\nSIMULATED. "a quote with [MUSIC] inside" (maya-okafor S014 1:02)\n${extra}`);
  write(d, 'demand-report.md', '# Demand\n## Price point\n$12\n');
  write(d, 'demand.json', '{"competitors":[]}');
  write(d, 'sources/maya-okafor/source.md', '# Maya\n## Sources\n| id | title |\n|---|---|\n| S014 | x |\n');
  write(d, 'author-input/author-notes.md', '| ID | Label | What | Source | Owner OK to share? |\n|---|---|---|---|---|\n| A1 | x | y | z | yes |\n');
  write(d, 'build/scratch.txt', 'never travels');
  write(d, 'inbox/architect/source-requests.md', 'the Scout\'s own inbox, never travels');
}
function setup(s, ...teams) {
  for (const t of teams) {
    if (t === 'writing-team') write(P(s, t), 'project-state.md', '# Project state\n\n## Current stage\n\nIntake\n');
    else write(P(s, t), 'state.json', JSON.stringify({ slug: SLUG, step: 'new' }));
  }
}
function architectReady(s, { tamper = false } = {}) {
  const plan = `---\ncontract: architect-plan/1.2\nslug: ${SLUG}\nversion: 1\n---\n## Introduction\n- Hook: x [maya-okafor S014 1:02]\n`;
  const o = P(s, 'architect', 'outbox');
  write(o, 'book-plan.md', plan + (tamper ? 'edited after handoff\n' : ''));
  write(o, 'positioning.md', '## Approved\n- Title: Calm Calls\n- Author: Toby Anderson\n- Tone: warm\n');
  write(o, 'plan-summary.json', JSON.stringify({ contract: 'architect-plan/1.2', slug: SLUG, version: 1, plan_sha256: sha(plan) }));
  write(o, 'coverage-matrix.md', '# Coverage\n');
  write(o, 'source-requests.md', '# Source requests\n\n| # | Chapter | Need |\n|---|---|---|\n');
  write(P(s, 'architect'), 'state.json', JSON.stringify({ slug: SLUG, step: 'handed-off', handoff: { plan_sha256: sha(plan) } }));
}
function writingReady(s, { badHash = false, storeLink = false } = {}) {
  const o = P(s, 'writing-team', 'outbox');
  const ms = '---\ntitle: Calm Calls\n---\n# Chapter 1\n::: takeaways\n- one\n:::\n';
  write(o, 'manuscript.md', ms);
  for (const f of ['front-matter.md', 'image-requests.md', 'design-notes.md', 'approved-claims.md', 'fact-check-report.md']) write(o, f, `# ${f}\n`);
  write(o, 'back-matter.md', `# Back matter\n## Closing\nThanks.${storeLink ? ' [STORE-LINK]' : ''}\n`);
  write(o, 'evidence-gaps.md', '# Evidence gaps\n\n| ID | Chapter | Claim |\n|---|---|---|\n');
  write(o, 'plan-issues.md', '# Plan issues\n\n| ID | Chapter | Issue |\n|---|---|---|\n');
  write(o, 'handoff.json', JSON.stringify({
    contract_version: '1.1', slug: SLUG, title: 'Calm Calls', version: '1.0', scope: 'full', manuscript_sha256: 'abc',
    outbox_manuscript_sha256: badHash ? sha('other') : `sha256:${sha(ms)}`, word_count: 9, chapters: [], approval_date: '2026-11-24',
  }));
}
function designerReady(s, { placeholderImage = false, badPdf = false } = {}) {
  const o = P(s, 'designer', 'outbox');
  write(o, 'book.pdf', '%PDF book');
  write(o, 'sample.pdf', '%PDF sample');
  write(o, 'store-assets/cover.png', 'png');
  write(o, 'store-assets/images/IMG-01.png', 'png');
  write(o, 'store-assets/visual-identity.md', '# Visual identity\n');
  write(o, 'notes/text-issues.md', '# Text issues\n\n| ID | Where | Problem |\n|---|---|---|\n| TI-01 | ch 1 | typo |\n');
  write(o, 'design-handoff.json', JSON.stringify({
    contract_version: '1.1', contract: 'design-package', slug: SLUG, version: '1.0',
    book_pdf: { file: 'book.pdf', sha256: badPdf ? sha('x') : sha('%PDF book') }, sample_pdf: { file: 'sample.pdf', sha256: sha('%PDF sample') },
    images: [{ id: 'IMG-01', placeholder: placeholderImage }],
  }));
  write(P(s, 'designer'), 'state.json', JSON.stringify({ slug: SLUG, step: 'done', handoff: { book_sha256: sha('%PDF book') } }));
}
function shopkeeperReady(s) {
  const o = P(s, 'shopkeeper', 'outbox');
  for (const f of ['messaging.md', 'offer.md', 'price.md', 'faq.md', 'platform-notes.md']) write(o, f, `# ${f}\n`);
  write(o, 'listing.md', '# Listing\n');
  write(o, 'sample-final.pdf', '%PDF');
  write(o, 'store-handoff.json', JSON.stringify({ contract_version: '1.0', contract: 'store-package', slug: SLUG, version: '1.0', store_status: 'live', listing_sha256: sha('# Listing\n') }));
}

// Two passes, as the watcher does: a handoff is carried once it is the same on two passes.
function cycle(s, { hooks } = {}) {
  s.seen ??= new Map();
  pass(s.cfg, { mode: 'run', seen: s.seen, log: createLog(s.cfg, { quiet: true }), hooks });
  return pass(s.cfg, { mode: 'run', seen: s.seen, log: createLog(s.cfg, { quiet: true }), hooks });
}
const routeState = (report, id) => report[0]?.routes.find((r) => r.route.id === id)?.plan;
const events = (s) => readEvents(s.cfg, SLUG);

test('no Scout folder means no book', () => {
  const s = sandbox();
  assert.deepEqual(cycle(s), []);
});

test('Scout still working: nothing moves, the step is logged', () => {
  const s = sandbox();
  scoutReady(s, { stage: 'demand' });
  setup(s, 'architect');
  const r = cycle(s);
  assert.equal(routeState(r, 'scout>architect').state, 'waiting');
  assert.ok(!has(s, 'architect', 'inbox/scout'));
  assert.ok(events(s).some((e) => e.kind === 'status' && /Scout: demand/.test(e.text)));
});

test('a team that has not run /new-book yet is asked to, and its folder is not created', () => {
  const s = sandbox();
  scoutReady(s);
  const r = cycle(s);
  assert.equal(routeState(r, 'scout>architect').state, 'needs-setup');
  assert.ok(!fs.existsSync(P(s, 'architect')));
  assert.ok(events(s).some((e) => e.kind === 'action' && /\/new-book calm-client-calls/.test(e.text)));
});

test('Scout handoff reaches all four teams, without inbox/ or build/', () => {
  const s = sandbox();
  scoutReady(s);
  setup(s, 'architect', 'writing-team', 'designer', 'shopkeeper');
  const r = cycle(s);
  for (const id of ['scout>architect', 'scout>writing-team', 'scout>designer', 'scout>shopkeeper']) assert.equal(routeState(r, id).state, 'delivered', id);
  assert.ok(has(s, 'architect', 'inbox/scout/source-pack.md'));
  assert.ok(has(s, 'writing-team', 'inbox/scout/sources/maya-okafor/source.md'));
  assert.ok(has(s, 'writing-team', 'inbox/scout/author-input/author-notes.md'));
  assert.ok(!has(s, 'architect', 'inbox/scout/build'));
  assert.ok(!has(s, 'architect', 'inbox/scout/inbox'));
  assert.deepEqual(fs.readdirSync(P(s, 'designer', 'inbox/scout')).sort(), ['demand-report.md', 'demand.json']);
  assert.deepEqual(fs.readdirSync(P(s, 'shopkeeper', 'inbox/scout')).sort(), ['demand-report.md', 'demand.json', 'scout.json']);
  // A second cycle changes nothing and logs nothing new.
  const n = events(s).length;
  const r2 = cycle(s);
  assert.equal(routeState(r2, 'scout>architect').state, 'in-place');
  assert.equal(events(s).length, n);
});

test('a placeholder blocks the handoff and leaves the inbox alone; the fix is carried and the old inbox archived', () => {
  const s = sandbox();
  scoutReady(s);
  setup(s, 'architect');
  cycle(s);
  const before = read(s, 'architect', 'inbox/scout/source-pack.md');
  scoutReady(s, { extra: 'Chapter 2 [TK: add example]\n' });
  const r = cycle(s);
  assert.equal(routeState(r, 'scout>architect').state, 'blocked');
  assert.equal(read(s, 'architect', 'inbox/scout/source-pack.md'), before);
  const blocked = events(s).find((e) => e.kind === 'blocked');
  assert.ok(blocked.details.some((d) => /\[TK: add example\] in source-pack.md:6/.test(d)), blocked.details.join('\n'));
  scoutReady(s, { extra: 'Chapter 2 has a real example now.\n' });
  const r2 = cycle(s);
  assert.equal(routeState(r2, 'scout>architect').state, 'delivered');
  assert.match(read(s, 'architect', 'inbox/scout/source-pack.md'), /real example/);
  assert.ok(routeState(r2, 'scout>architect').archived && fs.existsSync(path.join(routeState(r2, 'scout>architect').archived, 'source-pack.md')));
});

test('files that change between passes are not carried until they settle', () => {
  const s = sandbox();
  scoutReady(s);
  setup(s, 'architect');
  const seen = new Map();
  const r1 = pass(s.cfg, { mode: 'run', seen });
  assert.equal(routeState(r1, 'scout>architect').state, 'settling');
  scoutReady(s, { extra: 'still writing\n' });
  const r2 = pass(s.cfg, { mode: 'run', seen });
  assert.equal(routeState(r2, 'scout>architect').state, 'settling');
  const r3 = pass(s.cfg, { mode: 'run', seen });
  assert.equal(routeState(r3, 'scout>architect').state, 'delivered');
});

test('slug mismatch blocks', () => {
  const s = sandbox();
  scoutReady(s);
  write(P(s, 'scout'), 'scout.json', JSON.stringify({ contract: 'scout-pack/1.2', slug: 'another-book', stage: 'ready-for-architect' }));
  setup(s, 'architect');
  const r = cycle(s);
  assert.equal(r[0].producers.scout.state, 'blocked');
  assert.ok(r[0].producers.scout.problems.some((p) => /another-book/.test(p)));
});

test('Architect: carried when the plan matches its fingerprint, blocked when it changed after handoff', () => {
  const s = sandbox();
  scoutReady(s);
  setup(s, 'writing-team', 'designer', 'shopkeeper');
  architectReady(s);
  let r = cycle(s);
  assert.equal(routeState(r, 'architect>writing-team').state, 'delivered');
  assert.ok(has(s, 'writing-team', 'inbox/architect/book-plan.md'));
  assert.ok(has(s, 'writing-team', 'inbox/architect/source-requests.md'));
  assert.deepEqual(fs.readdirSync(P(s, 'designer', 'inbox/architect')).sort(), ['plan-summary.json', 'positioning.md']);
  assert.deepEqual(fs.readdirSync(P(s, 'shopkeeper', 'inbox/architect')).sort(), ['book-plan.md', 'plan-summary.json', 'positioning.md']);
  // Source requests with no rows are not carried to the Scout.
  assert.ok(!has(s, 'scout', 'inbox/architect/source-requests.md') || /never travels/.test(read(s, 'scout', 'inbox/architect/source-requests.md')));
  architectReady(s, { tamper: true });
  r = cycle(s);
  assert.equal(r[0].producers.architect.state, 'blocked');
});

test('Writing Team: manuscript fingerprint and [STORE-LINK] block; a valid package reaches Designer and Shopkeeper', () => {
  const s = sandbox();
  scoutReady(s);
  setup(s, 'designer', 'shopkeeper', 'architect');
  writingReady(s, { badHash: true });
  let r = cycle(s);
  assert.equal(r[0].producers['writing-team'].state, 'blocked');
  writingReady(s, { storeLink: true });
  r = cycle(s);
  assert.ok(r[0].producers['writing-team'].problems.some((p) => /STORE-LINK/.test(p)));
  writingReady(s);
  r = cycle(s);
  assert.equal(routeState(r, 'writing-team>designer').state, 'delivered');
  assert.equal(fs.readdirSync(P(s, 'designer', 'inbox/writing-team')).length, 8);
  assert.deepEqual(fs.readdirSync(P(s, 'shopkeeper', 'inbox/writing-team')).sort(), ['approved-claims.md', 'front-matter.md', 'handoff.json']);
  // Empty notes tables are not carried upstream.
  assert.equal(routeState(r, 'notes:writing-team>scout').state, 'idle');
  assert.equal(routeState(r, 'notes:writing-team>architect').state, 'idle');
});

test('Designer: PDF fingerprint and placeholder images block; valid package carries store-assets; text issues go upstream', () => {
  const s = sandbox();
  scoutReady(s);
  setup(s, 'shopkeeper', 'writing-team');
  designerReady(s, { badPdf: true });
  let r = cycle(s);
  assert.equal(r[0].producers.designer.state, 'blocked');
  designerReady(s, { placeholderImage: true });
  r = cycle(s);
  assert.ok(r[0].producers.designer.problems.some((p) => /placeholder/.test(p)));
  designerReady(s);
  r = cycle(s);
  assert.equal(routeState(r, 'designer>shopkeeper').state, 'delivered');
  assert.ok(has(s, 'shopkeeper', 'inbox/designer/store-assets/images/IMG-01.png'));
  assert.ok(!has(s, 'shopkeeper', 'inbox/designer/notes'));
  // Notes travel on their own, even while the main package was blocked.
  assert.equal(routeState(r, 'notes:designer>writing-team').state, 'in-place');
  assert.ok(has(s, 'writing-team', 'inbox/designer/text-issues.md'));
});

test('contract versions: an unknown major blocks the route, a newer minor only warns', () => {
  const s = sandbox();
  scoutReady(s);
  setup(s, 'shopkeeper');
  designerReady(s);
  write(s.roots.shopkeeper, 'docs/contracts/VERSIONS.md', REGISTRY({ 'design-package': '2.0' }));
  let r = cycle(s);
  assert.equal(routeState(r, 'designer>shopkeeper').state, 'blocked');
  write(s.roots.shopkeeper, 'docs/contracts/VERSIONS.md', REGISTRY({ 'design-package': '1.0' }));
  r = cycle(s);
  const p = routeState(r, 'designer>shopkeeper');
  assert.equal(p.state, 'delivered');
  assert.ok(p.warnings.some((w) => /newer minor/.test(w)));
});

test('Shopkeeper handoff waits for the Promoter, which is not built', () => {
  const s = sandbox();
  scoutReady(s);
  shopkeeperReady(s);
  const r = cycle(s);
  assert.equal(r[0].producers.shopkeeper.state, 'ready');
  assert.equal(routeState(r, 'shopkeeper>promoter').state, 'no-consumer');
  assert.ok(events(s).some((e) => /not built yet/.test(e.text)));
});

test('hook point is called on every delivery, with autostart off by default', () => {
  const s = sandbox();
  scoutReady(s);
  setup(s, 'architect');
  const calls = [];
  cycle(s, { hooks: { onDelivered: (e) => calls.push(e) } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].to, 'architect');
  assert.equal(calls[0].autostart, false);
  assert.equal(calls[0].next, '/intake');
});

test('book log pages are written; check mode writes nothing', () => {
  const s = sandbox();
  scoutReady(s);
  setup(s, 'architect');
  const r = pass(s.cfg, { mode: 'check', log: createLog(s.cfg, { dry: true, quiet: true }) });
  assert.equal(routeState(r, 'scout>architect').state, 'would-deliver');
  assert.ok(!fs.existsSync(path.join(s.home, 'logs')));
  assert.ok(!has(s, 'architect', 'inbox/scout'));
  cycle(s);
  for (const f of [`logs/${SLUG}/events.jsonl`, `logs/${SLUG}/book-log.md`, `logs/${SLUG}/book-log.html`, 'logs/index.html', '.courier-state.json'])
    assert.ok(fs.existsSync(path.join(s.home, f)), f);
  assert.match(fs.readFileSync(path.join(s.home, 'logs', SLUG, 'book-log.md'), 'utf8'), /Delivered/);
});

test('placeholder rules match the teams', () => {
  const t = 'A [TK] and [CTA: buy] and [STORE-LINK]. Fine: [[IMG-03]] [^1] [link](u) [ ] [maya-okafor S014 1:02] [AUTHOR-EXPERIENCE: A1] `[TK]` "quoted [MUSIC] text" [T]he';
  assert.deepEqual(findPlaceholders(t).map((p) => p.name), ['TK', 'CTA', 'STORE-LINK']);
  assert.equal(notesHaveEntries('# X\n\n| ID | A |\n|---|---|\n'), false);
  assert.equal(notesHaveEntries('# X\n\n| ID | A |\n|---|---|\n| 1 | b |\n'), true);
  assert.equal(notesHaveEntries('# X\n\n## 2026-11-21 · Square\n- File: x\n'), true);
});

test('team hook installer adds one Stop hook, keeps other settings, and removes cleanly', async () => {
  const { updateSettings } = await import('../install-team-hooks.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-'));
  const f = path.join(dir, '.claude', 'settings.local.json');
  write(dir, '.claude/settings.local.json', JSON.stringify({ permissions: { allow: ['Bash(ls)'] }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } }));
  const cmd = 'node "C:/Users/x/Documents/ebook-courier/courier.mjs" hook';
  updateSettings(f, { command: cmd });
  updateSettings(f, { command: cmd });
  let s = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.deepEqual(s.permissions, { allow: ['Bash(ls)'] });
  const all = s.hooks.Stop.flatMap((g) => g.hooks.map((h) => h.command));
  assert.deepEqual(all, ['echo mine', cmd]);
  updateSettings(f, { remove: true });
  s = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.deepEqual(s.hooks.Stop.flatMap((g) => g.hooks.map((h) => h.command)), ['echo mine']);
});

test('hook mode prints only a JSON systemMessage and carries the handoff', async () => {
  const { spawnSync } = await import('node:child_process');
  const s = sandbox();
  scoutReady(s);
  setup(s, 'architect');
  const cfgFile = path.join(s.root, 'cfg.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ teams: { scout: s.roots.scout, architect: s.roots.architect }, home: s.home }));
  const courier = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'courier.mjs');
  const r = spawnSync(process.execPath, [courier, 'hook', '--config', cfgFile], { input: '{}', encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.match(out.systemMessage, /DELIVERED Scout → Architect/);
  assert.ok(has(s, 'architect', 'inbox/scout/source-pack.md'));
  const again = spawnSync(process.execPath, [courier, 'hook', '--config', cfgFile], { input: '{}', encoding: 'utf8' });
  assert.equal(again.stdout, '');
});
