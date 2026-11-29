import type { AIArtifact, Song } from '@casperaki/song-schema';
import type { VocalFxEffect } from '@casperaki/song-schema/vocal-fx';
import {
  echoWordsThatFit,
  effectsOnWords,
  fitsMelody,
  fixedMoment,
  isOlderVersionFx,
  LINE_EFFECTS,
  lineWords,
  MAX_ECHO_WORDS,
  momentWords,
  placeOf,
  sameTypeMatches,
  sameTypeSections,
  sectionTypeOfSegment,
  SUGGESTED_EFFECTS,
  type Candidate,
  type Line,
  type PlaceMoment,
} from '@casperaki/song-schema/vocal-fx-moments';

import { rapSectionLabel } from './RapDialog';
import { VOCAL_FX_LABELS } from './vocalFxList';

// Placing vocal effects by hand (owner 2026-11-29): the piano roll's "Add vocal effect" menu on the lead's notes,
// "Approve in every Chorus" in the Vocal FX list, and approving an effect made by an older version (rendered again).
// Each makes moments for the brain's vocalFx task option `place`; whether one fits is told by the very rules the brain
// checks (fitsMelody, @casperaki/song-schema/vocal-fx-moments), so the menu and the brain never disagree.

const SECTION_TYPE_LABELS: Readonly<Record<string, string>> = {
  intro: 'Intro',
  verse: 'Verse',
  preChorus: 'Pre-chorus',
  chorus: 'Chorus',
  bridge: 'Bridge',
  break: 'Break',
  outro: 'Outro',
};

/** "Chorus" for a chorus section ("chorus2", or a "Hook" stored as a chorus), undefined when the type can't be told. */
export function sectionTypeLabel(song: Pick<Song, 'songStructure'>, segment: string): string | undefined {
  const t = sectionTypeOfSegment(song, segment);
  if (t === undefined) return undefined;
  const label = SECTION_TYPE_LABELS[t];
  if (label === undefined) throw new Error(`sectionTypeLabel: no label for the section type "${t}"`);
  return label;
}

/** "every Chorus" when `segment` has other sections of its type, else undefined (the type can't be told, or it is
 *  the only one). */
export function everyLabel(song: Pick<Song, 'songStructure'>, segment: string): string | undefined {
  const others = sameTypeSections(song, segment);
  if (others === undefined || others.length === 0) return undefined;
  return `every ${sectionTypeLabel(song, segment)!}`;
}

/** One section a copy was not made in, and why. */
export type Skipped = { readonly segment: string; readonly why: string };

/** "Not in Chorus 2: “Notice” is sung there only once. Not in Hook: …" (empty when nothing was skipped). */
export function skippedMessage(skipped: readonly Skipped[]): string {
  return skipped.map((s) => `Not in ${rapSectionLabel(s.segment)}: ${s.why}.`).join(' ');
}

/** `origin` copied into every other section of its type where the words are sung (sameTypeMatches) and the effect
 *  fits the melody there; the others skipped, with why. The brain checks the overlaps when it places them. */
export function copiesOf(song: Song, lines: readonly Line[], origin: Candidate, reason: string): { place: PlaceMoment[]; skipped: Skipped[] } {
  const place: PlaceMoment[] = [];
  const skipped: Skipped[] = [];
  for (const m of sameTypeMatches(song, lines, origin, effectsOnWords(song))) {
    if ('why' in m) {
      skipped.push(m);
      continue;
    }
    const why = fitsMelody(m.candidate, lines, song.bpm);
    if (why !== null) skipped.push({ segment: m.segment, why });
    else place.push(placeOf(m.candidate, reason));
  }
  return { place, skipped };
}

/** An artifact as the moment it was made on (fixedMoment), on the song's sung lines. */
function momentOf(song: Song, lines: readonly Line[], fx: AIArtifact): Candidate {
  if (fx.attachedTo.scope !== 'segment') throw new Error(`the vocal-fx artifact "${fx.id}" is not attached to a section`);
  if (fx.vocalFx === undefined) throw new Error(`the vocal-fx artifact "${fx.id}" has no vocalFx`);
  return fixedMoment({ id: fx.id, segment: fx.attachedTo.segment, ...fx.vocalFx }, lines, song.bpm);
}

/** Whether approving the effect renders it again (made by an older version: isOlderVersionFx), and the button's words. */
export function approveLabel(fx: AIArtifact): string {
  if (fx.vocalFx === undefined) throw new Error(`the vocal-fx artifact "${fx.id}" has no vocalFx`);
  return isOlderVersionFx(fx.vocalFx) ? 'Approve (re-renders it)' : 'Approve';
}

/**
 * What Approve does on an effect (`everywhere`: "Approve in every Chorus" too): `approveId` (approve it as it is) or,
 * for an effect made by an older version, a placed moment that renders it again in its place (`replaces`, arriving
 * approved); with `everywhere`, the same effect on the same words in every other section of its type (copiesOf).
 * `place` is what the vocalFx task is started with (empty: nothing to start); `skipped` names the sections left out.
 */
