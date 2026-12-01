import type { AIArtifact, Song } from '@casperaki/song-schema';
import { ACE_LAYER_KIND, aceInstrumentOfTrack } from '@casperaki/song-schema/ace-layer';
import { isRapFx, vocalFxAlternativesOf, vocalFxOf, vocalFxTakeOf, type VocalFxEffect } from '@casperaki/song-schema/vocal-fx';
import {
  checkPlaced,
  echoWordsThatFit,
  effectsOnWords,
  existingMoments,
  fixedMoment,
  isOlderVersionFx,
  LINE_EFFECTS,
  linePlays,
  lineWords,
  MAX_ECHO_WORDS,
  melodyCheck,
  momentsOnWords,
  momentWords,
  placeOf,
  playingKey,
  sameTypeMatches,
  sameTypeSections,
  sectionTypeOfSegment,
  RAP_ONLY_EFFECTS,
  SUGGESTED_EFFECTS,
  type Candidate,
  type ExistingMoment,
  type Line,
  type PlaceMoment,
  type PlayingTakes,
} from '@casperaki/song-schema/vocal-fx-moments';
import { rejectionMatches, vocalFxRejectedOfSong } from '@casperaki/song-schema/vocal-fx-rejected';

import { takeKey } from '../singing';
import { rapSectionLabel } from './RapDialog';
import { VOCAL_FX_LABELS } from './vocalFxList';

// Placing vocal effects by hand (owner 2026-11-29): the piano roll's "Add vocal effect" menu on the lead's notes,
// "Approve in every Chorus" in the Vocal FX list, and Re-render for an effect made by an older version. Each makes
// moments for the brain's vocalFx task option `place`, pre-checked here with the very checks the brain runs on them
// (checkPlaced over existingMoments, @casperaki/song-schema/vocal-fx-moments): what is refused is said before any task
// starts, the rules of taste a placement breaks are shown as warnings, and the unticked suggestions it displaces are
// named.

/** What the checks need of the song: its sung and rap lines (leadAndRapLinesOf), and the takes that play. */
export type PlaceContext = { readonly song: Song; readonly lines: readonly Line[]; readonly playing: PlayingTakes };

/** The takes that play (`stale`: staleTakes), not muted, not stale: each section's lead take (a soulx-vocal take on
 *  Vocal) by its section, and its rap take (on a rap track: docs/superpowers/plans/2026-12-01-rap-fx.md) by
 *  playingKey(section, true). The brain's playingLeadTakes and playingRapTakes tell the same from the take's
 *  fingerprint. Errors name a section with two such takes of one track. */
export function playingTakes(song: Song, stale: ReadonlySet<string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of song.aiArtifacts) {
    if (a.attachedTo.scope !== 'segment' || a.attachedTo.instrument === undefined) continue;
    const lead = a.kind === 'soulx-vocal' && a.attachedTo.instrument === 'Vocal';
    const rap = a.kind === ACE_LAYER_KIND && aceInstrumentOfTrack(a.attachedTo.instrument) === 'rap';
    if (!lead && !rap) continue;
    if (a.muted === true || stale.has(takeKey(a.attachedTo.instrument, a.attachedTo.segment))) continue;
    const segment = a.attachedTo.segment;
    const key = playingKey(segment, rap);
    if (out.has(key)) throw new Error(`${segment} has more than one playing ${rap ? 'rap' : 'lead'} take (${out.get(key)!}, ${a.id})`);
    out.set(key, a.id);
  }
  return out;
}

/** Whether a rap take plays (for leadAndRapLinesOf): not muted, and not stale (`stale`: staleTakes). The brain's
 *  isRapTakePlaying tells the same from the take's fingerprint. */
export const rapTakePlays =
  (stale: ReadonlySet<string>) =>
  (a: AIArtifact): boolean =>
    a.muted !== true && a.attachedTo.scope === 'segment' && a.attachedTo.instrument !== undefined && !stale.has(takeKey(a.attachedTo.instrument, a.attachedTo.segment));

/** The lines the brain checks placed moments on (the playing sections'), and the song's effects in their way. `asIs`:
 *  an effect being approved as it is now (it is no longer an unticked suggestion a placement may displace); `exclude`:
 *  the ones left out (one being rendered again, with its alternatives: a re-render never removes them). */
