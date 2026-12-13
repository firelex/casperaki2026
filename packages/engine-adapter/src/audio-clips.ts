// Sung vocal takes → an `audioClips` engine instrument (docs/superpowers/specs/2026-11-24-sung-vocals-design.md §4).
//
// An audioClips instrument is a general audio-clip lane: each clip names its own audio file and plays once from
// its section's start (sung vocals today; ACE-Step tracks later). Every sung-take artifact (`yue2-vocal` or `soulx-vocal`) attached to
// { segment, instrument: 'Vocal' } becomes one clip, read from the takes directory (CASPERAKI_VOCAL_TAKES_DIR,
// passed in as `vocalTakesDir`). The brain puts on the song exactly the stored takes that match its sections now
// (takes are found by fingerprint, not saved with the song). No takes: nothing (the Vocal track stays silent).

import { BACKING_DB, LEAD_TAKE_LUFS } from '@casperaki/song-schema/vocal-take-input';
import { ADLIBS_TRACK, ACE_LAYER_KIND, ACE_MIX_TYPES, choppedSections, aceInstrumentOfTrack, BACKING_VOCAL_TRACKS, FX_XFADE_SEC, isTakeFresh, isUserAudioFresh, isVocalFxPlaying, sectionNoteLevelSpans, sectionStartSec, staleLineSilences, SUNG_TAKE_KINDS, takeOutputAsHeard, VOCAL_FX_KIND, USER_AUDIO_GROUP_TYPES, userAudioTracks, userAudioWindow, VOCAL_FX_SILENCES_BACKINGS, vocalFxOf, wetLane, wetLaneOfSection, WET_VOCAL_SENDS, type AIArtifact, type Song, type VocalFxEffect } from '@casperaki/song-schema';

export const AUDIO_CLIPS_TYPE = 'audioClips';
const TAKE_URI = /^vocal-take:([0-9a-f]{64})\.ogg$/u;

interface AudioClipBase {
  /** The engine's sample key for this clip's audio. */
  readonly key: string;
  /** Absolute path of the audio file. */
  readonly sourcePath: string;
  readonly durationSec: number;
  /** The clip's own level (dB; absent: as recorded): a note made quieter (levelClips). */
  readonly gainDb?: number;
}
/** A clip that plays from the start of its section. */
export interface SegmentAudioClip extends AudioClipBase {
  readonly segment: string;
}
/** A clip that plays from an absolute time in the song (may be negative); a window of its file, with fades. */
export interface TimedAudioClip extends AudioClipBase {
  readonly startSec: number;
  readonly offsetSec?: number;
  readonly fadeInSec?: number;
  readonly fadeOutSec?: number;
}
export type AudioClip = SegmentAudioClip | TimedAudioClip;

/** Effect sends (dB, -100 = no send) carried in the instrument JSON for the engine to honour. */
// Every vocal gets a light reverb and delay (owner, 2026-11-25: reverb -14 dB, delay -24 dB, no chorus). The two lanes
// stay separate so YuE2 and SoulX takes can be mixed apart again.
export const DRY_SENDS = { reverb: -14, delay: -24, chorus: -100 } as const;
export const WET_SENDS = WET_VOCAL_SENDS;
/** The ad-libs' extra reverb (dB over the lead's wet send; owner 2026-12-13: "a tad more reverb on the ad-libs"): a
 *  little wetter sits them behind the lead, as ad-libs usually are. */
export const ADLIBS_REVERB_DB = 3;

/** The audioClips instruments of each vocal track that has fresh takes: `<track>` (dry, YuE2 takes), `<track> wet`
 *  (SoulX takes, with reverb and delay) and, for the wetter chorus, `<track> wet+<section type>`: the SoulX takes of
 *  sections whose type the song's genre lifts (vocalSendLiftDb), with the wet sends raised by that lift
 *  (docs/superpowers/specs/2026-11-29-vocal-fx-addon-design.md; the engine has no per-section send automation, so a
 *  lifted section plays on its own lane, which every lane grouping treats as the track's: song-schema vocal-lanes.ts).
 *  The lead "Vocal" comes first, then the other tracks in the order their takes appear; dry before wet, lifted wet
 *  lanes in the order their sections come. Muted takes are left out. No lane name has parentheses because the
 *  mixer's baseName strips a trailing "(...)". Takes that no longer match the song's chords and words are left out. */
