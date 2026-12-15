// The AI producer's click paths (clickPaths.ts): every control they name is labelled in the Studio, every tool they
// cover is a real assistant tool, and the paths click what a person would.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import type { Song } from '@casperaki/song-schema/schemas';

import assistantTools from './assistantTools.json';
import type { ProducerSnapshot } from './bridge';
import { CLICK_PATHS, OFF_SCREEN_TOOLS, PRO_MODE_ON, PRO_STEP, sliderPresses, type Step } from './clickPaths';

const SRC = fileURLToPath(new URL('..', import.meta.url));

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return tsxFiles(path);
    return name.endsWith('.tsx') && !name.endsWith('.test.tsx') ? [path] : [];
  });
}

/** Every `data-producer="<label>"` and every `data-producer={cond ? '<a>' : '<b>'}` label in the Studio's components. */
function labelsInSource(): Set<string> {
  const labels = new Set<string>();
  for (const file of tsxFiles(SRC)) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/data-producer="([^"]+)"/gu)) labels.add(m[1]!);
    for (const m of text.matchAll(/data-producer=\{([^}]+)\}/gu)) for (const q of m[1]!.matchAll(/'([^']+)'/gu)) labels.add(q[1]!);
    // a component that labels its own buttons (Segmented producer="…")
    for (const m of text.matchAll(/\sproducer="([^"]+)"/gu)) labels.add(m[1]!);
  }
  return labels;
}

// A small song: three sections, a sung Vocal in verse1 and chorus1 (the Vocal's notes), Keys everywhere.
const bar = (notes: Record<string, unknown[]>) => ({ notes });
const song = {
  genre: 'brightPop',
  key: 'C',
  bpm: 120,
  songStructure: [{ name: 'verse1' }, { name: 'verse2' }, { name: 'chorus1' }],
  instrumentDefinitions: [
    { id: 'keys-1', name: 'Keys' },
    { id: 'v', name: 'Vocal' },
  ],
  arrangement: {
    verse1: { instruments: { Keys: true }, overrides: { Keys: { bars: [bar({ '0': [{ note: 60 }] })] }, Vocal: { bars: [bar({ '0': [{ note: 64 }] })] } } },
    verse2: { instruments: { Keys: true }, overrides: { Keys: { bars: [bar({ '0': [{ note: 60 }] })] } } },
    chorus1: { instruments: { Keys: true }, overrides: { Keys: { bars: [bar({ '0': [{ note: 60 }] })] }, Vocal: { bars: [bar({ '1': [{ note: 67 }] })] } } },
  },
} as unknown as Song;

const snap = (s: Song, more: Partial<ProducerSnapshot> = {}): ProducerSnapshot =>
  ({ songId: 'x', song: s, title: 't', pro: false, problems: {}, playing: false, settling: false, jobs: [], mixer: { muted: [], soloed: [] }, unsaved: false, ...more }) as ProducerSnapshot;

const targets = (steps: readonly Step[]) =>
  steps.map(
    (s) =>
      `${s.do} ${s.target.label}${s.target.key !== undefined ? `[${s.target.key}]` : ''}${'text' in s ? ` "${s.text}"` : ''}${'value' in s ? ` = ${s.value}` : ''}${s.do === 'press' ? ` ${s.key} x${s.times ?? 1}` : ''}`,
  );

// A song with drums, transitions and two vocal effects at one position (alternatives), one at another, for the new paths.
const fxArtifact = (id: string, segment: string, more: Record<string, unknown> = {}, fx: Record<string, unknown> = {}) => ({
  id,
  kind: 'vocal-fx',
  attachedTo: { scope: 'segment', segment, instrument: 'Vocal' },
  vocalFx: { effect: 'hardTune', words: 'la', startSec: 1, ...fx },
  ...more,
});
const studioSong = {
  ...song,
  genre: 'edm',
  songStructure: [{ name: 'verse1', lengthInBars: 2 }, { name: 'verse2', lengthInBars: 2 }, { name: 'chorus1', lengthInBars: 2 }, { name: 'bridge1', lengthInBars: 2 }],
  instrumentDefinitions: [...song.instrumentDefinitions, { id: 'drums-1', name: 'Drums' }],
  // Drums: a kick on beat 1 and a clap on beat 4 (step 24) in the first bar, the second bar empty; a percussion fill at
  // the end of each verse.
  arrangement: Object.fromEntries(
    Object.entries({ ...(song.arrangement as object), bridge1: { instruments: { Keys: true } } }).map(([name, sec]) => [
      name,
      {
        ...(sec as object),
        overrides: { ...((sec as { overrides?: object }).overrides ?? {}), Drums: { bars: [{ notes: { '0.0': [{ type: 'note', note: 36 }], '3.0': [{ type: 'note', note: 39 }] } }, { notes: {} }] } },
        ...(name.startsWith('verse') ? { transitions: { percussionFill: { type: 'percussionFill', placement: 'endOfSegment' } } } : {}),
      },
    ]),
  ),
  aiArtifacts: [
    fxArtifact('fx-a', 'chorus1', {}, { group: 'g1' }),
    fxArtifact('fx-b', 'chorus1', { muted: true }, { group: 'g1' }),
    fxArtifact('fx-c', 'verse1', { muted: true }),
    fxArtifact('fx-d', 'verse2', {}, { approved: true }),
  ],
} as unknown as Song;
// A song with drums playing in chorus1 and an end fill there already (Plan 2 Task 6b): a clap on step 30.
const fillSong = {
  ...studioSong,
  arrangement: {
    ...(studioSong.arrangement as object),
    chorus1: { ...(studioSong.arrangement as Record<string, object>).chorus1, instruments: { Keys: true, Drums: true }, fills: { Drums: { reset: false, patterns: { patternEndOfSegment: { clap: `${'-'.repeat(30)}x-` } } } } },
  },
} as unknown as Song;
// A song with written parts (Plan 2 Task 2): Keys plays C4 for a beat at bar 1 and E4 at beat 2 in verse1 (2 bars),
// nothing in verse2; Drums and a Vocal too.
const twoBars = [{ chords: ['C', 'C', 'C', 'C'] }, { chords: ['F', 'F', 'F', 'F'] }];
const partSong = {
  ...song,
  key: 'C',
  songStructure: [{ name: 'verse1', bars: twoBars }, { name: 'verse2', bars: twoBars }],
  instrumentDefinitions: [...song.instrumentDefinitions, { id: 'drums-1', name: 'Drums' }, { id: 'guitar-1', name: 'Guitar' }],
  arrangement: {
    verse1: {
      instruments: { Keys: true, Drums: true, Vocal: true },
      overrides: {
        Keys: { bars: [{ notes: { '0.0': [{ type: 'note', note: 60, duration: 1 }], '1.0': [{ type: 'note', note: 64, duration: 0.5 }] } }, { notes: {} }] },
        Drums: { bars: [{ notes: { '0.0': [{ type: 'note', note: 36 }] } }, { notes: {} }] },
      },
    },
    verse2: { instruments: {}, overrides: {} },
  },
} as unknown as Song;

// A song with snare rolls (Plan 2 Task 4): a 2-bar roll at the end of chorus1 (snare 1 on every 8th step), a 4-bar roll
// at 192 steps a bar into bar 9 of bridge2 (16 bars), none in verse1.
const lane = (hits: readonly number[], n: number) => Array.from({ length: n }, (_, i) => (hits.includes(i) ? 'x' : '0')).join('');
const barsOf = (n: number) => Array.from({ length: n }, () => ({ chords: ['C', 'C', 'C', 'C'] }));
const chorusRoll = {
  type: 'edmSnareDrumRoll', placement: 'endOfSegment', lengthInBars: 2,
  pattern: { snareDrum1: lane([0, 8, 16, 24, 32, 40, 48, 56], 64) },
  rise: { fromVelocity: 0.65, semitones: 7, toVelocity: 1 }, soundId: 'snare-a', soundId2: 'snare-b',
};
const bridgeRoll = {
  type: 'edmSnareDrumRoll', placement: 'endOfSegment', atBar: 9, lengthInBars: 4, stepsPerBar: 192,
  pattern: { snareDrum1: lane([0, 48, 96, 144, 600, 672, 760], 768) },
  rise: { fromVelocity: 0.6, semitones: 12, toVelocity: 1 }, soundId: 'snare-d', soundId2: 'snare-e',
};
const rollSong = {
  ...song,
  genre: 'edm',
  songStructure: [{ name: 'verse1', bars: barsOf(8) }, { name: 'chorus1', bars: barsOf(8) }, { name: 'bridge2', bars: barsOf(16) }],
  arrangement: {
    verse1: { instruments: { Keys: true }, transitions: {} },
    chorus1: { instruments: { Keys: true }, transitions: { edmSnareDrumRoll: chorusRoll } },
    bridge2: { instruments: { Keys: true }, transitions: { edmSnareDrumRoll: bridgeRoll } },
  },
} as unknown as Song;

