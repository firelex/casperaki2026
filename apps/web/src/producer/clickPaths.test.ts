// The AI producer's click paths (clickPaths.ts): every control they name is labelled in the Studio, every tool they
// cover is a real assistant tool, and the paths click what a person would.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import type { Song } from '@casperaki/song-schema/schemas';

import assistantTools from './assistantTools.json';
import type { ProducerSnapshot } from './bridge';
import { CLICK_PATHS, OFF_SCREEN_TOOLS, type Step } from './clickPaths';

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

const targets = (steps: readonly Step[]) => steps.map((s) => `${s.do} ${s.target.label}${s.target.key !== undefined ? `[${s.target.key}]` : ''}${'text' in s ? ` "${s.text}"` : ''}`);

describe('the click paths', () => {
  it('every label a click path uses exists as data-producer in apps/web/src', () => {
    const labels = labelsInSource();
    const used = new Set<string>();
    const args: Record<string, unknown> = {
      new_song: { genre: 'brightPop', key: 'C', bpm: 120 },
      play: { fromSection: 'verse1' },
      stop: {},
      loop_section: { section: 'verse1' },
      mute_track: { track: 'Keys' },
      unmute_track: { track: 'Keys' },
      solo_track: { track: 'Keys' },
      unsolo_track: { track: 'Keys' },
      change_sound: { track: 'Keys', soundId: 'k2', soundName: 'Grand' },
      new_pattern: { track: 'Keys' },
      add_track: { family: 'pad', sections: ['verse1'] },
      remove_track: { track: 'Keys' },
      write_lyrics: { sectionKinds: ['verse'], about: 'rain' },
      sing: { sections: ['verse1'], singerId: 'singer-1' },
      save: {},
      export_audio: {},
    };
    for (const [tool, path] of Object.entries(CLICK_PATHS)) {
      if (!(tool in args)) throw new Error(`The test has no arguments for the click path of ${tool}`);
      for (const step of path.steps(args[tool], song)) used.add(step.target.label);
    }
    expect([...used].filter((l) => !labels.has(l))).toEqual([]);
  });

  it('every tool in CLICK_PATHS and OFF_SCREEN_TOOLS is an assistant tool name', () => {
    const names = new Set<string>(assistantTools);
    expect([...Object.keys(CLICK_PATHS), ...OFF_SCREEN_TOOLS].filter((t) => !names.has(t))).toEqual([]);
    for (const [tool, path] of Object.entries(CLICK_PATHS)) expect(path.tool).toBe(tool);
  });

  it('covers the first episode’s tools', () => {
    expect(Object.keys(CLICK_PATHS).sort()).toEqual(
      ['add_track', 'change_sound', 'export_audio', 'loop_section', 'mute_track', 'new_pattern', 'new_song', 'play', 'remove_track', 'save', 'sing', 'solo_track', 'stop', 'unmute_track', 'unsolo_track', 'write_lyrics'].sort(),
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

  it('play from a section seeks there from the section menu, then presses Play', () => {
    expect(targets(CLICK_PATHS.play!.steps({ fromSection: 'chorus1' }, song))).toEqual(['rightClick section[chorus1]', 'click section-play-from-here', 'click play']);
    expect(targets(CLICK_PATHS.play!.steps({}, song))).toEqual(['click play']);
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

  it('new_song goes to the song list, opens New song, picks the genre and creates it', () => {
    expect(targets(CLICK_PATHS.new_song!.steps({ genre: 'techno', key: 'Am', bpm: 128 }, song))).toEqual([
      'click songs',
      'click new-song',
      'click new-song-genre[techno]',
      'click new-song-create',
    ]);
  });

  it('the checks: new_pattern needs changed notes, add_track one more track of the kind in exactly the named sections', () => {
    const newPattern = CLICK_PATHS.new_pattern!.check;
    if (typeof newPattern !== 'function') throw new Error('new_pattern has no check function');
    expect(newPattern(snap(song), snap(song), { track: 'Keys' })).toMatch(/Keys/u);
    const changed = structuredClone(song) as unknown as { arrangement: Record<string, { overrides: Record<string, { bars: unknown[] }> }> };
    changed.arrangement.verse1!.overrides.Keys!.bars = [bar({ '0': [{ note: 62 }] })];
    expect(newPattern(snap(song), snap(changed as unknown as Song), { track: 'Keys' })).toBeNull();

    const addTrack = CLICK_PATHS.add_track!.check;
    if (typeof addTrack !== 'function') throw new Error('add_track has no check function');
    const added = structuredClone(song) as unknown as { instrumentDefinitions: { id: string; name: string }[]; arrangement: Record<string, { instruments: Record<string, boolean> }> };
    added.instrumentDefinitions.push({ id: 'pad-1', name: 'Pad' });
    added.arrangement.verse1!.instruments.Pad = true;
    expect(addTrack(snap(song), snap(added as unknown as Song), { family: 'pad', sections: ['verse1'] })).toBeNull();
    expect(addTrack(snap(song), snap(added as unknown as Song), { family: 'pad', sections: ['verse1', 'chorus1'] })).toMatch(/chorus1/u);
    expect(addTrack(snap(song), snap(added as unknown as Song), { family: 'keys', sections: ['verse1'] })).toMatch(/keys/u);
    expect(addTrack(snap(song), snap(song), { family: 'pad', sections: ['verse1'] })).toMatch(/one more track/u);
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
    expect(newSong(snap(song), snap({ ...song, genre: 'techno' } as Song, { songId: 'y' }), { genre: 'techno', key: 'Am', bpm: 128 })).toBeNull();
    expect(newSong(snap(song), snap(song, { songId: 'y' }), { genre: 'techno', key: 'Am', bpm: 128 })).toMatch(/techno/u);
    expect(newSong(snap(song), snap({ ...song, genre: 'techno' } as Song), { genre: 'techno', key: 'Am', bpm: 128 })).toMatch(/new song/u);
    // Bright pop gives one of its variants by chance.
    expect(newSong(snap(song), snap({ ...song, genre: 'casperakiPopBubblegum' } as Song, { songId: 'y' }), { genre: 'brightPop', key: 'C', bpm: 120 })).toBeNull();
    expect(newSong(snap(song), snap({ ...song, genre: 'edm' } as Song, { songId: 'y' }), { genre: 'brightPop', key: 'C', bpm: 120 })).toMatch(/brightPop/u);
  });

  it('the kinds of check the brief asks for', () => {
    for (const t of ['change_sound', 'remove_track']) expect(CLICK_PATHS[t]!.check).toBe('exact');
    for (const t of ['play', 'stop', 'loop_section', 'export_audio']) expect(CLICK_PATHS[t]!.check).toBe('none');
    for (const t of ['new_pattern', 'add_track', 'new_song', 'write_lyrics', 'sing', 'mute_track', 'unmute_track', 'solo_track', 'unsolo_track', 'save']) {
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
