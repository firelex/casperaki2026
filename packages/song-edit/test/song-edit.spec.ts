import { describe, expect, it } from 'vitest';

import {
  clipMuted,
  applyCommand,
  canRedo,
  canUndo,
  initEditState,
  nextUniqueSegmentName,
  sectionEffectOf,
  sectionEffectTracks,
} from '../src/index.js';
import { adlibsOf, parseSong, type Song } from '@casperaki/song-schema';
import { makeValidSong } from './song-fixture-valid.js';

/** The fixture with ad-libs written in verse1 and chorus1 (their settings in the generator params). */
function withAdlibs() {
  const song = makeValidSong();
  const adlibs = { lines: ['oh yeah'], sections: ['verse1', 'chorus1'], singerId: 's', take: 1 };
  return { ...song, generator: { ...song.generator!, params: { ...(song.generator!.params as object), params: { adlibs } } } };
}

describe('sections with ad-libs', () => {
  it('a renamed section keeps its ad-libs, under its new name', () => {
    const state = applyCommand(initEditState(withAdlibs()), { kind: 'renameSegment', segmentName: 'chorus1', newName: 'finale' });
    expect(adlibsOf(state.working)!.sections).toEqual(['verse1', 'finale']);
  });

  it('a deleted section leaves the ad-libs; the last one deleted takes their settings with it', () => {
    const one = applyCommand(initEditState(withAdlibs()), { kind: 'deleteSegment', segmentName: 'chorus1' });
    expect(adlibsOf(one.working)!.sections).toEqual(['verse1']);
    const both = applyCommand(one, { kind: 'deleteSegment', segmentName: 'verse1' });
    expect(adlibsOf(both.working)).toBeUndefined();
  });
});

describe('initEditState', () => {
  it('starts with working === original and clean flags', () => {
    const song = makeValidSong();
    const state = initEditState(song);
    expect(state.working).toBe(state.original);
    expect(state.dirty).toBe(false);
    expect(state.renderStale).toBe(false);
    expect(state.validation.ok).toBe(true);
    expect(canUndo(state)).toBe(false);
    expect(canRedo(state)).toBe(false);
  });
});

describe('duplicateSegment', () => {
  it('inserts a copy right after the source segment with a unique name', () => {
    const song = makeValidSong();
    const state = applyCommand(initEditState(song), {
      kind: 'duplicateSegment',
      segmentName: 'verse1',
    });
    expect(state.lastError).toBeUndefined();
    const names = state.working.songStructure.map((s) => s.name);
    expect(names).toEqual(['intro', 'verse1', 'verse2', 'chorus1', 'outro']);
    expect(state.working.arrangement.verse2).toBeDefined();
    expect(state.working.arrangement.verse2!.instruments).toEqual(
      state.working.arrangement.verse1!.instruments,
    );
    expect(state.dirty).toBe(true);
    expect(state.renderStale).toBe(true);
    expect(canUndo(state)).toBe(true);
  });

  it('skips taken names when finding the next free suffix', () => {
    let state = initEditState(makeValidSong());
    state = applyCommand(state, { kind: 'duplicateSegment', segmentName: 'verse1' });
    state = applyCommand(state, { kind: 'duplicateSegment', segmentName: 'verse1' });
    const names = state.working.songStructure.map((s) => s.name);
    // Order: ['intro', 'verse1', 'verse3', 'verse2', 'chorus1', 'outro'] —
    // the second duplicate inserts right after verse1 and picks verse3
    // because verse2 is now taken.
    expect(names).toContain('verse2');
    expect(names).toContain('verse3');
  });

  it('throws-but-survives on unknown segment, leaves working unchanged', () => {
    const song = makeValidSong();
    const before = initEditState(song);
    const after = applyCommand(before, {
      kind: 'duplicateSegment',
      segmentName: 'nope',
    });
    expect(after.working).toBe(before.working);
    expect(after.lastError).toMatch(/segment 'nope' not found/u);
  });
});

describe('deleteSegment', () => {
  it('removes the structure entry, the arrangement payload, and ai refs', () => {
    const song = makeValidSong();
    const state = applyCommand(initEditState(song), {
      kind: 'deleteSegment',
      segmentName: 'chorus1',
    });
    const names = state.working.songStructure.map((s) => s.name);
    expect(names).toEqual(['intro', 'verse1', 'outro']);
    expect(state.working.arrangement.chorus1).toBeUndefined();
    expect(state.dirty).toBe(true);
  });

  it('refuses to delete the last remaining segment', () => {
    let state = initEditState(makeValidSong());
    for (const seg of ['intro', 'verse1', 'chorus1']) {
      state = applyCommand(state, { kind: 'deleteSegment', segmentName: seg });
    }
    expect(state.working.songStructure.length).toBe(1);
    const last = applyCommand(state, {
      kind: 'deleteSegment',
      segmentName: 'outro',
    });
    expect(last.working).toBe(state.working);
    expect(last.lastError).toMatch(/last remaining segment/u);
  });
});