const proMix = {
  tracks: [],
  buses: [{ bus: 'leadSynths', kind: 'group' as const, plugins: [{ slot: 1, name: 'Logical4', role: 'Glue.', params: [{ index: 0, name: 'Threshold', value: 0.3, shown: '-12 dB', standard: 0.3 }] }] }],
};

describe('the click paths', () => {
  it('every click path says in plain English how a person does it, naming the controls as they show on screen', () => {
    for (const [name, path] of Object.entries(CLICK_PATHS)) {
      expect(typeof path.how, name).toBe('string');
      expect(path.how.trim().length, name).toBeGreaterThan(20);
      // the producer's control labels (data-producer, e.g. "track-menu-open") are not what a viewer sees
      expect(path.how, name).not.toMatch(/\b[a-z]+-[a-z]+(?:-[a-z]+)*\b/u);
    }
  });

  it('the lyrics dialog\'s start button is named as it reads, Write lyrics', () => {
    expect(CLICK_PATHS.write_lyrics!.how).toMatch(/click Write lyrics, then Done/);
  });

  it('every label a click path uses exists as data-producer in apps/web/src', () => {
    const labels = labelsInSource();
    const used = new Set<string>();
    const args: Record<string, unknown> = {
      new_song: { genre: 'edm', key: 'Eb', bpm: 128, seed: 'seed-ieawq1' },
      play: { fromSection: 'verse1' },
      stop: {},
      loop_section: { section: 'verse1' },
      mute_track: { track: 'Keys' },
      unmute_track: { track: 'Keys' },
      solo_track: { track: 'Keys' },
      unsolo_track: { track: 'Keys' },
      change_sound: { track: 'Keys', soundId: 'k2', soundName: 'Grand' },
      new_pattern: { track: 'Keys' },
      add_track: { family: 'pad', sections: ['verse1'], soundId: 'pad-9' },
      remove_track: { track: 'Keys' },
      write_lyrics: { sectionKinds: ['verse'], about: 'rain' },
      sing: { sections: ['verse1'], singerId: 'singer-1' },
      save: {},
      export_audio: {},
      write_melody: {},
      new_melody: { section: 'verse1' },
      set_drum_hits: { sections: ['verse1'], drum: 'clap', steps: [26, 28], on: true },
      set_transition: { sections: ['verse1', 'verse2'], type: 'percussionFill', placement: 'endOfSegment', on: false },
      set_tightening: { on: false },
      set_vocal_fx: { id: 'fx-c', decision: 'approve' },
      set_bus_setting: { bus: 'leadSynths', slot: 1, param: 0, value: 0.4 },
      draw_notes: { track: 'Keys', section: 'verse1', notes: [{ start: 2, duration: 1, midi: 67 }] },
      delete_notes: { track: 'Keys', section: 'verse1', notes: [{ start: 0, midi: 60 }] },
      move_note: { track: 'Keys', section: 'verse1', from: { start: 0, midi: 60 }, to: { start: 0, duration: 1, midi: 62 } },
      copy_part: { track: 'Keys', from: 'verse1', to: ['verse2'], bars: 1 },
      set_roll: { section: 'chorus1', pattern: { snareDrum1: lane([0, 32], 64) }, rise: { fromVelocity: 0.6, semitones: 12, toVelocity: 1 }, soundId: 'snare-c', soundId2: 'snare-a' },
      bring_in_from_song: { project: 'bedec9e1c9f98954', vocals: true, userAudio: ['Vocal chops'] },
      set_fill_hits: { section: 'chorus1', hits: [{ drum: 'clap', step: 30, cell: 'accent' }] },
      reset_bus_setting: { bus: 'leadSynths', slot: 1, setting: 0 },
    };
    // Paths on the plain song (no melody to write over), the rest on the Studio song.
    const onPlain = new Set(['write_melody']);
    const onParts = new Set(['draw_notes', 'delete_notes', 'move_note', 'copy_part']);
    const onRolls = new Set(['set_roll']);
    const onFills = new Set(['set_fill_hits']);
    for (const [tool, path] of Object.entries(CLICK_PATHS)) {
      if (!(tool in args)) throw new Error(`The test has no arguments for the click path of ${tool}`);
      const s = onPlain.has(tool) ? ({ ...song, arrangement: { verse1: { instruments: { Keys: true } } } } as unknown as Song) : onParts.has(tool) ? partSong : onRolls.has(tool) ? rollSong : onFills.has(tool) ? fillSong : studioSong;
      for (const step of path.steps(args[tool], s)) used.add(step.target.label);
    }
    // The other branches of the paths that have them.
    for (const step of [
      ...CLICK_PATHS.set_drum_hits!.steps({ sections: ['verse1', 'verse2'], drum: 'clap', steps: [30], on: true }, studioSong),
      ...CLICK_PATHS.set_transition!.steps({ sections: ['chorus1'], type: 'riser', placement: 'endOfSegment', on: true }, studioSong),
      ...CLICK_PATHS.set_vocal_fx!.steps({ id: 'fx-a', decision: 'reject' }, studioSong),
      ...CLICK_PATHS.set_vocal_fx!.steps({ id: 'fx-b', decision: 'unmute' }, studioSong),
      ...CLICK_PATHS.set_vocal_fx!.steps({ id: 'fx-a', decision: 'mute' }, studioSong),
      ...CLICK_PATHS.set_drum_hits!.steps({ sections: ['verse1'], drum: 'clap', steps: [30], on: true }, studioSong),
      ...CLICK_PATHS.set_drum_hits!.steps({ sections: ['verse1'], drum: 'clap', steps: [30], on: true, bars: [2] }, studioSong),
      ...CLICK_PATHS.new_song!.steps({ genre: 'edm', key: 'Eb', bpm: 129 }, studioSong),
      ...CLICK_PATHS.set_transition!.steps({ sections: ['verse2', 'chorus1'], type: 'riser', placement: 'endOfSegment', on: true }, studioSong),
      ...CLICK_PATHS.set_transition!.steps({ sections: ['verse1'], type: 'percussionFill', placement: 'endOfSegment', on: true, soundId: 'pf-2', soundName: 'Big Fill' }, studioSong),
      ...PRO_MODE_ON,
    ]) {
      used.add(step.target.label);
    }
    expect([...used].filter((l) => !labels.has(l))).toEqual([]);
  });

  it('every tool in CLICK_PATHS and OFF_SCREEN_TOOLS is an assistant tool name', () => {
    const names = new Set<string>(assistantTools);
    expect([...Object.keys(CLICK_PATHS), ...OFF_SCREEN_TOOLS].filter((t) => !names.has(t))).toEqual([]);
    for (const [tool, path] of Object.entries(CLICK_PATHS)) expect(path.tool).toBe(tool);
  });

  it('covers the first episode’s tools and the controls the Nobody knows rebuild uses', () => {
    expect(Object.keys(CLICK_PATHS).sort()).toEqual(
      [
        'add_track', 'change_sound', 'export_audio', 'loop_section', 'mute_track', 'new_pattern', 'new_song', 'play', 'remove_track', 'save', 'sing', 'solo_track', 'stop', 'unmute_track', 'unsolo_track', 'write_lyrics',
        'write_melody', 'new_melody', 'set_drum_hits', 'set_transition', 'set_tightening', 'set_vocal_fx', 'set_bus_setting',
        'draw_notes', 'delete_notes', 'copy_part', 'set_roll', 'bring_in_from_song',
        'set_fill_hits', 'reset_bus_setting', 'move_note',
      ].sort(),
    );
  });

  it('change_sound clicks the track menu, Change sound, types in the search and picks the sound by key', () => {
    expect(targets(CLICK_PATHS.change_sound!.steps({ track: 'Keys', soundId: 'k2', soundName: 'Grand Piano' }, song))).toEqual([
      'rightClick track-header[Keys]',
      'click track-menu-change-sound',
      'click sounds-suit-song',
      'type sound-search "Grand Piano"',
      'click sound-use[k2]',
      'clickIfShown sound-use-anyway',
    ]);
  });

  it('change_sound on a song with no style skips the "Suits this song" filter (it only shows for a styled song)', () => {
    const { genre: _genre, ...unstyled } = song as unknown as Record<string, unknown>;
    expect(targets(CLICK_PATHS.change_sound!.steps({ track: 'Keys', soundId: 'k2', soundName: 'Grand Piano' }, unstyled as unknown as Song))).toEqual([
      'rightClick track-header[Keys]',
      'click track-menu-change-sound',
      'type sound-search "Grand Piano"',
      'click sound-use[k2]',
      'clickIfShown sound-use-anyway',
    ]);
  });

  it('write_lyrics refuses a sung section whose type cannot be told from its name', () => {
    const odd = structuredClone(song) as unknown as { songStructure: { name: string }[]; arrangement: Record<string, unknown> };
    odd.songStructure[0]!.name = 'Hook A';
    odd.arrangement['Hook A'] = odd.arrangement.verse1;
    expect(() => CLICK_PATHS.write_lyrics!.steps({}, odd as unknown as Song)).toThrow(/Hook A/u);
  });

  it('mute and solo click the button that does it (a track already muted has an Unmute button instead)', () => {
    expect(targets(CLICK_PATHS.mute_track!.steps({ track: 'Keys' }, song))).toEqual(['click track-mute[Keys]']);
    expect(targets(CLICK_PATHS.unmute_track!.steps({ track: 'Keys' }, song))).toEqual(['click track-unmute[Keys]']);
    expect(targets(CLICK_PATHS.solo_track!.steps({ track: 'Keys' }, song))).toEqual(['click track-solo[Keys]']);
    expect(targets(CLICK_PATHS.unsolo_track!.steps({ track: 'Keys' }, song))).toEqual(['click track-unsolo[Keys]']);
  });

  it('play from a section uses the section menu, which starts the playback there', () => {
    expect(targets(CLICK_PATHS.play!.steps({ fromSection: 'chorus1' }, song))).toEqual(['rightClick section[chorus1]', 'click section-play-from-here']);
    expect(targets(CLICK_PATHS.play!.steps({}, song))).toEqual(['click play']);
  });

  it('add_track picks a named sound in the Sound list, and leaves "Let Casperaki choose" without one', () => {
    expect(targets(CLICK_PATHS.add_track!.steps({ family: 'pad', sections: ['verse1'], soundId: 'pad-9' }, song))).toEqual([
      'rightClick track-header[Keys]',
      'hover track-menu-add-track',
      'click track-menu-add-midi-track',
      'click add-track-family[pad]',
      'select add-track-sound = pad-9',
      'click add-track-none',
      'click add-track-section[verse1]',
      'click add-track-confirm',
    ]);
  });

  it('add_track opens Add track from a track that has a row, picks the kind and exactly the named sections', () => {
    expect(targets(CLICK_PATHS.add_track!.steps({ family: 'pad', sections: ['verse1', 'chorus1'] }, song))).toEqual([
      'rightClick track-header[Keys]',
      'hover track-menu-add-track',
      'click track-menu-add-midi-track',
      'click add-track-family[pad]',
      'click add-track-none',
      'click add-track-section[verse1]',
      'click add-track-section[chorus1]',
      'click add-track-confirm',
    ]);
  });

  it('write_lyrics ticks the sung parts of the kinds asked (each verse its own, the others by kind) and types the topic', () => {
    expect(targets(CLICK_PATHS.write_lyrics!.steps({ sectionKinds: ['verse', 'chorus'], about: 'rain' }, song))).toEqual([
      'rightClick track-header[Vocal]',
      'click track-menu-write-lyrics',
      'click pick-none',
      'click section-kind[verse1]',
      'click section-kind[chorus]',
      'type lyrics-about "rain"',
      'click section-kinds-start',
      'click lyrics-done',
    ]);
    expect(targets(CLICK_PATHS.write_lyrics!.steps({}, song))).toEqual(['rightClick track-header[Vocal]', 'click track-menu-write-lyrics', 'click section-kinds-start', 'click lyrics-done']);
  });

  it('write_lyrics refuses a song with no melody and kinds that are not sung', () => {
    const bare = { ...song, arrangement: { verse1: { instruments: { Keys: true } } } } as unknown as Song;
    expect(() => CLICK_PATHS.write_lyrics!.steps({}, bare)).toThrow(/no melody/u);
    expect(() => CLICK_PATHS.write_lyrics!.steps({ sectionKinds: ['bridge'] }, song)).toThrow(/bridge/u);
  });

  it('sing picks the singer and exactly the named sections', () => {
    expect(targets(CLICK_PATHS.sing!.steps({ sections: ['chorus1'], singerId: 's9' }, song))).toEqual([
      'rightClick track-header[Vocal]',
      'click track-menu-sing',
      'click singer[s9]',
      'click pick-none',
      'click sing-section[chorus1]',
      'click sing-start',
    ]);
  });

  it('new_song types the seed under More options, picks the key and slides the tempo to the bpm', () => {
    expect(targets(CLICK_PATHS.new_song!.steps({ genre: 'edm', key: 'Eb', bpm: 128, seed: 'seed-ieawq1' }, song))).toEqual([
      'click songs',
      'click new-song',
      'click new-song-genre[edm]',
      'click new-song-more-options',
      'type new-song-seed "seed-ieawq1"',
      'select new-song-key = Eb',
      'slideTo new-song-tempo = 128',
      'click new-song-create',
    ]);
    // No seed: More options stays shut. (The presses are counted by the player from where the slider stands.)
    expect(targets(CLICK_PATHS.new_song!.steps({ genre: 'casperakiTechno', key: 'C', bpm: 125 }, song))).toEqual([
      'click songs',
      'click new-song',
      'click new-song-genre[casperakiTechno]',
      'select new-song-key = C',
      'slideTo new-song-tempo = 125',
      'click new-song-create',
    ]);
  });

  it('new_song refuses a tempo the genre\'s slider cannot reach, naming its range', () => {
    expect(() => CLICK_PATHS.new_song!.steps({ genre: 'casperakiTechno', key: 'Eb', bpm: 124 }, song)).toThrow(/125 to 138/u);
    expect(() => CLICK_PATHS.new_song!.steps({ genre: 'edm', key: 'Eb', bpm: 151 }, song)).toThrow(/115 to 150/u);
  });

  it('write_melody uses the Vocal track menu, and refuses a song that shows a melody', () => {
    const empty = { ...song, arrangement: { verse1: { instruments: { Keys: true } } } } as unknown as Song;
    expect(targets(CLICK_PATHS.write_melody!.steps({}, empty))).toEqual(['rightClick track-header[Vocal]', 'click track-menu-write-melody']);
    expect(() => CLICK_PATHS.write_melody!.steps({}, song)).toThrow(/melody already/u);
    // A new song's hidden melody counts as none.
    const hidden = { ...song, generator: { params: { params: { vocalMelody: false } } } } as unknown as Song;
    expect(targets(CLICK_PATHS.write_melody!.steps({}, hidden))).toHaveLength(2);
  });

  it('new_melody right-clicks the Vocal clip in the section and picks Change melody', () => {
    expect(targets(CLICK_PATHS.new_melody!.steps({ section: 'chorus1' }, song))).toEqual(['rightClick clip[Vocal/chorus1]', 'click track-menu-change-melody']);
    expect(() => CLICK_PATHS.new_melody!.steps({ section: 'nowhere' }, song)).toThrow(/nowhere/u);
  });

  it('set_drum_hits opens the Drums clip, clicks the cells and answers which sections the edit is for', () => {
    // One verse of two: this one only, asked after the first cell.
    expect(targets(CLICK_PATHS.set_drum_hits!.steps({ sections: ['verse1'], drum: 'clap', steps: [26, 28], on: true }, studioSong))).toEqual([
      'rightClick clip[Drums/verse1]',
      'click track-menu-open',
      'click drum-cell[39/26]',
      'click drum-scope-this',
      'click drum-cell[39/28]',
      'press clip-detail Escape x1',
    ]);
    // Both verses: all of them at once; the bridge (the only one of its kind) is not asked.
    expect(targets(CLICK_PATHS.set_drum_hits!.steps({ sections: ['verse1', 'verse2', 'bridge1'], drum: 'shaker', steps: [0], on: true }, studioSong))).toEqual([
      'rightClick clip[Drums/verse1]',
      'click track-menu-open',
      'click drum-cell[70/0]',
      'click drum-scope-all',
      'press clip-detail Escape x1',
      'rightClick clip[Drums/bridge1]',
      'click track-menu-open',
      'click drum-cell[70/0]',
      'press clip-detail Escape x1',
    ]);
    expect(() => CLICK_PATHS.set_drum_hits!.steps({ sections: ['verse1'], drum: 'cowbell', steps: [0], on: true }, studioSong)).toThrow(/cowbell/u);
    expect(() => CLICK_PATHS.set_drum_hits!.steps({ sections: ['verse1'], drum: 'clap', steps: [0], on: true }, song)).toThrow(/no Drums track/u);
  });

  it('set_drum_hits refuses a cell that already holds the asked state in the bar the grid shows, naming bar and step', () => {
    expect(() => CLICK_PATHS.set_drum_hits!.steps({ sections: ['verse1'], drum: 'clap', steps: [24], on: true }, studioSong)).toThrow(/verse1, bar 1 .*step 24 is on already/u);
    expect(() => CLICK_PATHS.set_drum_hits!.steps({ sections: ['verse1'], drum: 'clap', steps: [26], on: false }, studioSong)).toThrow(/step 26 is off already/u);
    // A step asked twice: the first click sets it in every bar, so the second would undo it.
    expect(() => CLICK_PATHS.set_drum_hits!.steps({ sections: ['verse1'], drum: 'shaker', steps: [4, 4], on: true }, studioSong)).toThrow(/step 4 is on already/u);
    // A part the grid shows from a later bar: its first bar with a hit is the one shown.
    const later = structuredClone(studioSong) as unknown as { arrangement: Record<string, { overrides: Record<string, { bars: { notes: Record<string, unknown[]> }[] }> }> };
    later.arrangement.verse1!.overrides.Drums!.bars[1]!.notes['1.0'] = [{ type: 'note', note: 70 }];
    expect(() => CLICK_PATHS.set_drum_hits!.steps({ sections: ['verse1'], drum: 'shaker', steps: [8], on: true }, later as unknown as Song)).toThrow(/bar 2 .*step 8 is on already/u);
    expect(() => CLICK_PATHS.set_drum_hits!.steps({ sections: ['chorus1'], drum: 'clap', steps: [8], on: true }, song)).toThrow();
  });

  it('set_drum_hits with bars picks each bar in the grid\'s bar choice and clicks the cells there (Plan 2 Task 5)', () => {
    expect(targets(CLICK_PATHS.set_drum_hits!.steps({ sections: ['verse1', 'verse2'], drum: 'bassDrum1', steps: [24, 28], on: true, bars: [1, 2] }, studioSong))).toEqual([
      'rightClick clip[Drums/verse1]',
      'click track-menu-open',
      'select drum-bar = 1',
      'click drum-cell[36/24]',
      'click drum-scope-all',
      'click drum-cell[36/28]',
      'select drum-bar = 2',
      'click drum-cell[36/24]',
      'click drum-cell[36/28]',
      'press clip-detail Escape x1',
    ]);
    // The grid shows the bar chosen: bar 1's clap at step 24 is on already, bar 2's is not.
    expect(() => CLICK_PATHS.set_drum_hits!.steps({ sections: ['verse1'], drum: 'clap', steps: [24], on: true, bars: [2, 1] }, studioSong)).toThrow(/verse1, bar 1 .*step 24 is on already/u);
    expect(targets(CLICK_PATHS.set_drum_hits!.steps({ sections: ['verse1'], drum: 'clap', steps: [24], on: true, bars: [2] }, studioSong))).toContain('select drum-bar = 2');
    expect(() => CLICK_PATHS.set_drum_hits!.steps({ sections: ['verse1'], drum: 'clap', steps: [24], on: true, bars: [3] }, studioSong)).toThrow(/verse1 has 2 bars/u);
  });

  it('bring_in_from_song opens Bring in from another song… in the Add track menu, picks the song by its id and ticks what to bring', () => {
    expect(targets(CLICK_PATHS.bring_in_from_song!.steps({ project: 'bedec9e1c9f98954', vocals: true, userAudio: ['Vocal chops', 'Guitar'] }, song))).toEqual([
      'click add-track',
      'click add-track-bring-in',
      'select bring-in-song = bedec9e1c9f98954',
      'waitFor bring-in-vocals',
      'click bring-in-vocals',
      'click bring-in-upload[Vocal chops]',
      'click bring-in-upload[Guitar]',
      'click bring-in-confirm',
    ]);
    expect(targets(CLICK_PATHS.bring_in_from_song!.steps({ project: 'bedec9e1c9f98954', vocals: false, userAudio: ['Guitar'] }, song))).toEqual([
      'click add-track',
      'click add-track-bring-in',
      'select bring-in-song = bedec9e1c9f98954',
      'waitFor bring-in-upload[Guitar]',
      'click bring-in-upload[Guitar]',
      'click bring-in-confirm',
    ]);
    expect(() => CLICK_PATHS.bring_in_from_song!.steps({ project: 'bedec9e1c9f98954', vocals: false, userAudio: [] }, song)).toThrow(/nothing/u);
    expect(() => CLICK_PATHS.bring_in_from_song!.steps({ project: 'Nobody knows', vocals: true, userAudio: [] }, song)).toThrow(/"Nobody knows" is not a project id/u);
    expect(CLICK_PATHS.bring_in_from_song!.check).toBe('exact');
  });

  it('set_transition removes or adds in the Transitions window, all of a kind together or one section at a time', () => {
    expect(targets(CLICK_PATHS.set_transition!.steps({ sections: ['verse1', 'verse2'], type: 'percussionFill', placement: 'endOfSegment', on: false }, studioSong))).toEqual([
      'rightClick section[verse1]',
      'click section-transitions',
      'click transitions-scope[all]',
      'click transition-remove[percussionFill]',
      'click transitions-done',
    ]);
    expect(targets(CLICK_PATHS.set_transition!.steps({ sections: ['verse2', 'chorus1'], type: 'riser', placement: 'endOfSegment', on: true }, studioSong))).toEqual([
      'rightClick section[verse2]',
      'click section-transitions',
      'click transitions-add[endOfSegment]',
      'click transitions-add-type[riser]',
      'click transitions-section[chorus1]',
      'click transitions-add[endOfSegment]',
      'click transitions-add-type[riser]',
      'click transitions-done',
    ]);
    // Remove takes it out where it is: a placement other than the one present, or none present, is refused.
    expect(() => CLICK_PATHS.set_transition!.steps({ sections: ['verse1'], type: 'percussionFill', placement: 'midSegment', on: false }, studioSong)).toThrow(/verse1 is at endOfSegment, not at midSegment/u);
    expect(() => CLICK_PATHS.set_transition!.steps({ sections: ['chorus1'], type: 'percussionFill', placement: 'endOfSegment', on: false }, studioSong)).toThrow(/none of chorus1/u);
  });

  it('set_transition with a sound picks it in the transition\'s Sound… picker, found by its name (Plan 2 Task 6b)', () => {
    const pick = ['click transition-sound[percussionFill]', 'click sounds-suit-song', 'type sound-search "Big Fill"', 'click transition-sound-use[pf-2]'];
    expect(targets(CLICK_PATHS.set_transition!.steps({ sections: ['verse1'], type: 'percussionFill', placement: 'endOfSegment', on: true, soundId: 'pf-2', soundName: 'Big Fill' }, studioSong))).toEqual([
      'rightClick section[verse1]',
      'click section-transitions',
      ...pick,
      'click transitions-done',
    ]);
    // All verses together; a transition not there yet is added first, then given the sound.
    expect(targets(CLICK_PATHS.set_transition!.steps({ sections: ['verse1', 'verse2'], type: 'percussionFill', placement: 'endOfSegment', on: true, soundId: 'pf-2', soundName: 'Big Fill' }, studioSong))).toEqual([
      'rightClick section[verse1]',
      'click section-transitions',
      'click transitions-scope[all]',
      ...pick,
      'click transitions-done',
    ]);
    expect(targets(CLICK_PATHS.set_transition!.steps({ sections: ['chorus1'], type: 'riser', placement: 'endOfSegment', on: true, soundId: 'r-2', soundName: 'Up' }, studioSong))).toEqual([
      'rightClick section[chorus1]',
      'click section-transitions',
      'click transitions-add[endOfSegment]',
      'click transitions-add-type[riser]',
      'click transition-sound[riser]',
      'click sounds-suit-song',
      'type sound-search "Up"',
      'click transition-sound-use[r-2]',
      'click transitions-done',
    ]);
    expect(() => CLICK_PATHS.set_transition!.steps({ sections: ['verse1'], type: 'percussionFill', placement: 'endOfSegment', on: true, soundId: 'pf-2' }, studioSong)).toThrow(/name/u);
    const same = structuredClone(studioSong) as unknown as { arrangement: Record<string, { transitions: Record<string, Record<string, unknown>> }> };
    same.arrangement.verse1!.transitions.percussionFill!.soundId = 'pf-2';
    expect(() => CLICK_PATHS.set_transition!.steps({ sections: ['verse1'], type: 'percussionFill', placement: 'endOfSegment', on: true, soundId: 'pf-2', soundName: 'Big Fill' }, same as unknown as Song)).toThrow(/plays pf-2 already/u);
  });

  it('set_fill_hits opens the drum window\'s Fill view and paints each cell with the cell kind chosen (Plan 2 Task 6b)', () => {
    const hits = [
      { drum: 'clap', step: 30, cell: 'accent' },
      { drum: 'bassDrum1', step: 24, cell: 'silent' },
      { drum: 'bassDrum1', step: 25, cell: 'silent' },
      { drum: 'clap', step: 31, cell: 'accent' },
    ];
    expect(targets(CLICK_PATHS.set_fill_hits!.steps({ section: 'chorus1', hits }, fillSong))).toEqual([
      'rightClick clip[Drums/chorus1]',
      'click track-menu-open',
      'click drum-view[fill]',
      'select fill-paint = accent',
      'click drum-cell[fill:39/30]',
      'click drum-cell[fill:39/31]',
      'select fill-paint = silent',
      'click drum-cell[fill:36/24]',
      'click drum-cell[fill:36/25]',
      'press clip-detail Escape x1',
    ]);
    expect(() => CLICK_PATHS.set_fill_hits!.steps({ section: 'chorus1', hits: [{ drum: 'clap', step: 30, cell: 'hit' }] }, fillSong)).toThrow(/hit already/u);
    expect(() => CLICK_PATHS.set_fill_hits!.steps({ section: 'chorus1', hits: [{ drum: 'cowbell', step: 3, cell: 'hit' }] }, fillSong)).toThrow(/cowbell/u);
    expect(() => CLICK_PATHS.set_fill_hits!.steps({ section: 'verse1', hits: [{ drum: 'clap', step: 3, cell: 'hit' }] }, fillSong)).toThrow(/drums do not play in verse1/u);
    expect(() => CLICK_PATHS.set_fill_hits!.steps({ section: 'chorus1', hits: [{ drum: 'clap', step: 3, cell: 'hit' }, { drum: 'clap', step: 3, cell: 'soft' }] }, fillSong)).toThrow(/twice/u);
  });

  it('reset_bus_setting opens the plugin from the mixer and presses the setting\'s Back to standard; its check wants the standard value exactly (Plan 2 Task 6b)', () => {
    expect(targets(CLICK_PATHS.reset_bus_setting!.steps({ bus: 'leadSynths', slot: 1, setting: 0 }, studioSong))).toEqual([
      'click mixer-insert[leadSynths/1]',
      'click pro-param-standard[0]',
      'click device-close',
    ]);
    const c = CLICK_PATHS.reset_bus_setting!.check;
    if (typeof c !== 'function') throw new Error('reset_bus_setting has no check function');
    const at = (v: number) => ({ ...proMix, buses: [{ ...proMix.buses[0]!, plugins: [{ ...proMix.buses[0]!.plugins[0]!, params: [{ ...proMix.buses[0]!.plugins[0]!.params[0]!, value: v }] }] }] });
    const args = { bus: 'leadSynths', slot: 1, setting: 0 };
    expect(c(snap(song, { mix: at(0.5) }), snap(song, { mix: at(0.3) }), args)).toBeNull();
    expect(c(snap(song, { mix: at(0.5) }), snap(song, { mix: at(0.3001) }), args)).toMatch(/not its standard value 0.3/u);
    expect(c(snap(song, { mix: at(0.5) }), snap(song), args)).toMatch(/no mix/u);
    expect(c(snap(song, { mix: at(0.5) }), snap({ ...song, bpm: 99 } as Song, { mix: at(0.3) }), args)).toMatch(/changed the song/u);
  });

  it('set_tightening clicks Tight/Loose, and refuses a switch already as asked', () => {
    expect(targets(CLICK_PATHS.set_tightening!.steps({ on: false }, studioSong))).toEqual(['click vocal-tightening']);
    expect(() => CLICK_PATHS.set_tightening!.steps({ on: true }, studioSong)).toThrow(/already/u);
  });

  it('set_vocal_fx uses the Vocal FX window controls for each decision it can make', () => {
    const open = ['rightClick track-header[Vocal]', 'click track-menu-vocal-fx'];
    const run = (id: string, decision: string) => targets(CLICK_PATHS.set_vocal_fx!.steps({ id, decision }, studioSong));
    expect(run('fx-c', 'approve')).toEqual([...open, 'click vocal-fx-toggle[fx-c]', 'clickIfShown vocal-fx-make-active-here', 'click vocal-fx-done']);
    expect(run('fx-a', 'mute')).toEqual([...open, 'click vocal-fx-toggle[fx-a]', 'click vocal-fx-done']);
    expect(run('fx-b', 'unmute')).toEqual([...open, 'click vocal-fx-choose[fx-b]', 'click vocal-fx-done']);
    expect(run('fx-a', 'reject')).toEqual([...open, 'click vocal-fx-delete[fx-a]', 'click vocal-fx-done']);
    expect(() => run('fx-a', 'approve')).toThrow(/plays already/u);
    expect(() => run('fx-b', 'reject')).toThrow(/Delete/u);
    expect(() => run('fx-c', 'unmute')).toThrow(/alternative/u);
    expect(() => run('fx-d', 'unapprove')).toThrow(/approval/u);
    expect(() => run('fx-z', 'approve')).toThrow(/fx-z/u);
  });

  it('set_bus_setting opens the plugin from the mixer, slides its Pro setting to the value and closes it', () => {
    expect(targets(CLICK_PATHS.set_bus_setting!.steps({ bus: 'leadSynths', slot: 1, param: 0, value: 0.32 }, studioSong))).toEqual([
      'click mixer-insert[leadSynths/1]',
      'slideTo pro-param[0] = 0.32',
      'click device-close',
    ]);
  });

  it('sliderPresses lands on the step nearest the value, from on or between steps', () => {
    expect(sliderPresses(0.3, 0.32, PRO_STEP)).toBe(4);
    expect(sliderPresses(0.3, 0.28, PRO_STEP)).toBe(-4);
    // 0.3333 is between steps: the browser puts it on the nearest one (0.335) and the arrows move from there.
    expect(sliderPresses(0.3333, 0.345, PRO_STEP)).toBe(2);
    expect(sliderPresses(0.3333, 0.32, PRO_STEP)).toBe(-3);
    // A tie goes up (0.3325 is step 66.5 → 67).
    expect(sliderPresses(0.3325, 0.335, PRO_STEP)).toBe(0);
    expect(sliderPresses(127, 128, 1)).toBe(1);
  });

  it('the set_bus_setting check reads the mix: within half a slider step, the song unchanged', () => {
    const c = CLICK_PATHS.set_bus_setting!.check;
    if (typeof c !== 'function') throw new Error('set_bus_setting has no check function');
    const at = (v: number) => ({ ...proMix, buses: [{ ...proMix.buses[0]!, plugins: [{ ...proMix.buses[0]!.plugins[0]!, params: [{ ...proMix.buses[0]!.plugins[0]!.params[0]!, value: v }] }] }] });
    const args = { bus: 'leadSynths', slot: 1, param: 0, value: 0.3333 };
    expect(c(snap(song, { mix: proMix }), snap(song, { mix: at(0.335) }), args)).toBeNull();
    expect(c(snap(song, { mix: proMix }), snap(song, { mix: at(0.34) }), args)).toMatch(/not 0.3333/u);
    expect(c(snap(song, { mix: proMix }), snap(song), args)).toMatch(/no mix/u);
    expect(c(snap(song, { mix: proMix }), snap({ ...song, bpm: 99 } as Song, { mix: at(0.335) }), args)).toMatch(/changed the song/u);
  });

  it('the checks: new_pattern needs changed notes', () => {
    const newPattern = CLICK_PATHS.new_pattern!.check;
    if (typeof newPattern !== 'function') throw new Error('new_pattern has no check function');
    expect(newPattern(snap(song), snap(song), { track: 'Keys' })).toMatch(/Keys/u);
    const changed = structuredClone(song) as unknown as { arrangement: Record<string, { overrides: Record<string, { bars: unknown[] }> }> };
    changed.arrangement.verse1!.overrides.Keys!.bars = [bar({ '0': [{ note: 62 }] })];
    expect(newPattern(snap(song), snap(changed as unknown as Song), { track: 'Keys' })).toBeNull();

  });

  it('the checks: write_lyrics and sing need a new running job of their kind; new_song a song of the genre', () => {
    const sing = CLICK_PATHS.sing!.check;
    if (typeof sing !== 'function') throw new Error('sing has no check function');
    const running = { id: 'j1', label: 'sing: Vocals', state: 'running' as const };
    expect(sing(snap(song), snap(song, { jobs: [running] }), { sections: ['verse1'], singerId: 's' })).toBeNull();
    expect(sing(snap(song, { jobs: [running] }), snap(song, { jobs: [running] }), { sections: ['verse1'], singerId: 's' })).toMatch(/queued/u);
    const lyrics = CLICK_PATHS.write_lyrics!.check;
    if (typeof lyrics !== 'function') throw new Error('write_lyrics has no check function');
    expect(lyrics(snap(song), snap(song, { jobs: [running] }), {})).toMatch(/queued/u);
    expect(lyrics(snap(song), snap(song, { jobs: [{ id: 'j2', label: 'writeLyrics: Lyrics', state: 'running' }] }), {})).toBeNull();
    const newSong = CLICK_PATHS.new_song!.check;
    if (typeof newSong !== 'function') throw new Error('new_song has no check function');
    const techno = { ...song, genre: 'techno', key: 'Am', bpm: 128, generator: { seed: 'seed-1' } } as unknown as Song;
    expect(newSong(snap(song), snap(techno, { songId: 'y' }), { genre: 'techno', key: 'Am', bpm: 128 })).toBeNull();
    expect(newSong(snap(song), snap(techno, { songId: 'y' }), { genre: 'techno', key: 'Am', bpm: 128, seed: 'seed-1' })).toBeNull();
    expect(newSong(snap(song), snap(techno, { songId: 'y' }), { genre: 'techno', key: 'Am', bpm: 128, seed: 'seed-2' })).toMatch(/seed-2/u);
    // An all-digit seed is sent as a number (song-schema seedValue), as the dialog sends it.
    const digits = { ...techno, generator: { seed: 12345 } } as unknown as Song;
    expect(newSong(snap(song), snap(digits, { songId: 'y' }), { genre: 'techno', key: 'Am', bpm: 128, seed: '12345' })).toBeNull();
    expect(newSong(snap(song), snap(techno, { songId: 'y' }), { genre: 'techno', key: 'Em', bpm: 128 })).toMatch(/Em/u);
    expect(newSong(snap(song), snap(techno, { songId: 'y' }), { genre: 'techno', key: 'Am', bpm: 130 })).toMatch(/130/u);
    expect(newSong(snap(song), snap(song, { songId: 'y' }), { genre: 'techno', key: 'Am', bpm: 128 })).toMatch(/techno/u);
    expect(newSong(snap(song), snap(techno), { genre: 'techno', key: 'Am', bpm: 128 })).toMatch(/new song/u);
    // Bright pop gives one of its variants by chance.
    expect(newSong(snap(song), snap({ ...song, genre: 'casperakiPopBubblegum' } as Song, { songId: 'y' }), { genre: 'brightPop', key: 'C', bpm: 120 })).toBeNull();
    expect(newSong(snap(song), snap({ ...song, genre: 'edm' } as Song, { songId: 'y' }), { genre: 'brightPop', key: 'C', bpm: 120 })).toMatch(/brightPop/u);
  });

  it('export_audio makes the mastered MP3 and downloads it, waiting as long as the mix takes to render', () => {
    expect(CLICK_PATHS.export_audio!.steps({}, {} as Song)).toEqual([
      { do: 'click', target: { label: 'export' } },
      { do: 'click', target: { label: 'export-format', key: 'mp3' } },
      { do: 'click', target: { label: 'export-make' } },
      { do: 'waitFor', target: { label: 'export-download-mastered' }, withinMs: 600_000 },
      { do: 'click', target: { label: 'export-download-mastered' } },
      { do: 'press', target: { label: 'export-download-mastered' }, key: 'Escape' },
    ]);
  });

  it('the kinds of check the brief asks for', () => {
    for (const t of ['change_sound', 'remove_track', 'write_melody', 'new_melody', 'set_drum_hits', 'set_transition', 'add_track', 'set_tightening', 'set_vocal_fx', 'set_fill_hits']) expect(CLICK_PATHS[t]!.check).toBe('exact');
    for (const t of ['play', 'stop', 'loop_section', 'export_audio']) expect(CLICK_PATHS[t]!.check).toBe('none');
    for (const t of ['new_pattern', 'new_song', 'write_lyrics', 'sing', 'mute_track', 'unmute_track', 'solo_track', 'unsolo_track', 'save', 'set_bus_setting', 'reset_bus_setting']) {
      expect(typeof CLICK_PATHS[t]!.check).toBe('function');
    }
  });

  it('the checks: mute, unmute, solo and unsolo read the mixer and leave the song as it was', () => {
    const fn = (tool: string) => {
      const c = CLICK_PATHS[tool]!.check;
      if (typeof c !== 'function') throw new Error(`${tool} has no check function`);
      return c;
    };
    const plain = snap(song);
    const muted = snap(song, { mixer: { muted: ['Keys'], soloed: [] } });
    const soloed = snap(song, { mixer: { muted: [], soloed: ['Keys'] } });
    expect(fn('mute_track')(plain, muted, { track: 'Keys' })).toBeNull();
    expect(fn('mute_track')(plain, plain, { track: 'Keys' })).toMatch(/Keys is not muted/u);
    expect(fn('unmute_track')(muted, plain, { track: 'Keys' })).toBeNull();
    expect(fn('unmute_track')(muted, muted, { track: 'Keys' })).toMatch(/Keys is still muted/u);
    expect(fn('solo_track')(plain, soloed, { track: 'Keys' })).toBeNull();
    expect(fn('solo_track')(plain, plain, { track: 'Keys' })).toMatch(/not soloed/u);
    expect(fn('unsolo_track')(soloed, plain, { track: 'Keys' })).toBeNull();
    expect(fn('unsolo_track')(soloed, soloed, { track: 'Keys' })).toMatch(/still soloed/u);
    expect(fn('mute_track')(plain, snap({ ...song, bpm: 99 } as Song, { mixer: { muted: ['Keys'], soloed: [] } }), { track: 'Keys' })).toMatch(/changed the song/u);
  });

  it('the save check: no unsaved edits, the song unchanged', () => {
    const c = CLICK_PATHS.save!.check;
    if (typeof c !== 'function') throw new Error('save has no check function');
    expect(c(snap(song, { unsaved: true }), snap(song), {})).toBeNull();
    expect(c(snap(song, { unsaved: true }), snap(song, { unsaved: true }), {})).toMatch(/unsaved/u);
    expect(c(snap(song, { unsaved: true }), snap({ ...song, bpm: 99 } as Song), {})).toMatch(/changed the song/u);
  });
});

