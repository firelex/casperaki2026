import { describe, expect, it } from 'vitest';

import type { Song } from '@casperaki/song-schema';

import { orchestrate, sungSections } from '../src/index.js';

const PARAMS = { genre: 'brightPop', key: 'C', bpm: 110, seed: 'a' } as const;
const notesOf = (song: Song, section: string, track: string) =>
  song.arrangement[section]!.overrides[track]!.bars!.flatMap((b, bi) =>
    Object.entries(b.notes ?? {}).flatMap(([beat, evs]) =>
      (evs ?? []).map((e) => ({ start: bi * 4 + Number.parseFloat(beat), ev: e as { type: string; note: number; duration: number } })),
    ),
  );

const base = orchestrate(PARAMS);
const chorus = sungSections(base).find((s) => s.name.startsWith('chorus'))!.name;
const played = { [chorus]: [{ start: 0, duration: 1, midi: 64 }, { start: 1, duration: 2, midi: 67 }] };

describe('playedMelody param', () => {
  it("the played melody is the section's lead", () => {
    const song = orchestrate({ ...PARAMS, params: { playedMelody: played } });
    const got = notesOf(song, chorus, 'Vocal').map((n) => [n.ev.type, n.start, n.ev.note, n.ev.duration]);
    expect(got).toEqual([['vocalNote', 0, 64, 1], ['vocalNote', 1, 67, 2]]);
  });

  it('backing vocals follow the played melody', () => {
    const song = orchestrate({ ...PARAMS, params: { playedMelody: played } });
    for (const t of ['Backing vocals 1', 'Backing vocals 2']) {
      expect(notesOf(song, chorus, t)).not.toEqual(notesOf(base, chorus, t));
    }
  });

  it('a section with both a played and a sung melody is an error', () => {
    const sung = { [chorus]: [{ start: 0, duration: 1, midi: 60 }] };
    expect(() => orchestrate({ ...PARAMS, params: { playedMelody: played, sungMelody: sung } })).toThrow(new RegExp(chorus));
  });

  it('throws naming an unknown section', () => {
    expect(() => orchestrate({ ...PARAMS, params: { playedMelody: { nope9: played[chorus] } } })).toThrow(/nope9/);
  });
});