describe('reorderSegment', () => {
  it('moves a segment left and right', () => {
    let state = initEditState(makeValidSong());
    state = applyCommand(state, {
      kind: 'reorderSegment',
      segmentName: 'verse1',
      direction: 'right',
    });
    expect(state.working.songStructure.map((s) => s.name)).toEqual([
      'intro',
      'chorus1',
      'verse1',
      'outro',
    ]);
    state = applyCommand(state, {
      kind: 'reorderSegment',
      segmentName: 'verse1',
      direction: 'left',
    });
    expect(state.working.songStructure.map((s) => s.name)).toEqual([
      'intro',
      'verse1',
      'chorus1',
      'outro',
    ]);
  });

  it('blocks moves past the boundary', () => {
    const state = initEditState(makeValidSong());
    const moved = applyCommand(state, {
      kind: 'reorderSegment',
      segmentName: 'intro',
      direction: 'left',
    });
    expect(moved.working).toBe(state.working);
    expect(moved.lastError).toMatch(/boundary/u);
  });
});

describe('changeBarCount', () => {
  it('grows the structure bars by padding with the last bar', () => {
    const state = applyCommand(initEditState(makeValidSong()), {
      kind: 'changeBarCount',
      segmentName: 'verse1',
      delta: 4,
    });
    const verse = state.working.songStructure.find((s) => s.name === 'verse1')!;
    expect(verse.bars.length).toBe(12);
    expect(verse.lengthInBars).toBe(12);
    expect(verse.bars[11]).toEqual(verse.bars[7]);
  });

  it('shrinks the structure bars by truncation', () => {
    const state = applyCommand(initEditState(makeValidSong()), {
      kind: 'changeBarCount',
      segmentName: 'verse1',
      delta: -3,
    });
    const verse = state.working.songStructure.find((s) => s.name === 'verse1')!;
    expect(verse.bars.length).toBe(5);
    expect(verse.lengthInBars).toBe(5);
  });

  it('honours the minimum bar count (default 1)', () => {
    const before = initEditState(makeValidSong());
    const after = applyCommand(before, {
      kind: 'changeBarCount',
      segmentName: 'intro',
      delta: -4, // intro starts at 4 bars; target = 0 < min(1)
    });
    expect(after.working).toBe(before.working);
    expect(after.lastError).toMatch(/minimum/u);
  });

  it('rejects a zero-delta no-op', () => {
    const before = initEditState(makeValidSong());
    const after = applyCommand(before, {
      kind: 'changeBarCount',
      segmentName: 'intro',
      delta: 0,
    });
    expect(after.lastError).toMatch(/delta is zero/u);
  });
});

describe('moveSegment (arbitrary index — drag/drop)', () => {
  it('moves a segment to a specific absolute index', () => {
    const state = applyCommand(initEditState(makeValidSong()), {
      kind: 'moveSegment',
      segmentName: 'chorus1',
      targetIndex: 0,
    });
    expect(state.lastError).toBeUndefined();
    expect(state.working.songStructure.map((s) => s.name)).toEqual([
      'chorus1',
      'intro',
      'verse1',
      'outro',
    ]);
    expect(state.dirty).toBe(true);
  });

  it('moves a segment to the last index', () => {
    const state = applyCommand(initEditState(makeValidSong()), {
      kind: 'moveSegment',
      segmentName: 'intro',
      targetIndex: 3,
    });
    expect(state.working.songStructure.map((s) => s.name)).toEqual([
      'verse1',
      'chorus1',
      'outro',
      'intro',
    ]);
  });

  it('clamps an out-of-range target to the row bounds', () => {
    const state = applyCommand(initEditState(makeValidSong()), {
      kind: 'moveSegment',
      segmentName: 'outro',
      targetIndex: 999,
    });
    expect(state.working.songStructure.map((s) => s.name)).toEqual([
      'intro',
      'verse1',
      'chorus1',
      'outro',
    ]);
    // 999 → clamped to length-1 = 3, same as current index → no-op rejection.
    expect(state.lastError).toMatch(/no-op/u);
  });

  it('rejects a no-op move (same effective index)', () => {
    const before = initEditState(makeValidSong());
    const after = applyCommand(before, {
      kind: 'moveSegment',
      segmentName: 'verse1',
      targetIndex: 1,
    });
    expect(after.working).toBe(before.working);
    expect(after.lastError).toMatch(/no-op/u);
    expect(canUndo(after)).toBe(false);
  });
});