describe('notes on a melodic track (Plan 2 Task 2)', () => {
  const open = ['rightClick clip[Keys/verse1]', 'click track-menu-open'];

  it('draw_notes opens the clip, sets the grid, and draws each note with one drag from inside its first grid cell to its end', () => {
    const steps = CLICK_PATHS.draw_notes!.steps({ track: 'Keys', section: 'verse1', notes: [{ start: 2, duration: 1, midi: 67 }, { start: 4.5, duration: 0.25, midi: 64 }] }, partSong);
    expect(targets(steps)).toEqual([...open, 'click roll-grid[16]', 'dragInRoll piano-roll', 'dragInRoll piano-roll', 'press clip-detail Escape x1']);
    expect(steps.filter((s) => s.do === 'dragInRoll')).toEqual([
      { do: 'dragInRoll', target: { label: 'piano-roll' }, from: { beat: 2.125, midi: 67 }, to: { beat: 3, midi: 67 } },
      { do: 'dragInRoll', target: { label: 'piano-roll' }, from: { beat: 4.625, midi: 64 }, to: { beat: 4.75, midi: 64 } },
    ]);
    expect(CLICK_PATHS.draw_notes!.check).toBe('exact');
  });

  it('draw_notes takes the 32nd-note grid for a note off the 16ths, and refuses what the roll cannot draw', () => {
    const steps = CLICK_PATHS.draw_notes!.steps({ track: 'Keys', section: 'verse1', notes: [{ start: 2.125, duration: 0.375, midi: 67 }] }, partSong);
    expect(targets(steps)).toContain('click roll-grid[32]');
    expect(steps.find((s) => s.do === 'dragInRoll')).toMatchObject({ from: { beat: 2.1875 }, to: { beat: 2.5 } });
    const draw = (notes: unknown, track = 'Keys', section = 'verse1') => () => CLICK_PATHS.draw_notes!.steps({ track, section, notes }, partSong);
    // the press would take the C4 lasting from beat 0 to 1, not draw
    expect(draw([{ start: 0.5, duration: 1, midi: 60 }])).toThrow(/covers/u);
    expect(draw([{ start: 0, duration: 1, midi: 36 }], 'Drums')).toThrow(/Drums/u);
    expect(draw([{ start: 0, duration: 1, midi: 60 }], 'Vocal')).toThrow(/Vocal/u);
    expect(draw([{ start: 0, duration: 1, midi: 60 }], 'Guitar')).toThrow(/strummed chords/u);
  });

  it('save clicks Save only when it shows: the autosave may have saved the song already (dress rehearsal of Plan 2)', () => {
    expect(CLICK_PATHS.save!.steps({}, song)).toEqual([{ do: 'clickIfShown', target: { label: 'save' }, withinMs: expect.any(Number) }]);
  });

  it('draw_notes draws a note off the grid on the grid, then types its exact start and length in the note properties (ruling of Task 6 review)', () => {
    const steps = CLICK_PATHS.draw_notes!.steps({ track: 'Keys', section: 'verse1', notes: [{ start: 2, duration: 1, midi: 67 }, { start: 4.5, duration: 0.3, midi: 64 }, { start: 5.75, duration: 0.2, midi: 64 }, { start: 6.1, duration: 0.5, midi: 65 }] }, partSong);
    const shown = steps.slice(2).map((s) => `${s.do} ${s.target.label}${'text' in s ? ` "${s.text}"` : ''}${'key' in s ? ` ${s.key}` : ''}${'from' in s ? ` ${s.from.beat}-${s.to.beat}` : ''}${'at' in s ? ` @${s.at.beat}` : ''}`);
    expect(shown).toEqual([
      'click roll-grid',
      'dragInRoll piano-roll 2.125-3',
      // 4.5 + 0.3: drawn 4.5 to 4.75 (16ths), then typed
      'dragInRoll piano-roll 4.625-4.75',
      'clickInRoll piano-roll @4.625',
      'type note-start "4.5"',
      'type note-length "0.3"',
      'press note-length Enter',
      'dragInRoll piano-roll 5.875-6',
      'clickInRoll piano-roll @5.875',
      'type note-start "5.75"',
      'type note-length "0.2"',
      'press note-length Enter',
      // a start off the grid: drawn from 6 (the grid step it falls in), then moved
      'dragInRoll piano-roll 6.125-6.5',
      'clickInRoll piano-roll @6.25',
      'type note-start "6.1"',
      'type note-length "0.5"',
      'press note-length Enter',
      'press clip-detail Escape',
    ]);
    const draw = (notes: unknown) => () => CLICK_PATHS.draw_notes!.steps({ track: 'Keys', section: 'verse1', notes }, partSong);
    expect(draw([{ start: 1, duration: 0, midi: 67 }])).toThrow(/lasts 0 beats/u);
    expect(draw([{ start: 1, duration: -0.3, midi: 67 }])).toThrow(/lasts -0.3 beats/u);
    expect(draw([{ start: 7.9, duration: 0.3, midi: 67 }])).toThrow(/ends at beat 8.2, past the end of verse1 \(beat 8\)/u);
  });

  it('draw_notes where the track has no clip opens an empty roll with Draw notes here (review round 1)', () => {
    const steps = CLICK_PATHS.draw_notes!.steps({ track: 'Keys', section: 'verse2', notes: [{ start: 0, duration: 1, midi: 60 }] }, partSong);
    expect(targets(steps).slice(0, 2)).toEqual(['rightClick empty-section[Keys/verse2]', 'click track-menu-draw-here']);
    // notes stored under a track switched off there are not a clip: the roll opens empty, and a press on them draws
    const hidden = {
      ...partSong,
      arrangement: { ...partSong.arrangement, verse2: { instruments: { Keys: false }, overrides: { Keys: { bars: [{ notes: { '0.0': [{ type: 'note', note: 60, duration: 4 }] } }] } } } },
    } as unknown as Song;
    const again = CLICK_PATHS.draw_notes!.steps({ track: 'Keys', section: 'verse2', notes: [{ start: 1, duration: 1, midi: 60 }] }, hidden);
    expect(targets(again).slice(0, 2)).toEqual(['rightClick empty-section[Keys/verse2]', 'click track-menu-draw-here']);
    expect(() => CLICK_PATHS.delete_notes!.steps({ track: 'Keys', section: 'verse2', notes: [{ start: 0, midi: 60 }] }, hidden)).toThrow(/no clip in verse2/u);
  });

  it('delete_notes refuses twins (two notes at one start and pitch), as the edit does', () => {
    const twin = {
      ...partSong,
      arrangement: {
        ...partSong.arrangement,
        verse1: { instruments: { Keys: true }, overrides: { Keys: { bars: [{ notes: { '0.0': [{ type: 'note', note: 60, duration: 1 }, { type: 'note', note: 60, duration: 2 }] } }, { notes: {} }] } } },
      },
    } as unknown as Song;
    expect(() => CLICK_PATHS.delete_notes!.steps({ track: 'Keys', section: 'verse1', notes: [{ start: 0, midi: 60 }] }, twin)).toThrow(/cannot be told apart/u);
  });

  it('delete_notes opens the clip, then clicks each note and presses Delete', () => {
    const steps = CLICK_PATHS.delete_notes!.steps({ track: 'Keys', section: 'verse1', notes: [{ start: 0, midi: 60 }, { start: 1, midi: 64 }] }, partSong);
    expect(targets(steps)).toEqual([...open, 'clickInRoll piano-roll', 'press piano-roll Delete x1', 'clickInRoll piano-roll', 'press piano-roll Delete x1', 'press clip-detail Escape x1']);
    expect(steps.filter((s) => s.do === 'clickInRoll')).toEqual([
      { do: 'clickInRoll', target: { label: 'piano-roll' }, at: { beat: 0.5, midi: 60 } },
      { do: 'clickInRoll', target: { label: 'piano-roll' }, at: { beat: 1.25, midi: 64 } },
    ]);
    expect(() => CLICK_PATHS.delete_notes!.steps({ track: 'Keys', section: 'verse1', notes: [{ start: 3, midi: 60 }] }, partSong)).toThrow(/no Keys note/u);
    expect(CLICK_PATHS.delete_notes!.check).toBe('exact');
  });
});

