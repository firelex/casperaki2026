// The casting video's timeline (docs/superpowers/specs/2026-11-28-video-modes-casting-design.md, "The casting
// timeline"): the segments in video time, every spoken line with its start, end, mouth levels and gesture, and where
// the song's performance sits. Pure: the lines' lengths and levels come in measured.

import { AFTER_SONG, DEFAULT_CASTING_PLAN, segmentOrderProblem, type CastingPlan, type MomentKind, type SegmentKind } from '@casperaki/video';

import { cutOf, performanceCut, type SongSpan } from './performanceCut.js';
import { lineId, type ShowScript, type Gesture, type ScriptLine, type Speaker } from './writer.js';

export type { SegmentKind };
export interface CastingTimeline {
  readonly binSeconds: number;
  readonly durationSeconds: number;
  /** The show's parts in SEGMENT_ORDER: backstage, the plan's moments before the song around the stage door, the
   *  performance, the plan's moments after the song. */
  readonly segments: readonly { readonly kind: SegmentKind; readonly startSeconds: number; readonly endSeconds: number }[];
  /** The director's plan the script was written to (the scene and the shots follow it). */
  readonly plan: CastingPlan;
  readonly lines: readonly {
    readonly id: string;
    readonly speaker: Speaker;
    readonly text: string;
    readonly gesture: Gesture;
    readonly startSeconds: number;
    readonly endSeconds: number;
    /** The line's loudness per bin of binSeconds from its start (the mouth). */
    readonly levels: readonly number[];
  }[];
  /** The performance: the recut song (performanceCut.ts) from its start for songToSeconds (the cut's length: the
   *  performance's own time, not the song's), then a fade, placed at videoStartSeconds. */
  readonly performance: { readonly songFromSeconds: 0; readonly songToSeconds: number; readonly fadeSeconds: number; readonly videoStartSeconds: number };
  /** The parts of the song the performance keeps, in song time (performanceCut.ts): the soundtrack plays them end to
   *  end. */
  readonly songSpans: readonly SongSpan[];
  /** The castingScript task the lines come from. */
  readonly scriptTaskId: string;
  /** Where the applause starts: as the song begins to fade. */
  readonly applauseStartSeconds: number;
  /** The applause at the very end: from FINAL_APPLAUSE_EARLY seconds before the show's last line ends (the singer's
   *  thanks, or the closing's last line; never before that line starts) to the end of the video. */
  readonly finalApplauseStartSeconds: number;
  /** The fanfare: from half a second before the stage door (no gap after the backstage music), for its whole audible
   *  length (the first judge talks over its last FANFARE_OVERLAP seconds). */
  readonly doorMusic: { readonly startSeconds: number; readonly seconds: number };
}

/** Pauses between two lines of one segment, varied so the talk does not tick like a clock (the owner: "they speak
 *  robotically at fixed intervals"): the narrator 0.3-0.6 s; people 0.2-0.75 s, and a short interjection (8 words or
 *  fewer) by someone other than the last speaker sometimes cuts in, up to 0.25 s before the line before ends. */
const NARRATOR_GAP = [0.3, 0.6] as const;
const TALK_GAP = [0.2, 0.75] as const;
/** Right after the fanfare the exchange moves quickly (the owner: "the judges need to speak faster"). */
const MEETING_GAP = [0.1, 0.45] as const;
const OVERLAP = [-0.25, -0.05] as const;
/** The share of short interjections that cut in. */
const CUT_IN_CHANCE = 0.5;
const INTERJECTION_WORDS = 8;

/** A number from 0 to 1 fixed by `key` (the same script always gets the same timing). */
function unitHash(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0;
  return h / 4294967296;
}
const between = ([lo, hi]: readonly [number, number], u: number) => lo + (hi - lo) * u;
/** The backstage music before the narrator starts. */
export const MUSIC_LEAD = 1.5;
/** Air at the start and end of a talking segment: the judges start talking soon after the singer reaches them. */
export const AIR = 0.4;
/** A second of silence before the song starts (the talk's music has faded to zero by then; the owner: "a second of
 *  silence, then we go"). */
