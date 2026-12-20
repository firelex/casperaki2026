import type { AIArtifact, Song } from '@casperaki/song-schema';
import { secondsPerBar, timeSignatureOf } from '@casperaki/song-schema/time-signature';
import { BACKINGS_SILENT_NOTE, isOldStutter, OLD_STUTTER_VOCAL_FX, OLD_VOCAL_FX_PREVIEW, sectionStartSec, VOCAL_FX_SILENCES_BACKINGS, vocalFxOf, vocalFxTakeOf, type VocalFxEffect } from '@casperaki/song-schema/vocal-fx';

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
};

export type VocalFxRowState = 'playing' | 'outOfDate' | 'takeMuted';

/** Whether a patch's take lets it play: the same checks as isVocalFxPlaying in @casperaki/song-schema (which hashes
 *  in node; here `stale` is staleTakes of the song), the tick aside. An old stutter (isOldStutter) never plays. */
export function vocalFxRowState(song: Song, fx: AIArtifact, stale: ReadonlySet<string>): VocalFxRowState {
  if (fx.attachedTo.scope !== 'segment') throw new Error(`the vocal-fx artifact "${fx.id}" is not attached to a section`);
  if (fx.vocalFx === undefined) throw new Error(`the vocal-fx artifact "${fx.id}" has no vocalFx`);
  if (isOldStutter(fx.vocalFx)) return 'outOfDate';
  const take = vocalFxTakeOf(song, fx);
  if (take === undefined || stale.has(takeKey('Vocal', fx.attachedTo.segment))) return 'outOfDate';
  return take.muted === true ? 'takeMuted' : 'playing';
}

/** Pending: a suggestion (a re-run of Add vocal FX may replace it); approved: made Active by the person, it always
 *  plays and every re-run keeps it (the artifact's `vocalFx.approved`). The timeline reads it from here. */
export type VocalFxApproval = 'pending' | 'approved';

export function vocalFxApproval(fx: AIArtifact): VocalFxApproval {
  if (fx.vocalFx === undefined) throw new Error(`the vocal-fx artifact "${fx.id}" has no vocalFx`);
  return fx.vocalFx.approved === true ? 'approved' : 'pending';
}

/** What the window says, in one line, about the buttons (owner 2026-12-05: Active or Inactive, and Delete). */
export const VOCAL_FX_STATES_HINT = 'Active effects play and every new run of Add vocal FX keeps them; Inactive ones are silent; Delete removes one for good.';

export interface VocalFxRowData {
  readonly id: string;
  readonly segment: string;
  /** The section for people ("Chorus 1"). */
  readonly section: string;
  readonly words: string;
  /** The effect in words ("Hard tune"). */
  readonly effect: string;
  readonly reason: string;
  /** Active: it plays (when its take does). Always true when approved. */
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
   *  previews ran to the word's end (OLD_VOCAL_FX_PREVIEW). */
  readonly previewNote?: string;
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
  const bar = secondsPerBar(timeSignatureOf(song), song.bpm);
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
      section: rapSectionLabel(segment),
      words: v.words,
      effect: VOCAL_FX_LABELS[v.effect],
      reason: v.reason,
      on: a.muted !== true,
      approved: vocalFxApproval(a) === 'approved',
      state: vocalFxRowState(song, a, stale),
      inSongSec: inSongSec(song, segment, v.startSec),
      ...(v.mode === 'add' && v.previewEndSec === undefined ? { previewNote: OLD_VOCAL_FX_PREVIEW } : {}),
      ...(isOldStutter(v) ? { outOfDateNote: OLD_STUTTER_VOCAL_FX } : {}),
      ...(VOCAL_FX_SILENCES_BACKINGS[v.effect] ? { backingsNote: BACKINGS_SILENT_NOTE } : {}),
      ...(v.group !== undefined ? { group: v.group } : {}),
      atSec: sectionStartSec(song, segment) + v.startSec,
    };
    return { row, index, startSec: v.startSec };
  });
  return rows.sort((a, b) => a.index - b.index || a.startSec - b.startSec).map((r) => r.row);
}

/** Inactive: the effect silent (muted), every other one as it is; an approved one is un-approved first (the song schema
 *  refuses an approved effect that is muted), so a new run of Add vocal FX may replace it. */
export function deactivateOps(
  rows: readonly VocalFxRowData[],
  row: VocalFxRowData,
): ({ kind: 'unapproveVocalFx'; id: string } | { kind: 'setVocalFxOn'; onIds: string[] })[] {
  if (!rows.some((r) => r.id === row.id)) throw new Error(`"${row.id}" is not one of the song's vocal FX`);
  if (!row.on) throw new Error(`the vocal effect "${row.id}" is already inactive`);
  return [
    ...(row.approved ? [{ kind: 'unapproveVocalFx' as const, id: row.id }] : []),
    { kind: 'setVocalFxOn', onIds: rows.filter((r) => r.on && r.id !== row.id).map((r) => r.id) },
  ];
}

/** Delete: the effect removed from the song, and Add vocal FX never suggests it on these words there again. */
export function deleteOp(row: VocalFxRowData): { kind: 'rejectVocalFx'; id: string } {
  return { kind: 'rejectVocalFx', id: row.id };
}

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

/** Choose another alternative (saved at once): it plays and the rest of its position are off, every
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