export function buildVocalClipsInsts(
  song: Song,
  o: { vocalTakesDir: string | undefined; firstId: number; firstFilenameIndex: number },
): { filename: string; json: Record<string, unknown> }[] {
  const takes = song.aiArtifacts.filter(
    (a) =>
      a.kind !== VOCAL_FX_KIND &&
      ((SUNG_TAKE_KINDS as readonly string[]).includes(a.kind) || a.kind === ACE_LAYER_KIND) &&
      a.attachedTo.scope === 'segment' &&
      a.attachedTo.instrument &&
      a.muted !== true &&
      isTakeFresh(song, a),
  );
  const trackOf = (a: (typeof takes)[number]) => (a.attachedTo as { instrument: string }).instrument;
  const tracks = [...new Set(takes.map(trackOf))].sort((a, b) => (a === 'Vocal' ? -1 : b === 'Vocal' ? 1 : 0));
  // An ACE layer (docs/superpowers/specs/2026-11-25-ace-layer-design.md) is one lane, mixed as its instrument.
  const aceType = (track: string) => {
    const instrument = aceInstrumentOfTrack(track);
    if (!instrument) throw new Error(`engine-adapter: ACE layer clips on "${track}", which is not an ACE layer track name`);
    return ACE_MIX_TYPES[instrument];
  };
  type Sends = { readonly reverb: number; readonly delay: number; readonly chorus: number };
  // A track's SoulX lanes: the wet lane, and a lifted wet lane per section type its genre lifts, each with the
  // sections it plays (in song order).
  const wetLanes = (track: string) => {
    const out: { name: string; sends: Sends; lift: Sends | undefined; segments: Set<string> }[] = [];
    for (const seg of song.songStructure) {
      if (!takes.some((a) => trackOf(a) === track && a.kind === 'soulx-vocal' && a.attachedTo.scope === 'segment' && a.attachedTo.segment === seg.name)) continue;
      const { lane, liftDb } = wetLaneOfSection(song, track, seg.name);
      let l = out.find((x) => x.name === lane);
      if (!l) {
        const lifted = lane !== wetLane(track);
        l = {
          name: lane,
          sends: { reverb: WET_SENDS.reverb + liftDb.reverb + (track === ADLIBS_TRACK ? ADLIBS_REVERB_DB : 0), delay: WET_SENDS.delay + liftDb.delay, chorus: WET_SENDS.chorus },
          // The engine raises a Pro-mode send level for the track by this much on the lifted lane (Mixer.h setProSend).
          lift: lifted ? { reverb: liftDb.reverb, delay: liftDb.delay, chorus: 0 } : undefined,
          segments: new Set(),
        };
        out.push(l);
      }
      l.segments.add(seg.name);
    }
    // The wet lane before the lifted ones.
    return out.sort((a, b) => (a.name === wetLane(track) ? -1 : b.name === wetLane(track) ? 1 : 0));
  };
  const lanes: { track: string; name: string; kind: string; sends: Sends | undefined; lift?: Sends | undefined; lowLevelType: string; segments?: Set<string> }[] = tracks.flatMap((track) => [
    { track, name: track, kind: 'yue2-vocal', sends: DRY_SENDS as Sends | undefined, lowLevelType: 'vocalsLaSinger' },
    ...wetLanes(track).map((w) => ({ track, name: w.name, kind: 'soulx-vocal', sends: w.sends as Sends | undefined, lift: w.lift, lowLevelType: 'vocalsLaSinger', segments: w.segments })),
    ...(takes.some((a) => trackOf(a) === track && a.kind === ACE_LAYER_KIND) ? [{ track, name: track, kind: ACE_LAYER_KIND, sends: undefined, lowLevelType: aceType(track) }] : []),
  ]).filter((l) => takes.some((a) => trackOf(a) === l.track && a.kind === l.kind));
  // Line takes (docs/superpowers/specs/2026-12-11-line-takes-design.md): where each section's lead take with lines, and
  // its backings, are silent over the lead's out-of-date lines.
  const gapsOf = new Map(song.songStructure.map((seg) => [seg.name, lineGaps(song, seg.name)]));
  // Sections turned into vocal chops (owner 2026-12-13): their singing is silent while the chops play.
  const chopped = choppedSections(song);
  return lanes.map((lane, i) => {
    const clips: AudioClip[] = [];
    for (const seg of song.songStructure) {
      if (lane.segments && !lane.segments.has(seg.name)) continue;
      if (chopped.has(seg.name) && lane.kind !== ACE_LAYER_KIND) continue;
      const a = takes.find((x) => x.attachedTo.scope === 'segment' && x.attachedTo.segment === seg.name && trackOf(x) === lane.track && x.kind === lane.kind);
      if (!a) continue;
      // The version that plays: as sung when the song's Tightening switch is off
      // (docs/superpowers/specs/2026-12-05-vocal-render-design.md; Dry is applied before lowering: dryVocals).
      const heard = a.kind === 'soulx-vocal' ? takeOutputAsHeard(song, a, { dry: false }) : a.output;
      const m = TAKE_URI.exec(heard.uri);
      if (!m) throw new Error(`engine-adapter: the ${lane.track} take of ${seg.name} has an unknown uri "${heard.uri}" (want vocal-take:<sha256>.ogg)`);
      if (heard.durationSeconds === undefined) throw new Error(`engine-adapter: the ${lane.track} take of ${seg.name} has no durationSeconds`);
      if (!o.vocalTakesDir) throw new Error('engine-adapter: the song has vocal takes but no takes directory was given (set CASPERAKI_VOCAL_TAKES_DIR)');
      const dir = o.vocalTakesDir.replace(/\/$/u, '');
      // A take sung with a lead-in (a pickup, owner 2026-12-13) starts that much before its section.
      const leadInSec = ((a.leadInBeats ?? 0) * 60) / song.bpm;
      const whole: AudioClip =
        leadInSec > 0
          ? { startSec: sectionStartSec(song, seg.name) - leadInSec, key: `take-${m[1]}.ogg`, sourcePath: `${dir}/${m[1]}.ogg`, durationSec: heard.durationSeconds }
          : { segment: seg.name, key: `take-${m[1]}.ogg`, sourcePath: `${dir}/${m[1]}.ogg`, durationSec: heard.durationSeconds };
      // Vocal FX patches (docs/superpowers/specs/2026-11-29-vocal-fx-design.md) play only over the lead's SoulX take, on
      // the lane that take plays on (a lifted chorus's patches on the lifted lane).
      // A patch plays over the very file it was made from, or its loose version over the take's loose version (as sung,
      // Tightening off; owner 2026-12-05).
      const patches = lane.track === 'Vocal' && lane.kind === 'soulx-vocal' ? playingPatches(song, seg.name, a, versionOf(a, heard)) : [];
      if (patches.length > 0 && leadInSec > 0) throw new Error(`engine-adapter: the lead take of ${seg.name} starts before its section (a pickup), and vocal effects cannot be placed on such a take yet`);
      // A backing's SoulX take is silent under the lead's playing telephone and underwater patches of its section
      // (VOCAL_FX_SILENCES_BACKINGS), on whichever lane it plays (lifted or not).
      const silent = lane.kind === 'soulx-vocal' && (BACKING_VOCAL_TRACKS as readonly string[]).includes(lane.track) ? backingSilences(song, seg.name, takes) : [];
      const played = patches.length > 0 ? vocalFxClips(song, seg.name, m[1]!, heard.durationSeconds, patches, dir) : silent.length > 0 ? cutClips(song, seg.name, [whole], silent) : [whole];
      const linesApply = (lane.track === 'Vocal' && a.lines !== undefined) || (lane.kind !== ACE_LAYER_KIND && (BACKING_VOCAL_TRACKS as readonly string[]).includes(lane.track));
      const gaps = linesApply ? gapsOf.get(seg.name)! : [];
      const sounding = gaps.length > 0 ? cutClips(song, seg.name, played, gaps) : played;
      // Notes made quieter (owner 2026-12-13): over the lead's marked notes, the lead and its backings (not the ad-libs
      // or AI layers, which sing their own lines).
      const levels = lane.kind === 'soulx-vocal' && (lane.track === 'Vocal' || (BACKING_VOCAL_TRACKS as readonly string[]).includes(lane.track)) ? sectionNoteLevelSpans(song, seg.name) : [];
      clips.push(...(levels.length > 0 ? levelClips(song, seg.name, sounding, levels) : sounding));
    }
    return {
      filename: `inst-${o.firstFilenameIndex + i}.json`,
      // ACE layers take their instrument type's own effect sends (no fxSends).
      json: { id: o.firstId + i, name: lane.name, type: AUDIO_CLIPS_TYPE, lowLevelType: lane.lowLevelType, ...(lane.sends ? { fxSends: lane.sends } : {}), ...(lane.lift ? { fxSendsLift: lane.lift } : {}), clips },
    };
  });
}