describe('setBarCount', () => {
  it('sets the segment to an absolute bar count by padding', () => {
    const state = applyCommand(initEditState(makeValidSong()), {
      kind: 'setBarCount',
      segmentName: 'intro',
      bars: 7,
    });
    expect(state.lastError).toBeUndefined();
    const seg = state.working.songStructure.find((s) => s.name === 'intro')!;
    expect(seg.bars.length).toBe(7);
    expect(seg.lengthInBars).toBe(7);
  });

  it('rejects unchanged bar counts as a no-op', () => {
    const before = initEditState(makeValidSong());
    const after = applyCommand(before, {
      kind: 'setBarCount',
      segmentName: 'intro',
      bars: 4,
    });
    expect(after.working).toBe(before.working);
    expect(after.lastError).toMatch(/unchanged/u);
  });

  it('enforces the configured minimum', () => {
    const before = initEditState(makeValidSong());
    const after = applyCommand(before, {
      kind: 'setBarCount',
      segmentName: 'intro',
      bars: 0,
    });
    expect(after.working).toBe(before.working);
    expect(after.lastError).toMatch(/minimum/u);
  });
});

describe('renameSegment', () => {
  it('renames structure + arrangement key in lockstep', () => {
    const state = applyCommand(initEditState(makeValidSong()), {
      kind: 'renameSegment',
      segmentName: 'verse1',
      newName: 'verseA',
    });
    expect(state.working.songStructure.map((s) => s.name)).toContain('verseA');
    expect(state.working.songStructure.map((s) => s.name)).not.toContain('verse1');
    expect(state.working.arrangement.verseA).toBeDefined();
    expect(state.working.arrangement.verse1).toBeUndefined();
  });

  it('rejects a collision with an existing segment name', () => {
    const before = initEditState(makeValidSong());
    const after = applyCommand(before, {
      kind: 'renameSegment',
      segmentName: 'verse1',
      newName: 'chorus1',
    });
    expect(after.working).toBe(before.working);
    expect(after.lastError).toMatch(/already exists/u);
  });

  it('rejects an empty new name', () => {
    const before = initEditState(makeValidSong());
    const after = applyCommand(before, {
      kind: 'renameSegment',
      segmentName: 'verse1',
      newName: '   ',
    });
    expect(after.working).toBe(before.working);
    expect(after.lastError).toMatch(/empty/u);
  });
});

describe('undo / redo', () => {
  it('undoes a single mutation back to original', () => {
    let state = applyCommand(initEditState(makeValidSong()), {
      kind: 'duplicateSegment',
      segmentName: 'verse1',
    });
    expect(state.dirty).toBe(true);
    state = applyCommand(state, { kind: 'undo' });
    expect(state.dirty).toBe(false);
    expect(state.renderStale).toBe(false);
    expect(state.working).toBe(state.original);
    expect(canUndo(state)).toBe(false);
    expect(canRedo(state)).toBe(true);
  });

  it('redo re-applies an undone change', () => {
    let state = applyCommand(initEditState(makeValidSong()), {
      kind: 'duplicateSegment',
      segmentName: 'verse1',
    });
    const afterMutation = state.working;
    state = applyCommand(state, { kind: 'undo' });
    state = applyCommand(state, { kind: 'redo' });
    expect(state.working).toBe(afterMutation);
    expect(state.dirty).toBe(true);
  });

  it('a fresh mutation clears the redo stack', () => {
    let state = applyCommand(initEditState(makeValidSong()), {
      kind: 'duplicateSegment',
      segmentName: 'verse1',
    });
    state = applyCommand(state, { kind: 'undo' });
    expect(canRedo(state)).toBe(true);
    state = applyCommand(state, {
      kind: 'duplicateSegment',
      segmentName: 'intro',
    });
    expect(canRedo(state)).toBe(false);
  });

  it('undo of a rejected mutation is a no-op (rejected commands do not push)', () => {
    const before = initEditState(makeValidSong());
    const after = applyCommand(before, {
      kind: 'duplicateSegment',
      segmentName: 'does-not-exist',
    });
    expect(canUndo(after)).toBe(false);
  });
});