export const PERFORMANCE_LEAD = 1;
/** The song fades out over this long after its first chorus. */
export const PERFORMANCE_FADE = 3;
/** The applause has this long on its own before the first verdict line comes in over it. */
export const APPLAUSE_LEAD = 2.5;
/** The fanfare starts this long before the stage door, over the backstage music's fade (no break between them). */
export const FANFARE_EARLY = 0.5;
/** The first judge starts talking this long before the fanfare ends (the owner: "the judges' intro could come earlier"). */
export const FANFARE_OVERLAP = 1.5;
/** The final applause comes in this long before the last line ends (the owner: "the final applause can start a bit
 *  earlier"). */
export const FINAL_APPLAUSE_EARLY = 1.5;

export function layOut(args: {
  script: ShowScript;
  spoken: ReadonlyMap<string, { seconds: number; levels: readonly number[] }>;
  sections: readonly { name: string; startSeconds: number; endSeconds: number }[];
  exportSeconds: number;
  entranceSeconds: number;
  /** How long the closing music is heard: it plays from the end of the last line, and the video ends with it (the
   *  owner: cut with the end of the music). */
  outroSeconds: number;
  binSeconds: number;
  scriptTaskId: string;
}): CastingTimeline {
  const cut = performanceCut(args.sections);
  const chorusEnd = cut.spans.at(-1)!.toSeconds;
  if (chorusEnd + PERFORMANCE_FADE > args.exportSeconds) {
    throw new Error(`casting: the song's first chorus ends at ${chorusEnd.toFixed(1)} s (plus a ${PERFORMANCE_FADE} s fade), but its export is only ${args.exportSeconds.toFixed(1)} s long`);
  }
  // The performance plays the cut song: its length is the cut's.
  const songTo = cut.seconds;
  const { plan } = args.script;
  const written = args.script.moments.map((m) => m.kind);
  const planned = plan.moments.map((m) => m.kind);
  if (written.join() !== planned.join()) throw new Error(`casting: the script's moments (${written.join(', ')}) are not its plan's (${planned.join(', ')})`);
  const momentLines = new Map(args.script.moments.map((m) => [m.kind, m.lines]));
  const segments: { kind: SegmentKind; startSeconds: number; endSeconds: number }[] = [];
  const lines: CastingTimeline['lines'][number][] = [];
  let t = 0;
  const speak = (scene: 'backstage' | MomentKind, sceneLines: readonly ScriptLine[], lead: number, tail: number) => {
    const start = t;
    t += lead;
    sceneLines.forEach((l, i) => {
      const id = lineId(scene, i);
      const got = args.spoken.get(id);
      if (!got) throw new Error(`casting: the line ${id} was not spoken`);
      if (i > 0) {
        const prev = sceneLines[i - 1]!;
        const u = unitHash(`${args.scriptTaskId}:${id}:gap`);
        const cutIn =
          l.speaker !== 'narrator' && l.speaker !== prev.speaker && l.text.split(/\s+/u).filter(Boolean).length <= INTERJECTION_WORDS && unitHash(`${args.scriptTaskId}:${id}:cut`) < CUT_IN_CHANCE;
        t += l.speaker === 'narrator' ? between(NARRATOR_GAP, u) : cutIn ? between(OVERLAP, u) : between(scene === 'meeting' ? MEETING_GAP : TALK_GAP, u);
      }
      lines.push({ id, speaker: l.speaker, text: l.text, gesture: l.gesture, startSeconds: t, endSeconds: t + got.seconds, levels: got.levels });
      t += got.seconds;
    });
    t += tail;
    segments.push({ kind: scene, startSeconds: start, endSeconds: t });
  };
  const moment = (kind: MomentKind) => momentLines.get(kind);

  speak('backstage', args.script.backstage, MUSIC_LEAD, AIR);
  // The judges chat at their desk before the door: the fanfare starts FANFARE_EARLY before the door, after the last
  // line's air.
  const chat = moment('judgesChat');
  if (chat) speak('judgesChat', chat, AIR, AIR + FANFARE_EARLY);
  const doorStart = t;
  segments.push({ kind: 'door', startSeconds: t, endSeconds: t + args.entranceSeconds - FANFARE_OVERLAP });
  t += args.entranceSeconds - FANFARE_OVERLAP;
  // The judge speaks the moment the fanfare ends.
  speak('meeting', moment('meeting')!, 0, AIR);
  const question = moment('question');
  if (question) speak('question', question, 0, AIR);
  const perf = { kind: 'performance' as const, startSeconds: t, endSeconds: t + PERFORMANCE_LEAD + songTo + PERFORMANCE_FADE };
  segments.push(perf);
  t = perf.endSeconds;
  // After the song: the applause has the first moment's lead to itself; the closing music plays after the last one.
  const after = AFTER_SONG.filter((k) => momentLines.has(k));
  after.forEach((kind, i) => speak(kind, moment(kind)!, i === 0 ? APPLAUSE_LEAD : 0, i === after.length - 1 ? args.outroSeconds : AIR));
  const problem = segmentOrderProblem(segments.map((s) => s.kind), 'show');
  if (problem) throw new Error(`casting: the timeline's segments are not a show (${problem})`);
  return {
    binSeconds: args.binSeconds,
    durationSeconds: t,
    segments,
    plan,
    lines,
    performance: { songFromSeconds: 0, songToSeconds: songTo, fadeSeconds: PERFORMANCE_FADE, videoStartSeconds: perf.startSeconds + PERFORMANCE_LEAD },
    songSpans: cut.spans,
    scriptTaskId: args.scriptTaskId,
    applauseStartSeconds: perf.startSeconds + PERFORMANCE_LEAD + songTo,
    finalApplauseStartSeconds: Math.max(lines.at(-1)!.startSeconds, lines.at(-1)!.endSeconds - FINAL_APPLAUSE_EARLY),
    doorMusic: { startSeconds: doorStart - FANFARE_EARLY, seconds: args.entranceSeconds },
  };
}