interface PatchClip {
  readonly id: string;
  readonly effect: VocalFxEffect;
  readonly mode: 'replace' | 'add';
  readonly startSec: number;
  readonly endSec: number;
  readonly sha: string;
  readonly durationSeconds: number;
}

/** The patches of a section that play now over its take `take`: ticked, made from this very take, which is unmuted and
 *  fresh (isVocalFxPlaying). Sorted by start. */
function playingPatches(song: Song, segment: string, take: AIArtifact, version: 'tight' | 'loose' | 'other'): PatchClip[] {
  if (version === 'other') return [];
  return vocalFxOf(song)
    .filter((f) => f.attachedTo.scope === 'segment' && f.attachedTo.segment === segment && isVocalFxPlaying(song, f) && f.conditioning?.hashes?.[0] === take.output.sha256)
    .filter((f) => version === 'tight' || f.vocalFx?.loose !== undefined)
    .map((f) => {
      if (f.vocalFx === undefined) throw new Error(`engine-adapter: vocal FX patch "${f.id}" has no vocalFx`);
      const fx = f.vocalFx;
      if (version === 'loose') {
        const l = fx.loose!;
        return { id: f.id, effect: fx.effect, mode: fx.mode, startSec: l.startSec, endSec: l.endSec, sha: l.sha256, durationSeconds: l.durationSeconds };
      }
      const m = TAKE_URI.exec(f.output.uri);
      if (!m) throw new Error(`engine-adapter: vocal FX patch "${f.id}" has an unknown uri "${f.output.uri}" (want vocal-take:<sha256>.ogg)`);
      if (f.output.durationSeconds === undefined) throw new Error(`engine-adapter: vocal FX patch "${f.id}" has no durationSeconds`);
      return { id: f.id, effect: fx.effect, mode: fx.mode, startSec: fx.startSec, endSec: fx.endSec, sha: m[1]!, durationSeconds: f.output.durationSeconds };
    })
    .sort((a, b) => a.startSec - b.startSec);
}

