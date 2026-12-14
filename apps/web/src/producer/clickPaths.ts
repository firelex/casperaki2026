// The AI producer's click paths (docs/superpowers/specs/2026-12-14-ai-producer-episodes-design.md): for each song
// assistant tool the producer uses on screen, the clicks a person would make in the Studio to do the same thing, and
// what must be true afterwards. Nothing is faked: the producer (apps/producer/src/player.ts) moves the mouse to each
// labelled control (`data-producer="<label>"`, with `data-producer-key="<key>"` where there are several) and clicks it.
//
// Pure data and small functions: apps/producer imports this file by relative path from Node, so no React, vite or
// browser imports here (song-schema by subpath only).
//
// Where a tool's argument has no control in the Studio today, the path does what the Studio offers and its check
// checks only that (new_song's key and tempo, add_track's sound: see the notes on those paths).

import { GENRE_VARIANTS } from '@casperaki/song-schema/genres';
import { OWN_WORDS_TYPES } from '@casperaki/song-schema/section-types';
import type { Song } from '@casperaki/song-schema/schemas';

import type { ProducerSnapshot } from './bridge';

export type Target = { readonly label: string; readonly key?: string };
export type Step =
  | { readonly do: 'click'; readonly target: Target }
  | { readonly do: 'rightClick'; readonly target: Target }
  /** Click into the field, select what is in it and type the text over it. */
  | { readonly do: 'type'; readonly target: Target; readonly text: string }
  | { readonly do: 'waitFor'; readonly target: Target }
  | { readonly do: 'hover'; readonly target: Target; readonly ms: number }
  /** A question the Studio asks only in some cases (e.g. a sound that plays the part in another octave): clicked when
   *  it shows within `withinMs`, otherwise the path goes on. */
  | { readonly do: 'clickIfShown'; readonly target: Target; readonly withinMs: number };

/** A check: null when it holds, otherwise what is wrong. It reads the page before and after the steps. */
export type Check<A> = (before: ProducerSnapshot, after: ProducerSnapshot, args: A) => string | null;

export interface ClickPath<A> {
  readonly tool: string;
  /** The clicks, for these tool arguments on the page's current song. Throws when the song does not allow them. */
  steps(args: A, song: Song): readonly Step[];
  /** What must be true after the steps, compared with the dry run (Task 5). 'exact': page song deep-equals the dry run's song. */
  readonly check: 'exact' | 'none' | Check<A>;
}

const t = (label: string, key?: string): Target => (key === undefined ? { label } : { label, key });
const click = (label: string, key?: string): Step => ({ do: 'click', target: t(label, key) });
const rightClick = (label: string, key?: string): Step => ({ do: 'rightClick', target: t(label, key) });

/** The lead vocal's track name (types/song.ts LEAD_VOCAL_NAME). */
const VOCAL = 'Vocal';
/** How long a submenu trigger is hovered before its submenu is used. */
const SUBMENU_HOVER_MS = 500;
/** How long the change-sound dialog may take to ask about a sound that plays the part in another octave. */
const ASK_MS = 1500;

type Overrides = Record<string, { readonly bars?: readonly { readonly notes?: Record<string, readonly unknown[] | undefined> }[] }>;
type Section = { readonly instruments?: Record<string, boolean | undefined>; readonly overrides?: Overrides };
const sectionsOf = (song: Song): Record<string, Section | undefined> => song.arrangement as unknown as Record<string, Section | undefined>;

/** The tracks the Studio shows a row for: an instrument switched on or with a written part in some section. */
function rowTracks(song: Song): string[] {
  const arr = sectionsOf(song);
  return song.instrumentDefinitions
    .map((d) => d.name)
    .filter((name) => Object.values(arr).some((s) => s !== undefined && (s.instruments?.[name] === true || s.overrides?.[name] !== undefined)));
}

/** Whether a track has notes written in a section. */
function hasNotes(song: Song, section: string, track: string): boolean {
  const bars = sectionsOf(song)[section]?.overrides?.[track]?.bars ?? [];
  return bars.some((b) => Object.values(b.notes ?? {}).some((events) => (events ?? []).length > 0));
}

/** The track's written notes in every section, to compare. */
function partOf(song: Song, track: string): string {
  return JSON.stringify(song.songStructure.map((s) => sectionsOf(song)[s.name]?.overrides?.[track] ?? null));
}

