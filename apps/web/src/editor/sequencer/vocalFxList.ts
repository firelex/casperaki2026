import type { AIArtifact, Song } from '@casperaki/song-schema';
import { BACKINGS_SILENT_NOTE, BAND_FX_LISTEN, BAND_FX_NOTE, isOldStutter, isRapFx, OLD_STUTTER_VOCAL_FX, OLD_VOCAL_FX_PREVIEW, sectionStartSec, VOCAL_FX_SILENCES_BACKINGS, vocalFxOf, vocalFxTakeOf, type VocalFxEffect } from '@casperaki/song-schema/vocal-fx';

import { takeKey } from '../singing';
import { rapSectionLabel } from './RapDialog';

// What the Vocal FX window lists (docs/superpowers/specs/2026-11-29-vocal-fx-design.md, "What the person sees"), as
// plain functions of the song so the window stays thin.

export const VOCAL_FX_LABELS: Readonly<Record<VocalFxEffect, string>> = {
  hardTune: 'Hard tune',
  delayThrow: 'Delay throw',
  stutter: 'Lead-in stutter',
  telephone: 'Telephone',
  underwater: 'Underwater',
  reverseSwell: 'Reverse swell',
  tapeStop: 'Tape stop',
  wordStutter: 'Stutter',
  echo: 'Echo',
  reverbThrow: 'Reverb throw',
  syllableDelay: 'Delay (last syllable)',
  reverbBloom: 'Reverb bloom',
  pingPongStutter: 'Ping-pong stutter',
  rhymeStack: 'Rhyme stack',
  lowDouble: 'Low double',
  beatRepeat: 'Beat repeat',
  dropout: 'Dropout',
};

export type VocalFxRowState = 'playing' | 'outOfDate' | 'takeMuted';

/** Whether a patch's take lets it play: the same checks as isVocalFxPlaying in @casperaki/song-schema (which hashes
 *  in node; here `stale` is staleTakes of the song), the tick aside. An old stutter (isOldStutter) never plays. */
export function vocalFxRowState(song: Song, fx: AIArtifact, stale: ReadonlySet<string>): VocalFxRowState {
  if (fx.attachedTo.scope !== 'segment') throw new Error(`the vocal-fx artifact "${fx.id}" is not attached to a section`);
  if (fx.vocalFx === undefined) throw new Error(`the vocal-fx artifact "${fx.id}" has no vocalFx`);
  if (isOldStutter(fx.vocalFx)) return 'outOfDate';
  const take = vocalFxTakeOf(song, fx);
  // its take's track: the lead's Vocal, or the rap's
  if (take === undefined || stale.has(takeKey(vocalFxTrackOf(fx), fx.attachedTo.segment))) return 'outOfDate';
  return take.muted === true ? 'takeMuted' : 'playing';
}

/** The track an effect is on: "Vocal" (the lead), or the rap's track ("Rap"; docs/superpowers/plans/2026-12-01-rap-fx.md). */
export function vocalFxTrackOf(fx: AIArtifact): string {
  if (fx.attachedTo.scope !== 'segment' || fx.attachedTo.instrument === undefined) throw new Error(`the vocal-fx artifact "${fx.id}" is not attached to a section's track`);
  return fx.attachedTo.instrument;
}

/** Pending: a suggestion (a re-run of Add vocal FX may replace it); approved: the person keeps it, it always plays and
 *  every re-run keeps it (the artifact's `vocalFx.approved`). The list and the timeline both read it from here. */
export type VocalFxApproval = 'pending' | 'approved';

export function vocalFxApproval(fx: AIArtifact): VocalFxApproval {
  if (fx.vocalFx === undefined) throw new Error(`the vocal-fx artifact "${fx.id}" has no vocalFx`);
  return fx.vocalFx.approved === true ? 'approved' : 'pending';
}

/** What the window says, in one line, about the states. */
export const VOCAL_FX_STATES_HINT = 'Pending effects are suggestions; Approve keeps one through every new run; Reject removes it for good.';