/** Which version of a lead take plays: the file its patches were made from (tight), its loose version (as sung), or
 *  another (a dry one: no patches). */
function versionOf(take: AIArtifact, heard: AIArtifact['output']): 'tight' | 'loose' | 'other' {
  if (heard === take.output) return 'tight';
  if (heard === take.variants?.loose) return 'loose';
  return 'other';
}

/** The spans (seconds from the section start, sorted) where the section's backing vocals are silent: those of the lead's
 *  playing replace patches whose effect silences the backings (telephone, underwater). None when the section has no
 *  playing lead SoulX take (`takes`: the song's unmuted, fresh takes). */
function backingSilences(song: Song, segment: string, takes: readonly AIArtifact[]): { startSec: number; endSec: number }[] {
  const lead = takes.find((t) => t.kind === 'soulx-vocal' && t.attachedTo.scope === 'segment' && t.attachedTo.segment === segment && t.attachedTo.instrument === 'Vocal');
  if (!lead) return [];
  // With Tightening off the lead plays its as-sung version and its patches' loose versions (the loose backings follow
  // the loose lead, so they are silenced where those play).
  return playingPatches(song, segment, lead, versionOf(lead, takeOutputAsHeard(song, lead, { dry: false })))
    .filter((p) => VOCAL_FX_SILENCES_BACKINGS[p.effect])
    .map((p) => {
      if (p.mode !== 'replace') throw new Error(`engine-adapter: vocal FX patch "${p.id}" silences the backings but is not a replace patch`);
      return { startSec: p.startSec, endSec: p.endSec };
    });
}

