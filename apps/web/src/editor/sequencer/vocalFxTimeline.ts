import type { AIArtifact, Song } from '@casperaki/song-schema';
import { WET_VOCAL_SENDS, wetLane, wetLaneOfSection } from '@casperaki/song-schema/vocal-lanes';
import { withVocalTrackLanes, type MixOverrides } from '@casperaki/song-schema/schemas';
import { artifactOutput } from '@casperaki/song-schema/artifact-output';
import { sectionStartSec, vocalFxOf } from '@casperaki/song-schema/vocal-fx';

import { LEAD_VOCAL_NAME } from '../../types/song';
import { takeKey } from '../singing';
import { rapSectionLabel } from './RapDialog';
import { VOCAL_FX_LABELS, vocalFxApproval, vocalFxRowState, vocalFxTrackOf } from './vocalFxList';

// Pro mode shows the vocal effects and the vocal sends on the timeline (Task V of
// docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md): a labelled block per effect over the time it sounds, and
// a strip under the Vocal track with each sung section's reverb and delay sends. Plain functions of the song; the
// timeline only draws them.

/** solid: ticked and its take plays; outline: unticked (it would play); silent: it cannot play (its take is muted,
 *  gone or out of date, or an old stutter), as the Vocal FX list's row state says. */
export type VocalFxBlockLook = 'solid' | 'outline' | 'silent';

export interface VocalFxBlock {
  readonly id: string;
  /** The track whose lane it is drawn on: "Vocal" (the lead), or the rap's ("Rap"). */
  readonly track: string;
  /** The effect in the Vocal FX list's words ("Hard tune"). */
  readonly label: string;
  /** Seconds from the song start: where the patch starts sounding (a reverse swell may start before its section). */
  readonly startSec: number;
  /** Where it stops: a replace effect at the end of its word, an add effect at the end of its patch (an echo or a
   *  throw rings past its word). */
  readonly endSec: number;
  readonly look: VocalFxBlockLook;
  /** Approved, as the Vocal FX list's row says (vocalFxApproval): drawn with a check and a stronger border. */
  readonly approved: boolean;
  /** Hover text: the effect, its words and section, whether it plays, and whether it is approved. */
  readonly title: string;
}

/** The song's vocal effects as timeline blocks, by start time: of a position's alternatives (the effects of a section
 *  sharing `vocalFx.group`) only the playing one, or the first when none plays. `stale`: staleTakes of the song. */
export function vocalFxBlocks(song: Song, stale: ReadonlySet<string>): VocalFxBlock[] {
  const all = vocalFxOf(song);
  const groups = new Map<string, AIArtifact[]>();
  for (const a of all) {
    if (a.vocalFx?.group === undefined || a.attachedTo.scope !== 'segment') continue;
    const key = `${a.attachedTo.segment}\u0000${a.vocalFx.group}`;
    const members = groups.get(key);
    if (members === undefined) groups.set(key, [a]);
    else members.push(a);
  }
  const membersOf = (a: AIArtifact): AIArtifact[] => {
    if (a.vocalFx?.group === undefined || a.attachedTo.scope !== 'segment') return [a];
    return groups.get(`${a.attachedTo.segment}\u0000${a.vocalFx.group}`)!;
  };
  const shown = (a: AIArtifact): boolean => {
    const members = membersOf(a);
    const playing = members.filter((m) => m.muted !== true);
    if (playing.length > 1) throw new Error(`the vocal effects ${playing.map((m) => `"${m.id}"`).join(' and ')} are alternatives at one position, and both play`);
    return a === (playing.length === 1 ? playing[0] : members[0]);
  };
  return all
    .filter(shown)
    .map((a) => {
      const v = a.vocalFx;
      if (v === undefined) throw new Error(`the vocal-fx artifact "${a.id}" has no vocalFx`);
      if (a.attachedTo.scope !== 'segment') throw new Error(`the vocal-fx artifact "${a.id}" is not attached to a section`);
      const segment = a.attachedTo.segment;
      const s0 = sectionStartSec(song, segment);
      let endSec: number;
      // a replace patch plays its span; a band effect (a dropout) lowers the band over its span (it has no audio)
      if (v.mode === 'replace' || v.mode === 'band') endSec = s0 + v.endSec;
      else {
        // The engine plays an add patch from its start for its whole length (engine-adapter audio-clips.ts).
        const len = artifactOutput(a).durationSeconds;
        if (len === undefined) throw new Error(`the vocal-fx artifact "${a.id}" (an add effect) has no durationSeconds`);
        endSec = s0 + v.startSec + len;
      }
      const state = vocalFxRowState(song, a, stale);
      const on = a.muted !== true;
      const look: VocalFxBlockLook = state !== 'playing' ? 'silent' : on ? 'solid' : 'outline';
      const label = VOCAL_FX_LABELS[v.effect];
      const approved = vocalFxApproval(a) === 'approved';
      const plays = state === 'outOfDate' ? 'silent, out of date' : state === 'takeMuted' ? 'silent, its take is muted here' : on ? 'on' : 'off';
      const alternatives = membersOf(a).length;
      const how = `${approved ? `${plays}, approved` : plays}${alternatives > 1 ? `, one of ${alternatives} alternatives` : ''}`;
      return {
        id: a.id,
        track: vocalFxTrackOf(a),
        label,
        startSec: s0 + v.startSec,
        endSec,
        look,
        approved,
        title: `${label} on “${v.words}” (${rapSectionLabel(segment)}${vocalFxTrackOf(a) !== 'Vocal' ? `, ${vocalFxTrackOf(a)}` : ''}): ${how}. Click to see it in Vocal FX.`,
      };
    })
    .sort((a, b) => a.startSec - b.startSec);
}

