// Line takes in the detail view (docs/superpowers/specs/2026-12-11-line-takes-design.md, "The detail view"): which
// lines of the section's lead take are out of date (the song-schema rule, hashed with WebCrypto), and the right-click
// menu that re-sings lines.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import type { AIArtifact, Song } from '@casperaki/song-schema';
import { currentLines, lineCanonical, sectionCanonicalForLines, staleLines, vocalTakeFingerprint } from '@casperaki/song-schema';

import { OLD_TAKE, resingMenu, resingingRanges, AFTER_SING, resingRequest, staleLinesOf, staleTakes } from '../src/editor/singing';
import { tasksApi } from '../src/api/tasks';
import { defaultBrainClient } from '../src/api/client';

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

type Ev = { type: 'vocalNote'; note: number; duration: number; fullWord?: string; vocaloidPhonemes?: string[] };
const note = (midi: number, duration: number, word: string): Ev => ({ type: 'vocalNote', note: midi, duration, fullWord: word, vocaloidPhonemes: [word] });

/** A verse of three bars, three lines (rests of a beat or more between them), then a chorus without a melody. */
function makeSong(): Song {
  return {
    schemaVersion: 1,
    key: 'C',
    bpm: 100,
    songStructure: [
      { name: 'verse', bars: [{ chords: ['C', 'C', 'G', 'G'] }, { chords: ['Am', 'Am', 'F', 'F'] }, { chords: ['C', 'C', 'C', 'C'] }] },
      { name: 'chorus', bars: [{ chords: ['F', 'F', 'C', 'C'] }] },
    ],
    arrangement: {
      verse: {
        instruments: {},
        overrides: {
          Vocal: {
            bars: [
              { notes: { '0': [note(60, 1, 'hel-')], '1': [note(62, 1, 'lo')] } },
              { notes: { '0': [note(64, 1, 'good')], '1': [note(65, 1, 'bye')] } },
              { notes: { '0': [note(67, 1, 'see')], '1': [note(65, 1, 'you')] } },
            ],
          },
        },
        fills: {}, mutes: {}, signalProcessors: {}, transitions: {},
      },
      chorus: { instruments: {}, overrides: {}, fills: {}, mutes: {}, signalProcessors: {}, transitions: {} },
    },
    patterns: {},
    instrumentDefinitions: [],
    aiArtifacts: [],
  } as unknown as Song;
}

function takeOf(song: Song): AIArtifact {
  const lines = currentLines(song, 'verse').map((l, index) => ({
    index, startBeat: l.startBeat, endBeat: l.endBeat, fingerprint: sha(lineCanonical(l.notes)), fitTo: l.fitTo,
    uri: `vocal-take:${'a'.repeat(64)}.wav`, sha256: 'a'.repeat(64), startSample: 0, sampleRate: 24000,
  }));
  return {
    id: 't', kind: 'soulx-vocal', modelId: 'm', modelVersion: '1', output: { uri: 'vocal-take:x.flac', sha256: 'b'.repeat(64) },
    attachedTo: { scope: 'segment', segment: 'verse', instrument: 'Vocal' },
    conditioning: { hashes: [sha(sectionCanonicalForLines(song, 'verse', 'Vocal'))] }, lines, gainDb: 0, singerId: 'singer-a',
  } as unknown as AIArtifact;
}

const sungSong = () => {
  const s = makeSong();
  return { ...s, aiArtifacts: [takeOf(s)] } as Song;
};
const vocal = (song: Song) => song.arrangement.verse!.overrides.Vocal as unknown as { bars: { notes: Record<string, Ev[]> }[] };
const LINES = [{ startBeat: 0, endBeat: 2 }, { startBeat: 4, endBeat: 6 }, { startBeat: 8, endBeat: 10 }];

