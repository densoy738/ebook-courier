// One courier pass: look at every book, decide each route, carry what is ready, log what changed.
import fs from 'node:fs';
import path from 'node:path';
import { TEAMS, ROUTES, ORDER, projectDir, consumerReady, producerStatus } from './teams.mjs';
import { exists, isDir, listFiles, JUNK, sha256, readText, readRegistry, notesHaveEntries, parseVersion, fileStamp } from './util.mjs';

// ---- books ----------------------------------------------------------------------------------
// A book exists once the Scout has issued its slug (owl-sources projects/<slug>/scout.json).
// extra_books adds slugs that have no Scout folder (test books); skip_books leaves books out.
export function listBooks(cfg) {
  if (cfg.only) return [cfg.only];
  const books = new Set();
  const sp = cfg.roots.scout && path.join(cfg.roots.scout, 'projects');
  if (sp && isDir(sp)) for (const d of fs.readdirSync(sp)) if (exists(path.join(sp, d, 'scout.json'))) books.add(d);
  for (const b of cfg.extra_books ?? []) books.add(b);
  for (const b of cfg.skip_books ?? []) books.delete(b);
  return [...books].sort();
}

// ---- planning -------------------------------------------------------------------------------
const stripBase = (rel, base) => (base && rel.startsWith(base + '/') ? rel.slice(base.length + 1) : rel);

function filePrint(root, entries) {
  // entries: [{ src: rel under root, dest: rel under the destination folder }]
  const files = entries.map((e) => {
    const buf = fs.readFileSync(path.join(root, ...e.src.split('/')));
    return { ...e, sha: sha256(buf), bytes: buf.length };
  }).sort((a, b) => (a.dest < b.dest ? -1 : 1));
  return { files, key: sha256(files.map((f) => `${f.dest}\t${f.sha}`).join('\n')) };
}

export function destDir(cfg, route, slug) {
  const d = projectDir(cfg.roots, route.to, slug);
  return d && path.join(d, 'inbox', route.sub);
}

// What a route should do right now:
//   off | waiting | idle | blocked | needs-setup | no-consumer | in-place | deliver
export function planRoute(cfg, route, slug, producers, registries) {
  const T = TEAMS;
  if (!cfg.roots[route.from]) return { state: 'off' };
  const prod = producers[route.from];
  const src = projectDir(cfg.roots, route.from, slug);
  const warnings = [];

  if (route.kind === 'handoff') {
    if (prod.state === 'waiting') return { state: 'waiting', reason: `${T[route.from].label}: ${prod.status}` };
    if (prod.state === 'blocked') return { state: 'blocked', reason: `${T[route.from].label}'s handoff has problems`, problems: prod.problems };
  } else {
    const rels = route.pick(src).filter((r) => exists(path.join(src, ...r.split('/'))));
    if (!rels.length || !rels.some((r) => notesHaveEntries(readText(path.join(src, ...r.split('/')))))) return { state: 'idle' };
  }

  if (!cfg.roots[route.to]) return { state: 'no-consumer', reason: route.to === 'promoter' ? `${T[route.to].label} is not built yet` : `${T[route.to].label} has no folder in courier.config.json` };
  if (!consumerReady(cfg.roots, route.to, slug)) {
    return { state: 'needs-setup', reason: T[route.to].newBook ? `run ${T[route.to].newBook.replace('<slug>', slug)} in the ${T[route.to].label} so the courier can deliver` : `the ${T[route.to].label} has no folder for this book` };
  }

  // Contract versions: the consumer's own registry (docs/contracts/VERSIONS.md).
  if (route.kind === 'handoff' && prod.contract && T[route.from].contract) {
    const reg = registries[route.to];
    const row = reg?.[T[route.from].contract];
    const known = parseVersion(row);
    if (!known) warnings.push(`the ${T[route.to].label}'s VERSIONS.md has no ${T[route.from].contract} row`);
    else if (known.major !== prod.contract.major) {
      return { state: 'blocked', reason: 'contract major version differs', problems: [`${T[route.from].contract} ${prod.contract.text} sent, but the ${T[route.to].label} reads ${known.text}: update the ${T[route.to].label} first (CONTRACT-CHANGES.md)`] };
    } else if (prod.contract.minor > known.minor) {
      warnings.push(`the ${T[route.to].label}'s VERSIONS.md still lists ${T[route.from].contract} ${known.text}; its intake will warn "newer minor version"`);
    }
  }

  const rels = route.pick(src);
  const missing = rels.filter((r) => !exists(path.join(src, ...r.split('/'))));
  if (missing.length) return { state: 'blocked', reason: 'files missing', problems: missing.map((m) => `${m} is missing`) };
  let fp;
  try { fp = filePrint(src, rels.map((r) => ({ src: r, dest: stripBase(r, route.base) }))); }
  catch (e) { return { state: 'waiting', reason: `could not read the files yet (${e.code ?? e.message})` }; }

  const dest = destDir(cfg, route, slug);
  let have = { key: null, files: [] };
  try { have = filePrint(dest, listFiles(dest, (r) => JUNK(r)).map((r) => ({ src: r, dest: r }))); } catch { /* empty or unreadable */ }
  return { state: fp.key === have.key ? 'in-place' : 'deliver', fp, dest, src, warnings, replacing: have.files.length };
}