/** The sections a track plays in (switched on or with a written part). */
function playsIn(song: Song, track: string): string[] {
  return song.songStructure.map((s) => s.name).filter((name) => {
    const sec = sectionsOf(song)[name];
    return sec !== undefined && (sec.instruments?.[track] === true || sec.overrides?.[track] !== undefined);
  });
}

/** A section's type from its name ("verse2" → "verse"), as the Write lyrics dialog tells it (MelodyDialog.tsx). */
function typeOfName(name: string): string {
  const type = /^([A-Za-z]+?)\d*$/u.exec(name)?.[1];
  if (type === undefined) throw new Error(`The section "${name}" has no type the Write lyrics dialog can tell from its name`);
  return type;
}
/** Write lyrics' entry for a section: a verse by its own name (each verse has its own words), others by type. */
const lyricsPartOf = (name: string) => (OWN_WORDS_TYPES.has(typeOfName(name)) ? name : typeOfName(name));

/** A track's kind from its name ("Keys 2" → keys), as @casperaki/arrangement's laneFamilyOf tells it from the lane base
 *  names (selection/index.ts LANE_BASE_NAME; the long brass lane "PopBrass Long" is brass too). The web cannot import
 *  the arrangement package, so the base names are listed here. */
const LANE_BASE_NAME: Readonly<Record<string, string>> = {
  drums: 'Drums',
  bass: 'Bass',
  keys: 'Keys',
  pad: 'Pad',
  guitar: 'Guitar',
  synths: 'Synths',
  pluckedSynths: 'PluckedSynths',
  popStrings: 'PopStrings',
  popBrass: 'PopBrass',
};
function familyOfTrack(name: string): string | undefined {
  const numbered = name.replace(/\s+\d+$/u, '');
  const base = numbered === 'PopBrass Long' ? 'PopBrass' : numbered;
  return Object.entries(LANE_BASE_NAME).find(([, b]) => b === base)?.[0];
}

/** A new running job whose label starts with the task kind (bridge.ts jobsOf: "<kind>: <title>"). */
function jobQueued(kind: string): Check<unknown> {
  return (before, after) => {
    const known = new Set(before.jobs.map((j) => j.id));
    const fresh = after.jobs.filter((j) => !known.has(j.id) && j.label.startsWith(`${kind}: `));
    if (fresh.length === 0) return `No ${kind} job was queued (jobs now: ${after.jobs.map((j) => `${j.label} [${j.state}]`).join(', ') || 'none'})`;
    if (fresh.some((j) => j.state === 'failed')) return `The ${kind} job failed at once`;
    return null;
  };
}

type TrackArgs = { readonly track: string };
type NoArgs = Record<string, never>;

/** A mixer button: page state only (the song must not change); the mixer must show the track in or out of the list. */
const mixerButton = (tool: string, label: string, list: 'muted' | 'soloed', on: boolean): ClickPath<TrackArgs> => ({
  tool,
  steps: (a) => [click(label, a.track)],
  check: ((before, after, a) => {
    const now = after.mixer[list];
    if (now.includes(a.track) !== on) return `${a.track} is ${on ? 'not' : 'still'} ${list} (${list}: ${now.join(', ') || 'none'})`;
    if (JSON.stringify(after.song) !== JSON.stringify(before.song)) return `${tool} changed the song`;
    return null;
  }) satisfies Check<TrackArgs>,
});