function inTheWay(ctx: PlaceContext, o: { asIs?: string; exclude?: readonly string[] } = {}): { lines: Line[]; existing: ExistingMoment[] } {
  const lines = ctx.lines.filter((l) => linePlays(ctx.playing, l) && (l.rap === undefined || ctx.playing.get(playingKey(l.segment, true)) === l.rap.takeId));
  const existing = existingMoments(ctx.song, lines, ctx.playing, new Set(o.exclude !== undefined ? o.exclude : [])).map((e) => (e.id === o.asIs ? { ...e, displaceable: false } : e));
  return { lines, existing };
}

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

/** A rule of taste a placement breaks (it goes ahead): where, and which. */
export type Warning = { readonly segment: string; readonly words: string; readonly why: string };

/** What a set of placed moments will do, as the brain will find it: `place` (what to start the task with),
 *  `warnings`, `displaces` (the unticked suggestions removed: "Hard tune on “…” in Chorus 2"), `replacesGroups` (the
 *  positions of alternatives removed: "“…” in Chorus 2") and `skipped`. */
export type PlacePlan = { readonly place: PlaceMoment[]; readonly warnings: Warning[]; readonly displaces: string[]; readonly replacesGroups: string[]; readonly skipped: Skipped[] };

/** "Not in Chorus 2: “Notice” is sung there only once. Not in Hook: …" (empty when nothing was skipped). */
export function skippedMessage(skipped: readonly Skipped[]): string {
  return skipped.map((s) => `Not in ${rapSectionLabel(s.segment)}: ${s.why}.`).join(' ');
}

/** A plan's warnings, displacements and skips, in one message (empty when it has none). */
export function planMessage(plan: Pick<PlacePlan, 'warnings' | 'displaces' | 'replacesGroups' | 'skipped'>): string {
  return [
    ...plan.warnings.map((w) => `Placed anyway in ${rapSectionLabel(w.segment)} (“${w.words}”): ${w.why}.`),
    ...(plan.displaces.length ? [`It takes the place of the unticked ${plan.displaces.join(', ')}.`] : []),
    ...(plan.replacesGroups.length ? [`It replaces the suggestions at ${plan.replacesGroups.join(', ')}.`] : []),
    skippedMessage(plan.skipped),
  ]
    .filter(Boolean)
    .join(' ');
}

/** The moments checked as the brain will (checkPlaced), with `reasons` for the placed ones (and what `replaces` they
 *  render again). */
function planOf(ctx: PlaceContext, way: { lines: Line[]; existing: ExistingMoment[] }, moments: readonly { c: Candidate; reason: string; replaces?: string }[], skipped: Skipped[]): PlacePlan {
  const { accepted, refused } = checkPlaced(moments.map((m) => m.c), way.lines, ctx.song.bpm, way.existing);
  const words = (c: Candidate) => momentWords(c, ctx.lines);
  const named = (id: string) => {
    const e = way.existing.find((x) => x.id === id)!;
    return `${VOCAL_FX_LABELS[e.effect].toLowerCase()} on “${words(e)}” in ${rapSectionLabel(e.segment)}`;
  };
  // a group of alternatives (effects of a section sharing a group) removed whole is named once, by its position (its
  // first member's words); when only some of its members go, each is named
  const displaced = [...new Set(accepted.flatMap((a) => a.displaces))];
  const positionOf = (id: string): string | undefined => {
    const members = vocalFxAlternativesOf(ctx.song, id);
    if (members.length < 2 || !members.every((m) => displaced.includes(m.id))) return undefined;
    const first = members[0]!;
    if (first.attachedTo.scope !== 'segment') throw new Error(`the vocal-fx artifact "${first.id}" is not attached to a section`);
    return `“${first.vocalFx!.words}” in ${rapSectionLabel(first.attachedTo.segment)}`;
  };
  return {
    place: accepted.map((a) => {
      const m = moments.find((x) => x.c === a.c)!;
      return placeOf(a.c, m.reason, m.replaces);
    }),
    warnings: accepted.flatMap((a) => a.warnings.map((why) => ({ segment: a.c.segment, words: words(a.c), why }))),
    displaces: displaced.filter((id) => positionOf(id) === undefined).map(named),
    replacesGroups: [...new Set(displaced.flatMap((id) => {
      const at = positionOf(id);
      return at === undefined ? [] : [at];
    }))],
    skipped: [...skipped, ...refused.map((r) => ({ segment: r.c.segment, why: r.why }))],
  };
}