/** The hint on an approved row's locked checkbox in Edit. */
export const APPROVED_TICK_HINT = 'approved — unapprove to switch it off';

export interface VocalFxRowData {
  readonly id: string;
  readonly segment: string;
  /** The track it is on: "Vocal" (the lead) or the rap's ("Rap"). */
  readonly track: string;
  /** The section for people ("Chorus 1"), with the track for a rap effect ("Verse 2 · Rap"). */
  readonly section: string;
  readonly words: string;
  /** The effect in words ("Hard tune"). */
  readonly effect: string;
  readonly reason: string;
  /** Ticked: it plays (when its take does). Always true when approved. */
  readonly on: boolean;
  /** Approved (vocalFxApproval): it always plays and re-runs keep it; otherwise pending. */
  readonly approved: boolean;
  /** Whether it can play (as isVocalFxPlaying, ticks aside): `playing`: its take plays, so it does when ticked;
   *  `outOfDate`: its take is gone (sung again) or was sung over a section that has changed; `takeMuted`: its take is
   *  muted there (under the rap, or Mute clip), so it is silent. */
  readonly state: VocalFxRowState;
  /** Where "in song" starts playing (seconds from the song start). */
  readonly inSongSec: number;
  /** Shown instead of the "with" and "without" buttons when the effect has no previews: an add effect made before
   *  previews ran to the word's end (OLD_VOCAL_FX_PREVIEW), or a band effect, which has no audio of its own
   *  (BAND_FX_LISTEN: a dropout is heard in the song). */
  readonly previewNote?: string;
  /** A band effect (a dropout: rap FX plan, Task R4): what it does to the band (BAND_FX_NOTE). One per song, so it is
   *  never approved in every section of its type. */
  readonly bandNote?: string;
  /** Shown for an out-of-date row in place of the usual "out of date" words: why this one is (OLD_STUTTER_VOCAL_FX). */
  readonly outOfDateNote?: string;
  /** A telephone or underwater line: the section's backing vocals are silent under it (BACKINGS_SILENT_NOTE). */
  readonly backingsNote?: string;
  /** Its alternatives' group (`vocalFx.group`): the effects of its section with the same group are other effects at
   *  the same position, of which at most one plays. Absent: a position of its own. */
  readonly group?: string;
  /** Where its effect starts (seconds from the song start). */
  readonly atSec: number;
}

/** One bar before an effect (seconds from the song start), never before the song starts. */
export function inSongSec(song: Song, segment: string, startSec: number): number {
  const bar = (4 * 60) / song.bpm;
  return Math.max(0, sectionStartSec(song, segment) + startSec - bar);
}

/** The song's effects in song order (section, then time in it). `stale`: staleTakes of the song. */
export function vocalFxRows(song: Song, stale: ReadonlySet<string>): VocalFxRowData[] {
  const order = new Map(song.songStructure.map((s, i) => [s.name, i]));
  const rows = vocalFxOf(song).map((a) => {
    const v = a.vocalFx;
    if (!v) throw new Error(`the vocal-fx artifact "${a.id}" has no vocalFx`);
    if (a.attachedTo.scope !== 'segment') throw new Error(`the vocal-fx artifact "${a.id}" is not attached to a section`);
    const segment = a.attachedTo.segment;
    const index = order.get(segment);
    if (index === undefined) throw new Error(`the vocal-fx artifact "${a.id}" is on "${segment}", which the song does not have`);
    const row: VocalFxRowData = {
      id: a.id,
      segment,
      track: vocalFxTrackOf(a),
      section: isRapFx(a) ? `${rapSectionLabel(segment)} · ${vocalFxTrackOf(a)}` : rapSectionLabel(segment),
      words: v.words,
      effect: VOCAL_FX_LABELS[v.effect],
      reason: v.reason,
      on: a.muted !== true,
      approved: vocalFxApproval(a) === 'approved',
      state: vocalFxRowState(song, a, stale),
      inSongSec: inSongSec(song, segment, v.startSec),
      ...(v.mode === 'add' && v.previewEndSec === undefined ? { previewNote: OLD_VOCAL_FX_PREVIEW } : {}),
      ...(v.mode === 'band' ? { previewNote: BAND_FX_LISTEN, bandNote: BAND_FX_NOTE } : {}),
      ...(isOldStutter(v) ? { outOfDateNote: OLD_STUTTER_VOCAL_FX } : {}),
      ...(VOCAL_FX_SILENCES_BACKINGS[v.effect] ? { backingsNote: BACKINGS_SILENT_NOTE } : {}),
      ...(v.group !== undefined ? { group: v.group } : {}),
      atSec: sectionStartSec(song, segment) + v.startSec,
    };
    return { row, index, startSec: v.startSec };
  });
  return rows.sort((a, b) => a.index - b.index || a.startSec - b.startSec).map((r) => r.row);
}

