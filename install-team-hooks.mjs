#!/usr/bin/env node
// Connects the courier to each team's Claude Code: adds a Stop hook to the team repo's
// .claude/settings.local.json (your PC's own settings, never committed), so every time a team's
// session finishes a reply, the courier checks all outboxes and carries what is ready.
//
//   node install-team-hooks.mjs             connect every team in courier.config.json
//   node install-team-hooks.mjs --remove    disconnect them
//   node install-team-hooks.mjs --courier-path C:/path/to/courier.mjs   (only if this file was moved)
//
// It writes nothing else in a team repo except one line in .git/info/exclude, so git never shows
// settings.local.json as a new file. Safe to run again: it never adds the hook twice.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './courier.mjs';
import { TEAMS, ORDER } from './lib/teams.mjs';

const HOME = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const remove = args.includes('--remove');
const courierPath = (opt('--courier-path') ?? path.join(HOME, 'courier.mjs')).replace(/\\/g, '/');
const COMMAND = `node "${courierPath}" hook`;
const isOurs = (h) => typeof h?.command === 'string' && /courier\.mjs"?\s+hook\s*$/.test(h.command);

export function updateSettings(file, { remove: rm = false, command = COMMAND } = {}) {
  let s = {};
  if (fs.existsSync(file)) {
    try { s = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '') || '{}'); }
    catch (e) { return `skipped: ${file} is not valid JSON (${e.message}); fix it by hand`; }
  }
  const stop = (s.hooks?.Stop ?? []).map((g) => ({ ...g, hooks: (g.hooks ?? []).filter((h) => !isOurs(h)) })).filter((g) => g.hooks.length);
  if (!rm) stop.push({ hooks: [{ type: 'command', command, timeout: 60 }] });
  s.hooks = { ...(s.hooks ?? {}), Stop: stop };
  if (!s.hooks.Stop.length) delete s.hooks.Stop;
  if (!Object.keys(s.hooks).length) delete s.hooks;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(s, null, 2) + '\n');
  return rm ? 'disconnected' : 'connected';
}

function excludeLocalSettings(repo) {
  const ex = path.join(repo, '.git', 'info', 'exclude');
  if (!fs.existsSync(path.join(repo, '.git'))) return;
  const t = fs.existsSync(ex) ? fs.readFileSync(ex, 'utf8') : '';
  if (/^\/?\.claude\/settings\.local\.json\s*$/m.test(t)) return;
  fs.mkdirSync(path.dirname(ex), { recursive: true });
  fs.appendFileSync(ex, `${t && !t.endsWith('\n') ? '\n' : ''}.claude/settings.local.json\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cfg = loadConfig(opt('--config') ? path.resolve(opt('--config')) : undefined);
  for (const t of ORDER) {
    const repo = cfg.roots[t];
    if (!repo) continue;
    if (!fs.existsSync(repo)) { console.log(`${TEAMS[t].label.padEnd(13)} skipped: folder not found (${repo})`); continue; }
    const res = updateSettings(path.join(repo, '.claude', 'settings.local.json'), { remove });
    if (!remove) excludeLocalSettings(repo);
    console.log(`${TEAMS[t].label.padEnd(13)} ${res}`);
  }
  console.log(remove
    ? '\nThe teams no longer run the courier when they finish.'
    : '\nDone. Each team now runs the courier when its Claude Code session finishes a reply.\nRestart any team session that is open, so it picks up the new setting.');
}