/** Where a section's lead take with lines is silent over its out-of-date lines (staleLineSilences), seconds from the
 *  section start; none when the section has no lead SoulX take with lines that is otherwise fresh (muted or not: the
 *  lines it marks out of date are so for the backings too). */
function lineGaps(song: Song, segment: string): { startSec: number; endSec: number }[] {
  const leads = song.aiArtifacts.filter(
    (t) => t.kind === 'soulx-vocal' && t.attachedTo.scope === 'segment' && t.attachedTo.segment === segment && t.attachedTo.instrument === 'Vocal' && t.lines !== undefined && isTakeFresh(song, t),
  );
  if (leads.length > 1) throw new Error(`engine-adapter: ${segment} has ${leads.length} fresh lead takes with lines (${leads.map((t) => t.id).join(', ')}); want at most one`);
  return leads.length === 0 ? [] : staleLineSilences(song, leads[0]!);
}

/** Clips cut around each span (seconds from the section start; endSec may be Infinity), with nothing in the gap: a
 *  clip fades out over FX_XFADE_SEC into a span's start and fades back in over FX_XFADE_SEC from its end, from the same
 *  point of its file; a clip inside a span is left out, one a span does not touch stays as it is. Used for the backings
 *  under the lead's telephone and underwater patches (spans checked by vocalFxClips: no overlap, at least
 *  2 x FX_XFADE_SEC apart) and for the out-of-date lines of a line take. */
function cutClips(song: Song, segment: string, clips: readonly AudioClip[], spans: readonly { startSec: number; endSec: number }[]): AudioClip[] {
  const S = sectionStartSec(song, segment);
  const X = FX_XFADE_SEC;
  const sorted = [...spans].sort((a, b) => a.startSec - b.startSec);
  const out: AudioClip[] = [];
  for (const c of clips) {
    const src = { key: c.key, sourcePath: c.sourcePath };
    const timed = 'segment' in c ? { startSec: S } : c;
    let cur: { startSec: number; offsetSec: number; durationSec: number; fadeInSec: number | undefined; fadeOutSec: number | undefined } | undefined = {
      startSec: timed.startSec,
      offsetSec: 'offsetSec' in timed ? (timed.offsetSec ?? 0) : 0,
      durationSec: c.durationSec,
      fadeInSec: 'fadeInSec' in timed ? timed.fadeInSec : undefined,
      fadeOutSec: 'fadeOutSec' in timed ? timed.fadeOutSec : undefined,
    };
    let touched = false;
    for (const sp of sorted) {
      if (cur === undefined) break;
      const a = S + sp.startSec;
      const b = S + sp.endSec;
      const end: number = cur.startSec + cur.durationSec;
      if (b <= cur.startSec || a >= end) continue;
      touched = true;
      if (a > cur.startSec) out.push(piece({ ...cur, durationSec: a - cur.startSec, fadeOutSec: X }, src));
      cur = b < end ? { startSec: b, offsetSec: cur.offsetSec + (b - cur.startSec), durationSec: end - b, fadeInSec: X, fadeOutSec: cur.fadeOutSec } : undefined;
    }
    if (!touched) out.push(c);
    else if (cur !== undefined) out.push(piece(cur, src));
  }
  return out;
}

/**
 * The clips with each span (seconds from the section start) played `gainDb` quieter: each clip it touches split into
 * the part before (fading out over the X around the span's start), the span itself at the lower level (fading in and
 * out over those X: the same audio, so the crossfade keeps its loudness) and the part after. A clip's own level adds.
 */