/** The ticks Edit starts from: the rows that are on (the approved ones among them: the song schema refuses an approved
 *  effect that is muted). */
export function editTicks(rows: readonly VocalFxRowData[]): Set<string> {
  return new Set(rows.filter((r) => r.on).map((r) => r.id));
}

export function toggleTick(ticks: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(ticks);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Save: the ticked effects and every approved one on (in list order; the brain refuses to switch an approved one
 *  off), every other one off. */
export function saveOp(rows: readonly VocalFxRowData[], ticks: ReadonlySet<string>): { kind: 'setVocalFxOn'; onIds: string[] } {
  for (const id of ticks) {
    if (!rows.some((r) => r.id === id)) throw new Error(`"${id}" is not one of the song's vocal FX`);
  }
  const tickedOf = new Map<string, string>();
  for (const r of rows) {
    if (!(r.approved || ticks.has(r.id))) continue;
    const key = positionKey(r);
    const other = tickedOf.get(key);
    if (other !== undefined) throw new Error(`"${other}" and "${r.id}" are alternatives at one position, and only one of them can play`);
    tickedOf.set(key, r.id);
  }
  return { kind: 'setVocalFxOn', onIds: rows.filter((r) => r.approved || ticks.has(r.id)).map((r) => r.id) };
}

/** Approve: the effect always plays, and every later run of Add vocal FX keeps it. */
export function approveOp(row: VocalFxRowData): { kind: 'approveVocalFx'; id: string } {
  if (row.approved) throw new Error(`the vocal effect "${row.id}" is already approved`);
  return { kind: 'approveVocalFx', id: row.id };
}

/** Unapprove: back to a pending suggestion (still playing), which a re-run may replace. */
export function unapproveOp(row: VocalFxRowData): { kind: 'unapproveVocalFx'; id: string } {
  if (!row.approved) throw new Error(`the vocal effect "${row.id}" is not approved`);
  return { kind: 'unapproveVocalFx', id: row.id };
}

/** Reject: the effect removed from the song, and Add vocal FX never suggests it on these words there again. */
export function rejectOp(row: VocalFxRowData): { kind: 'rejectVocalFx'; id: string } {
  return { kind: 'rejectVocalFx', id: row.id };
}

/** Whether the list still has exactly the rows Edit started on (an applied result or an undo can change them). */
export function sameRows(editedIds: readonly string[], rows: readonly VocalFxRowData[]): boolean {
  return editedIds.length === rows.length && rows.every((r, i) => r.id === editedIds[i]);
}

export const ROWS_CHANGED = 'The effects changed while you were editing; edit again.';

/** The position an effect is at: its section and group, or the effect alone when it has no group. */
function positionKey(r: VocalFxRowData): string {
  return r.group === undefined ? `id\u0000${r.id}` : `group\u0000${r.segment}\u0000${r.group}`;
}

/** One position of the list (Task X3, coordinator's ruling 2026-11-30): its alternatives (the effects of one section
 *  sharing a group; one effect when it has no group), of which at most one plays. */
export interface VocalFxGroupData {
  readonly key: string;
  readonly segment: string;
  /** The section for people ("Chorus 1"). */
  readonly section: string;
  /** The words of its first member. */
  readonly words: string;
  /** Where it starts in the song ("1:05"): its earliest member. */
  readonly time: string;
  /** In the song's order (the brain stores the top-ranked first). */
  readonly members: readonly VocalFxRowData[];
  /** The member that plays (is not muted); undefined when every member is off. */
  readonly selectedId: string | undefined;
}

/** "1:05" (seconds from the song start; "−0:01" before it). */
function clock(sec: number): string {
  const whole = Math.floor(Math.abs(sec));
  const text = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  return sec < 0 ? `−${text}` : text;
}

/** The song's positions in song order (as `rows`, vocalFxRows of the song: section, then the earliest member's time).
 *  Two members of one group playing is an error naming both (setVocalFxOn and approveVocalFx never leave it so). */
export function vocalFxGroups(song: Song, rows: readonly VocalFxRowData[]): VocalFxGroupData[] {
  const songOrder = new Map(vocalFxOf(song).map((a, i) => [a.id, i]));
  const byKey = new Map<string, VocalFxRowData[]>();
  for (const r of rows) {
    const key = positionKey(r);
    const members = byKey.get(key);
    if (members === undefined) byKey.set(key, [r]);
    else members.push(r);
  }
  return [...byKey.entries()].map(([key, members]) => {
    const ordered = [...members].sort((a, b) => songOrder.get(a.id)! - songOrder.get(b.id)!);
    const playing = ordered.filter((m) => m.on);
    if (playing.length > 1) throw new Error(`the vocal effects ${playing.map((m) => `"${m.id}"`).join(' and ')} are alternatives at one position, and both play`);
    const first = ordered[0]!;
    return {
      key,
      segment: first.segment,
      section: first.section,
      words: first.words,
      time: clock(Math.min(...ordered.map((m) => m.atSec))),
      members: ordered,
      selectedId: playing.length === 1 ? playing[0]!.id : undefined,
    };
  });
}

/** The position's playing member; undefined when every member is off. */
export function selectedOf(group: VocalFxGroupData): VocalFxRowData | undefined {
  if (group.selectedId === undefined) return undefined;
  const id = group.selectedId;
  const m = group.members.find((x) => x.id === id);
  if (m === undefined) throw new Error(`the selected vocal effect "${id}" is not one of its position's alternatives`);
  return m;
}

/** Choose another alternative (outside Edit; saved at once): it plays and the rest of its position are off, every
 *  other row as it is. At a position with an approved member, the chosen one is approved instead (approveVocalFx
 *  un-approves and mutes its sibling), so the position stays approved. */
export function chooseOp(
  rows: readonly VocalFxRowData[],
  group: VocalFxGroupData,
  id: string,
): { kind: 'setVocalFxOn'; onIds: string[] } | { kind: 'approveVocalFx'; id: string } {
  if (!group.members.some((m) => m.id === id)) throw new Error(`"${id}" is not one of the alternatives on “${group.words}” in ${group.section}`);
  if (group.selectedId === id) throw new Error(`"${id}" is already the one playing on “${group.words}” in ${group.section}`);
  if (group.members.some((m) => m.approved)) return { kind: 'approveVocalFx', id };
  const members = new Set(group.members.map((m) => m.id));
  return { kind: 'setVocalFxOn', onIds: rows.filter((r) => r.id === id || (r.on && !members.has(r.id))).map((r) => r.id) };
}

/** Whether a position is ticked in Edit (one of its members is). */
export function groupTicked(ticks: ReadonlySet<string>, group: VocalFxGroupData): boolean {
  return group.members.some((m) => ticks.has(m.id));
}

/** A position's tick in Edit: off takes every member off; on ticks the selected member, or the first when none is. */
export function toggleGroupTick(ticks: ReadonlySet<string>, group: VocalFxGroupData): Set<string> {
  const next = new Set(ticks);
  if (groupTicked(ticks, group)) {
    for (const m of group.members) next.delete(m.id);
    return next;
  }
  const chosen = selectedOf(group);
  next.add(chosen !== undefined ? chosen.id : group.members[0]!.id);
  return next;
}
