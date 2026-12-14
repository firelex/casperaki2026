import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { narrationLines, readRecordings, scpLine } from './cut.js';
import type { LogEntry } from './sessionLog.js';

const files = (n: number) => ({ frames: [{ file: `/f${n}.jpg`, atMs: n }], audio: [{ file: `/a${n}.webm`, atMs: n, stream: 1 }], endMs: n + 1000 });

describe('the cut', () => {
  it('reads every recording the log cuts from (one per desk run) from its recording.json', () => {
    const ep = mkdtempSync(join(tmpdir(), 'cut-'));
    const [r1, r2] = [join(ep, 'recording-1'), join(ep, 'recording-2')];
    for (const [i, d] of [r1, r2].entries()) {
      mkdirSync(d);
      writeFileSync(join(d, 'recording.json'), JSON.stringify(files(i + 1)));
    }
    const log: LogEntry[] = [
      { t: 'segment', dir: r1, startMs: 1, endMs: 2 },
      { t: 'segment', dir: r1, startMs: 3, endMs: 4 },
      { t: 'segment', dir: r2, startMs: 5, endMs: 6 },
    ];
    const recs = readRecordings(log);
    expect([...recs.keys()]).toEqual([r1, r2]);
    expect(recs.get(r2)).toEqual(files(2));
  });

  it('throws naming a recording without its recording.json, and one whose file has the wrong shape', () => {
    const ep = mkdtempSync(join(tmpdir(), 'cut-'));
    const r1 = join(ep, 'recording-1');
    mkdirSync(r1);
    expect(() => readRecordings([{ t: 'segment', dir: r1, startMs: 1, endMs: 2 }])).toThrow(new RegExp(`${r1}/recording.json.*desk resume`));
    writeFileSync(join(r1, 'recording.json'), JSON.stringify({ frames: [] }));
    expect(() => readRecordings([{ t: 'segment', dir: r1, startMs: 1, endMs: 2 }])).toThrow(/recording-1\/recording.json.*audio/);
  });

  it('a log with no segment has nothing to cut', () => {
    expect(() => readRecordings([{ t: 'song', songId: 's' }])).toThrow(/no recorded segment/);
  });

  it('the narration is every say line, in order, with its voice direction', () => {
    const log: LogEntry[] = [
      { t: 'say', atMs: 1, id: 'line-1', text: 'Hello.' },
      { t: 'song', songId: 's' },
      { t: 'say', atMs: 2, id: 'line-2', text: 'Drums now.', direction: 'quietly' },
    ];
    expect(narrationLines(log)).toEqual([
      { id: 'line-1', text: 'Hello.' },
      { id: 'line-2', text: 'Drums now.', direction: 'quietly' },
    ]);
  });

  it('gives an scp line for the Mac with a * glob, from the home folder', () => {
    expect(scpLine(join(homedir(), 'casperaki-data/producer/2026-12-14-nobody-knows'))).toBe("scp 'roli79@datigator:~/casperaki-data/producer/2026-12-14-nobody-knows/*.mp4' .");
    expect(() => scpLine('/srv/elsewhere')).toThrow(/home folder/);
  });
});