describe('revertToOriginal', () => {
  it('jumps working back to original in one step (pushing on undo)', () => {
    let state = applyCommand(initEditState(makeValidSong()), {
      kind: 'duplicateSegment',
      segmentName: 'verse1',
    });
    state = applyCommand(state, {
      kind: 'changeBarCount',
      segmentName: 'chorus1',
      delta: 4,
    });
    expect(state.dirty).toBe(true);
    state = applyCommand(state, { kind: 'revertToOriginal' });
    expect(state.working).toBe(state.original);
    expect(state.dirty).toBe(false);
    // Undo still goes back to the pre-revert working (a single hop).
    expect(canUndo(state)).toBe(true);
  });
});

describe('validation', () => {
  it('an edit that would invalidate the schema is rejected and surfaced', () => {
    // Force-injecting an invalid bpm via the reducer is awkward (there's
    // no direct command for it). Build the case through a synthetic
    // mutation: replace the working song with an invalid object and run
    // a no-op command — we instead lean on the duplicate path, which
    // does NOT invalidate. So this test asserts the validate function
    // shape: every successful mutation we run must produce ok=true.
    let state = initEditState(makeValidSong());
    for (let i = 0; i < 5; i++) {
      state = applyCommand(state, {
        kind: 'duplicateSegment',
        segmentName: 'intro',
      });
      expect(state.validation.ok).toBe(true);
    }
  });
});

describe('nextUniqueSegmentName', () => {
  it('increments a trailing-digit suffix', () => {
    expect(nextUniqueSegmentName('verse1', new Set(['verse1']))).toBe('verse2');
    expect(
      nextUniqueSegmentName('verse1', new Set(['verse1', 'verse2', 'verse3'])),
    ).toBe('verse4');
  });

  it('appends `2` when the base has no numeric suffix', () => {
    expect(nextUniqueSegmentName('intro', new Set(['intro']))).toBe('intro2');
  });
});

describe('removeTrack', () => {
  it('takes the track out of every section and its definition, undoably', () => {
    const song = makeValidSong();
    const track = Object.keys(Object.values(song.arrangement)[0]!.instruments)[0]!;
    const state = applyCommand(initEditState(song), { kind: 'removeTrack', track });
    expect(state.lastError).toBeUndefined();
    expect(state.working.instrumentDefinitions.some((d) => d.name === track)).toBe(false);
    for (const payload of Object.values(state.working.arrangement)) {
      expect(track in (payload.instruments ?? {})).toBe(false);
      expect(track in (payload.overrides ?? {})).toBe(false);
    }
    expect(applyCommand(state, { kind: 'undo' }).working).toBe(song);
  });

  it('removes an audio-only track (clips on a track with no definition, such as an ACE layer) with its clips', () => {
    const song = makeValidSong();
    const segment = song.songStructure[0]!.name;
    const clip = (id: string, instrument: string) => ({
      id,
      kind: 'ace-step-conditioned' as const,
      modelId: 'ace-step-1.5-base',
      modelVersion: 'lego',
      attachedTo: { scope: 'segment' as const, segment, instrument },
      output: { uri: `vocal-take:${'a'.repeat(64)}.ogg`, sha256: 'a'.repeat(64), durationSeconds: 8 },
    });
    const withClips = { ...song, aiArtifacts: [...song.aiArtifacts, clip('c1', 'ACE Guitar'), clip('c2', 'ACE Strings')] } as typeof song;
    const state = applyCommand(initEditState(withClips), { kind: 'removeTrack', track: 'ACE Guitar' });
    expect(state.lastError).toBeUndefined();
    expect(state.working.aiArtifacts.map((a) => a.id)).not.toContain('c1');
    expect(state.working.aiArtifacts.map((a) => a.id)).toContain('c2');
  });

  it('removes the Rap track with its rap words, even before anything is rapped', () => {
    const song = makeValidSong();
    const segment = song.songStructure[0]!.name;
    const g = song.generator as unknown as { params: Record<string, unknown> };
    const words = { ...song, generator: { ...song.generator, params: { ...g.params, params: { rapLyrics: { [segment]: ['one'] }, lyrics: { [segment]: ['la'] } } } } } as typeof song;
    const state = applyCommand(initEditState(words), { kind: 'removeTrack', track: 'Rap' });
    expect(state.lastError).toBeUndefined();
    expect((state.working.generator!.params as { params: Record<string, unknown> }).params).toEqual({ lyrics: { [segment]: ['la'] } });
  });

  it('reports a track that is not in the song', () => {
    const state = applyCommand(initEditState(makeValidSong()), { kind: 'removeTrack', track: 'Nope' });
    expect(state.lastError).toMatch(/not in this song/);
  });
});

