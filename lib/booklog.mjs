// The book log: one timeline per book (step, files, time, anything blocked).
//   logs/<slug>/events.jsonl   every event, one JSON line each (the record)
//   logs/<slug>/book-log.md    the timeline as a Markdown table
//   logs/<slug>/book-log.html  the same, as a page that refreshes itself
//   logs/index.html            every book, where each team stands
// .courier-state.json remembers what was last seen, so only changes are logged.
import fs from 'node:fs';
import path from 'node:path';
import { TEAMS, ORDER } from './teams.mjs';
import { localStamp, readJSON } from './util.mjs';

const label = (t) => TEAMS[t]?.label ?? t;

export function createLog(cfg, { dry = false, quiet = false, print = console.log } = {}) {
  const statePath = path.join(cfg.home, '.courier-state.json');
  const saved = dry ? null : readJSON(statePath).data;
  const state = saved ?? { books: {} };
  const touched = new Set();
  const pending = [];

  const bookState = (slug) => (state.books[slug] ??= { first_seen: localStamp(), producers: {}, routes: {}, snapshot: {} });

  function emit(slug, ev) {
    const e = { time: localStamp(), book: slug, ...ev };
    pending.push(e);
    touched.add(slug);
    if (!quiet) {
      const tag = { delivered: 'DELIVERED', blocked: 'BLOCKED', ready: 'READY', action: 'ACTION', status: 'STEP', book: 'BOOK', note: 'NOTE', 'in-place': 'IN PLACE', warning: 'WARN' }[e.kind] ?? e.kind.toUpperCase();
      print(`${e.time.slice(11, 19)}  ${slug.padEnd(28)} ${tag.padEnd(9)} ${e.text}`);
      for (const d of e.details ?? []) print(`${' '.repeat(49)}- ${d}`);
    }
  }

  return {
    producers(slug, producers) {
      const b = state.books[slug];
      if (!b) emit(slug, { kind: 'book', team: 'courier', text: `Book found: ${slug}` });
      const bs = bookState(slug);
      for (const t of ORDER) {
        const p = producers[t];
        if (t === 'promoter' && !cfg.roots.promoter) continue;
        const sig = [p.state, p.status, p.version, p.problems.join(';')].join('|');
        bs.snapshot[t] = { state: p.state, status: p.status, version: p.version, problems: p.problems, warnings: p.warnings };
        if (bs.producers[t] === sig) continue;
        const first = bs.producers[t] === undefined;
        bs.producers[t] = sig;
        if (p.state === 'waiting' && first && /not started|not set up/.test(p.status)) continue;
        if (p.state === 'waiting') emit(slug, { kind: 'status', team: t, text: `${label(t)}: ${p.status}` });
        else if (p.state === 'ready') emit(slug, { kind: 'ready', team: t, text: `${label(t)} handed off ${p.version}`, details: p.warnings });
        else emit(slug, { kind: 'blocked', team: t, text: `${label(t)}'s handoff is blocked (${p.version || p.status}). Nothing from it is carried until fixed.`, details: [...p.problems, ...p.warnings.map((w) => `warning: ${w}`)] });
      }
    },

    route(slug, route, plan) {
      const bs = bookState(slug);
      const sig = [plan.state === 'delivered' ? 'in-place' : plan.state, plan.reason ?? '', plan.fp?.key ?? ''].join('|');
      const prev = bs.routes[route.id];
      if (['settling', 'would-deliver'].includes(plan.state)) {
        if (plan.state === 'would-deliver') emit(slug, { kind: 'note', team: route.from, text: `would carry ${label(route.from)} → ${label(route.to)} inbox/${route.sub}/ (${plan.fp.files.length} files${plan.replacing ? `, replacing ${plan.replacing}` : ''})`, details: plan.warnings });
        return;
      }
      if (prev === sig) return;
      bs.routes[route.id] = sig;
      const what = route.kind === 'notes' ? 'notes' : 'handoff';
      switch (plan.state) {
        case 'delivered':
          emit(slug, {
            kind: 'delivered', team: route.to, route: route.id,
            text: `${label(route.from)} → ${label(route.to)}: ${what}, ${plan.fp.files.length} file${plan.fp.files.length === 1 ? '' : 's'} into inbox/${route.sub}/`,
            files: plan.fp.files.map((f) => f.dest),
            details: [
              ...(plan.archived ? [`the earlier inbox/${route.sub}/ was archived in ${path.relative(cfg.home, plan.archived).replace(/\\/g, '/')}`] : []),
              ...plan.warnings.map((w) => `warning: ${w}`),
              ...(TEAMS[route.to].next ? [`next: open the ${label(route.to)} and run ${TEAMS[route.to].next}${route.kind === 'notes' ? ' (or the step that reads these notes)' : ''}`] : []),
            ],
          });
          break;
        case 'in-place':
          if (prev === undefined) emit(slug, { kind: 'in-place', team: route.to, route: route.id, text: `${label(route.from)} → ${label(route.to)}: inbox/${route.sub}/ already matches (${plan.fp.files.length} files)`, details: plan.warnings });
          break;
        case 'needs-setup':
          emit(slug, { kind: 'action', team: route.to, route: route.id, text: `${label(route.from)} → ${label(route.to)} is ready to carry: ${plan.reason}` });
          break;
        case 'no-consumer':
          emit(slug, { kind: 'note', team: route.to, route: route.id, text: `${label(route.from)} ${what} is ready for the ${label(route.to)}, but ${route.to === 'promoter' ? 'the Promoter is not built yet' : 'that team has no folder in courier.config.json'}` });
          break;
        case 'blocked':
          if (/handoff has problems/.test(plan.reason)) break; // already logged by the producer
          emit(slug, { kind: 'blocked', team: route.to, route: route.id, text: `${label(route.from)} → ${label(route.to)} not carried: ${plan.reason}`, details: plan.problems });
          break;
        case 'copy-failed':
          emit(slug, { kind: 'blocked', team: route.to, route: route.id, text: `${label(route.from)} → ${label(route.to)}: copy failed, will retry (${plan.reason})` });
          bs.routes[route.id] = undefined;
          break;
        default: break; // waiting, idle, off
      }
    },

    note(slug, team, text) { emit(slug, { kind: 'note', team, text }); },

    flush() {
      if (dry) { pending.length = 0; return; }
      state.updated = localStamp();
      fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
      const logs = path.join(cfg.home, 'logs');
      for (const e of pending) {
        const d = path.join(logs, e.book);
        fs.mkdirSync(d, { recursive: true });
        fs.appendFileSync(path.join(d, 'events.jsonl'), JSON.stringify(e) + '\n');
      }
      pending.length = 0;
      for (const slug of Object.keys(state.books)) {
        if (!touched.has(slug) && fs.existsSync(path.join(logs, slug, 'book-log.html'))) continue;
        writeBookPages(cfg, slug, state.books[slug]);
      }
      writeIndex(cfg, state);
      touched.clear();
    },
  };
}