describe('move a note in the piano roll (Plan 2b Task 2)', () => {
  const open = ['rightClick clip[Keys/verse1]', 'click track-menu-open'];
  // partSong's Keys in verse1 (8 beats): C4 (60) from beat 0 for 1 beat, E4 (64) from beat 1 for half a beat; a G4
  // (67) added from beat 4 for 1 beat
  const three = {
    ...partSong,
    arrangement: {
      ...partSong.arrangement,
      verse1: {
        instruments: { Keys: true },
        overrides: { Keys: { bars: [{ notes: { '0.0': [{ type: 'note', note: 60, duration: 1 }], '1.0': [{ type: 'note', note: 64, duration: 0.5 }] } }, { notes: { '0.0': [{ type: 'note', note: 67, duration: 1 }] } }] } },
      },
    },
  } as unknown as Song;
  const move = (from: { start: number; midi: number }, to: { start: number; duration: number; midi: number }, s: Song = three) => CLICK_PATHS.move_note!.steps({ track: 'Keys', section: 'verse1', from, to }, s);

  it('moves a note up or down with one drag from its middle, after opening the clip and setting the grid', () => {
    const steps = move({ start: 0, midi: 60 }, { start: 0, duration: 1, midi: 62 });
    expect(targets(steps)).toEqual([...open, 'click roll-grid[16]', 'dragInRoll piano-roll', 'press clip-detail Escape x1']);
    expect(steps.find((s) => s.do === 'dragInRoll')).toEqual({ do: 'dragInRoll', target: { label: 'piano-roll' }, from: { beat: 0.5, midi: 60 }, to: { beat: 0.5, midi: 62 }, takesNote: true, gridBeats: 0.25 });
    expect(CLICK_PATHS.move_note!.check).toBe('exact');
  });

  it('moves a note in time with one drag on the grid its shift is on, its length kept', () => {
    const later = move({ start: 4, midi: 67 }, { start: 5.5, duration: 1, midi: 67 });
    expect(targets(later)).toEqual([...open, 'click roll-grid[16]', 'dragInRoll piano-roll', 'press clip-detail Escape x1']);
    expect(later.find((s) => s.do === 'dragInRoll')).toMatchObject({ from: { beat: 4.5, midi: 67 }, to: { beat: 6, midi: 67 }, takesNote: true, gridBeats: 0.25 });
    const by32nd = move({ start: 4, midi: 67 }, { start: 4.125, duration: 1, midi: 67 });
    expect(targets(by32nd)).toContain('click roll-grid[32]');
    expect(by32nd.find((s) => s.do === 'dragInRoll')).toMatchObject({ from: { beat: 4.5 }, to: { beat: 4.625 }, gridBeats: 0.125 });
  });

  it('types Start, Length and Pitch in the note fields where one drag cannot make the move', () => {
    const typed = (from: { start: number; midi: number }, to: { start: number; duration: number; midi: number }) =>
      move(from, to).slice(2).map((s) => `${s.do} ${s.target.label}${'text' in s ? ` "${s.text}"` : ''}${'key' in s ? ` ${s.key}` : ''}${'at' in s ? ` @${s.at.beat}/${s.at.midi}` : ''}`);
    const fields = (at: string, start: string, length: string, midi: string) => [`clickInRoll piano-roll @${at}`, `type note-start "${start}"`, `type note-length "${length}"`, `type note-pitch "${midi}"`, 'press note-pitch Enter', 'press clip-detail Escape'];
    // pitch and start together
    expect(typed({ start: 4, midi: 67 }, { start: 5, duration: 1, midi: 69 })).toEqual(fields('4.5/67', '5', '1', '69'));
    // a new length
    expect(typed({ start: 4, midi: 67 }, { start: 4, duration: 2, midi: 67 })).toEqual(fields('4.5/67', '4', '2', '67'));
    // a shift off every grid
    expect(typed({ start: 4, midi: 67 }, { start: 4.1, duration: 1, midi: 67 })).toEqual(fields('4.5/67', '4.1', '1', '67'));
    // past the note before it (a drag stops a grid step after the E4 at beat 1)
    expect(typed({ start: 4, midi: 67 }, { start: 1, duration: 1, midi: 67 })).toEqual(fields('4.5/67', '1', '1', '67'));
  });

  it('refuses a note that is not there, a target another note covers, and a move that moves nothing', () => {
    expect(() => move({ start: 3, midi: 60 }, { start: 0, duration: 1, midi: 62 })).toThrow('move_note: verse1 has no Keys note at 60 starting at beat 3');
    expect(() => move({ start: 4, midi: 67 }, { start: 1, duration: 1, midi: 64 })).toThrow(/the Keys note at 64 from beat 1 \(0.5 beats\) lies where the note would go/u);
    expect(() => move({ start: 4, midi: 67 }, { start: 0.5, duration: 1, midi: 60 })).toThrow(/note at 60 from beat 0/u);
    expect(() => move({ start: 4, midi: 67 }, { start: 4, duration: 1, midi: 67 })).toThrow(/there already/u);
    expect(() => move({ start: 4, midi: 67 }, { start: 7.5, duration: 1, midi: 67 })).toThrow(/past the end of verse1 \(beat 8\)/u);
    expect(() => CLICK_PATHS.move_note!.steps({ track: 'Drums', section: 'verse1', from: { start: 0, midi: 36 }, to: { start: 1, duration: 1, midi: 36 } }, partSong)).toThrow(/Drums/u);
    expect(() => CLICK_PATHS.move_note!.steps({ track: 'Keys', section: 'verse2', from: { start: 0, midi: 60 }, to: { start: 1, duration: 1, midi: 60 } }, partSong)).toThrow(/no clip in verse2/u);
  });
});