export const CLICK_PATHS: Readonly<Record<string, ClickPath<any>>> = {
  /** Key and tempo: the New song dialog's key is a list box and its tempo a slider, which the producer cannot set by
   *  clicking (Plan 2), so the song gets the genre's default tempo and C; the check checks the genre only. */
  new_song: {
    tool: 'new_song',
    steps: (a: { genre: string; key: string; bpm: number }) => [click('songs'), click('new-song'), click('new-song-genre', a.genre), click('new-song-create')],
    check: ((before, after, a) => {
      if (after.songId === before.songId) return `No new song is open (still ${after.songId})`;
      // A genre with variants (Bright pop) gives one of them by chance, as it does for a person.
      const allowed = GENRE_VARIANTS[a.genre]?.map((v) => v.genre) ?? [a.genre];
      const genre = after.song.genre;
      if (genre === undefined) return 'The new song has no genre';
      if (!allowed.includes(genre)) return `The new song is ${genre}, not ${allowed.join(' or ')}`;
      return null;
    }) satisfies Check<{ genre: string; key: string; bpm: number }>,
  } satisfies ClickPath<{ genre: string; key: string; bpm: number }>,
  /** Play from a section: the section menu's Play from here, which starts the playback there. Play without a section
   *  presses Play/Pause, which is labelled "play" only while the song is stopped. */
  play: {
    tool: 'play',
    steps: (a: { fromSection?: string }) =>
      a.fromSection !== undefined ? [rightClick('section', a.fromSection), click('section-play-from-here')] : [click('play')],
    check: 'none',
  } satisfies ClickPath<{ fromSection?: string }>,
  stop: { tool: 'stop', steps: () => [click('stop')], check: 'none' } satisfies ClickPath<NoArgs>,
  loop_section: {
    tool: 'loop_section',
    steps: (a: { section: string }) => [rightClick('section', a.section), click('section-loop')],
    check: 'none',
  } satisfies ClickPath<{ section: string }>,
  mute_track: mixerButton('mute_track', 'track-mute', 'muted', true),
  unmute_track: mixerButton('unmute_track', 'track-unmute', 'muted', false),
  solo_track: mixerButton('solo_track', 'track-solo', 'soloed', true),
  unsolo_track: mixerButton('unsolo_track', 'track-unsolo', 'soloed', false),
  /** `soundName` is the sound's name (search_sounds / get_track_options give it with the id): the dialog's search finds
   *  sounds by name, then the sound is picked by its id. The list starts with the sounds that suit the song's style:
   *  that filter is switched off so any sound of the kind can be found. */
  change_sound: {
    tool: 'change_sound',
    steps: (a: { track: string; soundId: string; soundName: string }, song) => {
      if (!a.soundName) throw new Error(`change_sound on ${a.track}: the sound's name is needed to search for ${a.soundId}`);
      return [
        rightClick('track-header', a.track),
        click('track-menu-change-sound'),
        // The filter shows only for a song with a style (SoundBrowser's songStyle).
        ...(song.genre !== undefined ? [click('sounds-suit-song')] : []),
        { do: 'type', target: t('sound-search'), text: a.soundName },
        click('sound-use', a.soundId),
        { do: 'clickIfShown', target: t('sound-use-anyway'), withinMs: ASK_MS },
      ];
    },
    check: 'exact',
  } satisfies ClickPath<{ track: string; soundId: string; soundName: string }>,
  new_pattern: {
    tool: 'new_pattern',
    steps: (a: TrackArgs) => [rightClick('track-header', a.track), click('track-menu-new-pattern')],
    check: ((before, after, a) => (partOf(before.song, a.track) === partOf(after.song, a.track) ? `The notes of ${a.track} did not change` : null)) satisfies Check<TrackArgs>,
  } satisfies ClickPath<TrackArgs>,
  /** The sound: the Add a track dialog offers it in a list box the producer cannot click through (Plan 2), so Casperaki
   *  chooses the sound; the check checks the kind and the sections. */
  add_track: {
    tool: 'add_track',
    steps: (a: { family: string; sections: readonly string[]; soundId?: string }, song) => {
      const anchor = rowTracks(song)[0];
      if (anchor === undefined) throw new Error('add_track: the song has no track to open the track menu on');
      return [
        rightClick('track-header', anchor),
        { do: 'hover', target: t('track-menu-add-track'), ms: SUBMENU_HOVER_MS },
        click('track-menu-add-midi-track'),
        click('add-track-family', a.family),
        click('add-track-none'),
        ...a.sections.map((s) => click('add-track-section', s)),
        click('add-track-confirm'),
      ];
    },
    check: ((before, after, a) => {
      const had = new Set(before.song.instrumentDefinitions.map((d) => d.name));
      const added = after.song.instrumentDefinitions.map((d) => d.name).filter((n) => !had.has(n));
      if (added.length !== 1) return `Expected one more track, found ${added.length} new (${added.join(', ') || 'none'})`;
      const name = added[0]!;
      const family = familyOfTrack(name);
      if (family !== a.family) return `The new track ${name} is ${family ?? 'of no known kind'}, not ${a.family}`;
      const plays = playsIn(after.song, name);
      const want = [...a.sections].sort();
      if (JSON.stringify([...plays].sort()) !== JSON.stringify(want)) return `The new track ${name} plays in ${plays.join(', ') || 'no section'}, not ${a.sections.join(', ')}`;
      return null;
    }) satisfies Check<{ family: string; sections: readonly string[]; soundId?: string }>,
  } satisfies ClickPath<{ family: string; sections: readonly string[]; soundId?: string }>,
  remove_track: {
    tool: 'remove_track',
    steps: (a: TrackArgs) => [rightClick('track-header', a.track), click('track-menu-delete'), click('delete-whole-track')],
    check: 'exact',
  } satisfies ClickPath<TrackArgs>,
  /** The dialog lists the sung parts (each verse by itself, the other kinds once); with kinds asked, exactly their
   *  parts are ticked. Without a topic the dialog keeps the one the song has. The Lyrics window it opens is closed at
   *  the end (an episode that wants to show the words coming in can wait before the next tool instead). */
  write_lyrics: {
    tool: 'write_lyrics',
    steps: (a: { sectionKinds?: readonly string[]; about?: string }, song) => {
      const sung = song.songStructure.map((s) => s.name).filter((n) => hasNotes(song, n, VOCAL));
      // With nothing sung the Studio starts the task without its dialog, and the writer refuses a song with no melody.
      if (sung.length === 0) throw new Error('write_lyrics: the song has no melody to write lyrics for (no Vocal notes)');
      const parts = [...new Set(sung.map(lyricsPartOf))];
      const pick: Step[] = [];
      if (a.sectionKinds !== undefined) {
        const chosen = parts.filter((p) => a.sectionKinds!.includes(typeOfName(p)));
        const missing = a.sectionKinds.filter((k) => !parts.some((p) => typeOfName(p) === k));
        if (missing.length > 0) throw new Error(`write_lyrics: the song sings no ${missing.join(', ')} (sung: ${sung.join(', ')})`);
        pick.push(click('pick-none'), ...chosen.map((p) => click('section-kind', p)));
      }
      return [
        rightClick('track-header', VOCAL),
        click('track-menu-write-lyrics'),
        ...pick,
        ...(a.about !== undefined ? [{ do: 'type', target: t('lyrics-about'), text: a.about } as const] : []),
        click('section-kinds-start'),
        // The Lyrics window opens as the writing starts (the words come in there); Done closes it for the next tool.
        click('lyrics-done'),
      ];
    },
    check: jobQueued('writeLyrics'),
  } satisfies ClickPath<{ sectionKinds?: readonly string[]; about?: string }>,
  sing: {
    tool: 'sing',
    steps: (a: { sections: readonly string[]; singerId: string }) => [
      rightClick('track-header', VOCAL),
      click('track-menu-sing'),
      click('singer', a.singerId),
      click('pick-none'),
      ...a.sections.map((s) => click('sing-section', s)),
      click('sing-start'),
    ],
    check: jobQueued('sing'),
  } satisfies ClickPath<{ sections: readonly string[]; singerId: string }>,
  /** The Save button shows while the song has unsaved edits. Saving leaves none and does not change the song. */
  save: {
    tool: 'save',
    steps: () => [click('save')],
    check: ((before, after) => {
      if (after.unsaved) return 'The song still has unsaved edits';
      if (JSON.stringify(after.song) !== JSON.stringify(before.song)) return 'Saving changed the song';
      return null;
    }) satisfies Check<NoArgs>,
  } satisfies ClickPath<NoArgs>,
  /** Opens the export window, as the tool says. */
  export_audio: { tool: 'export_audio', steps: () => [click('export')], check: 'none' } satisfies ClickPath<NoArgs>,
};

/** Tools the producer may use with nothing shown (they only read). */
export const OFF_SCREEN_TOOLS: readonly string[] = [
  'get_song',
  'get_track_options',
  'search_sounds',
  'get_drum_kit',
  'read_guide',
  'explain_chords',
  'explain_melody',
  'explain_section',
  'get_part',
  'get_levels',
  'list_singers',
  'list_jobs',
];