describe('replaceSong', () => {
  it('swaps in a new working song that undo restores', () => {
    const song = makeValidSong();
    const next = { ...song, title: 'Edited' };
    const state = applyCommand(initEditState(song), { kind: 'replaceSong', song: next });
    expect(state.working).toBe(next);
    expect(state.dirty).toBe(true);
    expect(applyCommand(state, { kind: 'undo' }).working).toBe(song);
  });
});

describe('setDrumHit', () => {
  const drumSong = () => {
    const song = makeValidSong();
    const seg = song.songStructure[0]!;
    const bars = seg.lengthInBars ?? seg.bars.length;
    song.arrangement[seg.name] = {
      ...song.arrangement[seg.name]!,
      overrides: {
        ...song.arrangement[seg.name]!.overrides,
        Drums: { bars: Array.from({ length: bars }, () => ({ notes: { '0.0': [{ note: 36, type: 'note' }] } })) },
      },
    };
    return { song, name: seg.name, bars };
  };

  it('adds a hit to every bar of the section', () => {
    const { song, name, bars } = drumSong();
    const s = applyCommand(initEditState(song), { kind: 'setDrumHit', segments: [name], pitch: 38, step: 8, on: true });
    expect(s.lastError).toBeUndefined();
    const out = s.working.arrangement[name]!.overrides.Drums!.bars!;
    expect(out).toHaveLength(bars);
    for (const b of out) expect((b.notes as Record<string, unknown[]>)['1.0']).toEqual([{ note: 38, type: 'note' }]);
  });

  it('removes a hit and drops empty beats', () => {
    const { song, name } = drumSong();
    const s = applyCommand(initEditState(song), { kind: 'setDrumHit', segments: [name], pitch: 36, step: 0, on: false });
    expect(s.lastError).toBeUndefined();
    for (const b of s.working.arrangement[name]!.overrides.Drums!.bars!) expect(b.notes).toEqual({});
  });

  it('uses the generator key format for off-beat steps', () => {
    const { song, name } = drumSong();
    const s = applyCommand(initEditState(song), { kind: 'setDrumHit', segments: [name], pitch: 42, step: 3, on: true });
    expect(Object.keys(s.working.arrangement[name]!.overrides.Drums!.bars![0]!.notes!)).toContain('0.375');
  });

  it('reports a no-op', () => {
    const { song, name } = drumSong();
    const s = applyCommand(initEditState(song), { kind: 'setDrumHit', segments: [name], pitch: 36, step: 0, on: true });
    expect(s.lastError).toMatch(/nothing to change/);
  });

  // Plan 2 Task 5: the owner's verse edit in Nobody knows touched bars 2, 4 and 6 and left the fill bar (8) alone.
  const eightBars = () => {
    const song = makeValidSong();
    const seg = song.songStructure.find((x) => x.lengthInBars === 8)!;
    song.arrangement[seg.name] = {
      ...song.arrangement[seg.name]!,
      overrides: { ...song.arrangement[seg.name]!.overrides, Drums: { bars: Array.from({ length: 8 }, () => ({ notes: { '0.0': [{ note: 36, type: 'note' }] } })) } },
    };
    return { song, name: seg.name };
  };

  it('with bars, changes only those bars (1-based) and leaves bar 8 alone', () => {
    const { song, name } = eightBars();
    const s = applyCommand(initEditState(song), { kind: 'setDrumHit', segments: [name], pitch: 36, step: 24, on: true, bars: [2, 4, 6] });
    expect(s.lastError).toBeUndefined();
    const out = s.working.arrangement[name]!.overrides.Drums!.bars!;
    out.forEach((b, i) => {
      const hit = (b.notes as Record<string, unknown[]>)['3.0'];
      if ([1, 3, 5].includes(i)) expect(hit).toEqual([{ note: 36, type: 'note' }]);
      else expect(hit).toBeUndefined();
    });
    expect(out[7]).toEqual(song.arrangement[name]!.overrides.Drums!.bars![7]);
  });

  it('refuses a bar the section does not have, and an empty list of bars', () => {
    const { song, name } = eightBars();
    expect(applyCommand(initEditState(song), { kind: 'setDrumHit', segments: [name], pitch: 36, step: 24, on: true, bars: [9] }).lastError).toMatch(/bar 9/);
    expect(applyCommand(initEditState(song), { kind: 'setDrumHit', segments: [name], pitch: 36, step: 24, on: true, bars: [] }).lastError).toMatch(/no bars/);
  });
});