/** The level (row, 0 = top) each block is drawn on, so overlapping effects (an add effect over a replace one) do not
 *  hide each other: each takes the first level free at its start. `blocks` sorted by start (vocalFxBlocks). */
export function fxBlockLevels(blocks: readonly { readonly startSec: number; readonly endSec: number }[]): number[] {
  const levelEnds: number[] = [];
  return blocks.map((b, i) => {
    if (i > 0 && b.startSec < blocks[i - 1]!.startSec) throw new Error('fxBlockLevels: the blocks are not sorted by start');
    let level = levelEnds.findIndex((end) => end <= b.startSec);
    if (level < 0) level = levelEnds.length;
    levelEnds[level] = b.endSec;
    return level;
  });
}

const BLOCK_PAD = 3;
const MAX_BLOCK_H = 14;
const MIN_BLOCK_H = 6;
/** The narrowest block (px): still something to click. */
const MIN_BLOCK_W = 3;

/** Where a block is drawn in the Vocal lane (px; `level` of `levels`, fxBlockLevels): along the bottom, level 0
 *  lowest, and always inside the lane: one starting before the song (a reverse swell into the first word) starts at
 *  the left edge, one ringing past the end stops at the right edge, and levels that do not fit a low row stop at its
 *  top. `laneW`: the lane's width. */
export function fxBlockRect(
  b: { readonly startSec: number; readonly endSec: number },
  level: number,
  levels: number,
  g: { readonly px: number; readonly secondsPerBar: number; readonly rowH: number; readonly laneW: number },
): { left: number; width: number; top: number; height: number } {
  if (level < 0 || level >= levels) throw new Error(`fxBlockRect: level ${level} is not one of ${levels}`);
  const height = Math.max(MIN_BLOCK_H, Math.min(MAX_BLOCK_H, Math.floor((g.rowH - 2 * BLOCK_PAD - 13) / levels) - 1));
  const top = Math.max(0, g.rowH - BLOCK_PAD - height - level * (height + 1));
  const x = (sec: number) => (sec / g.secondsPerBar) * g.px;
  const left = Math.max(0, Math.min(g.laneW - MIN_BLOCK_W, x(b.startSec)));
  const right = Math.min(g.laneW, x(b.endSec));
  return { left, width: Math.max(MIN_BLOCK_W, right - left), top, height };
}

/** One send of a section's sung take. */
export interface SendLevel {
  /** What it plays at (dB), null when off. */
  readonly db: number | null;
  /** The track's level before the lift: the wet lane's standard send, or its Pro-mode change (null: off). */
  readonly trackDb: number | null;
  /** The section's lift (the wetter chorus; 0 for no lift). */
  readonly liftDb: number;
  /** A Pro-mode change sets it. */
  readonly pro: boolean;
}

export interface VocalSendSection {
  readonly segment: string;
  /** For people ("Chorus 1"). */
  readonly section: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly reverb: SendLevel;
  readonly delay: SendLevel;
  /** It plays on a lifted wet lane (its genre lifts this section type's sends). */
  readonly lifted: boolean;
}

/** The top of the send range (dB): the engine never plays a lifted Pro-mode send above it (Mixer.h kMaxSendDb; the
 *  Pro-mode lane change's own limit, LaneMixOverrideSchema). */