// ---- delivery -------------------------------------------------------------------------------
// Copy to a staging folder, check every copy, archive what the inbox held, then swap.
export function deliver(cfg, route, slug, plan) {
  const id = `${slug}__${route.id.replace(/[^a-z0-9-]+/gi, '_')}`;
  const staging = path.join(cfg.home, '.staging', id);
  fs.rmSync(staging, { recursive: true, force: true });
  for (const f of plan.fp.files) {
    const to = path.join(staging, ...f.dest.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(plan.src, ...f.src.split('/')), to);
    if (sha256(fs.readFileSync(to)) !== f.sha) {
      fs.rmSync(staging, { recursive: true, force: true });
      return { ok: false, retry: true, error: `${f.src} changed while it was being copied` };
    }
  }

  let archived = null;
  const dest = plan.dest;
  const old = listFiles(dest, (r) => JUNK(r));
  if (old.length) {
    archived = path.join(cfg.home, 'archive', slug, route.to, route.sub, fileStamp());
    fs.mkdirSync(path.dirname(archived), { recursive: true });
    fs.cpSync(dest, archived, { recursive: true });
  }
  fs.mkdirSync(dest, { recursive: true });
  for (const n of fs.readdirSync(dest)) if (n !== '.gitkeep') fs.rmSync(path.join(dest, n), { recursive: true, force: true });
  fs.cpSync(staging, dest, { recursive: true });
  fs.rmSync(staging, { recursive: true, force: true });

  const now = filePrint(dest, listFiles(dest, (r) => JUNK(r)).map((r) => ({ src: r, dest: r })));
  if (now.key !== plan.fp.key) return { ok: false, retry: true, error: 'the inbox does not match the outbox after copying', archived };
  return { ok: true, archived };
}

// ---- one pass -------------------------------------------------------------------------------
// mode: 'check' (no writes) | 'run' (carry what is ready).
// seen: Map of route key -> fingerprint from the previous pass; a handoff is carried only once
// its files are the same on two passes in a row, so a team still writing is never caught halfway.
export function pass(cfg, { mode = 'run', seen = new Map(), log = null, hooks = null } = {}) {
  const report = [];
  const registries = Object.fromEntries(ORDER.map((t) => [t, cfg.roots[t] ? readRegistry(cfg.roots[t]) : null]));
  for (const slug of listBooks(cfg)) {
    const producers = Object.fromEntries(ORDER.map((t) => [t, producerStatus(cfg.roots, t, slug)]));
    const book = { slug, producers, routes: [] };
    log?.producers(slug, producers);
    for (const route of ROUTES) {
      let plan = planRoute(cfg, route, slug, producers, registries);
      const key = `${slug}|${route.id}`;
      if (plan.state === 'deliver') {
        const stable = seen.get(key) === plan.fp.key;
        seen.set(key, plan.fp.key);
        if (mode === 'check') plan = { ...plan, state: 'would-deliver' };
        else if (!stable) plan = { ...plan, state: 'settling' };
        else {
          let res;
          try { res = deliver(cfg, route, slug, plan); } catch (e) { res = { ok: false, retry: true, error: `${e.code ?? ''} ${e.message}`.trim() }; }
          plan = res.ok ? { ...plan, state: 'delivered', archived: res.archived } : { ...plan, state: 'copy-failed', reason: res.error };
          if (res.ok) seen.delete(key);
        }
      } else seen.delete(key);
      book.routes.push({ route, plan });
      log?.route(slug, route, plan, producers[route.from]);
      if (plan.state === 'delivered' && hooks?.onDelivered) {
        try {
          hooks.onDelivered({
            slug, from: route.from, to: route.to, kind: route.kind, inbox: plan.dest,
            teamFolder: cfg.roots[route.to], files: plan.fp.files.map((f) => f.dest),
            next: TEAMS[route.to].next, autostart: cfg.autostart === true,
          });
        } catch (e) { log?.note(slug, 'courier', `hook failed: ${e.message}`); }
      }
    }
    report.push(book);
  }
  log?.flush();
  return report;
}
