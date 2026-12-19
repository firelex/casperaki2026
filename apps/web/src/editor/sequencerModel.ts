/**
 * Sequencer model: a song flattened onto one timeline, for the sequencer
 * view. Sections become consecutive spans of bars; every instrument becomes
 * a track holding one clip per section it plays in, with the clip's notes
 * placed in beats from the start of the song. Pure, so it can be tested.
 */

import type { AIArtifact, Song } from '@casperaki/song-schema';
import { VOCAL_FX_KIND } from '@casperaki/song-schema/vocal-fx';
import { RAP_TRACK } from '@casperaki/song-schema/ace-layer';
import { chopOverlaps } from '@casperaki/song-schema/schemas';
import { choppedSections, isUserAudioFresh, userAudioTracks, userAudioWindow, type UserAudioGroup } from '@casperaki/song-schema/user-audio';
import { beatsPerBar, timeSignatureOf, type TimeSignature } from '@casperaki/song-schema/time-signature';

import { LEAD_VOCAL_NAME } from '../types/song';
import { audioOnlyTracks } from './audioOnlyTracks';
import { rapLyricsIn, takeKey } from './singing';
import { sectionColor } from './sectionColor';

/** A transcribed note (an uploaded vocal) is placed on sixteenths: four a beat in every metre. */
const SIXTEENTHS_PER_BEAT = 4;

export interface SeqSection {
  readonly name: string;
  readonly kind: string;
  readonly startBar: number;
  readonly bars: number;
  readonly color: string;
  /** Chord symbols per bar (one list per bar, one entry per beat or change). */
  readonly chordsByBar: readonly (readonly string[])[];
}

export interface SeqNote {
  /** Beats from the start of the song. */
  readonly start: number;
  /** Length in beats (events without one get a short default). */
  readonly length: number;
  /** MIDI pitch, or null for events without a pitch we can show (strums, guitar patterns). */
  readonly pitch: number | null;
  /** 'chord': one note of a chord event (all its notes share start and length). */
  readonly kind: 'note' | 'chord' | 'other';
  /** Chord symbol (chord notes) or sung word (vocal notes), when there is one. */
  readonly label?: string;
  /** 0..127, when known (the engine's resolved notes). */
  readonly velocity?: number;
}

export interface SeqClip {
  readonly section: number;
  readonly startBar: number;
  readonly bars: number;
  readonly notes: readonly SeqNote[];
  /** A sung take whose section changed since it was sung: drawn greyed ("not sung"). */
  readonly stale?: boolean;
  /** Every take of the clip is muted (by the user, or under a rap): drawn greyed, silent. */
  readonly muted?: boolean;
  /** Its singing is replaced by vocal chops (Turn into vocal chops): drawn greyed, flagged "Chopped", silent. */
  readonly chopped?: boolean;
  /** Vocal chops play under its singing (Add vocal chops): flagged "+ Chops". */
  readonly withChops?: boolean;
  /** Words to show on the clip (the Rap track: the section's rap words). */
  readonly text?: readonly string[];
  /** Words only, nothing rapped there yet: drawn faint. */
  readonly wordsOnly?: boolean;
}

export interface SeqTrack {
  readonly name: string;
  readonly color: string;
  readonly isDrums: boolean;
  /** Sung parts: the engine does not sing yet, so their notes are read from the song (with the words). */
  readonly isVocal: boolean;
  /** Only sung audio, no instrument and no notes (ad-libs): its clips are the takes. */
  readonly audioOnly?: boolean;
  /** An uploaded or recorded track: one clip from startSec (seconds; may be negative) through its group bus; stale when
   *  the song's tempo changed since it was added (it is not played). */
  readonly userAudio?: {
    readonly group: UserAudioGroup;
    readonly startSec: number;
    /** The file's length; the clip plays it from offsetSec for lengthSec (trimmed), with its fades. */
    readonly durationSec: number;
    readonly offsetSec: number;
    readonly lengthSec: number;
    readonly fadeInSec: number;
    readonly fadeOutSec: number;
    readonly stale: boolean;
    /** A section's vocal chops track: the section, and its single chops (where each starts in the file and how long it
     *  is, seconds; its word; muted or not), absent on chops made before they were listed. */
    readonly chopsOf?: string;
    readonly chops?: readonly { readonly key: string; readonly atSec: number; readonly lengthSec: number; readonly word: string; readonly muted: boolean; readonly overlap: boolean }[];
  };
  /** No audio at all yet (the Rap track after Write rap lyrics, before Rap): no mixer strip. */
  readonly wordsOnly?: boolean;
  readonly clips: readonly SeqClip[];
  /** Pitch range over all notes (for vertical placement); null when no pitched notes. */
  readonly pitchRange: { readonly low: number; readonly high: number } | null;
}

