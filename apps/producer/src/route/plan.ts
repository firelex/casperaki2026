// The route planner (Plan 2 Task 6): the steps that take the song the producer stands on (at first the template, today's
// New song with the finished song's seed) to the finished song, in the order the episode makes them: the melody choices,
// tracks and sounds, parts (notes, copies), drums, transitions and rolls, vocals (Write lyrics and Sing the chorus on
// screen, then the kept lyrics, takes and uploads brought in from the finished song), the mix, then Save.
//
// The planner is pure and plans from the song it is given. New melody and Add track rewrite parts it cannot foresee
// without running them, so the route check (check.ts) plans each group on the song the groups before it produced.
// A difference no tool can reach gets no step: the check reports it as left over.

import type { MixOverrides, Song } from '@casperaki/song-schema/schemas';
import { baseGenre } from '@casperaki/song-schema/genres';
import { partNotesOf, PartNotesError, partTrackRefusal, type PartNote } from '@casperaki/song-schema/part-notes';

import { DRUM_PITCH, END_FILL_SLOT, fillCellOf, type FillCell } from '@casperaki/song-edit';
import { effectiveMix, sorted, type RackChain } from './diff.js';

// The vocals come in right after the tracks, before the parts: bringing them in regenerates the parts that follow the
// melody in the sung sections (arrangement vocal-edits.ts refollow; Keys 2 in the pre-choruses), which would undo note
// edits made before it. Nothing after it changes a sung section's chords, tempo or vocal lanes, so the takes stay fresh.
export const GROUPS = ['melody', 'tracks', 'vocals', 'parts', 'drums', 'transitions', 'mix', 'finish'] as const;
export type Group = (typeof GROUPS)[number];

export interface RouteStep {
  readonly tool: string;
  readonly args: Record<string, unknown>;
  readonly group: Group;
  /** 'full': shown on screen step by step; 'batch': a repeat, done quickly. */
  readonly show: 'full' | 'batch';
  /** The musical reason, one plain sentence (the producer's narration notes). */
  readonly why: string;
}

/** One note of the lead (the Vocal track): beats from the section start, its length, its MIDI note. */
export interface LeadNote {
  readonly start: number;
  readonly duration: number;
  readonly midi: number;
}

/** One hand edit of a lead note, as the vocal piano roll makes it (brain op kinds setLeadTiming, setLeadPitch,
 *  addLeadNote in apps/brain/src/routes/tracks.ts). */
export type LeadEdit =
  | { readonly op: 'timing'; readonly start: number; readonly to: number; readonly duration: number }
  | { readonly op: 'pitch'; readonly start: number; readonly midi: number }
  | { readonly op: 'add'; readonly start: number; readonly duration: number; readonly midi: number };

/** The tool name the lead-note edits are planned under: there is no assistant tool or click path for them yet. */
export const LEAD_EDIT_TOOL = 'edit_lead_notes';

/**
 * The producer's own touch on the melody (owner 2026-12-14): for one kind of section, New melody stops at `variant`
 * (close to the finished melody, not on it) and the lead of `section` is then edited by hand into `targetLead` (the lead
 * the finished song's variant writes there).
 */
export interface MelodyDetour {
  readonly kind: string;
  readonly variant: number;
  readonly section: string;
  readonly targetLead: readonly LeadNote[];
}

export interface PlanContext {
  /** The mix of the song the producer stands on (its project's mix_overrides; null = standard), and the standard
   *  chains (the brain's playback payload standardRackChains): a bus setting goes back to its standard value. */
  readonly mix: { readonly current: MixOverrides | null; readonly standard: readonly RackChain[] };
  readonly melodyDetour?: MelodyDetour;
  /** Sound id → its name, for the sounds the route picks by searching (Change sound, a transition's Sound… picker). */
  readonly soundNames?: Readonly<Record<string, string>>;
  /** The singer Sing on screen sings with when the finished chorus take records none (route CLI --singer). */
  readonly singerId?: string;
  /** The job steps the route has run already (write_lyrics, sing): the check plans on after each job, and a job step
   *  is planned once. */
  readonly jobsRun?: readonly string[];
}

const VOCAL = 'Vocal';
const DRUMS = 'Drums';
const BEATS_PER_BAR = 4;
const STEPS_PER_BEAT = 8;
/** A snare roll stored without stepsPerBar has 32 steps a bar (song-schema snare-rolls.ts; the generator stores 32 so). */
const ROLL_DEFAULT_STEPS = 32;
const ROLL_TYPE = 'edmSnareDrumRoll';
const VOCAL_ARTIFACT_KINDS: ReadonlySet<string> = new Set(['soulx-vocal', 'vocal-fx']);
const EPS = 1e-6;