export function approvePlan(song: Song, lines: readonly Line[], fx: AIArtifact, everywhere: boolean): { approveId?: string; place: PlaceMoment[]; skipped: Skipped[] } {
  if (fx.vocalFx === undefined) throw new Error(`the vocal-fx artifact "${fx.id}" has no vocalFx`);
  if (fx.vocalFx.approved === true) throw new Error(`the vocal effect "${fx.id}" is already approved`);
  const older = isOlderVersionFx(fx.vocalFx);
  const origin = older || everywhere ? momentOf(song, lines, fx) : undefined;
  const place: PlaceMoment[] = older ? [placeOf(origin!, fx.vocalFx.reason, fx.id)] : [];
  const skipped: Skipped[] = [];
  if (everywhere) {
    const copies = copiesOf(song, lines, origin!, `Like the one in ${rapSectionLabel(origin!.segment)}: ${fx.vocalFx.reason}`);
    place.push(...copies.place);
    skipped.push(...copies.skipped);
  }
  return { ...(older ? {} : { approveId: fx.id }), place, skipped };
}

/** One effect of the Add vocal effect menu: enabled with its moment (`place`) when it fits there, else greyed with
 *  `why`; `everywhere`: the same in every other section of the type, when it has any. */
export type AddEffectItem = {
  readonly effect: VocalFxEffect;
  /** "Delay throw", "Echo of “call me”". */
  readonly label: string;
  readonly place?: PlaceMoment;
  readonly why?: string;
  readonly everywhere?: { readonly label: string; readonly place: PlaceMoment[]; readonly skipped: Skipped[] };
};

/** The menu: what it is on ("“Notice”" or a line), and its items; or why there is none. */
export type AddEffectMenu = { readonly title: string; readonly items: AddEffectItem[] } | { readonly none: string };

const REASON = 'Added by hand.';

/**
 * The Add vocal effect menu for notes of section `segment`'s lead (`starts`: the notes' starts in beats from the section
 * start, as the piano roll shows them; one note, a word or a selection). The notes must lie on one sung line. Every
 * suggested effect (SUGGESTED_EFFECTS: no word stutter or hard tune) is listed: a line effect on the whole line, an
 * echo on the line's last word copying the most of its last words that fit (as a run would), a word effect on the
 * word the notes are in; each enabled when fitsMelody says it fits there, greyed with its reason otherwise.
 */
export function addEffectMenu(song: Song, lines: readonly Line[], segment: string, starts: readonly number[]): AddEffectMenu {
  if (starts.length === 0) throw new Error('addEffectMenu: no notes');
  const sectionLines = lines.filter((l) => l.segment === segment);
  if (sectionLines.length === 0) return { none: `${rapSectionLabel(segment)} has no sung words: write the lyrics and sing it first.` };
  const at = starts.map((b) => {
    for (const l of sectionLines) {
      const i = l.notes.findIndex((n) => Math.abs(n.start - b) < 1e-6);
      if (i >= 0) return { line: l, note: i };
    }
    return undefined;
  });
  if (at.some((x) => x === undefined)) return { none: 'These notes are not the sung melody (sing the section first).' };
  const line = at[0]!.line;
  if (at.some((x) => x!.line !== line)) return { none: 'Choose notes of one sung line.' };
  const words = lineWords(line);
  const touched = words.filter((w) => at.some((x) => x!.note >= w.firstNote && x!.note <= w.lastNote));
  const one = touched.length === 1 ? touched[0]! : undefined;
  const base = { segment, line: line.index, reason: REASON, source: 'lyrics' as const, strength: 0 };
  const every = everyLabel(song, segment);
  const items = SUGGESTED_EFFECTS.map((effect): AddEffectItem => {
    const name = VOCAL_FX_LABELS[effect];
    let c: Candidate;
    if (LINE_EFFECTS.includes(effect)) c = { ...base, effect, firstNote: 0, lastNote: line.notes.length - 1 };
    else if (effect === 'echo') {
      const last = words.at(-1)!;
      const probe: Candidate = { ...base, effect, firstNote: last.firstNote, lastNote: last.lastNote, echoWords: MAX_ECHO_WORDS };
      const why = fitsMelody(probe, lines, song.bpm);
      if (why !== null) return { effect, label: name, why };
      c = { ...probe, echoWords: echoWordsThatFit(probe, lines, song.bpm) };
    } else {
      if (one === undefined) return { effect, label: name, why: 'it goes on one word: choose notes of one word' };
      c = { ...base, effect, firstNote: one.firstNote, lastNote: one.lastNote };
    }
    const why = fitsMelody(c, lines, song.bpm);
    const label = effect === 'echo' || LINE_EFFECTS.includes(effect) ? `${name} on “${momentWords(c, lines)}”` : name;
    if (why !== null) return { effect, label, why };
    const place = placeOf(c, REASON);
    if (every === undefined) return { effect, label, place };
    const copies = copiesOf(song, lines, c, REASON);
    return { effect, label, place, everywhere: { label: `${label} here and in ${every}`, place: [place, ...copies.place], skipped: copies.skipped } };
  });
  const title = one !== undefined ? `“${one.text}”` : `“${line.text}”`;
  return { title, items };
}

/** The notes a right-click in the piano roll means: every note starting inside the selection when the clicked note
 *  (index `clicked`) is in it, else the clicked note alone. Beats from the section start. */
export function notesForMenu(notes: readonly { readonly start: number }[], clicked: number, sel: { readonly start: number; readonly end: number } | undefined): number[] {
  const at = notes[clicked];
  if (at === undefined) throw new Error(`notesForMenu: no note ${clicked}`);
  const inSel = (b: number) => sel !== undefined && b >= sel.start - 1e-6 && b < sel.end - 1e-6;
  if (!inSel(at.start)) return [clicked];
  return notes.flatMap((n, i) => (inSel(n.start) ? [i] : []));
}