describe('copy a part to other sections (Plan 2 Task 3)', () => {
  it('copy_part right-clicks the source clip, Copy part to…, ticks the target sections and copies; checked exact', () => {
    const three = {
      ...partSong,
      songStructure: [...partSong.songStructure, { name: 'chorus1', bars: [...twoBars, ...twoBars] }],
      arrangement: { ...partSong.arrangement, chorus1: { instruments: {}, overrides: {} } },
    } as unknown as Song;
    expect(targets(CLICK_PATHS.copy_part!.steps({ track: 'Keys', from: 'verse1', to: ['verse2', 'chorus1'] }, three))).toEqual([
      'rightClick clip[Keys/verse1]',
      'click track-menu-copy-part',
      'click copy-part-section[verse2]',
      'click copy-part-section[chorus1]',
      'click copy-part-confirm',
    ]);
    expect(targets(CLICK_PATHS.copy_part!.steps({ track: 'Keys', from: 'verse1', to: ['verse2'], bars: 1 }, three))).toEqual([
      'rightClick clip[Keys/verse1]',
      'click track-menu-copy-part',
      'select copy-part-bars = 1',
      'click copy-part-section[verse2]',
      'click copy-part-confirm',
    ]);
    expect(CLICK_PATHS.copy_part!.check).toBe('exact');
  });

  it('copy_part refuses what the menu and the dialog cannot do', () => {
    const copy = (a: Record<string, unknown>) => () => CLICK_PATHS.copy_part!.steps({ track: 'Keys', from: 'verse1', to: ['verse2'], ...a }, partSong);
    // no clip to right-click: Keys is silent in verse2
    expect(copy({ from: 'verse2', to: ['verse1'] })).toThrow(/Keys has no clip in verse2/u);
    expect(copy({ track: 'Drums' })).toThrow(/Drums/u);
    expect(copy({ to: ['verse1'] })).toThrow(/verse1.*itself/u);
    expect(copy({ to: ['nowhere'] })).toThrow(/nowhere/u);
    expect(copy({ to: [] })).toThrow(/no section/u);
    expect(copy({ bars: 3 })).toThrow(/verse1 has 2 bars/u);
    // a part the engine expands itself: the menu item is disabled, with why
    const arp = {
      ...partSong,
      arrangement: { ...partSong.arrangement, verse1: { ...partSong.arrangement.verse1, overrides: { Keys: { bars: [{ notes: { '0.0': [{ type: 'EDMArpeggiator', chord: 'C', duration: 4 }] } }] } } } },
    } as unknown as Song;
    expect(() => CLICK_PATHS.copy_part!.steps({ track: 'Keys', from: 'verse1', to: ['verse2'] }, arp)).toThrow(/EDMArpeggiator/u);
  });
});