export interface SequencerModel {
  /** The song's metre (timeSignatureOf: common time when the song file names none). */
  readonly timeSignature: TimeSignature;
  /** Beats (quarter notes) in each of its bars: 4 in common time, 3 in three-four and six-eight. Every position on the
   *  timeline is in beats. */
  readonly beatsPerBar: 3 | 4;
  readonly sections: readonly SeqSection[];
  readonly totalBars: number;
  readonly tracks: readonly SeqTrack[];
}

const NOTE_RE = /^([A-Ga-g])([#b]?)(-?\d+)$/u;
const PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** MIDI number of a note reference (number, or a name like "C#3"). */
export function noteToMidi(note: unknown): number | null {
  if (typeof note === 'number' && Number.isFinite(note)) return note;
  if (typeof note !== 'string') return null;
  const m = NOTE_RE.exec(note);
  if (!m) return null;
  let pc = PC[m[1]!.toUpperCase()]!;
  if (m[2] === '#') pc += 1;
  else if (m[2] === 'b') pc -= 1;
  return (Number.parseInt(m[3]!, 10) + 1) * 12 + pc;
}

const CHORD_RE = /^([A-G])([#b]?)(.*)$/u;

/**
 * The pitches of a chord symbol (C, Am, F#m7, Gsus4, Bdim, Cmaj7…), in the
 * octave a chord event of `chordType` plays in. For display (piano roll);
 * null when the symbol isn't one we read.
 */
export function chordPitches(symbol: string, chordType?: string): number[] | null {
  const m = CHORD_RE.exec(symbol.split('/')[0]!.trim());
  if (!m) return null;
  let root = PC[m[1]!]!;
  if (m[2] === '#') root += 1;
  else if (m[2] === 'b') root -= 1;
  const q = m[3]!;
  const minor = /^m(?!aj)/u.test(q) || q.startsWith('min');
  const third = q.includes('sus2') ? 2 : q.includes('sus') ? 5 : minor || q.includes('dim') ? 3 : 4;
  const fifth = q.includes('dim') ? 6 : q.includes('aug') || q.includes('+') ? 8 : 7;
  const iv = [0, third, fifth];
  if (q.includes('maj7')) iv.push(11);
  else if (/7/u.test(q)) iv.push(q.includes('dim') ? 9 : 10);
  if (/9/u.test(q)) iv.push(14);
  const octave = chordType?.includes('twoOctave') ? 36 : chordType?.toLowerCase().includes('octavelow') ? 48 : 60;
  return iv.map((i) => octave + ((root + 12) % 12) + i);
}

/** General MIDI drum names, for the drum editor. */
const GM_DRUMS: Record<number, string> = {
  35: 'Kick 2', 36: 'Kick', 37: 'Side stick', 38: 'Snare', 39: 'Clap', 40: 'Snare 2', 41: 'Low tom 2',
  42: 'Closed hat', 43: 'Low tom', 44: 'Pedal hat', 45: 'Mid tom 2', 46: 'Open hat', 47: 'Mid tom',
  48: 'High tom 2', 49: 'Crash', 50: 'High tom', 51: 'Ride', 52: 'China', 53: 'Ride bell', 54: 'Tambourine',
  55: 'Splash', 56: 'Cowbell', 57: 'Crash 2', 59: 'Ride 2', 60: 'High bongo', 61: 'Low bongo', 62: 'Conga mute',
  63: 'Conga high', 64: 'Conga low', 69: 'Cabasa', 70: 'Shaker', 75: 'Claves', 76: 'Wood block', 81: 'Triangle',
};
/**
 * The playback engine's drum kit, top to bottom as in a DAW drum editor:
 * cymbals, hats, toms, percussion, snares, kicks. Note numbers as the
 * engine maps them (packages/engine-adapter DRUM_MIDI).
 */
export const DRUM_KIT: readonly { readonly pitch: number; readonly name: string }[] = [
  { pitch: 49, name: 'Crash' },
  { pitch: 57, name: 'Crash 2' },
  { pitch: 51, name: 'Ride' },
  { pitch: 46, name: 'Open hat' },
  { pitch: 42, name: 'Closed hat' },
  { pitch: 44, name: 'Closed hat 2' },
  { pitch: 50, name: 'Tom 1' },
  { pitch: 47, name: 'Tom 2' },
  { pitch: 43, name: 'Tom 3' },
  { pitch: 70, name: 'Shaker' },
  { pitch: 39, name: 'Clap' },
  { pitch: 31, name: 'Snap' },
  { pitch: 38, name: 'Snare' },
  { pitch: 40, name: 'Snare 2' },
  { pitch: 36, name: 'Kick' },
  { pitch: 35, name: 'Kick 2' },
];

/** Drum note → kit part (engine drum role), as the engine adapter maps them (the pedal hi-hat is not played). */
export const DRUM_ROLE_BY_PITCH: ReadonlyMap<number, string> = new Map([
  [36, 'bassDrum1'], [35, 'bassDrum2'], [38, 'snareDrum1'], [40, 'snareDrum2'], [42, 'hiHatClosed1'], [44, 'hiHatClosed2'],
  [46, 'hiHatOpen'], [51, 'ride'], [49, 'crash1'], [57, 'crash2'], [39, 'clap'], [31, 'snap'], [70, 'shaker'],
  [50, 'tom1'], [47, 'tom2'], [43, 'tom3'],
]);

export function drumName(pitch: number): string {
  const kit = DRUM_KIT.find((d) => d.pitch === pitch);
  if (kit) return kit.name;
  return GM_DRUMS[pitch] ?? `Drum ${pitch}`;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function midiName(pitch: number): string {
  return `${NOTE_NAMES[((pitch % 12) + 12) % 12]}${Math.floor(pitch / 12) - 1}`;
}

interface RawEvent {
  type: string;
  note?: unknown;
  duration?: number;
  chord?: string;
  chordType?: string;
  distanceFromMiddleC?: number;
  fullWord?: string;
}

/** One song event as sequencer notes (a chord becomes one note per pitch). */
function eventNotes(ev: RawEvent, start: number): SeqNote[] {
  const length = ev.duration && ev.duration > 0 ? ev.duration : ev.type === 'note' ? 0.25 : 1;
  if (ev.type === 'note' || ev.type === 'vocalNote') {
    return [{ start, length, pitch: noteToMidi(ev.note), kind: 'note', ...(ev.fullWord ? { label: ev.fullWord } : {}) }];
  }
  if (ev.type === 'noteRelative' && typeof ev.distanceFromMiddleC === 'number') {
    return [{ start, length, pitch: 60 + ev.distanceFromMiddleC, kind: 'note' }];
  }
  if (ev.type === 'chord' && ev.chord) {
    const pitches = chordPitches(ev.chord, ev.chordType);
    if (pitches) return pitches.map((pitch) => ({ start, length, pitch, kind: 'chord', label: ev.chord }));
  }
  return [{ start, length, pitch: null, kind: 'other' }];
}

/** Track order: lead vocal, backing vocals, then the rhythm section, harmony and melody. */
function trackRank(name: string): number {
  const k = name.toLowerCase();
  if (k === 'rap' || k === 'ace rap' || /^ace rap \d+$/u.test(k)) return -0.4; // rap right below the vocals
  if (k.includes('ad-lib')) return -0.5; // ad-libs (sung or ACE) sit with the vocals, after the backings
  if (k.includes('backing')) return -1;
  if (k.includes('vocal')) return -2;
  if (k.startsWith('drum')) return 0;
  if (k.includes('perc') || k.includes('loop')) return 1;
  if (k.startsWith('bass')) return 2;
  if (k.includes('guitar')) return 3;
  if (k.startsWith('key') || k.includes('piano')) return 4;
  if (k.startsWith('pad') || k.includes('string') || k.includes('orchestr') || k.includes('brass')) return 5;
  if (k.includes('synth') || k.includes('lead') || k.includes('pluck')) return 6;
  if (k.includes('fx') || k.includes('transition')) return 8;
  return 7;
}

/** The Rap track's colour: dark golden (owner 2026-11-28). */
export const RAP_COLOR = '#b8860b';

/** Same colours as the rest of the editor. */
export function trackColor(name: string): string {
  const k = name.toLowerCase();
  if (k === 'rap' || k === 'ace rap' || /^ace rap \d+$/u.test(k)) return RAP_COLOR;
  if (k.startsWith('drum')) return 'var(--color-c0)';
  if (k.startsWith('bass')) return 'var(--color-c1)';
  if (k.startsWith('key')) return 'var(--color-c2)';
  if (k.startsWith('pad')) return 'var(--color-c3)';
  if (k.includes('vocal') || k.includes('ad-lib')) return 'var(--color-c4)';
  return 'var(--color-c5)';
}

/**
 * `stale`: `takeKey(instrument, section)` of the sung takes that no longer fit their section (editor/singing.ts
 * `staleTakes`); their clips are marked.
 */
/** The takes of a track in a section (what Mute clip mutes, as setTakesMuted does): every artifact attached there but a
 *  vocal effect's patch, whose muted flag is its tick. */
export function clipTakes(song: Song, track: string, segment: string): AIArtifact[] {
  return song.aiArtifacts.filter((a) => a.kind !== VOCAL_FX_KIND && a.attachedTo.scope === 'segment' && a.attachedTo.segment === segment && a.attachedTo.instrument === track);
}

export function buildSequencerModel(song: Song, stale: ReadonlySet<string> = new Set()): SequencerModel {
  const timeSignature = timeSignatureOf(song);
  const barBeats = beatsPerBar(timeSignature);
  const sections: SeqSection[] = [];
  let bar = 0;
  for (const seg of song.songStructure) {
    const bars = seg.lengthInBars ?? seg.bars.length;
    const kind = seg.type ?? seg.name.replace(/\d+$/u, '');
    sections.push({
      name: seg.name,
      kind,
      startBar: bar,
      bars,
      color: sectionColor(kind),
      chordsByBar: seg.bars.map((b) => b.chords.map(String)),
    });
    bar += bars;
  }

  const clipsByTrack = new Map<string, SeqClip[]>();
  sections.forEach((sec, si) => {
    const payload = song.arrangement[sec.name];
    if (!payload) return;
    for (const [instrument, override] of Object.entries(payload.overrides ?? {})) {
      const notes: SeqNote[] = [];
      (override.bars ?? []).forEach((b, barIdx) => {
        if (barIdx >= sec.bars) return;
        for (const [beatKey, events] of Object.entries(b.notes ?? {})) {
          const beat = Number.parseFloat(beatKey);
          if (!Number.isFinite(beat)) throw new Error(`${sec.name}/${instrument}: bad beat key "${beatKey}"`);
          for (const ev of (events ?? []) as RawEvent[]) {
            notes.push(...eventNotes(ev, (sec.startBar + barIdx) * barBeats + beat));
          }
        }
      });
      const instrumentsOn = payload.instruments ?? {};
      if (notes.length === 0 && !instrumentsOn[instrument]) continue;
      const list = clipsByTrack.get(instrument) ?? [];
      list.push({ section: si, startBar: sec.startBar, bars: sec.bars, notes });
      clipsByTrack.set(instrument, list);
    }
    // Instruments switched on in the section with no written part: audio the engine plays from a file (percussion
    // loops). Their clip has no notes; the track shows the render's waveform.
    for (const [instrument, on] of Object.entries(payload.instruments ?? {})) {
      if (!on || payload.overrides?.[instrument]) continue;
      const list = clipsByTrack.get(instrument) ?? [];
      list.push({ section: si, startBar: sec.startBar, bars: sec.bars, notes: [] });
      clipsByTrack.set(instrument, list);
    }
  });

  // The lead vocal track keeps its row while it is empty (a new song: its menu writes the melody).
  for (const def of song.instrumentDefinitions) {
    if (def.name === LEAD_VOCAL_NAME && !clipsByTrack.has(def.name)) clipsByTrack.set(def.name, []);
  }

  // Audio-only tracks (ad-libs): one clip per section a take is attached to.
  const audioOnly = new Set(audioOnlyTracks(song));
  for (const name of audioOnly) {
    const sectionsWithTake = new Set<number>();
    for (const a of song.aiArtifacts) {
      if (a.attachedTo.scope !== 'segment' || a.attachedTo.instrument !== name) continue;
      const si = sections.findIndex((s) => s.name === (a.attachedTo as { segment: string }).segment);
      if (si < 0) throw new Error(`Take "${a.id}" is attached to "${(a.attachedTo as { segment: string }).segment}", which is not a section of the song`);
      sectionsWithTake.add(si);
    }
    clipsByTrack.set(
      name,
      [...sectionsWithTake].sort((x, y) => x - y).map((si) => ({ section: si, startBar: sections[si]!.startBar, bars: sections[si]!.bars, notes: [] })),
    );
  }

  // Uploaded tracks (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md): one clip each, from its
  // start; it belongs to the section holding its start (the first one when it starts before the song). A vocal's
  // transcribed notes are placed from the clip's start, rounded to 16ths, at least a 16th long.
  const secPerBeat = 60 / song.bpm;
  const userInfo = new Map<string, NonNullable<SeqTrack['userAudio']>>();
  for (const a of userAudioTracks(song)) {
    const at = a.attachedTo;
    const durationSec = a.output.durationSeconds;
    if (durationSec === undefined) throw new Error(`The uploaded track "${at.instrument}" has no duration`);
    const w = userAudioWindow(a);
    const startBar = at.startSec / secPerBeat / barBeats;
    const holding = sections.findIndex((x) => x.startBar <= startBar && startBar < x.startBar + x.bars);
    const q = (beats: number) => Math.round(beats * SIXTEENTHS_PER_BEAT) / SIXTEENTHS_PER_BEAT;
    // The notes inside the clip's window of the file, at their place in the song.
    const songSec = (fileSec: number) => at.startSec + fileSec - w.offsetSec;
    const notes: SeqNote[] = (a.transcription ?? [])
      .filter((n) => n.onsetSec >= w.offsetSec && n.onsetSec < w.offsetSec + w.lengthSec)
      .map((n) => {
        const start = q(songSec(n.onsetSec) / secPerBeat);
        return { start, length: Math.max(0.25, q(songSec(n.offsetSec) / secPerBeat) - start), pitch: n.midi, kind: 'note' as const };
      });
    const stale = !isUserAudioFresh(song, a);
    clipsByTrack.set(at.instrument, [
      { section: holding >= 0 ? holding : 0, startBar, bars: w.lengthSec / secPerBeat / barBeats, notes, ...(stale ? { stale: true } : {}) },
    ]);
    // a vocal chops track: its single chops (docs/superpowers/specs/2026-12-13-chop-by-chop-design.md), muted ones marked
    const muted = new Set(at.chopsOptions?.muted ?? []);
    const chopsOptions = at.chopsOptions;
    const chops = at.chopList?.map((c) => ({ ...c, muted: muted.has(c.key), overlap: chopsOptions !== undefined && chopOverlaps(chopsOptions, c.key) }));
    userInfo.set(at.instrument, { group: at.group, startSec: at.startSec, durationSec, offsetSec: w.offsetSec, lengthSec: w.lengthSec, fadeInSec: w.fadeInSec, fadeOutSec: w.fadeOutSec, stale, ...(at.chopsOf !== undefined ? { chopsOf: at.chopsOf } : {}), ...(chops !== undefined ? { chops } : {}) });
    audioOnly.add(at.instrument);
  }

  // The rap's words (Write rap lyrics) on the Rap track, rapped or not yet (owner 2026-11-28: "we should have a text
  // track so I can open this and see").
  const rapWords = rapLyricsIn(song);
  const worded = sections.map((s, si) => ({ si, lines: rapWords[s.name] })).filter((x) => x.lines?.length);
  if (worded.length > 0) {
    const rapped = clipsByTrack.get(RAP_TRACK) ?? [];
    const merged = new Map(rapped.map((c) => [c.section, c as SeqClip]));
    for (const { si, lines } of worded) {
      const had = merged.get(si);
      merged.set(si, { ...(had ?? { section: si, startBar: sections[si]!.startBar, bars: sections[si]!.bars, notes: [] }), text: lines!, ...(had ? {} : { wordsOnly: true }) });
    }
    clipsByTrack.set(RAP_TRACK, [...merged.values()].sort((a, b) => a.section - b.section));
    audioOnly.add(RAP_TRACK);
  }

  // Clips whose takes are all muted (docs/superpowers/specs/2026-11-28-rap-like-singing-design.md). A vocal effect's
  // patch is not a take: its tick is not the clip's mute.
  const takesOf = new Map<string, boolean[]>();
  for (const a of song.aiArtifacts) {
    if (a.attachedTo.scope !== 'segment' || !a.attachedTo.instrument || a.kind === VOCAL_FX_KIND) continue;
    const key = takeKey(a.attachedTo.instrument, a.attachedTo.segment);
    takesOf.set(key, [...(takesOf.get(key) ?? []), a.muted === true]);
  }
  const muted = new Set([...takesOf].filter(([, m]) => m.every(Boolean)).map(([k]) => k));
  // Sections turned into vocal chops (owner 2026-12-13): their sung takes are silent while the chops play.
  const choppedNow = choppedSections(song);
  const layered = new Set(userAudioTracks(song).filter((a) => a.attachedTo.chopsOf !== undefined && a.attachedTo.chopsWithSinging === true && a.muted !== true && isUserAudioFresh(song, a)).map((a) => takeKey(LEAD_VOCAL_NAME, a.attachedTo.chopsOf!)));
  const chopped = new Set(
    song.aiArtifacts
      .filter((a) => (a.kind === 'soulx-vocal' || a.kind === 'yue2-vocal') && a.attachedTo.scope === 'segment' && a.attachedTo.instrument !== undefined && choppedNow.has(a.attachedTo.segment))
      .map((a) => (a.attachedTo.scope === 'segment' ? takeKey(a.attachedTo.instrument!, a.attachedTo.segment) : '')),
  );

  const tracks: SeqTrack[] = [...clipsByTrack.entries()]
    .map(([name, rawClips]) => {
      const user = userInfo.get(name);
      const clips = rawClips.map((c) => {
        if (user) return c;
        const key = takeKey(name, sections[c.section]!.name);
        // a generated track's clip muted by Mute clip (owner 2026-12-13: arrangement[section].mutes[track])
        const clipMuted = (song.arrangement[sections[c.section]!.name]?.mutes as Record<string, unknown> | undefined)?.[name] === true;
        return { ...c, ...(stale.has(key) ? { stale: true } : {}), ...(muted.has(key) || clipMuted ? { muted: true } : {}), ...(chopped.has(key) ? { chopped: true } : {}), ...(layered.has(key) ? { withChops: true } : {}) };
      });
      const pitches = clips.flatMap((c) => c.notes.map((n) => n.pitch).filter((p): p is number => p !== null));
      return {
        name,
        color: trackColor(name),
        isDrums: name.toLowerCase().startsWith('drum'),
        isVocal: name.toLowerCase().includes('vocal') || user?.group === 'vocals',
        ...(audioOnly.has(name) ? { audioOnly: true } : {}),
        ...(user ? { userAudio: user } : {}),
        ...(clips.length > 0 && clips.every((c) => c.wordsOnly) ? { wordsOnly: true } : {}),
        clips,
        pitchRange: pitches.length ? { low: Math.min(...pitches), high: Math.max(...pitches) } : null,
      };
    })
    .sort((a, b) => trackRank(a.name) - trackRank(b.name) || a.name.localeCompare(b.name));

  return { timeSignature, beatsPerBar: barBeats, sections, totalBars: bar, tracks: orderTracks(tracks, song.trackOrder) };
}

/** The tracks in the order the user dragged them (song.trackOrder; names it does not know are skipped). A track it
 *  does not list (added since) keeps its place by kind: right after the track before it in `tracks` (their order by
 *  kind), or first when none is before it. */
export function orderTracks<T extends { readonly name: string }>(tracks: readonly T[], trackOrder: readonly string[] | undefined): T[] {
  if (!trackOrder) return [...tracks];
  const byName = new Map(tracks.map((t) => [t.name, t]));
  const out: T[] = [...new Set(trackOrder)].filter((n) => byName.has(n)).map((n) => byName.get(n)!);
  tracks.forEach((t, i) => {
    if (out.includes(t)) return;
    const before = tracks.slice(0, i).reverse().find((p) => out.includes(p));
    out.splice(before ? out.indexOf(before) + 1 : 0, 0, t);
  });
  return out;
}

/** Whether a track's menu offers Write rap lyrics… and Rap…: the lead Vocal's, and the Rap track's own (owner
 *  2026-11-28: "Added a rap lyrics track but there's no Rap menu item"). */
export function trackOffersRap(trackName: string, leadVocal: string): boolean {
  return trackName === leadVocal || trackName === RAP_TRACK;
}
