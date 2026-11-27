#!/usr/bin/env node
// Ebook courier: carries finished handoffs from each team's outbox to the next team's inbox,
// checks them first, and keeps a log per book. It never starts a team (see hooks.mjs).
//
//   node courier.mjs check   look only: what is ready, blocked or would be carried (writes nothing)
//   node courier.mjs run     one pass: carry what is ready, then stop
//   node courier.mjs watch   keep running, one pass every poll_seconds (close the window to stop)
//   node courier.mjs open    open the book log page
//   node courier.mjs stop    stop a running watch
//   node courier.mjs hook    for Claude Code Stop hooks in the team repos (see install-team-hooks.mjs)
//
// Options: --config <file> (default courier.config.json next to this file), --book <slug>.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { pass } from './lib/engine.mjs';
import { createLog } from './lib/booklog.mjs';
import { TEAMS, ORDER, ROUTES } from './lib/teams.mjs';
import { localStamp } from './lib/util.mjs';

const HOME = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const cmd = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--'))) ?? 'check';

export function loadConfig(file = path.join(HOME, 'courier.config.json'), home = HOME) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
  const base = path.dirname(path.resolve(file));
  const roots = {};
  for (const t of ORDER) {
    const p = raw.teams?.[t];
    roots[t] = p ? path.resolve(base, String(p).replace(/[\\/]/g, path.sep)) : null;
  }
  return { ...raw, roots, home: raw.home ? path.resolve(base, raw.home) : home };
}