const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
/** A section's kind: its name without the number ("preChorus2" → "preChorus"). */
export const kindOf = (section: string) => section.replace(/\d+$/u, '');
const sectionBars = (song: Song, section: string) => {
  const seg = song.songStructure.find((s) => s.name === section);
  if (seg === undefined) throw new Error(`The song has no section ${section}`);
  return seg.bars.length;
};
const innerParams = (song: Song): Record<string, unknown> => {
  const p = (song.generator?.params as { params?: Record<string, unknown> } | undefined)?.params;
  if (p === undefined) throw new Error('The song has no generator params (song.generator.params.params)');
  return p;
};
/** A kind's melody variant: no entry is the generator's own melody, variant 0 (arrangement melody-variants.ts: the
 *  variants recorded are positive, and New melody counts on from 0). */
export function melodyVariantOf(song: Song, kind: string): number {
  const v = (innerParams(song).melodyVariants as Record<string, number> | undefined)?.[kind];
  return v === undefined ? 0 : v;
}

// ---- words for the narrator ----

function sectionWords(song: Song, kind: string, plural: boolean): string {
  const drop = song.genre !== undefined && baseGenre(song.genre) === 'edm' && kind === 'bridge';
  const name: Record<string, [string, string]> = {
    intro: ['the intro', 'the intro'],
    verse: ['the verse', 'the verses'],
    preChorus: ['the pre-chorus', 'the pre-choruses'],
    chorus: ['the chorus', 'the choruses'],
    bridge: drop ? ['the drop', 'the drops'] : ['the bridge', 'the bridges'],
    break: ['the break', 'the breaks'],
    outro: ['the outro', 'the outro'],
  };
  const words = name[kind];
  return words === undefined ? `the ${kind}` : words[plural ? 1 : 0];
}
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth'];
/** One section in words: "the second drop" when its kind comes more than once, else "the drop". */
const sectionWord = (song: Song, section: string) => {
  const kind = kindOf(section);
  const all = song.songStructure.map((s) => s.name).filter((n) => kindOf(n) === kind);
  const words = sectionWords(song, kind, false);
  return all.length > 1 ? words.replace(/^the /u, `the ${ORDINALS[all.indexOf(section)] ?? `${all.indexOf(section) + 1}th`} `) : words;
};
const sectionsWords = (song: Song, sections: readonly string[]) => {
  if (sections.length === 1) return sectionWord(song, sections[0]!);
  const kinds = [...new Set(sections.map(kindOf))];
  return kinds.map((k) => sectionWords(song, k, sections.filter((s) => kindOf(s) === k).length > 1)).join(' and ');
};
const trackWords = (track: string) => {
  const base = track.replace(/ \d+$/u, '');
  const words: Record<string, string> = { Synths: 'lead synth', 'Synths 2': 'second lead synth', Keys: 'piano', 'Keys 2': 'second piano', Pad: 'pad', 'Pad 2': 'second pad', Bass: 'bass', PluckedSynths: 'plucked synth' };
  return words[track] ?? words[base] ?? track.toLowerCase();
};

// ---- the lead ----

/** The lead's notes in a section (the Vocal track's stored bars), in time order. */
export function leadOf(song: Song, section: string): LeadNote[] {
  const bars = (song.arrangement[section]?.overrides?.[VOCAL]?.bars ?? []) as readonly { notes?: Record<string, readonly { note?: unknown; duration?: unknown }[] | undefined> }[];
  const out: LeadNote[] = [];
  bars.forEach((bar, i) => {
    for (const [beat, events] of Object.entries(bar.notes ?? {})) {
      for (const e of events ?? []) {
        if (typeof e.note !== 'number') continue;
        if (typeof e.duration !== 'number') throw new Error(`${section}: a lead note at bar ${i + 1}, beat ${beat} has no length`);
        out.push({ start: Math.round((i * BEATS_PER_BAR + Number.parseFloat(beat)) * 1e6) / 1e6, duration: e.duration, midi: e.note });
      }
    }
  });
  return out.sort((a, b) => a.start - b.start || a.midi - b.midi);
}

/**
 * The hand edits that turn lead `from` into lead `to`: notes paired by start, then the rest in order (a moved note:
 * a timing edit), a pitch edit where the pitch differs, a drawn note for each the target has more. Undefined when the
 * target has fewer notes (no tool deletes a lead note).
 */
