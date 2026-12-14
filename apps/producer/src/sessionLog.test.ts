import { appendFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { appendLog, lastFinishedStep, readLog, type LogEntry } from './sessionLog.js';

const fresh = () => mkdtempSync(join(tmpdir(), 'session-log-'));

describe('the session log', () => {
  it('reads back what was appended', () => {
    const dir = fresh();
    const entries: LogEntry[] = [
      { t: 'song', songId: 'abc' },
      { t: 'say', atMs: 1000, id: 'l1', text: 'Here we go.', direction: 'warm' },
      { t: 'tool', name: 'setTempo', args: { bpm: 120 }, outcome: { kind: 'done', summary: 'tempo 120', startMs: 1000, endMs: 2000 } },
      { t: 'listen', startMs: 2000, endMs: 12_000, question: 'Is the kick loud enough?', answer: 'Yes.' },
      { t: 'wait', startMs: 12_000, endMs: 40_000, what: 'render' },
      { t: 'segment', dir: '/rec', startMs: 1000, endMs: 40_000 },
    ];
    for (const e of entries) appendLog(dir, e);
    expect(readLog(dir)).toEqual(entries);
  });

  it('lastFinishedStep ignores a half-written last line', () => {
    const dir = fresh();
    appendLog(dir, { t: 'song', songId: 'abc' });
    appendLog(dir, { t: 'say', atMs: 1000, id: 'l1', text: 'Hi.' });
    appendLog(dir, { t: 'tool', name: 'play', args: {}, outcome: { kind: 'done', summary: 'played', startMs: 1000, endMs: 2000 } });
    appendFileSync(join(dir, 'session.jsonl'), '{"t":"tool","name":"setTe');
    expect(lastFinishedStep(dir)).toEqual({ index: 2, entry: { t: 'tool', name: 'play', args: {}, outcome: { kind: 'done', summary: 'played', startMs: 1000, endMs: 2000 } } });
    expect(() => readLog(dir)).toThrow(/line 4/);
  });
});