function levelClips(song: Song, segment: string, clips: readonly AudioClip[], spans: readonly { startSec: number; endSec: number; gainDb: number }[]): AudioClip[] {
  const S = sectionStartSec(song, segment);
  const X = FX_XFADE_SEC;
  let out: AudioClip[] = [...clips];
  for (const sp of [...spans].sort((p, q) => p.startSec - q.startSec)) {
    const a = S + sp.startSec;
    const b = S + sp.endSec;
    const next: AudioClip[] = [];
    for (const c of out) {
      const startSec = 'segment' in c ? S : c.startSec;
      const offsetSec = 'segment' in c ? 0 : (c.offsetSec ?? 0);
      const end = startSec + c.durationSec;
      if (b <= startSec || a >= end) {
        next.push(c);
        continue;
      }
      const own = c.gainDb ?? 0;
      const src = { key: c.key, sourcePath: c.sourcePath };
      const fadeIn = 'segment' in c ? undefined : c.fadeInSec;
      const fadeOut = 'segment' in c ? undefined : c.fadeOutSec;
      const at = (t: number) => offsetSec + (t - startSec);
      const from = Math.max(startSec, a - X / 2);
      const to = Math.min(end, b + X / 2);
      if (from > startSec) next.push(withGain(piece({ startSec, offsetSec, durationSec: a + X / 2 - startSec, fadeInSec: fadeIn, fadeOutSec: X }, src), own));
      next.push(withGain(piece({ startSec: from, offsetSec: at(from), durationSec: to - from, fadeInSec: from > startSec ? X : fadeIn, fadeOutSec: to < end ? X : fadeOut }, src), own + sp.gainDb));
      if (to < end) next.push(withGain(piece({ startSec: b - X / 2, offsetSec: at(b - X / 2), durationSec: end - (b - X / 2), fadeInSec: X, fadeOutSec: fadeOut }, src), own));
    }
    out = next;
  }
  return out;
}

function withGain(c: TimedAudioClip, gainDb: number): TimedAudioClip {
  return gainDb === 0 ? c : { ...c, gainDb };
}

function piece(p: { startSec: number; offsetSec: number; durationSec: number; fadeInSec: number | undefined; fadeOutSec: number | undefined }, src: { key: string; sourcePath: string }): TimedAudioClip {
  return {
    startSec: p.startSec,
    ...(p.offsetSec > 0 ? { offsetSec: p.offsetSec } : {}),
    ...(p.fadeInSec !== undefined ? { fadeInSec: p.fadeInSec } : {}),
    durationSec: p.durationSec,
    ...(p.fadeOutSec !== undefined ? { fadeOutSec: p.fadeOutSec } : {}),
    ...src,
  };
}

/** The clips of one section's take with its playing patches. An add patch plays on top of the whole take. Each replace
 *  patch cuts the take: the take stops at the patch start (fading out), the patch plays with FX_XFADE_SEC handles on both
 *  sides, and the take resumes at the patch end (fading in), from the same point of the file. */
function vocalFxClips(song: Song, segment: string, takeSha: string, takeDur: number, patches: PatchClip[], dir: string): AudioClip[] {
  const S = sectionStartSec(song, segment);
  const X = FX_XFADE_SEC;
  const src = (sha: string) => ({ key: `take-${sha}.ogg`, sourcePath: `${dir}/${sha}.ogg` });
  const replaces = patches.filter((p) => p.mode === 'replace');
  const adds = patches.filter((p) => p.mode === 'add');
  const out: AudioClip[] = [];
  if (replaces.length === 0) {
    out.push({ segment, ...src(takeSha), durationSec: takeDur });
  } else {
    for (let i = 1; i < replaces.length; i++) {
      const a = replaces[i - 1]!;
      const b = replaces[i]!;
      if (b.startSec < a.endSec) throw new Error(`engine-adapter: vocal FX patches overlap in ${segment} ("${a.id}" and "${b.id}")`);
      if (b.startSec - a.endSec < 2 * X) throw new Error(`engine-adapter: vocal FX patches in ${segment} are too close (${a.id}, ${b.id}): they need at least ${2 * X} s between them`);
    }
    for (const p of replaces) {
      if (p.startSec - X < 0 || p.endSec + X > takeDur) {
        throw new Error(`engine-adapter: vocal FX patch "${p.id}" in ${segment} needs ${X} s of the take on both sides, but spans ${p.startSec}-${p.endSec} s of a ${takeDur} s take`);
      }
    }
    let from = 0;
    replaces.forEach((p, i) => {
      const gap = p.startSec - from;
      if (gap > 0) out.push({ startSec: S + from, ...(from > 0 ? { offsetSec: from, fadeInSec: X } : {}), durationSec: gap, fadeOutSec: X, ...src(takeSha) });
      out.push({ startSec: S + p.startSec - X, durationSec: p.endSec - p.startSec + 2 * X, fadeInSec: X, fadeOutSec: X, ...src(p.sha) });
      from = p.endSec;
      if (i === replaces.length - 1) out.push({ startSec: S + from, offsetSec: from, durationSec: takeDur - from, fadeInSec: X, ...src(takeSha) });
    });
  }
  for (const p of adds) out.push({ startSec: S + p.startSec, durationSec: p.durationSeconds, ...src(p.sha) });
  return out;
}