/** `origin` in every other section of its type where the words are sung (sameTypeMatches), skipping a section that
 *  already has the effect on those words or where the person rejected it there. Not yet checked against the rules. */
function copiesOf(ctx: PlaceContext, origin: Candidate): { copies: Candidate[]; skipped: Skipped[] } {
  const rejected = vocalFxRejectedOfSong(ctx.song);
  const words = momentWords(origin, ctx.lines);
  const copies: Candidate[] = [];
  const skipped: Skipped[] = [];
  for (const m of sameTypeMatches(ctx.song, ctx.lines, origin, effectsOnWords(ctx.song))) {
    if ('why' in m) skipped.push(m);
    else if (rejected.some((r) => rejectionMatches(r, { segment: m.segment, effect: origin.effect, words, rap: origin.rap === true }))) skipped.push({ segment: m.segment, why: `you rejected this effect on “${words}” there` });
    else copies.push(m.candidate);
  }
  return { copies, skipped };
}

/** An artifact as the moment it was made on (fixedMoment), on the song's sung lines. */
function momentOf(ctx: PlaceContext, fx: AIArtifact): Candidate {
  if (fx.attachedTo.scope !== 'segment') throw new Error(`the vocal-fx artifact "${fx.id}" is not attached to a section`);
  if (fx.vocalFx === undefined) throw new Error(`the vocal-fx artifact "${fx.id}" has no vocalFx`);
  return fixedMoment({ id: fx.id, segment: fx.attachedTo.segment, rap: isRapFx(fx), ...fx.vocalFx }, ctx.lines, ctx.song.bpm);
}

/**
 * Approve (owner 2026-11-29): the effect is approved as it is (an effect made by an older version too: its audio
 * plays as before, only its preview is the old kind). With `everywhere` ("Approve in every Chorus"), the same effect on
 * the same words in every other section of its type: where a section already has it as a pending suggestion, that one
 * is approved too (`alsoApprove`: its take must play there); elsewhere it is placed, checked as the brain will check
 * it: `place` (what to start the task with: empty, nothing to start), the warnings, the unticked suggestions
 * displaced, and the sections skipped (one where it is approved already among them).
 */
export function approvePlan(ctx: PlaceContext, fx: AIArtifact, everywhere: boolean): PlacePlan & { approveId: string; alsoApprove: string[]; approvedThere: string[] } {
  if (fx.vocalFx === undefined) throw new Error(`the vocal-fx artifact "${fx.id}" has no vocalFx`);
  if (fx.vocalFx.approved === true) throw new Error(`the vocal effect "${fx.id}" is already approved`);
  if (!everywhere) return { approveId: fx.id, alsoApprove: [], approvedThere: [], place: [], warnings: [], displaces: [], replacesGroups: [], skipped: [] };
  if (fx.vocalFx.mode === 'band') throw new Error(`the vocal effect "${fx.id}" is a dropout, one per song: approve it alone, not in every section of its type`);
  const origin = momentOf(ctx, fx);
  const words = momentWords(origin, ctx.lines);
  const { copies, skipped } = copiesOf(ctx, origin);
  // the sections that have the effect on those words already (sameTypeMatches skips them): approve a pending one there
  const others = new Set(sameTypeSections(ctx.song, origin.segment) ?? []);
  const there = vocalFxOf(ctx.song).filter(
    (a) => a.id !== fx.id && a.attachedTo.scope === 'segment' && others.has(a.attachedTo.segment) && isRapFx(a) === isRapFx(fx) && a.vocalFx?.effect === origin.effect && a.vocalFx.words === words,
  );
  const alsoApprove: string[] = [];
  const approvedThere: string[] = [];
  const instead = new Map<string, string>();
  for (const a of there) {
    const segment = a.attachedTo.scope === 'segment' ? a.attachedTo.segment : '';
    if (a.vocalFx!.approved === true) {
      if (!instead.has(segment)) instead.set(segment, 'it is approved there already');
      continue;
    }
    const take = vocalFxTakeOf(ctx.song, a);
    if (take === undefined || ctx.playing.get(playingKey(segment, isRapFx(a))) !== take.id) {
      if (!instead.has(segment)) instead.set(segment, 'its effect there is silent: its take does not play (sing the section, or unmute its take)');
      continue;
    }
    alsoApprove.push(a.id);
    if (!approvedThere.includes(segment)) approvedThere.push(segment);
    instead.set(segment, '');
  }
  const kept = skipped.flatMap((sk) => {
    const why = instead.get(sk.segment);
    if (why === undefined) return [sk];
    return why === '' ? [] : [{ segment: sk.segment, why }];
  });
  const reason = `Like the one in ${rapSectionLabel(origin.segment)}: ${fx.vocalFx.reason}`;
  return { approveId: fx.id, alsoApprove, approvedThere, ...planOf(ctx, inTheWay(ctx, { asIs: fx.id }), copies.map((c) => ({ c, reason })), kept) };
}