// ---- pages ----------------------------------------------------------------------------------
export function readEvents(cfg, slug) {
  const f = path.join(cfg.home, 'logs', slug, 'events.jsonl');
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mdCell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const nice = (iso) => {
  const d = new Date(iso);
  if (isNaN(d)) return iso;
  return d.toLocaleString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};
const KIND = {
  book: 'Book', status: 'Step', ready: 'Ready', delivered: 'Delivered', 'in-place': 'In place',
  blocked: 'Blocked', action: 'You', note: 'Note', warning: 'Warning',
};

function writeBookPages(cfg, slug, bs) {
  const events = readEvents(cfg, slug);
  const dir = path.join(cfg.home, 'logs', slug);
  fs.mkdirSync(dir, { recursive: true });

  const md = [
    `# Book log: ${slug}`, '',
    `Written by the courier. Times are local. Newest last. Updated ${nice(localStamp())}`, '',
    '## Where each team stands', '',
    '| Team | State | Step | Version |', '|---|---|---|---|',
    ...ORDER.filter((t) => bs.snapshot[t]).map((t) => { const s = bs.snapshot[t]; return `| ${label(t)} | ${s.state} | ${mdCell(s.status)} | ${mdCell(s.version)} |`; }),
    '', '## Timeline', '',
    '| Time | Team | What | Files | Problems and notes |', '|---|---|---|---|---|',
    ...events.map((e) => `| ${nice(e.time)} | ${label(e.team)} | **${KIND[e.kind] ?? e.kind}**: ${mdCell(e.text)} | ${mdCell((e.files ?? []).join(', '))} | ${mdCell((e.details ?? []).join('; '))} |`),
    '',
  ].join('\n');
  fs.writeFileSync(path.join(dir, 'book-log.md'), md);

  const rows = events.slice().reverse().map((e) => `
    <tr class="k-${esc(e.kind)}">
      <td class="t">${esc(nice(e.time))}</td>
      <td>${esc(label(e.team))}</td>
      <td><span class="tag">${esc(KIND[e.kind] ?? e.kind)}</span> ${esc(e.text)}
        ${(e.details ?? []).length ? `<ul>${e.details.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}
        ${(e.files ?? []).length ? `<details><summary>${e.files.length} file${e.files.length === 1 ? '' : 's'}</summary><ul class="files">${e.files.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></details>` : ''}
      </td>
    </tr>`).join('');
  const teams = ORDER.filter((t) => bs.snapshot[t]).map((t) => {
    const s = bs.snapshot[t];
    return `<div class="team s-${esc(s.state)}"><div class="tn">${esc(label(t))}</div><div class="ts">${esc(s.status || s.state)}</div><div class="tv">${esc(s.version)}</div></div>`;
  }).join('');
  fs.writeFileSync(path.join(dir, 'book-log.html'), page(`Book log: ${slug}`, `
    <p class="back"><a href="../index.html">All books</a></p>
    <h1>${esc(slug)}</h1>
    <p class="sub">Newest first. This page refreshes every 30 seconds while the courier runs. Updated ${esc(nice(localStamp()))}.</p>
    <div class="teams">${teams}</div>
    <table><thead><tr><th>Time</th><th>Team</th><th>What happened</th></tr></thead><tbody>${rows || '<tr><td colspan="3">Nothing yet.</td></tr>'}</tbody></table>`));
}

function writeIndex(cfg, state) {
  const logs = path.join(cfg.home, 'logs');
  fs.mkdirSync(logs, { recursive: true });
  const books = Object.keys(state.books).sort();
  const rows = books.map((slug) => {
    const bs = state.books[slug];
    const last = readEvents(cfg, slug).at(-1);
    const cells = ORDER.filter((t) => t !== 'promoter' || cfg.roots.promoter).map((t) => {
      const s = bs.snapshot[t];
      return `<td class="s-${esc(s?.state ?? 'none')}" title="${esc(s?.version ?? '')}">${esc(s ? (s.status || s.state) : '')}</td>`;
    }).join('');
    return `<tr><td><a href="${encodeURIComponent(slug)}/book-log.html">${esc(slug)}</a></td>${cells}<td class="t">${last ? esc(`${nice(last.time)}: ${last.text}`) : ''}</td></tr>`;
  }).join('');
  const heads = ORDER.filter((t) => t !== 'promoter' || cfg.roots.promoter).map((t) => `<th>${esc(label(t))}</th>`).join('');
  fs.writeFileSync(path.join(logs, 'index.html'), page('Ebook courier', `
    <h1>Ebook courier</h1>
    <p class="sub">Every book the courier knows, and where each team stands. Green: handed off and valid. Red: handed off but blocked. Grey: still working. Refreshes every 30 seconds. Updated ${esc(nice(localStamp()))}.</p>
    <div class="wrap"><table><thead><tr><th>Book</th>${heads}<th>Last event</th></tr></thead><tbody>${rows || '<tr><td colspan="8">No books yet. A book appears once the Scout issues its slug.</td></tr>'}</tbody></table></div>`));
}

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="30"><title>${esc(title)}</title><style>
:root{--bg:#fbfaf7;--fg:#1f2328;--mut:#6a6f76;--line:#e3e0d8;--card:#fff;--ok:#e3f2e6;--okb:#2f7d45;--bad:#fbe5e1;--badb:#b03a2e;--wait:#f0efeb;--you:#fff3d6;--youb:#9a6a00;--note:#e8eef8}
@media (prefers-color-scheme:dark){:root{--bg:#17191c;--fg:#e6e6e3;--mut:#9aa0a6;--line:#33373d;--card:#1f2226;--ok:#1d3324;--okb:#7fd096;--bad:#3a2220;--badb:#f2978c;--wait:#24272b;--you:#3a3020;--youb:#f0c35c;--note:#212b38}}
*{box-sizing:border-box}body{margin:0;padding:24px 16px 48px;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;max-width:1100px;margin-inline:auto}
h1{font-size:24px;margin:0 0 4px}.sub{color:var(--mut);margin:0 0 20px}a{color:inherit}.back{margin:0 0 8px;font-size:14px}
.wrap{overflow-x:auto}table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:8px;overflow:hidden}
th,td{text-align:left;vertical-align:top;padding:9px 12px;border-bottom:1px solid var(--line)}th{font-size:13px;color:var(--mut);font-weight:600}
td.t{white-space:nowrap;color:var(--mut);font-size:13px}ul{margin:6px 0 0;padding-left:18px;color:var(--mut);font-size:13px}ul.files{columns:2}
details{margin-top:4px;font-size:13px;color:var(--mut)}.tag{display:inline-block;font-size:12px;font-weight:600;padding:1px 8px;border-radius:99px;background:var(--wait);margin-right:4px}
.k-delivered .tag,.k-ready .tag,.k-in-place .tag{background:var(--ok);color:var(--okb)}.k-blocked .tag{background:var(--bad);color:var(--badb)}.k-action .tag{background:var(--you);color:var(--youb)}.k-note .tag{background:var(--note)}
.teams{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:0 0 20px}.team{padding:10px 12px;border-radius:8px;background:var(--wait)}
.tn{font-weight:600}.ts{font-size:13px}.tv{font-size:12px;color:var(--mut)}
.s-ready{background:var(--ok)}.s-blocked{background:var(--bad)}.s-waiting{background:var(--wait)}td.s-ready{color:var(--okb)}td.s-blocked{color:var(--badb)}td.s-ready,td.s-blocked,td.s-waiting{font-size:13px}
</style></head><body>${body}</body></html>`;
}
