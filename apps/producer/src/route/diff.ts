// What still differs between two songs (Plan 2 Task 6): the route check's verdict on whether the producer's steps land
// exactly on the finished song. Compared per section and track (the part as it plays, the clip on or off, mutes, fills,
// section effects), per transition, per track's sound and the tracks' order, per AI artifact (by id, order ignored), the
// vocal switches, the song-level fields and the mix. Of the generator block only the settings that change what is heard
// are compared (HEARD_GENERATOR_PARAMS); the rest records how a song was made, not what it plays.

import type { MixOverrides, Song } from '@casperaki/song-schema/schemas';
import { partNotesOf, PartNotesError, partTrackRefusal, type PartNote } from '@casperaki/song-schema/part-notes';

export interface Difference {
  /** Where: "bridge1 / Synths 2 (part)", "bridge2 / transition fxUplifter", "mix / bus kicks slot 3"… */
  readonly where: string;
  /** What differs, in words. */
  readonly what: string;
}

/** A standard mix chain (the brain's playback payload standardRackChains). */
export interface RackChain {
  readonly bus: string;
  readonly plugins: readonly { readonly factory: string; readonly params: readonly number[] }[];
}

/** A mix as it sounds: the lane changes, and only the bus settings that differ from the standard chains. */
export interface EffectiveMix {
  readonly lanes: Readonly<Record<string, unknown>>;
  readonly buses: Readonly<Record<string, Readonly<Record<string, readonly number[]>>>>;
  readonly inserts: unknown;
}

const EPS = 1e-9;