function openLog(cfg) {
  const f = path.join(cfg.home, 'logs', 'index.html');
  if (!fs.existsSync(f)) { console.log('No log yet. Run the courier once first.'); return; }
  const c = process.platform === 'win32' ? ['explorer.exe', [f]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [f]];
  try { spawn(c[0], c[1], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref(); } catch { /* no browser here */ }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function summary(cfg, report, print = console.log) {
  if (!report.length) { print('No books yet. A book appears once the Scout issues its slug (owl-sources projects/<slug>/scout.json).'); return; }
  for (const b of report) {
    print(`\n== ${b.slug}`);
    for (const t of ORDER) {
      if (!cfg.roots[t]) continue;
      const p = b.producers[t];
      print(`   ${TEAMS[t].label.padEnd(13)} ${p.state.padEnd(8)} ${p.status}${p.version ? `  (${p.version})` : ''}`);
      for (const x of p.problems) print(`${' '.repeat(26)}! ${x}`);
    }
    const shown = b.routes.filter(({ plan }) => !['off', 'idle', 'waiting'].includes(plan.state) && !(plan.state === 'blocked' && /handoff has problems/.test(plan.reason)));
    if (shown.length) print('   ---');
    for (const { route, plan } of shown) {
      const arrow = `${TEAMS[route.from].label} > ${TEAMS[route.to].label}${route.kind === 'notes' ? ' (notes)' : ''}`;
      const files = plan.fp ? `${plan.fp.files.length} files` : '';
      print(`   ${arrow.padEnd(34)} ${plan.state.padEnd(13)} ${plan.reason ?? files}`);
      for (const x of plan.problems ?? []) print(`${' '.repeat(52)}! ${x}`);
      for (const w of plan.warnings ?? []) print(`${' '.repeat(52)}warning: ${w}`);
    }
  }
}

// One courier at a time. The lock file holds "<pid> <mode>". Returns true, or the running mode.
function lockHolder(cfg) {
  try {
    const [pid, mode = 'run'] = fs.readFileSync(path.join(cfg.home, '.courier.lock'), 'utf8').trim().split(/\s+/);
    if (+pid && +pid !== process.pid) { process.kill(+pid, 0); return mode; }
  } catch { /* no lock, or a stale one */ }
  return null;
}

function lock(cfg, mode = 'run') {
  if (lockHolder(cfg)) return false;
  const f = path.join(cfg.home, '.courier.lock');
  fs.writeFileSync(f, `${process.pid} ${mode}`);
  const free = () => { try { if (parseInt(fs.readFileSync(f, 'utf8'), 10) === process.pid) fs.rmSync(f); } catch { /* gone */ } };
  process.on('exit', free);
  for (const s of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(s, () => process.exit(0));
  return true;
}

// Claude Code Stop hook in each team: one quick pass when a team's session finishes a reply.
// Never blocks or fails the team's session: always exits 0, and reports through systemMessage.
async function hookRun(cfg, hooks) {
  const say = (msg) => { if (msg) process.stdout.write(JSON.stringify({ systemMessage: msg, suppressOutput: true })); };
  try {
    for (let i = 0; i < 150 && lockHolder(cfg); i++) {
      if (lockHolder(cfg) === 'watch') return; // the background courier handles it
      await sleep(200);
    }
    if (!lock(cfg, 'hook')) return;
    const lines = [];
    const seen = new Map();
    pass(cfg, { mode: 'run', seen }); // the team has stopped writing, so two passes in a row are enough
    const log = createLog(cfg, { print: (l) => lines.push(l) });
    const events = [];
    pass(cfg, { mode: 'run', seen, log, hooks });
    for (const l of lines) if (/ (DELIVERED|BLOCKED|ACTION) /.test(l)) events.push(l.slice(10).replace(/\s+/g, ' ').trim());
    if (events.length) say(`Courier: ${events.slice(0, 6).join(' | ')}${events.length > 6 ? ` | and ${events.length - 6} more (see Open book log.cmd)` : ''}`);
  } catch (e) { say(`Courier could not run: ${e.message}`); }
}

async function loadHooks(cfg) {
  const f = path.join(cfg.home, 'hooks.mjs');
  return fs.existsSync(f) ? import(pathToFileURL(f).href) : {};
}

async function main() {
  let cfg = loadConfig(opt('--config') ? path.resolve(opt('--config')) : undefined);
  if (opt('--book')) cfg.only = opt('--book');
  for (const t of ORDER) if (cmd !== 'hook' && cfg.roots[t] && !fs.existsSync(cfg.roots[t])) console.log(`warning: ${TEAMS[t].label} folder not found: ${cfg.roots[t]} (check courier.config.json)`);

  if (cmd === 'open') { openLog(cfg); return; }

  if (cmd === 'stop') {
    const f = path.join(cfg.home, '.courier.lock');
    const pid = fs.existsSync(f) ? parseInt(fs.readFileSync(f, 'utf8'), 10) : 0;
    try { if (pid) { process.kill(pid); console.log('The courier has stopped.'); return; } } catch { /* not running */ }
    console.log('The courier was not running.');
    return;
  }

  if (cmd === 'check') {
    console.log(`Courier check (nothing is copied or logged) · ${localStamp()}`);
    const report = pass(cfg, { mode: 'check', log: createLog(cfg, { dry: true, quiet: true }) });
    summary(cfg, report);
    return;
  }

  const hooks = await loadHooks(cfg);
  if (cmd === 'hook') { await hookRun(cfg, hooks); return; }

  if (cmd === 'run') {
    if (!lock(cfg)) { console.log('The courier is already running (in the background or in another window), so it carries handoffs by itself. Nothing to do here.'); return; }
    const seen = new Map();
    console.log(`Courier run · ${localStamp()}`);
    pass(cfg, { mode: 'run', seen });
    await sleep(3000); // carry only files that stayed the same for 3 seconds
    const report = pass(cfg, { mode: 'run', seen, log: createLog(cfg), hooks });
    summary(cfg, report);
    console.log(`\nBook log: ${path.join(cfg.home, 'logs', 'index.html')}`);
    return;
  }

  if (cmd === 'watch') {
    if (!lock(cfg, 'watch')) { console.log('The courier is already running (in the background or in another window).'); return; }
    const every = Math.max(5, Number(cfg.poll_seconds) || 20);
    console.log(`Ebook courier is watching ${ROUTES.length} routes, every ${every} seconds. Close this window to stop.`);
    console.log(`Book log: ${path.join(cfg.home, 'logs', 'index.html')}\n`);
    const seen = new Map();
    let first = true;
    for (;;) {
      try { pass(cfg, { mode: 'run', seen, log: createLog(cfg), hooks }); }
      catch (e) { console.log(`${localStamp().slice(11, 19)}  pass failed: ${e.message} (will try again)`); }
      if (first && args.includes('--open')) openLog(cfg);
      first = false;
      await sleep(every * 1000);
    }
  }

  console.log('usage: node courier.mjs check | run | watch [--open] | open | stop  [--book <slug>] [--config <file>]');
  process.exitCode = 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e.stack || e.message); process.exitCode = 1; });
}