/** What "Approve in every Chorus" does besides approving the effect: the copies it renders, and the sections whose
 *  copy already in the song it approves (empty when neither). */
export function approveEveryMessage(plan: Pick<PlacePlan, 'place'> & { readonly approvedThere: readonly string[] }): string {
  const rendering = plan.place.length > 0 ? `Rendering ${plan.place.length === 1 ? '1 copy' : `${plan.place.length} copies`} (Tasks menu); they arrive approved.` : '';
  const there = plan.approvedThere.map(rapSectionLabel);
  const approved = there.length > 0 ? `Approved the ${there.length === 1 ? 'one' : 'ones'} already in ${there.join(', ')}.` : '';
  return [rendering, approved].filter(Boolean).join(' ');
}

/** Re-render (owner 2026-11-29: a row action of its own, for an effect made by an older version): the same effect on
 *  the same words rendered again in its place (`replaces`; it arrives approved, with full previews), checked as the
 *  brain will check it. Undefined when the effect is current; `refusal` when its moment no longer fits (no Re-render
 *  then). */
export function rerenderPlan(ctx: PlaceContext, fx: AIArtifact): (PlacePlan & { refusal?: string }) | undefined {
  if (fx.vocalFx === undefined) throw new Error(`the vocal-fx artifact "${fx.id}" has no vocalFx`);
  if (fx.attachedTo.scope !== 'segment') throw new Error(`the vocal-fx artifact "${fx.id}" is not attached to a section`);
  if (!isOlderVersionFx(fx.vocalFx)) return undefined;
  const none = (refusal: string) => ({ place: [], warnings: [], displaces: [], replacesGroups: [], skipped: [], refusal });
  // its take must be the section's playing one (re-sung, stale or muted: nothing to render from), and its words still
  // sung there (fixedMoment finds the moment on them)
  const take = vocalFxTakeOf(ctx.song, fx);
  if (take === undefined || ctx.playing.get(playingKey(fx.attachedTo.segment, isRapFx(fx))) !== take.id) return none('its take does not play (it was sung again, changed or muted)');
  if (momentsOnWords(fx.attachedTo.segment, isRapFx(fx), fx.vocalFx.effect, fx.vocalFx.words, ctx.lines, '').length === 0) return none(`“${fx.vocalFx.words}” is no longer ${isRapFx(fx) ? 'rapped' : 'sung'} there`);
  const origin = momentOf(ctx, fx);
  const plan = planOf(ctx, inTheWay(ctx, { exclude: vocalFxAlternativesOf(ctx.song, fx.id).map((a) => a.id) }), [{ c: origin, reason: fx.vocalFx.reason, replaces: fx.id }], []);
  return plan.place.length ? plan : { ...plan, refusal: plan.skipped[0]!.why };
}

/** One effect of the Add vocal effect menu: enabled with its plan when the brain would place it, else greyed with
 *  `why`; `everywhere`: the same in every other section of the type too, when it has any. */