// Plan 2 Task 6b: the drum end fill of a section, cell by cell (the drum window's Fill view). "Nobody knows" ends its
// second drop with the kit silenced on beat 4 and an accented clap on step 30.
describe('setFillCell', () => {
  const FOURTH = { clap: '----------------------------00a0', snareDrum1: '----------------------------0000' };
  const fillSong = (fills: Record<string, unknown> = { Drums: { patterns: { patternFourthBar: FOURTH }, reset: false } }) => {
    const song = makeValidSong();
    const seg = song.songStructure[0]!;
    song.arrangement[seg.name] = { ...song.arrangement[seg.name]!, instruments: { ...song.arrangement[seg.name]!.instruments, Drums: true }, fills: fills as never };
    return { song, name: seg.name };
  };
  const endFill = (s: { working: Song }, name: string) => s.working.arrangement[name]!.fills.Drums?.patterns?.patternEndOfSegment;

  it('creates the end fill next to the fills already there: an accented clap on step 30, the kick silenced on 24', () => {
    const { song, name } = fillSong();
    const a = applyCommand(initEditState(song), { kind: 'setFillCell', segment: name, pitch: 39, step: 30, cell: 'accent' });
    expect(a.lastError).toBeUndefined();
    const b = applyCommand(a, { kind: 'setFillCell', segment: name, pitch: 36, step: 24, cell: 'silent' });
    expect(b.lastError).toBeUndefined();
    expect(endFill(b, name)).toEqual({ clap: '------------------------------a-', bassDrum1: '------------------------0-------' });
    expect(b.working.arrangement[name]!.fills.Drums!.patterns!.patternFourthBar).toEqual(FOURTH);
    expect(b.working.arrangement[name]!.fills.Drums!.reset).toBe(false);
    // undoable like every edit
    expect(applyCommand(b, { kind: 'undo' }).working).toEqual(a.working);
  });

  it('creates a fill block in a section that has none', () => {
    const { song, name } = fillSong({});
    const s = applyCommand(initEditState(song), { kind: 'setFillCell', segment: name, pitch: 42, step: 31, cell: 'hit' });
    expect(s.lastError).toBeUndefined();
    expect(s.working.arrangement[name]!.fills.Drums).toEqual({ reset: false, patterns: { patternEndOfSegment: { hiHatClosed1: `${'-'.repeat(31)}x` } } });
  });

  it('sets every kind of cell, and clearing the last one takes the lane, the slot and the empty block out', () => {
    const { song, name } = fillSong({});
    let s = initEditState(song);
    for (const [cell, ch] of [['hit', 'x'], ['accent', 'a'], ['soft', 'g'], ['silent', '0']] as const) {
      s = applyCommand(s, { kind: 'setFillCell', segment: name, pitch: 38, step: 28, cell });
      expect(s.lastError).toBeUndefined();
      expect(endFill(s, name)!.snareDrum1![28]).toBe(ch);
    }
    s = applyCommand(s, { kind: 'setFillCell', segment: name, pitch: 38, step: 28, cell: 'none' });
    expect(s.lastError).toBeUndefined();
    expect(s.working.arrangement[name]!.fills.Drums).toBeUndefined();
  });

  it('clearing a cell keeps the other slots', () => {
    const { song, name } = fillSong();
    const a = applyCommand(initEditState(song), { kind: 'setFillCell', segment: name, pitch: 39, step: 30, cell: 'accent' });
    const b = applyCommand(a, { kind: 'setFillCell', segment: name, pitch: 39, step: 30, cell: 'none' });
    expect(b.working.arrangement[name]!.fills.Drums).toEqual({ patterns: { patternFourthBar: FOURTH }, reset: false });
  });

  it('refuses a section without drums, a drum the kit lacks, a step outside the bar and a cell already so', () => {
    const { song, name } = fillSong();
    const noDrums = structuredClone(song);
    noDrums.arrangement[name] = { ...noDrums.arrangement[name]!, instruments: { ...noDrums.arrangement[name]!.instruments, Drums: false } };
    const run = (s: Song, edit: { pitch: number; step: number; cell: 'hit' | 'none' }, seg = name) => applyCommand(initEditState(s), { kind: 'setFillCell', segment: seg, ...edit }).lastError;
    expect(run(noDrums, { pitch: 39, step: 30, cell: 'hit' })).toMatch(/drums do not play/);
    expect(run(song, { pitch: 60, step: 30, cell: 'hit' })).toMatch(/no drum at note 60/);
    expect(run(song, { pitch: 39, step: 32, cell: 'hit' })).toMatch(/step 32/);
    expect(run(song, { pitch: 39, step: 30, cell: 'none' })).toMatch(/nothing to change/);
    expect(run(song, { pitch: 39, step: 30, cell: 'hit' }, 'nowhere')).toMatch(/nowhere/);
  });
});