export function leadEdits(from: readonly LeadNote[], to: readonly LeadNote[]): LeadEdit[] | undefined {
  if (to.length < from.length) return undefined;
  const pairs: [LeadNote, LeadNote][] = [];
  const freeFrom = [...from];
  const freeTo = [...to];
  for (const f of from) {
    const k = freeTo.findIndex((t) => Math.abs(t.start - f.start) < EPS);
    if (k >= 0) {
      pairs.push([f, freeTo[k]!]);
      freeTo.splice(k, 1);
      freeFrom.splice(freeFrom.indexOf(f), 1);
    }
  }
  // unpaired notes of `from`, in order, are moved onto the nearest unpaired notes of `to`
  for (const f of freeFrom) {
    let best = -1;
    for (let k = 0; k < freeTo.length; k++) if (best < 0 || Math.abs(freeTo[k]!.start - f.start) < Math.abs(freeTo[best]!.start - f.start)) best = k;
    pairs.push([f, freeTo[best]!]);
    freeTo.splice(best, 1);
  }
  const timing: LeadEdit[] = [];
  const pitch: LeadEdit[] = [];
  for (const [f, t] of pairs.sort((x, y) => x[1].start - y[1].start)) {
    if (Math.abs(f.start - t.start) > EPS || Math.abs(f.duration - t.duration) > EPS) timing.push({ op: 'timing', start: f.start, to: t.start, duration: t.duration });
    if (f.midi !== t.midi) pitch.push({ op: 'pitch', start: t.start, midi: t.midi });
  }
  const added: LeadEdit[] = freeTo.map((t) => ({ op: 'add', start: t.start, duration: t.duration, midi: t.midi }));
  return [...timing, ...pitch, ...added];
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (midi: number) => `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 1}`;
/** A lead edit in words, for the report and the narration notes. */
export function leadEditWords(e: LeadEdit, from: readonly LeadNote[]): string {
  const was = from.find((n) => Math.abs(n.start - e.start) < EPS);
  if (e.op === 'pitch') return `the note on beat ${e.start + 1} from ${was === undefined ? '?' : noteName(was.midi)} to ${noteName(e.midi)}`;
  if (e.op === 'timing') return `the note on beat ${e.start + 1} moved to beat ${e.to + 1}, ${e.duration} beats long`;
  return `a new ${noteName(e.midi)} on beat ${e.start + 1}, ${e.duration} beats long`;
}

// ---- parts ----

const noteKey = (n: PartNote) => `${n.midi}@${n.start}+${n.duration}`;

/** The notes a part plays, or undefined when they cannot be read as notes (an arpeggio, a strum, a walked note). */
function notesOrNothing(song: Song, track: string, section: string): PartNote[] | undefined {
  try {
    return partNotesOf(song, track, section);
  } catch (err) {
    if (err instanceof PartNotesError && err.code === 'pattern_not_notes') return undefined;
    throw err;
  }
}

/** The first `bars` bars of a part, a note that runs past them cut where they end (what copy_part copies). */
const firstBars = (notes: readonly PartNote[], bars: number): PartNote[] =>
  notes.filter((n) => n.start < bars * BEATS_PER_BAR - EPS).map((n) => ({ ...n, duration: Math.round(Math.min(n.duration, bars * BEATS_PER_BAR - n.start) * 1e6) / 1e6 }));

function partSteps(current: Song, final: Song): RouteStep[] {
  const edits: RouteStep[] = [];
  const copies = new Map<string, { track: string; from: string; to: string[] }>();
  const sections = final.songStructure.map((s) => s.name);
  for (const def of final.instrumentDefinitions) {
    const track = def.name;
    if (!current.instrumentDefinitions.some((d) => d.name === track)) continue;
    if (partTrackRefusal(final, track) !== undefined || partTrackRefusal(current, track) !== undefined) continue;
    const want = new Map<string, PartNote[] | undefined>(sections.map((s) => [s, notesOrNothing(final, track, s)]));
    const differs = sections.filter((s) => {
      const have = notesOrNothing(current, track, s);
      const w = want.get(s);
      return have === undefined || w === undefined || !same(have.map(noteKey), w.map(noteKey));
    });
    // A section the finished song plays as the first bars of another section's part gets that part copied in.
    const copied = new Map<string, string>();
    for (const t of differs) {
      const w = want.get(t);
      if (w === undefined || w.length === 0) continue;
      const bars = sectionBars(final, t);
      const source = sections.find((s) => {
        if (s === t || copied.has(s) || sectionBars(final, s) < bars) return false;
        const ws = want.get(s);
        return ws !== undefined && same(firstBars(ws, bars).map(noteKey), w.map(noteKey));
      });
      if (source !== undefined) copied.set(t, source);
    }
    for (const t of differs) {
      if (copied.has(t)) continue;
      const have = notesOrNothing(current, track, t);
      const w = want.get(t);
      if (have === undefined || w === undefined) continue;
      const wantKeys = new Set(w.map(noteKey));
      const haveKeys = new Set(have.map(noteKey));
      const gone = have.filter((n) => !wantKeys.has(noteKey(n)));
      const fresh = w.filter((n) => !haveKeys.has(noteKey(n)));
      const what = `${trackWords(track)} in ${sectionsWords(final, [t])}`;
      if (gone.length > 0) {
        edits.push(step('delete_notes', { track, section: t, notes: gone.map((n) => ({ start: n.start, midi: n.midi })) }, 'parts', `The ${what} plays a few notes that crowd the line, so they come out first.`));
      }
      if (fresh.length > 0) {
        edits.push(step('draw_notes', { track, section: t, notes: fresh.map((n) => ({ start: n.start, duration: n.duration, midi: n.midi })) }, 'parts', `I draw the ${what} the way I hear it, so the riff answers the vocal instead of sitting on top of it.`));
      }
    }
    for (const [t, from] of copied) {
      const key = `${track}|${from}`;
      const c = copies.get(key) ?? { track, from, to: [] };
      c.to.push(t);
      copies.set(key, c);
    }
  }
  const copySteps = [...copies.values()].map((c) =>
    step('copy_part', { track: c.track, from: c.from, to: c.to }, 'parts', `The ${trackWords(c.track)} line from ${sectionsWords(final, [c.from])} also works in ${sectionsWords(final, c.to)}, so I copy it over and the hook comes back the same way.`),
  );
  return [...edits, ...copySteps];
}

// ---- drums ----

/** Per bar, the drum hits as "pitch@step" (step: 32nd notes from the bar start); undefined for a hit off the 32nd grid. */
function drumHits(song: Song, section: string): Set<string>[] | undefined {
  const bars = (song.arrangement[section]?.overrides?.[DRUMS]?.bars ?? []) as readonly { notes?: Record<string, readonly { type?: string; note?: unknown }[] | undefined> }[];
  const out: Set<string>[] = [];
  for (const bar of bars) {
    const hits = new Set<string>();
    for (const [beat, events] of Object.entries(bar.notes ?? {})) {
      const step = Number.parseFloat(beat) * STEPS_PER_BEAT;
      for (const e of events ?? []) {
        if (e.type !== 'note' || typeof e.note !== 'number') continue;
        if (Math.abs(step - Math.round(step)) > EPS) return undefined;
        hits.add(`${e.note}@${Math.round(step)}`);
      }
    }
    out.push(hits);
  }
  return out;
}

function drumSteps(current: Song, final: Song): RouteStep[] {
  const nameOf = new Map(Object.entries(DRUM_PITCH).map(([name, pitch]) => [pitch, name]));
  // (pitch, on, bars or "all") → section → steps
  const changes = new Map<string, Map<string, number[]>>();
  const order: string[] = [];
  for (const section of final.songStructure.map((s) => s.name)) {
    const have = drumHits(current, section);
    const want = drumHits(final, section);
    if (have === undefined || want === undefined || have.length !== want.length) continue;
    // hit → the bars (1-based) where it changes, and whether on
    const perHit = new Map<string, { on: boolean; bars: number[] }[]>();
    want.forEach((w, i) => {
      const h = have[i]!;
      for (const [set, other, on] of [[w, h, true], [h, w, false]] as const) {
        for (const hit of set) {
          if (other.has(hit)) continue;
          const list = perHit.get(`${hit}|${on}`) ?? [];
          list.push({ on, bars: [i + 1] });
          perHit.set(`${hit}|${on}`, list);
        }
      }
    });
    for (const [key, list] of perHit) {
      const [hit, on] = key.split('|') as [string, string];
      const [pitch, stepText] = hit.split('@') as [string, string];
      if (!nameOf.has(Number(pitch))) continue;
      const bars = list.flatMap((x) => x.bars).sort((a, b) => a - b);
      const barsKey = bars.length === want.length ? 'all' : bars.join(',');
      const group = `${pitch}|${on}|${barsKey}`;
      if (!changes.has(group)) {
        changes.set(group, new Map());
        order.push(group);
      }
      const bySection = changes.get(group)!;
      bySection.set(section, [...(bySection.get(section) ?? []), Number(stepText)]);
    }
  }
  // sections asked the same steps go in one call
  const out: RouteStep[] = [];
  for (const group of order) {
    const [pitch, on, barsKey] = group.split('|') as [string, string, string];
    const bySteps = new Map<string, string[]>();
    for (const [section, steps] of changes.get(group)!) {
      const k = [...steps].sort((a, b) => a - b).join(',');
      bySteps.set(k, [...(bySteps.get(k) ?? []), section]);
    }
    for (const [k, sections] of bySteps) {
      const drum = nameOf.get(Number(pitch))!;
      const isOn = on === 'true';
      out.push(
        step(
          'set_drum_hits',
          { sections, drum, steps: k.split(',').map(Number), on: isOn, ...(barsKey === 'all' ? {} : { bars: barsKey.split(',').map(Number) }) },
          'drums',
          drumWhy(final, drum, isOn, sections),
        ),
      );
    }
  }
  return out;
}

type FillBlock = { readonly reset?: boolean; readonly patterns?: Readonly<Record<string, Readonly<Record<string, string>>>> };
const fillOf = (song: Song, section: string) => (song.arrangement[section]?.fills as Record<string, FillBlock | undefined> | undefined)?.[DRUMS];

/** The end fill's cells that differ, per section (the Fill view edits only the end fill: a section whose other fill
 *  slots or reset differ gets no step and is left to the check). */
function fillSteps(current: Song, final: Song): RouteStep[] {
  const out: RouteStep[] = [];
  for (const section of final.songStructure.map((s) => s.name)) {
    const have = fillOf(current, section);
    const want = fillOf(final, section);
    if (same(have, want)) continue;
    const others = (b: FillBlock | undefined) => {
      const { [END_FILL_SLOT]: _end, ...rest } = b?.patterns ?? {};
      return { reset: b?.reset ?? false, rest };
    };
    if (!same(others(have), others(want))) continue;
    const h = have?.patterns?.[END_FILL_SLOT] ?? {};
    const w = want?.patterns?.[END_FILL_SLOT] ?? {};
    const hits: { drum: string; step: number; cell: FillCell }[] = [];
    let reachable = true;
    for (const drum of [...new Set([...Object.keys(h), ...Object.keys(w)])].sort()) {
      if (DRUM_PITCH[drum] === undefined) reachable = false;
      const a = h[drum] ?? '-'.repeat(32);
      const b = w[drum] ?? '-'.repeat(32);
      if (a.length !== 32 || b.length !== 32) reachable = false;
      for (let step = 0; step < 32 && reachable; step++) {
        if (a[step] === b[step]) continue;
        const cell = fillCellOf(b[step]!);
        if (cell === undefined) reachable = false;
        else hits.push({ drum, step, cell });
      }
    }
    if (!reachable || hits.length === 0) continue;
    out.push(step('set_fill_hits', { section, hits }, 'drums', fillWhy(final, section, hits)));
  }
  return out;
}

function fillWhy(song: Song, section: string, hits: readonly { cell: FillCell }[]): string {
  const where = sectionWord(song, section);
  if (hits.some((x) => x.cell === 'accent') && hits.some((x) => x.cell === 'silent')) return `The kit drops out on the last beat of ${where} and one loud clap is left, so the next part lands harder.`;
  return `A short fill at the end of ${where} leads into the next part.`;
}

function drumWhy(song: Song, drum: string, on: boolean, sections: readonly string[]): string {
  const where = sectionsWords(song, sections);
  if (drum === 'shaker' && on) return `A busy shaker in ${where} keeps the energy moving between the kicks.`;
  if (drum.startsWith('bassDrum') && on) return `An extra kick in ${where} pushes the groove into the next bar.`;
  if (!on) return `The ${drum.replace(/\d$/u, '').replace(/([A-Z])/gu, ' $1').toLowerCase()} hits in ${where} get in the way of the kick, so I take them out.`;
  return `A ${drum.replace(/\d$/u, '').replace(/([A-Z])/gu, ' $1').toLowerCase()} in ${where} fills a gap in the groove.`;
}

// ---- transitions and rolls ----

type Entry = Readonly<Record<string, unknown>>;

function transitionSteps(current: Song, final: Song, soundNames: Readonly<Record<string, string>>): RouteStep[] {
  const out: RouteStep[] = [];
  const switches = new Map<string, { args: { type: string; placement: string; on: boolean; soundId?: string; soundName?: string }; sections: string[] }>();
  for (const section of final.songStructure.map((s) => s.name)) {
    const have = (current.arrangement[section]?.transitions ?? {}) as Record<string, Entry>;
    const want = (final.arrangement[section]?.transitions ?? {}) as Record<string, Entry>;
    for (const key of [...new Set([...Object.keys(have), ...Object.keys(want)])].sort()) {
      const h = have[key];
      const w = want[key];
      if (same(h, w)) continue;
      const type = String((w ?? h)!.type);
      if (type === ROLL_TYPE && h !== undefined && w !== undefined) {
        const roll = rollStep(final, section, h, w);
        if (roll !== undefined) out.push(roll);
        continue;
      }
      // set_transition reaches only the plain key of a type (setTransition: transitions[type])
      if (key !== type) continue;
      let args: { type: string; placement: string; on: boolean; soundId?: string; soundName?: string } | undefined;
      if (w === undefined) args = { type, placement: String(h!.placement), on: false };
      else {
        const expected = { ...(h ?? {}), type, placement: w.placement, ...(typeof w.soundId === 'string' ? { soundId: w.soundId } : {}) };
        if (same(expected, w)) {
          const soundId = typeof w.soundId === 'string' ? w.soundId : undefined;
          let soundName: string | undefined;
          if (soundId !== undefined) {
            soundName = soundNames[soundId];
            if (soundName === undefined) throw new Error(`The route picks the sound ${soundId} for the ${type} in ${section}, but its name (to search for it in the Sound… picker) was not given`);
          }
          args = { type, placement: String(w.placement), on: true, ...(soundId !== undefined ? { soundId, soundName: soundName! } : {}) };
        }
      }
      if (args === undefined) continue;
      const k = JSON.stringify(sorted(args));
      const sw = switches.get(k) ?? { args, sections: [] };
      sw.sections.push(section);
      switches.set(k, sw);
    }
  }
  const switchSteps = [...switches.values()].map(({ args, sections }) =>
    step('set_transition', { sections, ...args }, 'transitions', transitionWhy(final, args, sections)),
  );
  return [...switchSteps, ...out];
}

function transitionWhy(song: Song, a: { type: string; on: boolean; soundId?: string }, sections: readonly string[]): string {
  const where = sectionsWords(song, sections);
  if (!a.on) return `The ${a.type === 'percussionBreaksFills' ? 'percussion fill' : 'transition effect'} in ${where} distracts from the vocal, so it goes.`;
  if (a.type === 'fxUplifter') return `A different riser in ${where} builds the tension better before the second half of the drop.`;
  return `A different transition sound in ${where} leads into the next part more smoothly.`;
}

function rollStep(song: Song, section: string, h: Entry, w: Entry): RouteStep | undefined {
  const FIELDS = ['lengthInBars', 'stepsPerBar', 'pattern', 'rise', 'soundId', 'soundId2'];
  const fixed = (e: Entry) => Object.fromEntries(Object.entries(e).filter(([k]) => !FIELDS.includes(k)));
  if (!same(fixed(h), fixed(w))) return undefined;
  const steps = (e: Entry) => (e.stepsPerBar === undefined ? ROLL_DEFAULT_STEPS : e.stepsPerBar);
  const args: Record<string, unknown> = { section, ...(w.atBar !== undefined ? { atBar: w.atBar } : {}) };
  const resized = h.lengthInBars !== w.lengthInBars || steps(h) !== steps(w);
  if (h.lengthInBars !== w.lengthInBars) args.lengthInBars = w.lengthInBars;
  if (steps(h) !== steps(w)) args.stepsPerBar = steps(w);
  if (resized || !same(h.pattern, w.pattern)) args.pattern = w.pattern;
  if (!same(h.rise, w.rise)) args.rise = w.rise;
  if (h.soundId !== w.soundId) args.soundId = w.soundId;
  if (h.soundId2 !== w.soundId2) {
    if (w.soundId2 === undefined) return undefined; // the Roll panel cannot clear a second snare
    args.soundId2 = w.soundId2;
  }
  const what = resized || args.pattern !== undefined ? 'a tighter snare roll' : 'other snare sounds in the roll';
  return step('set_roll', args, 'transitions', `${what === 'a tighter snare roll' ? 'A tighter snare roll' : 'Other snare sounds in the roll'} ${w.atBar !== undefined ? `in the middle of ${sectionWord(song, section)}` : `at the end of ${sectionWord(song, section)}`} ${what === 'a tighter snare roll' ? 'makes' : 'make'} the build hit harder.`);
}

// ---- vocals, uploads, mix ----

/** The lead take (soulx-vocal on the Vocal track) of a section, if the song has one. */
const leadTakeOf = (song: Song, section: string) =>
  song.aiArtifacts.find((a) => a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === section && a.attachedTo.instrument === VOCAL);

/** The finished song's first chorus and the singer of its lead take: the one the take records (a take sung line by line
 *  does: ai-artifact.ts singerId), else `given` (route CLI --singer). Throws when the song has no chorus, the chorus no
 *  lead take, neither names a singer, or both do and differ. */
function chorusTakeOf(final: Song, given: string | undefined): { section: string; singerId: string } {
  const section = final.songStructure.find((s) => kindOf(s.name) === 'chorus')?.name;
  if (section === undefined) throw new Error(`The finished song has no chorus to sing on screen (sections: ${final.songStructure.map((s) => s.name).join(', ')})`);
  const take = leadTakeOf(final, section);
  if (take === undefined) throw new Error(`The finished song has no sung lead take in ${section}: Sing on screen needs the singer of that take`);
  const recorded = (take as { singerId?: unknown }).singerId;
  if (typeof recorded === 'string' && recorded !== '') {
    if (given !== undefined && given !== recorded) throw new Error(`The finished song's take of ${section} was sung by ${recorded}, but the route was given the singer ${given} (--singer)`);
    return { section, singerId: recorded };
  }
  if (given === undefined) {
    throw new Error(`The finished song's take of ${section} records no singer (${take.id}; only a take sung line by line records one): give the route its singer with --singer <id>`);
  }
  return { section, singerId: given };
}

/** The song has written words (generator params `lyrics`). */
const hasLyrics = (song: Song) => {
  const lyrics = innerParams(song).lyrics;
  return lyrics !== undefined && lyrics !== null && Object.keys(lyrics as object).length > 0;
};

/**
 * The vocals (owner 2026-12-15): Write lyrics and Sing the first chorus on screen, then the finished song's lyrics and
 * takes brought in (they replace what the writer and the singer just made). Each job step is planned until it has run
 * (`jobsRun`: the check plans on after each job); a song with words before Write lyrics has run throws, as the route
 * must show the words being written. An upload the song has that the finished song has not (Sing's own drop chops,
 * "Vocal chops") is removed before Bring in, which also refuses a track name the song already has.
 */
function vocalSteps(current: Song, final: Song, finalProjectId: string, singerId: string | undefined, jobsRun: readonly string[]): RouteStep[] {
  const vocal = (s: Song) => s.aiArtifacts.filter((a) => VOCAL_ARTIFACT_KINDS.has(a.kind));
  const vocals = !same(vocal(current).map((a) => a.id).sort(), vocal(final).map((a) => a.id).sort()) || !same(current.vocals, final.vocals);
  const have = new Set(current.aiArtifacts.map((a) => a.id));
  const userAudio = final.aiArtifacts.filter((a) => a.kind === 'user-audio' && !have.has(a.id)).map((a) => (a.attachedTo as { instrument: string }).instrument);
  const finalIds = new Set(final.aiArtifacts.map((a) => a.id));
  const stray = [...new Set(current.aiArtifacts.filter((a) => a.kind === 'user-audio' && !finalIds.has(a.id)).map((a) => (a.attachedTo as { instrument: string }).instrument))];
  if (!vocals && userAudio.length === 0 && stray.length === 0) return [];
  const out: RouteStep[] = [];
  if (vocals) {
    const chorus = chorusTakeOf(final, singerId);
    if (!jobsRun.includes('write_lyrics')) {
      if (hasLyrics(current)) throw new Error('The song has lyrics before Write lyrics: the route must show the words being written, so it cannot start from a song with words');
      out.push(step('write_lyrics', {}, 'vocals', 'The melody is set, so the words come next: I ask Casperaki to write the lyrics.'));
    }
    if (!jobsRun.includes('sing')) {
      out.push(step('sing', { sections: [chorus.section], singerId: chorus.singerId }, 'vocals', `I want to hear how the new words sing, so the singer sings ${sectionWord(final, chorus.section)}.`));
    }
  }
  for (const track of stray) {
    out.push(step('remove_track', { track }, 'vocals', `Sing made its own ${track.toLowerCase()}; the ones I kept for this song come in with the takes, so these go.`));
  }
  out.push(
    step(
      'bring_in_from_song',
      { project: finalProjectId, vocals, userAudio },
      'vocals',
      vocals
        ? 'These are the lyrics and the takes I kept for this song, so I bring them in instead of the ones just made.'
        : 'The recordings were already made for this song, so I bring them in as they are.',
    ),
  );
  return out;
}

function mixSteps(current: Song, ctx: PlanContext, finalMix: MixOverrides | null): RouteStep[] {
  const have = effectiveMix(ctx.mix.current, ctx.mix.standard);
  const want = effectiveMix(finalMix, ctx.mix.standard);
  const out: RouteStep[] = [];
  for (const bus of [...new Set([...Object.keys(have.buses), ...Object.keys(want.buses)])].sort()) {
    const chain = ctx.mix.standard.find((c) => c.bus === bus)!;
    for (const slot of [...new Set([...Object.keys(have.buses[bus] ?? {}), ...Object.keys(want.buses[bus] ?? {})])].sort()) {
      const std = chain.plugins[Number(slot)]!.params;
      const h = have.buses[bus]?.[slot] ?? std;
      const w = want.buses[bus]?.[slot] ?? std;
      w.forEach((value, param) => {
        if (Math.abs(value - h[param]!) < 1e-9) return;
        // Back to the standard value: its own button, exact (the standard values lie between the slider's steps).
        if (Math.abs(value - std[param]!) < 1e-9) {
          out.push(step('reset_bus_setting', { bus, slot: Number(slot), setting: param }, 'mix', `The ${bus === 'kicks' ? 'kick' : bus} bus goes back to its standard level, because the louder ${bus === 'kicks' ? 'kick' : 'setting'} fights the bass here.`));
        } else {
          out.push(step('set_bus_setting', { bus, slot: Number(slot), param, value }, 'mix', `A small change on the ${bus} bus balances it against the rest of the mix.`));
        }
      });
    }
  }
  void current;
  return out;
}

// ---- the plan ----

function step(tool: string, args: Record<string, unknown>, group: Group, why: string): RouteStep {
  return { tool, args, group, show: 'batch', why };
}

/** The section kinds a step works on ("" when it names none): for the full/batch choice. */
function kindsOfArgs(args: Record<string, unknown>): string {
  const names = [args.section, args.from, ...(Array.isArray(args.sections) ? args.sections : []), ...(Array.isArray(args.to) ? args.to : [])].filter((x): x is string => typeof x === 'string');
  return [...new Set(names.map(kindOf))].sort().join(',');
}

/** 'full' for the first step of each tool and each section kind it works on, 'batch' for repeats; every lead-note
 *  edit is shown in full (the producer's own touch). */
export function assignShow(steps: readonly RouteStep[]): RouteStep[] {
  const seen = new Set<string>();
  return steps.map((s) => {
    const key = `${s.tool}|${kindsOfArgs(s.args)}`;
    const full = s.tool === LEAD_EDIT_TOOL || !seen.has(key);
    seen.add(key);
    return { ...s, show: full ? 'full' : 'batch' };
  });
}

function melodySteps(current: Song, final: Song, detour: MelodyDetour | undefined): RouteStep[] {
  const out: RouteStep[] = [];
  if (innerParams(current).vocalMelody === false) {
    out.push(step('write_melody', {}, 'melody', 'Every song starts with a tune, so I ask Casperaki for a first melody.'));
  }
  const firstOfKind = new Map<string, string>();
  for (const s of final.songStructure) if (!firstOfKind.has(kindOf(s.name))) firstOfKind.set(kindOf(s.name), s.name);
  const finalVariants = (innerParams(final).melodyVariants ?? {}) as Record<string, number>;
  for (const [kind, section] of firstOfKind) {
    if (finalVariants[kind] === undefined && detour?.kind !== kind) continue;
    const target = detour?.kind === kind ? detour.variant : melodyVariantOf(final, kind);
    const clicks = target - melodyVariantOf(current, kind);
    for (let i = 0; i < clicks; i++) {
      out.push(step('new_melody', { section }, 'melody', i === 0 ? `The first tune for ${sectionWords(final, kind, true)} does not catch me yet, so I ask for another one.` : `Still not the one for ${sectionWords(final, kind, true)}: another try.`));
    }
  }
  if (detour !== undefined && melodyVariantOf(current, detour.kind) === detour.variant) {
    const from = leadOf(current, detour.section);
    const edits = leadEdits(from, detour.targetLead);
    if (edits === undefined) throw new Error(`The lead of ${detour.section} has more notes than the one aimed at: no tool deletes a lead note`);
    // Gate (review 2026-12-14): the route plans only steps the producer can click.
    throw new Error(
      `A melody detour in ${detour.section} would need ${edits.length} lead-note edit${edits.length === 1 ? '' : 's'} (${edits.map((e) => leadEditWords(e, from)).join('; ')}), but lead-note edits have no assistant tool or click path (${LEAD_EDIT_TOOL}): build them before planning a detour`,
    );
  }
  return out;
}

function trackSteps(current: Song, final: Song, soundNames: Readonly<Record<string, string>>): RouteStep[] {
  const done = (innerParams(current).trackEdits ?? []) as readonly Record<string, unknown>[];
  const all = (innerParams(final).trackEdits ?? []) as readonly Record<string, unknown>[];
  if (!same(all.slice(0, done.length), done)) throw new Error(`The song's track edits (${JSON.stringify(done)}) are not the start of the finished song's (${JSON.stringify(all)})`);
  return all.slice(done.length).map((e) => {
    if (e.kind === 'addTrack') {
      const track = String(e.track);
      return step('add_track', { family: e.family, sections: e.segments, ...(e.soundId !== undefined ? { soundId: e.soundId } : {}) }, 'tracks', `A ${trackWords(track)} under ${sectionsWords(final, e.segments as string[])} fills the space the vocal leaves.`);
    }
    if (e.kind === 'changeSound') {
      const track = String(e.track);
      if (typeof e.soundId !== 'string' || e.soundId === '') throw new Error(`The sound change of ${track} has no catalog sound id: ${JSON.stringify(e)}`);
      const soundId = e.soundId;
      // The public name, as the Studio shows it (and the Change sound window finds it by): never the library's name.
      const name = soundNames[soundId];
      if (name === undefined) throw new Error(`The route changes the sound of ${track} to ${soundId}, but its name (to search for it in the Change sound window) was not given`);
      return step('change_sound', { track: e.track, soundId, soundName: name }, 'tracks', `The ${trackWords(track)} sounds better as ${name}, which sits more warmly under the vocal.`);
    }
    throw new Error(`The planner has no step for the track edit ${JSON.stringify(e)}`);
  });
}

/**
 * The steps from `template` (the song the producer stands on) to `final`, in the episode's order, each with its
 * group, show and narration note. `finalProject`: the finished song's project id (the bring-in names it) and mix.
 */
export function planRoute(template: Song, final: Song, finalProject: { readonly id: string; readonly mix: MixOverrides | null }, ctx: PlanContext): RouteStep[] {
  const steps = [
    ...melodySteps(template, final, ctx.melodyDetour),
    ...trackSteps(template, final, ctx.soundNames ?? {}),
    ...vocalSteps(template, final, finalProject.id, ctx.singerId, ctx.jobsRun ?? []),
    ...partSteps(template, final),
    ...drumSteps(template, final),
    ...fillSteps(template, final),
    ...transitionSteps(template, final, ctx.soundNames ?? {}),
    ...mixSteps(template, ctx, finalProject.mix),
    step('save', {}, 'finish', 'The song is where I want it, so I save it.'),
  ];
  return assignShow([...steps].sort((x, y) => GROUPS.indexOf(x.group) - GROUPS.indexOf(y.group)));
}