/** Keys sorted at every level, so two values that hold the same compare equal as text. */
export function sorted(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(sorted);
  if (x !== null && typeof x === 'object') return Object.fromEntries(Object.keys(x).sort().map((k) => [k, sorted((x as Record<string, unknown>)[k])]));
  return x;
}
const text = (x: unknown) => JSON.stringify(sorted(x)) ?? 'undefined';
const same = (a: unknown, b: unknown) => text(a) === text(b);
const short = (x: unknown, n = 160) => {
  const t = text(x);
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/**
 * The mix as it sounds: `overrides` (a project's mix_overrides; null = the standard mix) with every bus slot whose
 * settings equal the standard chain's left out, as the mixer's own standard. Throws on a bus or slot the standard has
 * not (the mix would not apply).
 */
export function effectiveMix(overrides: MixOverrides | null, standard: readonly RackChain[]): EffectiveMix {
  if (overrides === null) return { lanes: {}, buses: {}, inserts: {} };
  const buses: Record<string, Record<string, readonly number[]>> = {};
  for (const [bus, slots] of Object.entries(overrides.buses)) {
    const chain = standard.find((c) => c.bus === bus);
    if (chain === undefined) throw new Error(`effectiveMix: the standard mix has no bus "${bus}"`);
    for (const [slot, params] of Object.entries(slots)) {
      const std = chain.plugins[Number(slot)];
      if (std === undefined) throw new Error(`effectiveMix: the standard ${bus} bus has no slot ${slot}`);
      const isStandard = params.length === std.params.length && params.every((v, i) => Math.abs(v - std.params[i]!) < EPS);
      if (!isStandard) (buses[bus] ??= {})[slot] = params;
    }
  }
  return { lanes: overrides.lanes, buses, inserts: overrides.inserts ?? {} };
}

/** A part's stored bars with beat keys as numbers and each beat's events in a fixed order (the order of events on one
 *  beat, and "0" against "0.0", play the same). */
function normalPart(part: unknown): unknown {
  if (part === undefined || part === null || typeof part !== 'object') return part;
  const p = part as { bars?: readonly { notes?: Record<string, readonly unknown[] | undefined> }[] };
  if (p.bars === undefined) return sorted(part);
  // the hand-drawn mark is not played (UNHEARD_PART_FIELDS)
  const { handWritten: _mark, ...rest } = p as Record<string, unknown>;
  const bars = p.bars.map((b) => ({
    ...b,
    notes: Object.entries(b.notes ?? {})
      .map(([beat, events]) => [Number.parseFloat(beat), (events ?? []).map(text).sort()] as const)
      .filter(([, events]) => events.length > 0)
      .sort((x, y) => x[0] - y[0]),
  }));
  return sorted({ ...rest, bars });
}

const noteText = (n: PartNote) => `${n.midi}@${n.start}+${n.duration}`;

/** The generator settings that change what is heard (review of Task 6, controller ruling): note levels, the vocal sends,
 *  and the singing (sung melody, words and their rhythm, phrases, line starts, rejected vocal effects). */
export const HEARD_GENERATOR_PARAMS = ['noteLevels', 'vocalSendLifts', 'sungMelody', 'lyrics', 'lyricRhythms', 'subPhrases', 'lyricLineStarts', 'vocalFxRejected'] as const;

/** The event fields that only say which note plays and how long (a written note's MIDI number, a chord-relative
 *  note's chord and place in it): what partNotesOf resolves. Any other field (a velocity, a level…) is played too. */
const PITCH_FIELDS: ReadonlySet<string> = new Set(['type', 'note', 'duration', 'chord', 'chordType', 'distanceFromMiddleC', 'octave', 'direction']);
/** Part fields the engine does not read: the hand-drawn mark (arrangement part-notes.ts HAND_WRITTEN) only keeps the
 *  notes when the chords change. */
const UNHEARD_PART_FIELDS: ReadonlySet<string> = new Set(['bars', 'handWritten']);

type StoredPart = { readonly bars?: readonly { readonly notes?: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[] | undefined>> }[] } & Readonly<Record<string, unknown>>;
const eventsOf = (p: StoredPart | undefined) => (p?.bars ?? []).flatMap((bar) => Object.values(bar.notes ?? {}).flatMap((e) => e ?? []));
/** How a part is stored: every event a written note, or chord-relative (at least one chord-relative event). */
const writtenOut = (p: StoredPart | undefined) => eventsOf(p).every((e) => e.type === 'note');
const relative = (p: StoredPart | undefined) => eventsOf(p).some((e) => e.type === 'noteRelative' || e.type === 'chord');
/** Fields of the part or its events that are played beyond the notes themselves. */
const extraFields = (p: StoredPart | undefined) => [
  ...Object.keys(p ?? {}).filter((k) => !UNHEARD_PART_FIELDS.has(k)),
  ...eventsOf(p).flatMap((e) => Object.keys(e).filter((k) => !PITCH_FIELDS.has(k))),
];

/** Why the part of `track` in `section` plays differently in a and b, or undefined when it plays the same. Parts are
 *  compared as stored; only a chord-relative part against a written-out one is compared by the notes it plays
 *  (partNotesOf: pitch, start, length), and only when neither carries anything else the engine plays. */
function partDifference(a: Song, b: Song, track: string, section: string): string | undefined {
  const pa = a.arrangement[section]?.overrides?.[track] as StoredPart | undefined;
  const pb = b.arrangement[section]?.overrides?.[track] as StoredPart | undefined;
  if (same(normalPart(pa), normalPart(pb))) return undefined;
  const stored = `the stored parts differ (${short(normalPart(pa), 100)} / ${short(normalPart(pb), 100)})`;
  if (partTrackRefusal(a, track) !== undefined || partTrackRefusal(b, track) !== undefined) return stored;
  const oneOfEach = (relative(pa) && writtenOut(pb)) || (writtenOut(pa) && relative(pb));
  if (!oneOfEach) return stored;
  const extra = [...extraFields(pa), ...extraFields(pb)];
  if (extra.length > 0) return `${stored}; one is chord-relative and one written out, but they carry ${[...new Set(extra)].join(', ')}, which the notes alone do not compare`;
  let na: PartNote[];
  let nb: PartNote[];
  try {
    na = partNotesOf(a, track, section);
    nb = partNotesOf(b, track, section);
  } catch (err) {
    if (err instanceof PartNotesError && err.code === 'pattern_not_notes') return `the stored parts differ and cannot be read as notes: ${err.message}`;
    throw err;
  }
  const ta = na.map(noteText);
  const tb = nb.map(noteText);
  if (same(ta, tb)) return undefined;
  const onlyA = ta.filter((x) => !tb.includes(x));
  const onlyB = tb.filter((x) => !ta.includes(x));
  return `${na.length} vs ${nb.length} notes; only in the first: ${onlyA.slice(0, 6).join(' ')}${onlyA.length > 6 ? ` (+${onlyA.length - 6})` : ''}; only in the second: ${onlyB.slice(0, 6).join(' ')}${onlyB.length > 6 ? ` (+${onlyB.length - 6})` : ''}`;
}

const keysOf = (...xs: readonly (Readonly<Record<string, unknown>> | undefined)[]) => [...new Set(xs.flatMap((x) => Object.keys(x ?? {})))].sort();

/**
 * Every difference between song `a` and song `b` (and their mixes, when both are given: give both or neither). The
 * generator block is ignored.
 */
export function diffSongs(a: Song, b: Song, mixA?: EffectiveMix, mixB?: EffectiveMix): Difference[] {
  if ((mixA === undefined) !== (mixB === undefined)) throw new Error('diffSongs: give both mixes or neither');
  const out: Difference[] = [];
  const add = (where: string, what: string) => out.push({ where, what });

  // song-level fields
  const HANDLED = new Set(['generator', 'arrangement', 'songStructure', 'instrumentDefinitions', 'aiArtifacts']);
  for (const k of keysOf(a as Record<string, unknown>, b as Record<string, unknown>)) {
    if (HANDLED.has(k)) continue;
    const va = (a as Record<string, unknown>)[k];
    const vb = (b as Record<string, unknown>)[k];
    if (!same(va, vb)) add(k, `${short(va)} / ${short(vb)}`);
  }

  // the form and chords
  const namesA = a.songStructure.map((s) => s.name);
  const namesB = b.songStructure.map((s) => s.name);
  if (!same(namesA, namesB)) add('form', `${namesA.join(', ')} / ${namesB.join(', ')}`);
  for (const s of a.songStructure) {
    const t = b.songStructure.find((x) => x.name === s.name);
    if (t !== undefined && !same(s, t)) add(`${s.name} (bars and chords)`, `${short(s.bars.map((x) => x.chords))} / ${short(t.bars.map((x) => x.chords))}`);
  }

  // the tracks, in order (the order the Studio shows and the mixer lists them; a name twice is two tracks)
  const orderA = a.instrumentDefinitions.map((d) => d.name);
  const orderB = b.instrumentDefinitions.map((d) => d.name);
  if (!same(orderA, orderB)) add('tracks (order)', `${orderA.join(', ')} / ${orderB.join(', ')}`);
  for (const [i, n] of orderA.entries()) if (orderA.indexOf(n) !== i) add(`track ${n}`, 'twice in the first song');
  for (const [i, n] of orderB.entries()) if (orderB.indexOf(n) !== i) add(`track ${n}`, 'twice in the second song');

  // the generator settings that change what is heard
  const gen = (s: Song) => ((s.generator?.params as { params?: Record<string, unknown> } | undefined)?.params ?? {});
  for (const k of HEARD_GENERATOR_PARAMS) {
    if (!same(gen(a)[k], gen(b)[k])) add(`generator ${k}`, `${short(gen(a)[k] ?? 'none')} / ${short(gen(b)[k] ?? 'none')}`);
  }

  // the tracks' sounds
  const defsA = new Map(a.instrumentDefinitions.map((d) => [d.name, d]));
  const defsB = new Map(b.instrumentDefinitions.map((d) => [d.name, d]));
  for (const name of [...new Set([...defsA.keys(), ...defsB.keys()])]) {
    const da = defsA.get(name);
    const db = defsB.get(name);
    if (da === undefined || db === undefined) add(`track ${name}`, da === undefined ? 'only in the second song' : 'only in the first song');
    else if (!same(da, db)) add(`track ${name} (sound)`, `${short(da)} / ${short(db)}`);
  }

  // per section
  for (const section of keysOf(a.arrangement, b.arrangement)) {
    const sa = a.arrangement[section];
    const sb = b.arrangement[section];
    if (sa === undefined || sb === undefined) {
      add(section, sa === undefined ? 'only in the second song' : 'only in the first song');
      continue;
    }
    for (const track of keysOf(sa.instruments, sb.instruments)) {
      if ((sa.instruments[track] === true) !== (sb.instruments[track] === true)) {
        add(`${section} / ${track} (clip)`, `${sa.instruments[track] === true ? 'on' : 'off'} / ${sb.instruments[track] === true ? 'on' : 'off'}`);
      }
    }
    for (const track of keysOf(sa.overrides, sb.overrides)) {
      const why = partDifference(a, b, track, section);
      if (why !== undefined) add(`${section} / ${track} (part)`, why);
    }
    for (const [field, label] of [['mutes', 'muted'], ['fills', 'fill'], ['signalProcessors', 'section effect']] as const) {
      for (const k of keysOf(sa[field] as Record<string, unknown>, sb[field] as Record<string, unknown>)) {
        const va = (sa[field] as Record<string, unknown>)[k];
        const vb = (sb[field] as Record<string, unknown>)[k];
        if (!same(va, vb)) add(`${section} / ${k} (${label})`, `${short(va)} / ${short(vb)}`);
      }
    }
    for (const k of keysOf(sa.transitions as Record<string, unknown>, sb.transitions as Record<string, unknown>)) {
      const va = (sa.transitions as Record<string, unknown>)[k];
      const vb = (sb.transitions as Record<string, unknown>)[k];
      if (!same(va, vb)) add(`${section} / transition ${k}`, va === undefined ? `only in the second: ${short(vb)}` : vb === undefined ? `only in the first: ${short(va)}` : `${short(va)} / ${short(vb)}`);
    }
    const SECTION_HANDLED = new Set(['instruments', 'overrides', 'mutes', 'fills', 'signalProcessors', 'transitions']);
    for (const k of keysOf(sa as Record<string, unknown>, sb as Record<string, unknown>)) {
      if (SECTION_HANDLED.has(k)) continue;
      const va = (sa as Record<string, unknown>)[k];
      const vb = (sb as Record<string, unknown>)[k];
      if (!same(va, vb)) add(`${section} / ${k}`, `${short(va)} / ${short(vb)}`);
    }
  }

  // AI artifacts by id (sung takes, vocal effects, uploads)
  const artA = new Map(a.aiArtifacts.map((x) => [x.id, x]));
  const artB = new Map(b.aiArtifacts.map((x) => [x.id, x]));
  for (const id of [...new Set([...artA.keys(), ...artB.keys()])].sort()) {
    const xa = artA.get(id);
    const xb = artB.get(id);
    if (xa === undefined || xb === undefined) add(`artifact ${id}`, xa === undefined ? 'only in the second song' : 'only in the first song');
    else if (!same(xa, xb)) add(`artifact ${id}`, `${short(xa)} / ${short(xb)}`);
  }

  // the mix
  if (mixA !== undefined && mixB !== undefined) {
    for (const lane of keysOf(mixA.lanes, mixB.lanes)) {
      if (!same(mixA.lanes[lane], mixB.lanes[lane])) add(`mix / lane ${lane}`, `${short(mixA.lanes[lane] ?? 'standard')} / ${short(mixB.lanes[lane] ?? 'standard')}`);
    }
    for (const bus of keysOf(mixA.buses, mixB.buses)) {
      for (const slot of keysOf(mixA.buses[bus], mixB.buses[bus])) {
        const va = mixA.buses[bus]?.[slot];
        const vb = mixB.buses[bus]?.[slot];
        if (!same(va, vb)) add(`mix / bus ${bus} slot ${slot}`, `${short(va ?? 'standard')} / ${short(vb ?? 'standard')}`);
      }
    }
    if (!same(mixA.inserts, mixB.inserts)) add('mix / inserts', `${short(mixA.inserts)} / ${short(mixB.inserts)}`);
  }
  return out;
}
