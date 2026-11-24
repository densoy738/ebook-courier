// Small helpers: hashing, file lists, JSON, front matter, placeholders, contract versions.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };
export const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
export const readText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
export const lf = (t) => String(t).replace(/\r\n?/g, '\n');

export function readJSON(p) {
  const t = readText(p);
  if (t === null) return { missing: true };
  try { return { data: JSON.parse(t.replace(/^﻿/, '')) }; } catch (e) { return { error: e.message }; }
}

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
export const sha256File = (p) => sha256(fs.readFileSync(p));
export const cleanHash = (h) => String(h ?? '').trim().toLowerCase().replace(/^sha256:/, '');

// True when the file's sha256 (as is, or with LF line endings) equals the expected hash.
export function hashMatches(p, expected) {
  const want = cleanHash(expected);
  if (!want || !exists(p)) return false;
  const buf = fs.readFileSync(p);
  return sha256(buf) === want || sha256(Buffer.from(lf(buf.toString('utf8')), 'utf8')) === want;
}

// Every file under dir, as sorted forward-slash paths relative to dir.
// skip(rel, isDirectory) returns true to leave a file or folder out.
export function listFiles(dir, skip = () => false) {
  const out = [];
  const walk = (abs, rel) => {
    let names;
    try { names = fs.readdirSync(abs); } catch { return; }
    for (const n of names.sort()) {
      const a = path.join(abs, n), r = rel ? `${rel}/${n}` : n;
      const d = isDir(a);
      if (skip(r, d)) continue;
      if (d) walk(a, r); else out.push(r);
    }
  };
  if (isDir(dir)) walk(dir, '');
  return out;
}

// Files that never travel and never count: git keepers, OS litter, editor temp files.
export const JUNK = (rel) => /(^|\/)(\.gitkeep|\.DS_Store|Thumbs\.db|desktop\.ini|~\$[^/]*|[^/]*\.tmp)$/i.test(rel);

// Fingerprint of a set of files: { files: [{rel, sha, bytes}], key }.
export function fingerprint(root, rels) {
  const files = rels.map((rel) => {
    const buf = fs.readFileSync(path.join(root, ...rel.split('/')));
    return { rel, sha: sha256(buf), bytes: buf.length };
  });
  return { files, key: sha256(files.map((f) => `${f.rel}\t${f.sha}`).join('\n')) };
}

// Simple YAML front matter: top-level `key: value` lines only.
export function frontMatter(text) {
  if (text === null || text === undefined) return null;
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (kv) fm[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return fm;
}

// "scout-pack/1.2" or "1.2" -> { name, major, minor, text }
export function parseVersion(v) {
  if (v === undefined || v === null || v === '') return null;
  const m = /^(?:([a-z-]+)\/)?(\d+)\.(\d+)/.exec(String(v).trim());
  if (!m) return null;
  return { name: m[1] || null, major: +m[2], minor: +m[3], text: `${m[2]}.${m[3]}` };
}

// The contract registry, docs/contracts/VERSIONS.md: { 'scout-pack': '1.2', ... }
export function readRegistry(repoRoot) {
  const t = readText(path.join(repoRoot, 'docs', 'contracts', 'VERSIONS.md'));
  if (t === null) return null;
  const reg = {};
  let versionCol = -1;
  for (const line of t.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) continue;
    const cells = line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (cells[0] === 'Contract') { versionCol = cells.findIndex((c) => /^version$/i.test(c)); continue; }
    if (versionCol < 0 || /^-+$/.test(cells[0])) continue;
    const v = parseVersion(cells[versionCol]);
    if (v) reg[cells[0].replace(/`/g, '')] = v.text;
  }
  return reg;
}

// Placeholders, as every team defines them (VERSIONS.md "Placeholders"): capitals in square
// brackets, like [TK], [CTA: ...], [CITE NEEDED], [STORE-LINK]. Not placeholders: [[IMG-03]]
// markers, [^1] footnotes, [text](url) links, [ ] checkboxes, citations [maya-okafor S014 12:34],
// [AUTHOR-EXPERIENCE: A1], inline code, fenced code, and (in Markdown) text inside quotation marks,
// which is verbatim material such as a transcript's [MUSIC].
const PH = /(?<!\[)\[([A-Z][A-Z0-9]+(?:[ _-][A-Z0-9]+)*)(:[^\][\n]{0,300})?\](?![\](])/g;
const ALLOWED = /^(AUTHOR-EXPERIENCE|AUTHOR-IDEA)$/;

export function findPlaceholders(text, { markdown = true } = {}) {
  const found = [];
  if (!text) return found;
  let inFence = false;
  lf(text).split('\n').forEach((raw, i) => {
    if (markdown && /^\s*(```|~~~)/.test(raw)) { inFence = !inFence; return; }
    if (inFence) return;
    let line = raw.replace(/`[^`]*`/g, (s) => ' '.repeat(s.length));
    if (markdown) line = line.replace(/["“][^"“”\n]*["”]/g, (s) => ' '.repeat(s.length));
    for (const m of line.matchAll(PH)) {
      if (ALLOWED.test(m[1])) continue;
      found.push({ line: i + 1, text: m[0].slice(0, 80), name: m[1] });
    }
  });
  return found;
}

// A notes file worth carrying: at least one filled table row or one dated/second-level section.
export function notesHaveEntries(text) {
  if (!text) return false;
  const lines = lf(text).split('\n');
  if (lines.some((l) => /^##\s+\S/.test(l))) return true;
  let tableRow = 0;
  for (const l of lines) {
    if (!/^\s*\|/.test(l)) { tableRow = 0; continue; }
    tableRow++;
    if (tableRow <= 2) continue; // header and separator
    const cells = l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (cells.some((c) => c && !/^-+$/.test(c))) return true;
  }
  return false;
}

// Local time with its UTC offset, e.g. 2026-11-24T14:05:09-05:00
export function localStamp(d = new Date()) {
  const pad = (n) => String(Math.abs(n)).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${off >= 0 ? '+' : '-'}${pad(Math.trunc(off / 60))}:${pad(off % 60)}`;
}
export const fileStamp = (d = new Date()) => localStamp(d).slice(0, 19).replace(/[:T]/g, (c) => (c === 'T' ? '_' : '-'));