describe('staleLinesOf: the out-of-date lines of a section, as staleLines finds them', () => {
  it('a section sung as it is: its lines, none stale', async () => {
    const song = sungSong();
    expect(await staleLinesOf(song, 'verse')).toEqual({ lineTakes: true, lines: LINES, stale: [], singerId: 'singer-a' });
  });

  it('a pitch change greys only its line', async () => {
    const song = sungSong();
    vocal(song).bars[1]!.notes['0']![0]!.note = 67;
    const got = await staleLinesOf(song, 'verse');
    expect(got).toEqual({ lineTakes: true, lines: LINES, stale: [{ startBeat: 4, endBeat: 6 }], singerId: 'singer-a' });
    expect(got!.stale).toEqual(staleLines(song, song.aiArtifacts[0]!).stale);
  });

  it("moving the next line's first note earlier greys the line before (less room) and the moved line", async () => {
    const song = sungSong();
    const bar = vocal(song).bars[1]!;
    // line 2 starts half a beat earlier: bar 1, beat 3.5 (still a rest of a beat and a half after line 1)
    const first = bar.notes['0']!.shift()!;
    vocal(song).bars[0]!.notes['3.5'] = [{ ...first, duration: 1.5 }];
    const got = await staleLinesOf(song, 'verse');
    expect(got!.stale).toEqual(staleLines(song, song.aiArtifacts[0]!).stale);
    expect(got!.stale).toEqual([{ startBeat: 0, endBeat: 2 }, { startBeat: 3.5, endBeat: 6 }]);
  });

  it('a tempo change makes the whole take out of date (no lines to re-sing)', async () => {
    const song = { ...sungSong(), bpm: 101 } as Song;
    expect(await staleLinesOf(song, 'verse')).toEqual({ lineTakes: true, lines: [], stale: [], whole: 'The tempo or chords changed: sing the whole section', singerId: 'singer-a' });
  });

  it('a note without its word makes the whole take out of date, saying where', async () => {
    const song = sungSong();
    delete vocal(song).bars[2]!.notes['1']![0]!.fullWord;
    const got = await staleLinesOf(song, 'verse');
    expect(got).toMatchObject({ lineTakes: true, lines: [], stale: [] });
    expect(got!.whole).toMatch(/bar 3 beat 1: a note without a word/u);
  });

  it('an old take (no lines): no line takes; a section without a take: null', async () => {
    const s = makeSong();
    const { lines: _l, gainDb: _g, singerId: _s, ...rest } = takeOf(s) as AIArtifact & { lines?: unknown; gainDb?: unknown; singerId?: unknown };
    void _l;
    const old = { ...s, aiArtifacts: [{ ...rest, conditioning: { hashes: [vocalTakeFingerprint(s, 'verse', 'Vocal')] } }] } as unknown as Song;
    expect(await staleLinesOf(old, 'verse')).toEqual({ lineTakes: false, lines: [], stale: [] });
    expect(await staleLinesOf(makeSong(), 'verse')).toBeNull();
  });
});

describe('staleTakes knows line takes', () => {
  it('a take with lines stays fresh after a note edit (only its line greys); a tempo change makes it stale', async () => {
    const song = sungSong();
    vocal(song).bars[1]!.notes['0']![0]!.note = 67;
    expect([...(await staleTakes(song))]).toEqual([]);
    expect([...(await staleTakes({ ...song, bpm: 99 } as Song))]).toEqual(['Vocal\u0000verse']);
  });
});