const MAX_SEND_DB = 12;

/** A send as the engine plays it (Mixer.h setProSend): a Pro-mode level replaces the standard one, and a lifted lane
 *  plays it raised by its lift, up to MAX_SEND_DB; -100 or lower is off, and off stays off. */
function sendLevel(standardDb: number, proDb: number | undefined, liftDb: number): SendLevel {
  const trackDb = proDb === undefined ? standardDb : proDb <= -100 ? null : proDb;
  return { db: trackDb === null ? null : Math.min(MAX_SEND_DB, trackDb + liftDb), trackDb, liftDb, pro: proDb !== undefined };
}

/**
 * The reverb and delay send levels of the lead Vocal's sung (SoulX) takes, one per section whose take plays (not
 * muted, not stale), in song order: the wet lane's standard sends (WET_VOCAL_SENDS), the section's lift (the wetter
 * chorus: wetLaneOfSection) and any Pro-mode send change for the track (`mix`, with a vocal track's change on all its
 * wet lanes: withVocalTrackLanes). `stale`: staleTakes of the song.
 */
export function vocalSendSections(song: Song, stale: ReadonlySet<string>, mix: MixOverrides): VocalSendSection[] {
  const lanes = withVocalTrackLanes(mix.lanes, song);
  const bar = (4 * 60) / song.bpm;
  const out: VocalSendSection[] = [];
  for (const seg of song.songStructure) {
    const sung = song.aiArtifacts.some(
      (a) =>
        a.kind === 'soulx-vocal' &&
        a.attachedTo.scope === 'segment' &&
        a.attachedTo.segment === seg.name &&
        a.attachedTo.instrument === LEAD_VOCAL_NAME &&
        a.muted !== true &&
        !stale.has(takeKey(LEAD_VOCAL_NAME, seg.name)),
    );
    if (!sung) continue;
    const { lane, liftDb } = wetLaneOfSection(song, LEAD_VOCAL_NAME, seg.name);
    const o = lanes[lane];
    const startSec = sectionStartSec(song, seg.name);
    out.push({
      segment: seg.name,
      section: rapSectionLabel(seg.name),
      startSec,
      endSec: startSec + seg.bars.length * bar,
      reverb: sendLevel(WET_VOCAL_SENDS.reverb, o?.reverb, liftDb.reverb),
      delay: sendLevel(WET_VOCAL_SENDS.delay, o?.delay, liftDb.delay),
      lifted: lane !== wetLane(LEAD_VOCAL_NAME),
    });
  }
  return out;
}

/** "−10" (a real minus sign), "off". */
function db(v: number | null): string {
  if (v === null) return 'off';
  const r = Math.round(v * 10) / 10;
  return r < 0 ? `−${-r}` : String(r);
}

/** The strip's short label: "R −10 · D −21". */
export function sendLabel(s: VocalSendSection): string {
  return `R ${db(s.reverb.db)} · D ${db(s.delay.db)}`;
}

function sendWords(name: string, l: SendLevel): string {
  if (l.db === null) return `${name} send off${l.pro ? ' (Pro)' : ''}`;
  const track = `${db(l.trackDb)} dB${l.pro ? ' Pro' : ''}`;
  if (l.liftDb !== 0) return `${name} send ${db(l.db)} dB (${track} + ${db(l.liftDb)} dB lift)`;
  return `${name} send ${db(l.db)} dB${l.pro ? ' (Pro)' : ''}`;
}

/** Hover text: the section, then each send in dB and what it is made of. */
export function sendTitle(s: VocalSendSection): string {
  return `${s.section}${s.lifted ? ' (lifted)' : ''}: ${sendWords('reverb', s.reverb)}, ${sendWords('delay', s.delay)}`;
}

/** How tall a section's bar is in the strip (0..1), by its reverb send against the song's others: the wettest 1, the
 *  driest 0.35, off 0; all the same: one height (0.6). The step up into a lifted chorus shows at a glance; the label
 *  and hover give the dB. */
export function sendBarFraction(s: VocalSendSection, all: readonly VocalSendSection[]): number {
  if (s.reverb.db === null) return 0;
  const levels = all.map((x) => x.reverb.db).filter((v): v is number => v !== null);
  const lo = Math.min(...levels);
  const hi = Math.max(...levels);
  if (hi === lo) return 0.6;
  return 0.35 + (0.65 * (s.reverb.db - lo)) / (hi - lo);
}