/** The gain (dB) bringing an uploaded track to the backing vocals' level: their takes are stored BACKING_DB under the
 *  lead's LEAD_TAKE_LUFS; the track's own loudness was measured when it was made. */
function backingLevelGainDb(a: AIArtifact): number {
  const lufs = a.output.lufs;
  if (lufs === undefined) throw new Error(`engine-adapter: "${a.attachedTo.scope === 'track' ? a.attachedTo.instrument : a.id}" has no measured loudness to set it to the backing vocals' level`);
  return LEAD_TAKE_LUFS + BACKING_DB - lufs;
}

/** One audioClips instrument per uploaded track (docs/superpowers/specs/2026-11-29-upload-and-record-tracks-design.md)
 *  that still plays (not muted, the song's tempo unchanged): its one clip from an absolute startSec (seconds from the
 *  song's start; may be negative), mixed as its group's instrument type (USER_AUDIO_GROUP_TYPES), so it plays through
 *  that group bus with the group's own effect sends. */
export function buildUserAudioInsts(
  song: Song,
  o: { vocalTakesDir: string | undefined; firstId: number; firstFilenameIndex: number },
): { filename: string; json: Record<string, unknown> }[] {
  const tracks = userAudioTracks(song).filter((a) => a.muted !== true && isUserAudioFresh(song, a));
  return tracks.map((a, i) => {
    const at = a.attachedTo;
    const m = TAKE_URI.exec(a.output.uri);
    if (!m) throw new Error(`engine-adapter: the uploaded track "${at.instrument}" has an unknown uri "${a.output.uri}" (want vocal-take:<sha256>.ogg)`);
    if (a.output.durationSeconds === undefined) throw new Error(`engine-adapter: the uploaded track "${at.instrument}" has no durationSeconds`);
    if (!o.vocalTakesDir) throw new Error('engine-adapter: the song has uploaded tracks but no takes directory was given (set CASPERAKI_VOCAL_TAKES_DIR)');
    const w = userAudioWindow(a);
    return {
      filename: `inst-${o.firstFilenameIndex + i}.json`,
      json: {
        id: o.firstId + i,
        name: at.instrument,
        type: AUDIO_CLIPS_TYPE,
        lowLevelType: USER_AUDIO_GROUP_TYPES[at.group],
        // Its window of the file (trimmed: from offsetSec for lengthSec) and its fades; nothing for an untrimmed one.
        clips: [
          {
            startSec: w.startSec,
            ...(w.offsetSec > 0 ? { offsetSec: w.offsetSec } : {}),
            ...(w.fadeInSec > 0 ? { fadeInSec: w.fadeInSec } : {}),
            ...(w.fadeOutSec > 0 ? { fadeOutSec: w.fadeOutSec } : {}),
            // vocal chops under the singing play at the backing vocals' level (owner 2026-12-13: fixed cuts of 5 and 10 dB
            // were "still too loud", "route them through the backing vocals"); chops only in its gaps never sound with it
            ...(at.chopsWithSinging === true && at.chopsOptions?.gapsOnly !== true ? { gainDb: backingLevelGainDb(a) } : {}),
            key: `take-${m[1]}.ogg`,
            sourcePath: `${o.vocalTakesDir.replace(/\/$/u, '')}/${m[1]}.ogg`,
            durationSec: w.lengthSec,
          },
        ],
      },
    };
  });
}