describe('the re-sing menu', () => {
  const opts = { lineTakes: true, singing: false };
  it('a selection touching two lines: "Re-sing these lines (2)" with their indexes', () => {
    expect(resingMenu({ start: 1, end: 5 }, [], LINES, opts)).toEqual([{ label: 'Re-sing these lines (2)', indexes: [0, 1] }]);
  });
  it('a selection only grazing a line does not take it (owner 2026-12-12: line 4 selected also re-sang line 3)', () => {
    const l = LINES[1]!;
    // from a quarter beat before the line to its end: only the line
    expect(resingMenu({ start: l.startBeat - 0.25, end: l.endBeat }, [], LINES, opts)).toEqual([{ label: 'Re-sing these lines (1)', indexes: [1] }]);
    // lines running straight into each other: a selection starting half a beat into line 1's tail takes line 2 only
    const joined = [{ startBeat: 0, endBeat: 8.5 }, { startBeat: 8.5, endBeat: 16 }];
    expect(resingMenu({ start: 8, end: 16 }, [], joined, opts)).toEqual([{ label: 'Re-sing these lines (1)', indexes: [1] }]);
    expect(resingMenu({ start: 4, end: 12 }, [], joined, opts)).toEqual([{ label: 'Re-sing these lines (2)', indexes: [0, 1] }]);
    // a word inside a line takes it
    expect(resingMenu({ start: l.startBeat + 0.5, end: l.startBeat + 1 }, [], LINES, opts)).toEqual([{ label: 'Re-sing these lines (1)', indexes: [1] }]);
  });
  it('a selection also sends every out-of-date line of the section, and counts it', () => {
    expect(resingMenu({ start: 0, end: 1 }, [LINES[2]!], LINES, opts)).toEqual([{ label: 'Re-sing these lines (2)', indexes: [0, 2] }]);
  });
  it('a take every chorus shares: the label says the re-sing covers them all (owner 2026-12-12)', () => {
    const sharedBy = ['chorus1', 'chorus2', 'chorus3'];
    expect(resingMenu(undefined, [LINES[1]!], LINES, { ...opts, sharedBy })).toEqual([{ label: 'Re-sing the changed lines (1) in all 3 choruses', indexes: [1] }]);
    expect(resingMenu(undefined, [LINES[1]!], LINES, { ...opts, sharedBy: ['verse1'] })).toEqual([{ label: 'Re-sing the changed lines (1)', indexes: [1] }]);
  });
  it('a cursor (an empty range) touches the line it is in', () => {
    expect(resingMenu({ start: 4, end: 4 }, [], LINES, opts)).toEqual([{ label: 'Re-sing these lines (1)', indexes: [1] }]);
  });
  it('without a selection: "Re-sing the changed lines (1)" when one is out of date, nothing when none is', () => {
    expect(resingMenu(undefined, [LINES[1]!], LINES, opts)).toEqual([{ label: 'Re-sing the changed lines (1)', indexes: [1] }]);
    expect(resingMenu(undefined, [], LINES, opts)).toEqual([]);
  });
  it('a selection touching no line offers the changed lines', () => {
    expect(resingMenu({ start: 2.5, end: 3.5 }, [LINES[0]!], LINES, opts)).toEqual([{ label: 'Re-sing the changed lines (1)', indexes: [0] }]);
  });
  it('an old take: disabled with the message', () => {
    expect(resingMenu({ start: 1, end: 5 }, [], [], { lineTakes: false, singing: false })).toEqual([{ label: 'Re-sing these lines', indexes: [], disabled: OLD_TAKE }]);
    expect(OLD_TAKE).toBe('Sung before line takes: sing this section once to re-sing single lines');
  });
  it('a whole section out of date: disabled with why', () => {
    expect(resingMenu(undefined, [], [], { lineTakes: true, singing: false, whole: 'The tempo or chords changed: sing the whole section' })).toEqual([
      { label: 'Re-sing the changed lines', indexes: [], disabled: 'The tempo or chords changed: sing the whole section' },
    ]);
  });
  it('while Sing runs on the song: the re-sing waits for it', () => {
    // while Sing runs, a re-sing waits for it (owner 2026-12-12)
    expect(resingMenu({ start: 1, end: 5 }, [], LINES, { lineTakes: true, singing: true })).toEqual([{ label: 'Re-sing these lines (2) (after the sing running now)', indexes: [0, 1] }]);
    expect(AFTER_SING).toBe(' (after the sing running now)');
  });
});

describe('a lines re-sing sings with the take\'s own singer', () => {
  it('the request to the brain carries the singer recorded on the section\'s lead take, the section and the lines', async () => {
    const song = sungSong();
    vocal(song).bars[1]!.notes['0']![0]!.note = 67;
    const lines = (await staleLinesOf(song, 'verse'))!;
    const job = resingRequest('verse', lines, [1]);
    expect(job).toEqual({ singerId: 'singer-a', sections: ['verse'], lines: [{ section: 'verse', indexes: [1] }] });
    const sent: unknown[] = [];
    const post = defaultBrainClient.post;
    (defaultBrainClient as { post: unknown }).post = async (_path: string, body: unknown) => {
      sent.push(body);
      return { task: { id: 't1' } };
    };
    try {
      await tasksApi.startSing('song1', song, job.singerId, job.sections, job.lines);
    } finally {
      (defaultBrainClient as { post: unknown }).post = post;
    }
    expect(sent).toEqual([{ kind: 'sing', singerId: 'singer-a', sections: ['verse'], lines: [{ section: 'verse', indexes: [1] }], songId: 'song1', song }]);
  });

  it('an old take has no singer to re-sing with: refused', () => {
    expect(() => resingRequest('verse', { lineTakes: false, lines: [], stale: [] }, [0])).toThrow(/before line takes/u);
  });
});

describe('lines being sung again show grey at once (owner 2026-12-12)', () => {
  const pending = [{ taskId: 't1', sections: ['chorus1', 'chorus2'], ranges: [{ startBeat: 4, endBeat: 8 }] }];
  it('while the task is just started, waiting, running or ready; not once it is done or failed', () => {
    expect(resingingRanges(pending, undefined, 'chorus2')).toEqual([{ startBeat: 4, endBeat: 8 }]);
    expect(resingingRanges(pending, [{ id: 't1', state: 'running' }], 'chorus1')).toEqual([{ startBeat: 4, endBeat: 8 }]);
    expect(resingingRanges(pending, [{ id: 't1', state: 'ready' }], 'chorus1')).toHaveLength(1);
    expect(resingingRanges(pending, [{ id: 't1', state: 'done' }], 'chorus1')).toEqual([]);
    expect(resingingRanges(pending, [{ id: 't1', state: 'failed' }], 'chorus1')).toEqual([]);
    expect(resingingRanges(pending, undefined, 'verse1')).toEqual([]);
  });
});
