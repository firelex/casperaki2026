// The line staleness with a hash that returns a Promise (WebCrypto in the web): the same rule as staleLines and
// isTakeFresh (node:crypto), so the web greys exactly the lines the brain and playback treat as out of date.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { currentLines, isTakeFresh, isTakeFreshAsync, lineCanonical, sectionCanonicalForLines, staleLines, staleLinesAsync, vocalTakeFingerprint, type AIArtifact, type Song } from '../src/index.js';

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const shaAsync = async (s: string) => sha(s);

type Ev = { type: 'vocalNote'; note: number; duration: number; fullWord?: string; vocaloidPhonemes?: string[] };
const note = (midi: number, duration: number, word: string): Ev => ({ type: 'vocalNote', note: midi, duration, fullWord: word, vocaloidPhonemes: [word] });

/** A verse of two bars, two lines (a rest of two beats between them), then a chorus without a melody. */
function makeSong(): Song {
  return {
    schemaVersion: 1,
    key: 'C',
    bpm: 100,
    songStructure: [
      { name: 'verse', bars: [{ chords: ['C', 'C', 'G', 'G'] }, { chords: ['Am', 'Am', 'F', 'F'] }] },
      { name: 'chorus', bars: [{ chords: ['F', 'F', 'C', 'C'] }] },
    ],
    arrangement: {
      verse: {
        instruments: {},
        overrides: { Vocal: { bars: [{ notes: { '0': [note(60, 1, 'hel-')], '1': [note(62, 1, 'lo')] } }, { notes: { '0': [note(64, 1, 'good')], '1': [note(65, 2, 'bye')] } }] } },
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
    id: 't', kind: 'soulx-vocal', modelId: 'm', modelVersion: '1', output: { uri: 'x', sha256: 'b'.repeat(64) },
    attachedTo: { scope: 'segment', segment: 'verse', instrument: 'Vocal' },
    conditioning: { hashes: [sha(sectionCanonicalForLines(song, 'verse', 'Vocal'))] }, lines, gainDb: 0, singerId: 's1',
  } as unknown as AIArtifact;
}

const vocal = (song: Song) => song.arrangement.verse!.overrides.Vocal as unknown as { bars: { notes: Record<string, Ev[]> }[] };

describe('staleLinesAsync and isTakeFreshAsync give what staleLines and isTakeFresh give', () => {
  const written = makeSong();
  const take = takeOf(written);

  it('the song as sung: two lines, none stale, the take fresh', async () => {
    expect(currentLines(written, 'verse')).toHaveLength(2);
    expect(await staleLinesAsync(written, take, shaAsync)).toEqual(staleLines(written, take));
    expect(staleLines(written, take).stale).toEqual([]);
    expect(await isTakeFreshAsync(written, take, shaAsync)).toBe(true);
  });

  it('a pitch change greys only its line, the take stays fresh', async () => {
    const song = structuredClone(written);
    vocal(song).bars[1]!.notes['0']![0]!.note = 67;
    expect(await staleLinesAsync(song, take, shaAsync)).toEqual(staleLines(song, take));
    expect(staleLines(song, take).stale).toEqual([{ startBeat: 4, endBeat: 7 }]);
    expect(await isTakeFreshAsync(song, take, shaAsync)).toBe(isTakeFresh(song, take));
    expect(isTakeFresh(song, take)).toBe(true);
  });

  it('a tempo change, and a note without its word, make the whole take stale', async () => {
    const tempo = { ...structuredClone(written), bpm: 101 } as Song;
    expect(await isTakeFreshAsync(tempo, take, shaAsync)).toBe(false);
    expect(isTakeFresh(tempo, take)).toBe(false);
    const wordless = structuredClone(written);
    delete vocal(wordless).bars[0]!.notes['1']![0]!.fullWord;
    expect(await isTakeFreshAsync(wordless, take, shaAsync)).toBe(false);
    expect(isTakeFresh(wordless, take)).toBe(false);
  });

  it('a section that cannot be sung (no lead notes left beside a backing line, or a backing line out of range) makes the whole take stale, nothing throws', async () => {
    const backed = structuredClone(written);
    backed.arrangement.verse!.overrides['Backing vocals 1'] = { bars: [{ notes: { '0': [note(64, 1, 'ah')] } }, { notes: {} }] } as never;
    const backedTake = takeOf(backed);
    expect(isTakeFresh(backed, backedTake)).toBe(true);
    expect(await isTakeFreshAsync(backed, backedTake, shaAsync)).toBe(true);
    // every lead note deleted, the backing line still there
    const leadless = structuredClone(backed);
    for (const bar of vocal(leadless).bars) bar.notes = {};
    expect(isTakeFresh(leadless, backedTake)).toBe(false);
    expect(await isTakeFreshAsync(leadless, backedTake, shaAsync)).toBe(false);
    // the backing line spread wider than any octave shift can sing (C2 to C7)
    const wide = structuredClone(backed);
    (wide.arrangement.verse!.overrides['Backing vocals 1'] as unknown as { bars: { notes: Record<string, Ev[]> }[] }).bars[0]!.notes = { '0': [note(36, 1, 'ah')], '1': [note(96, 1, 'oh')] };
    expect(isTakeFresh(wide, backedTake)).toBe(false);
    expect(await isTakeFreshAsync(wide, backedTake, shaAsync)).toBe(false);
  });

  it('an old take (no lines) keeps whole-section staleness', async () => {
    const { lines: _lines, gainDb: _g, singerId: _s, ...rest } = take as AIArtifact & { lines?: unknown; gainDb?: unknown; singerId?: unknown };
    void _lines;
    const oldTake = { ...rest, conditioning: { hashes: [vocalTakeFingerprint(written, 'verse', 'Vocal')] } } as unknown as AIArtifact;
    expect(await isTakeFreshAsync(written, oldTake, shaAsync)).toBe(true);
    const song = structuredClone(written);
    vocal(song).bars[1]!.notes['0']![0]!.note = 67;
    expect(await isTakeFreshAsync(song, oldTake, shaAsync)).toBe(false);
    expect(isTakeFresh(song, oldTake)).toBe(false);
  });
});