/** The five segments of a timeline laid out before the director (2026-12-05). */
const UNDIRECTED_SEGMENTS = ['backstage', 'door', 'talk', 'performance', 'verdicts'];

/**
 * A castingSoundtrack task's stored timeline as the engine reads it. Timelines laid out before the director have five
 * segments with a plain "talk" and no plan: their "talk" is the meeting moment and their plan the default plan
 * (today's show). Timelines laid out before the recut (2026-12-05) have no song spans: their soundtrack played the song
 * uncut from its start for the performance's length, which is their one span. The engine's schema checks the rest when
 * the video input is made.
 */
export function storedCastingTimeline(result: unknown): CastingTimeline {
  if (typeof result !== 'object' || result === null || !Array.isArray((result as { segments?: unknown }).segments)) {
    throw new Error('casting: the stored soundtrack has no timeline segments');
  }
  const directed = 'plan' in result ? (result as CastingTimeline) : undirected(result);
  if ('songSpans' in result) {
    cutOf(directed.songSpans);
    return directed;
  }
  const songTo = (directed as { performance?: { songToSeconds?: unknown } }).performance?.songToSeconds;
  if (typeof songTo !== 'number') throw new Error('casting: the stored timeline has no performance length');
  return { ...directed, songSpans: [{ fromSeconds: 0, toSeconds: songTo }] };
}

function undirected(result: object): CastingTimeline {
  const r = result as Omit<CastingTimeline, 'segments' | 'plan'> & { segments: { kind: string; startSeconds: number; endSeconds: number }[] };
  const kinds = r.segments.map((s) => s.kind);
  if (kinds.join() !== UNDIRECTED_SEGMENTS.join()) throw new Error(`casting: the stored timeline has no plan and its segments (${kinds.join(', ')}) are not the five of a timeline from before the director`);
  return { ...r, segments: r.segments.map((s) => ({ ...s, kind: (s.kind === 'talk' ? 'meeting' : s.kind) as SegmentKind })), plan: DEFAULT_CASTING_PLAN };
}
