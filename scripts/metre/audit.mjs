#!/usr/bin/env node
// The metre audit (docs/superpowers/plans/2026-12-19-three-four-six-eight): lists every line of non-test source that
// looks like it assumes four beats a bar (BEATS_PER_BAR, bars * 4, * 4, < 4, % 4, / 4, 4 * 60, 32, 192) and is not in
// audit-allow.txt; exits 1 if there is any.
//
//   node scripts/metre/audit.mjs            check (exit 1 on any unlisted match, stale entry or reason left to do)
//   node scripts/metre/audit.mjs --write    rewrite audit-allow.txt in the order of the current matches (reasons kept
//                                           where the entry exists, else "TODO(task N)" by path, to be written)
//
// audit-allow.txt: one entry per line, `path:trimmed line text<TAB>reason`. Blank lines and lines starting with # are
// ignored. An entry matches by file and line text (not line number), once per occurrence. A line in the list that no
// longer matches anything is an error too (so a fix deletes its line). The list holds only lines that are not bar
// maths, or are in a metre on purpose (common time only, metre-aware, reading the song file), each with its reason: a
// reason still "TODO(" is an error.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const ALLOW = join(dirname(fileURLToPath(import.meta.url)), 'audit-allow.txt');
const PATTERN = /BEATS_PER_BAR|BAR_BEATS|LINE_BEATS|\* ?4\b|< ?4\b|% ?4\b|\/ ?4\b|4 ?\* ?60|\b(32|192)\b/;
const DIRS = [
  ...['song-schema', 'music-theory', 'arrangement', 'engine-adapter', 'song-edit'].map((p) => `packages/${p}/src`),
  'apps/brain/src',
  'apps/web/src',
  'apps/web/wasm/engine/src',
  'apps/models/services/vocals',
  'apps/models/services/_serving/adapters',
];
// The metre modules themselves: they name the metres ('4/4' matches the pattern) and answer every metre question.
const METRE_MODULES = new Set(['packages/song-schema/src/time-signature.ts', 'packages/music-theory/src/time.ts', 'apps/web/wasm/engine/src/Metre.h']);
const EXT = /\.(ts|tsx|mts|js|mjs|cpp|h|hpp|py)$/;
const TEST = /\.(spec|test)\.[a-z]+$|(^|\/)(test|tests|__tests__|node_modules|dist|__pycache__|build)\/|(^|\/)\.venv[^/]*\/|(^|\/)test_[^/]*\.py$|smoke_test\.py$|\.d\.ts$/;

function files() {
  const out = execFileSync('git', ['ls-files', '-z', '--', ...DIRS], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e9 });
  return out.split('\0').filter((f) => f && EXT.test(f) && !TEST.test(f) && !METRE_MODULES.has(f)).sort();
}

export function matches() {
  const found = [];
  for (const f of files()) {
    const lines = readFileSync(join(ROOT, f), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (PATTERN.test(line)) found.push({ file: f, line: i + 1, text: line.trim() });
    });
  }
  return found;
}

// Task owning a file, from the code map's sections (docs/superpowers/plans/2026-12-19-metre-code-map.md).
function ownerTask(file, text) {
  const p = file;
  if (p.startsWith('packages/song-schema/') || p.startsWith('packages/music-theory/')) return 1;
  if (p.startsWith('packages/engine-adapter/') || p.startsWith('apps/web/wasm/engine/')) return p.startsWith('packages/engine-adapter/') ? 11 : 12;
  if (p.startsWith('packages/song-edit/')) return /STEPS_PER_BAR|32|step/.test(text) ? 4 : 10;
  if (p.startsWith('apps/brain/')) return 14;
  if (p.startsWith('apps/models/')) return 15;
  if (p.startsWith('apps/web/src/')) return /timeline|Timeline|transport|Transport|metronome|Ruler|TrackCanvas|TrackOverview|sequencerModel|WaveformLane|recordTrack/.test(p) ? 17 : 18;
  if (p.startsWith('packages/arrangement/')) {
    if (/\/chords\//.test(p)) return 3;
    if (/\/patterns\/drums|fill-vocabulary|edm-builds|clashes|techno-lines/.test(p)) return /drums|fill-vocabulary|edm-builds/.test(p) ? 4 : 6;
    if (/\/patterns\//.test(p)) return 5;
    if (/\/selection\//.test(p)) return 7;
    if (/\/(vocals|hum)\//.test(p)) return 9;
    if (/\/edits\//.test(p)) return 10;
    if (/arrangement-polish|\/transitions\/|structure\/genre-forms|brass-/.test(p)) return 6;
    return 6;
  }
  return 6;
}

function parseAllow() {
  const map = new Map();
  for (const raw of readFileSync(ALLOW, 'utf8').split('\n')) {
    if (!raw.trim() || raw.startsWith('#')) continue;
    const tab = raw.indexOf('\t');
    if (tab < 0) throw new Error(`audit-allow.txt: entry without a TAB and a reason: ${raw}`);
    const key = raw.slice(0, tab);
    map.set(key, [...(map.get(key) ?? []), raw.slice(tab + 1)]);
  }
  return map;
}

const found = matches();
if (process.argv[2] === '--write') {
  const old = existsAllow() ? parseAllow() : new Map();
  const lines = [
    '# Metre audit allow list: lines the audit pattern matches that are not bar maths, or are in a metre on purpose. Format:',
    '# path:trimmed line text<TAB>reason. Every reason says why; a fix deletes its line.',
  ];
  for (const m of found) {
    const key = `${m.file}:${m.text}`;
    const kept = old.get(key)?.shift();
    lines.push(`${key}\t${kept ?? `TODO(task ${ownerTask(m.file, m.text)}): assumes 4 beats a bar`}`);
  }
  writeFileSync(ALLOW, `${lines.join('\n')}\n`);
  console.log(`audit-allow.txt: ${found.length} entries`);
  process.exit(0);
}

function existsAllow() {
  try {
    readFileSync(ALLOW);
    return true;
  } catch (e) {
    // only a missing allow list is "none yet"; anything else (no permission, a directory) is an error
    if (e?.code === 'ENOENT') return false;
    throw e;
  }
}

const allowed = parseAllow();
const left = new Map([...allowed].map(([k, v]) => [k, v.length]));
const unlisted = [];
for (const m of found) {
  const key = `${m.file}:${m.text}`;
  const n = left.get(key) ?? 0;
  if (n > 0) left.set(key, n - 1);
  else unlisted.push(`${m.file}:${m.line}: ${m.text}`);
}
const stale = [...left].filter(([, n]) => n > 0).map(([k, n]) => `${k}${n > 1 ? ` (x${n})` : ''}`);
const todo = [...allowed].flatMap(([k, reasons]) => reasons.filter((r) => r.includes('TODO(') || r.trim() === '').map((r) => `${k}\t${r}`));
if (todo.length > 0) console.error(`${todo.length} audit-allow.txt entries without a reason (write why the line is not bar maths):\n${todo.join('\n')}`);
if (unlisted.length > 0) console.error(`${unlisted.length} metre-assuming lines not in audit-allow.txt:\n${unlisted.join('\n')}`);
if (stale.length > 0) console.error(`${stale.length} audit-allow.txt entries match nothing now (delete them):\n${stale.join('\n')}`);
if (unlisted.length + stale.length + todo.length > 0) process.exit(1);
console.log(`metre audit clean: ${found.length} listed lines, none unlisted`);