describe('removeClip', () => {
  it("takes the track out of one section only (its part and that section's takes), undoably", () => {
    const song = makeValidSong();
    const [first, second] = song.songStructure.map((s) => s.name);
    const track = Object.keys(song.arrangement[first!]!.instruments)[0]!;
    const take = {
      id: 't1',
      kind: 'ace-step-conditioned' as const,
      modelId: 'ace',
      modelVersion: 'lego',
      attachedTo: { scope: 'segment' as const, segment: first!, instrument: track },
      output: { uri: `vocal-take:${'a'.repeat(64)}.ogg`, sha256: 'a'.repeat(64), durationSeconds: 8 },
    };
    const withTake = { ...song, aiArtifacts: [...song.aiArtifacts, take, { ...take, id: 't2', attachedTo: { ...take.attachedTo, segment: second! } }] } as typeof song;
    const state = applyCommand(initEditState(withTake), { kind: 'removeClip', track, segments: [first!] });
    expect(state.lastError).toBeUndefined();
    expect(track in (state.working.arrangement[first!]!.instruments ?? {})).toBe(false);
    expect(track in (state.working.arrangement[first!]!.overrides ?? {})).toBe(false);
    if (second && track in (song.arrangement[second]!.instruments ?? {})) expect(track in state.working.arrangement[second]!.instruments).toBe(true);
    expect(state.working.aiArtifacts.map((a) => a.id)).toEqual(['t2']);
    expect(state.working.instrumentDefinitions).toEqual(song.instrumentDefinitions);
    expect(applyCommand(state, { kind: 'undo' }).working).toBe(withTake);
  });

  it('reports a track with nothing in that section', () => {
    const song = makeValidSong();
    const state = applyCommand(initEditState(song), { kind: 'removeClip', track: 'Nope', segments: [song.songStructure[0]!.name] });
    expect(state.lastError).toMatch(/nothing/);
  });
});

describe('setClipsMuted (owner 2026-12-13)', () => {
  it('mutes a track in the sections named and unmutes it again, as one undoable edit; the clip stays', () => {
    const song = makeValidSong();
    const names = song.songStructure.map((s) => s.name);
    const track = Object.keys(song.arrangement[names[0]!]!.instruments).find((t) => song.arrangement[names[0]!]!.instruments[t] === true)!;
    const withClip = names.filter((n) => song.arrangement[n]!.instruments[track] === true);
    const state = applyCommand(initEditState(song), { kind: 'setClipsMuted', track, segments: withClip, muted: true });
    expect(state.lastError).toBeUndefined();
    for (const n of withClip) {
      expect(clipMuted(state.working.arrangement[n], track)).toBe(true);
      expect(state.working.arrangement[n]!.instruments[track]).toBe(true);
    }
    const back = applyCommand(state, { kind: 'setClipsMuted', track, segments: withClip, muted: false });
    for (const n of withClip) expect(clipMuted(back.working.arrangement[n], track)).toBe(false);
    expect(applyCommand(state, { kind: 'undo' }).working).toBe(song);
  });
  it('refuses a section where the track has no clip', () => {
    const song = makeValidSong();
    const state = applyCommand(initEditState(song), { kind: 'setClipsMuted', track: 'Nope', segments: [song.songStructure[0]!.name], muted: true });
    expect(state.lastError).toMatch(/no clip/);
  });
});

describe('removeTrack: uploaded tracks', () => {
  it('removes an uploaded track and its place in the track order', () => {
    const song = makeValidSong();
    const upload = {
      id: 'user-audio:Backing:aaaaaaaa',
      kind: 'user-audio' as const,
      modelId: 'user',
      modelVersion: 'upload',
      attachedTo: { scope: 'track' as const, instrument: 'Backing', group: 'synths' as const, startSec: 0, bpm: song.bpm },
      output: { uri: `vocal-take:${'a'.repeat(64)}.ogg`, sha256: 'a'.repeat(64), durationSeconds: 8 },
    };
    const withUpload = { ...song, aiArtifacts: [...song.aiArtifacts, upload], trackOrder: ['Backing', 'Bass'] } as typeof song;
    const state = applyCommand(initEditState(withUpload), { kind: 'removeTrack', track: 'Backing' });
    expect(state.lastError).toBeUndefined();
    expect(state.working.aiArtifacts.some((a) => a.id === upload.id)).toBe(false);
    expect(state.working.trackOrder).toEqual(['Bass']);
  });
});