describe('set_roll (Plan 2 Task 4): the Roll panel in the Transitions window', () => {
  const open = (section: string, key = 'edmSnareDrumRoll') => [`rightClick section[${section}]`, 'click section-transitions', `click transition-roll-edit[${key}]`];

  it('sets both snares of a roll by its two lists, then applies', () => {
    expect(targets(CLICK_PATHS.set_roll!.steps({ section: 'chorus1', soundId: 'snare-c', soundId2: 'snare-a' }, rollSong))).toEqual([
      ...open('chorus1'),
      'select roll-sound[1] = snare-c',
      'select roll-sound[2] = snare-a',
      'click roll-apply',
      'click transitions-done',
    ]);
    // A snare it has already is not picked again.
    expect(targets(CLICK_PATHS.set_roll!.steps({ section: 'chorus1', soundId: 'snare-a', soundId2: 'snare-c' }, rollSong))).toEqual([
      ...open('chorus1'),
      'select roll-sound[2] = snare-c',
      'click roll-apply',
      'click transitions-done',
    ]);
    expect(CLICK_PATHS.set_roll!.check).toBe('exact');
  });

  it('a pattern clicks each step that differs, on both snares; a rise types the fields that differ', () => {
    const want = { snareDrum1: lane([0, 8, 16, 24, 32, 36, 40], 64), snareDrum2: lane([62, 63], 64) };
    expect(targets(CLICK_PATHS.set_roll!.steps({ section: 'chorus1', pattern: want, rise: { fromVelocity: 0.6, semitones: 7, toVelocity: 1 } }, rollSong))).toEqual([
      ...open('chorus1'),
      'click roll-step[snareDrum1:36]',
      'click roll-step[snareDrum1:48]',
      'click roll-step[snareDrum1:56]',
      'click roll-step[snareDrum2:62]',
      'click roll-step[snareDrum2:63]',
      'type roll-rise[from] "0.6"',
      'click roll-apply',
      'click transitions-done',
    ]);
  });

  it("bridge2's roll into bar 9: length and grid first (the panel re-grids the pattern), then the steps that still differ", () => {
    const want = lane([0, 8, 16, 24, 32, 34, 36, 38], 64);
    const steps = targets(CLICK_PATHS.set_roll!.steps({ section: 'bridge2', atBar: 9, lengthInBars: 2, stepsPerBar: 32, pattern: { snareDrum1: want } }, rollSong));
    // The last 2 bars at 192 (hits at 600, 672, 760 → 216, 288, 376 → on a 32nd only 216 and 288 = steps 36 and 48).
    expect(steps).toEqual([
      ...open('bridge2'),
      'select roll-length = 2',
      'select roll-steps = 32',
      ...[0, 8, 16, 24, 32, 34, 38, 48].map((i) => `click roll-step[snareDrum1:${i}]`),
      'click roll-apply',
      'click transitions-done',
    ]);
  });

  it('refuses what the panel cannot do: no roll there, a roll at another bar, a new length or grid without its pattern', () => {
    expect(() => CLICK_PATHS.set_roll!.steps({ section: 'verse1', soundId: 'snare-c' }, rollSong)).toThrow(/verse1/u);
    expect(() => CLICK_PATHS.set_roll!.steps({ section: 'bridge2', atBar: 5, soundId: 'snare-c' }, rollSong)).toThrow(/bar 9/u);
    expect(() => CLICK_PATHS.set_roll!.steps({ section: 'chorus1', lengthInBars: 1 }, rollSong)).toThrow(/pattern/u);
    expect(() => CLICK_PATHS.set_roll!.steps({ section: 'chorus1', pattern: { snareDrum1: lane([0], 10) } }, rollSong)).toThrow(/10.*64/u);
  });
});