export type AddEffectItem = {
  readonly effect: VocalFxEffect;
  /** "Delay throw", "Echo on “call me”". */
  readonly label: string;
  readonly plan?: PlacePlan;
  readonly why?: string;
  readonly everywhere?: { readonly label: string; readonly plan: PlacePlan };
};

/** The menu: what it is on ("“Notice”" or a line), and its items; or why there is none. */
export type AddEffectMenu = { readonly title: string; readonly items: AddEffectItem[] } | { readonly none: string };

const REASON = 'Added by hand.';

/**
 * The Add vocal effect menu for notes of section `segment`'s lead (`starts`: the notes' starts in beats from the section
 * start, as the piano roll shows them; one note, a word or a selection). The notes must lie on one sung line. Every
 * suggested effect (SUGGESTED_EFFECTS: no word stutter; hard tune again since its WORLD rebuild) but the rap's own
 * (RAP_ONLY_EFFECTS) is listed: a line
 * effect on the whole line, an echo on the line's last word copying the most of its last words that fit, a word effect
 * on the word the notes are in; each enabled when the brain would place it (its warnings and displacements shown), greyed with why otherwise.
 */
export function addEffectMenu(ctx: PlaceContext, segment: string, starts: readonly number[]): AddEffectMenu {
  if (starts.length === 0) throw new Error('addEffectMenu: no notes');
  const { song, lines } = ctx;
  // the piano roll's notes are the sung melody's: the sung lines only (the rap has no notes there)
  const sectionLines = lines.filter((l) => l.segment === segment && l.rap === undefined);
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
  const way = inTheWay(ctx);
  // the rap's own effects (rap FX plan, Task R3) never go on the lead's notes
  const items = SUGGESTED_EFFECTS.filter((e) => !RAP_ONLY_EFFECTS.includes(e)).map((effect): AddEffectItem => {
    const name = VOCAL_FX_LABELS[effect];
    let c: Candidate;
    if (LINE_EFFECTS.includes(effect)) c = { ...base, effect, firstNote: 0, lastNote: line.notes.length - 1 };
    else if (effect === 'echo') {
      const last = words.at(-1)!;
      const probe: Candidate = { ...base, effect, firstNote: last.firstNote, lastNote: last.lastNote, echoWords: MAX_ECHO_WORDS };
      const { refusal } = melodyCheck(probe, lines, song.bpm);
      if (refusal !== null) return { effect, label: name, why: refusal };
      c = { ...probe, echoWords: echoWordsThatFit(probe, lines, song.bpm) };
    } else if (effect === 'syllableDelay') {
      // on the last syllable of the line's last word (the brain's rule), whichever notes were clicked
      const last = words.at(-1)!;
      c = { ...base, effect, firstNote: last.lastNote, lastNote: last.lastNote };
    } else if (effect === 'reverbBloom') {
      // over the whole words chosen
      c = { ...base, effect, firstNote: touched[0]!.firstNote, lastNote: touched.at(-1)!.lastNote };
    } else {
      if (one === undefined) return { effect, label: name, why: 'it goes on one word: choose notes of one word' };
      c = { ...base, effect, firstNote: one.firstNote, lastNote: one.lastNote };
    }
    const named = effect === 'echo' || effect === 'syllableDelay' || LINE_EFFECTS.includes(effect) || (effect === 'reverbBloom' && one === undefined);
    const label = named ? `${name} on “${momentWords(c, lines)}”` : name;
    const plan = planOf(ctx, way, [{ c, reason: REASON }], []);
    if (plan.place.length === 0) return { effect, label, why: plan.skipped[0]!.why };
    // one dropout per song (rap FX plan, Task R4): never placed in every section of its type
    if (every === undefined || effect === 'dropout') return { effect, label, plan };
    const { copies, skipped } = copiesOf(ctx, c);
    const all = planOf(ctx, way, [{ c, reason: REASON }, ...copies.map((x) => ({ c: x, reason: REASON }))], skipped);
    return { effect, label, plan, everywhere: { label: `${label} here and in ${every}`, plan: all } };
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