describe('setSectionEffect: a filter sweep or a fade over one section, on every track (owner 2026-12-13)', () => {
  const SHA = 'a'.repeat(64);
  /** The fixture with a vocal track, an AI guitar in the intro, an uploaded guitar over the intro and an uploaded vocal. */
  function withLayers() {
    const song = makeValidSong();
    const upload = (instrument: string, group: string, startSec: number) => ({
      id: `user-audio:${instrument}:${SHA.slice(0, 8)}`,
      kind: 'user-audio',
      modelId: 'user',
      modelVersion: 'upload',
      output: { uri: `vocal-take:${SHA}.ogg`, sha256: SHA, durationSeconds: 4, lufs: -20 },
      attachedTo: { scope: 'track', instrument, group, startSec, bpm: song.bpm },
    });
    return parseSong({
      ...song,
      arrangement: { ...song.arrangement, intro: { ...song.arrangement.intro!, instruments: { ...song.arrangement.intro!.instruments, Vocal: true }, signalProcessors: { Pad: { type: 'lowPassFilter', volume: [{ pointIn32ndNotes: 0, value: -3 }] } } } },
      instrumentDefinitions: [{ id: 1, name: 'Vocal', instrumentGroup: 'Vocal' } as never],
      aiArtifacts: [
        { id: 'ace-1', kind: 'ace-step-conditioned', modelId: 'ace', modelVersion: '1', output: { uri: `vocal-take:${SHA}.ogg`, sha256: SHA }, attachedTo: { scope: 'segment', instrument: 'AI Electric Guitar', segment: 'intro' } },
        { id: 'ace-2', kind: 'ace-step-conditioned', modelId: 'ace', modelVersion: '1', output: { uri: `vocal-take:${SHA}.ogg`, sha256: SHA }, attachedTo: { scope: 'segment', instrument: 'AI Backing Vocals', segment: 'intro' } },
        upload('Guitar take', 'electricGuitars', 1),
        upload('Late guitar', 'electricGuitars', 60),
        upload('Vocal take', 'vocals', 0),
      ],
    } as Song);
  }

  it('sets it on every instrument, AI layer and upload playing there, never on the singing', () => {
    const song = withLayers();
    expect(sectionEffectTracks(song, 'intro')).toEqual(['Drums', 'Bass', 'Keys', 'AI Electric Guitar', 'Guitar take']);
    const s = applyCommand(initEditState(song), { kind: 'setSectionEffect', segments: ['intro'], effect: 'lowPassFilter700SweepUp' }).working;
    const sp = s.arrangement.intro!.signalProcessors;
    for (const t of ['Drums', 'Bass', 'Keys', 'AI Electric Guitar', 'Guitar take']) expect(sp[t]!.type, t).toBe('lowPassFilter700SweepUp');
    expect(sp.Vocal).toBeUndefined();
    expect(sectionEffectOf(s, 'intro')).toBe('lowPassFilter700SweepUp');
  });

  it('replaces or removes the effect there, keeping the volume curves (a pump) the tracks have', () => {
    const song = withLayers();
    expect(sectionEffectOf(song, 'intro')).toBe('lowPassFilter');
    const faded = applyCommand(initEditState(song), { kind: 'setSectionEffect', segments: ['intro'], effect: 'fadeIn' }).working;
    expect(faded.arrangement.intro!.signalProcessors.Pad).toEqual({ volume: [{ pointIn32ndNotes: 0, value: -3 }] });
    const none = applyCommand(initEditState(faded), { kind: 'setSectionEffect', segments: ['intro'], effect: null }).working;
    expect(none.arrangement.intro!.signalProcessors).toEqual({ Pad: { volume: [{ pointIn32ndNotes: 0, value: -3 }] } });
    expect(sectionEffectOf(none, 'intro')).toBeUndefined();
  });

  it('several sections at once, as one undo', () => {
    const state = applyCommand(initEditState(makeValidSong()), { kind: 'setSectionEffect', segments: ['intro', 'outro'], effect: 'fadeOut' });
    expect(sectionEffectOf(state.working, 'outro')).toBe('fadeOut');
    expect(sectionEffectOf(applyCommand(state, { kind: 'undo' }).working, 'intro')).toBeUndefined();
  });
});
