// The video engine's input for a music video span (docs/superpowers/plans/2026-11-29-music-video-shot-list.md, Task 9):
// the song's timing and words, the master's level and the lead vocal's (measured here, not by the browser), the
// singer and the dancers as roles, and the shots of the written list that lie inside the span.

import { AvatarVideoInputSchema, type AvatarVideoInput, type ShotList } from '@casperaki/video';
import { beatsPerBar, timeSignatureOf, type Song } from '@casperaki/song-schema';

import { engineAvatarId, songToAvatarInput, type VideoAvatar } from '../video/videoInput.js';
import { sultryOutfit } from './costume.js';

const LEAD_VOCAL = 'Vocal';

/** The lead vocal's note starts (seconds), in order: every sung note of the song's melody. */
export function leadNoteStarts(song: Song): number[] {
  const per = beatsPerBar(timeSignatureOf(song));
  const secPerBeat = 60 / song.bpm;
  const out: number[] = [];
  let bar = 0;
  for (const seg of song.songStructure) {
    const bars = seg.lengthInBars ?? seg.bars.length;
    (song.arrangement[seg.name]?.overrides?.[LEAD_VOCAL]?.bars ?? []).slice(0, bars).forEach((b, i) => {
      for (const [beat, evs] of Object.entries(b.notes ?? {})) {
        if ((evs ?? []).some((e) => (e as { type?: string }).type === 'vocalNote')) out.push(Math.round(((bar + i) * per + Number.parseFloat(beat)) * secPerBeat * 1000) / 1000);
      }
    });
    bar += bars;
  }
  return [...new Set(out)].sort((x, y) => x - y);
}

/** The shots of `list` inside the span, and the phone script (all of it: the screen carries on from before). */
export function shotsInSpan(list: ShotList, span: { fromBar: number; toBar: number }): ShotList {
  const shots = list.shots.filter((s) => s.from.bar >= span.fromBar && (s.to.bar < span.toBar || (s.to.bar === span.toBar && s.to.beat === 0)));
  return { shots, ...(list.phone ? { phone: list.phone } : {}) };
}

export function musicVideoInput(args: {
  song: Song;
  title: string;
  audio: { path: string; durationSeconds: number };
  binSeconds: number;
  master: readonly number[];
  voice: readonly number[];
  singer: Omit<VideoAvatar, 'sings'>;
  dancers: readonly Omit<VideoAvatar, 'sings'>[];
  /** The rapper, with his voice's levels (the master's bins) and where the song is rapped. */
  rapper?: Omit<VideoAvatar, 'sings'>;
  rapVoice?: readonly number[];
  rap?: readonly { startSeconds: number; endSeconds: number }[];
  /** The love interest of the memory scenes. */
  loveInterest?: Omit<VideoAvatar, 'sings'>;
  shotList: ShotList;
  span: { fromBar: number; toBar: number };
}): AvatarVideoInput {
  // Whoever dances sultry in the filmed bars is dressed for it (owner 2026-11-29: "mini skirts in bright colors and
  // crazy hairdo"), for the video only.
  const filmed = shotsInSpan(args.shotList, args.span);
  const sultry = new Set(filmed.shots.flatMap((s) => s.cast.filter((c) => c.action === 'slowDance').map((c) => c.who)));
  const dancers = args.dancers.map((d, i) => {
    if (!sultry.has(`dancer${i + 1}` as never)) return d;
    if (!d.recipe) throw new Error(`musicVideoInput: ${d.name} dances sultry, but the outfit needs an anime avatar (a recipe)`);
    return { ...d, recipe: sultryOutfit(d.recipe, i) };
  });
  const base = songToAvatarInput({
    title: args.title,
    artist: args.singer.name,
    song: args.song,
    audio: args.audio,
    levels: { binSeconds: args.binSeconds, master: [...args.master], tracks: [{ name: 'Vocal', role: 'leadVocal', levels: [...args.voice] }] },
    avatars: [{ ...args.singer, sings: true }, ...dancers.map((d) => ({ ...d, sings: false })), ...(args.rapper ? [{ ...args.rapper, sings: false }] : []), ...(args.loveInterest ? [{ ...args.loveInterest, sings: false }] : [])],
  });
  if (args.rapper && (!args.rapVoice || !args.rap)) throw new Error('musicVideoInput: a rapper needs the rap voice and where the song is rapped');
  const rapperId = args.rapper ? engineAvatarId(args.rapper.id) : undefined;
  const avatars = base.avatars.map((a) => (a.id === rapperId ? { ...a, raps: true } : a));
  const roles: Record<string, string> = { singer: engineAvatarId(args.singer.id) };
  args.dancers.forEach((d, i) => (roles[`dancer${i + 1}`] = engineAvatarId(d.id)));
  if (rapperId) roles.rapper = rapperId;
  if (args.loveInterest) roles.loveInterest = engineAvatarId(args.loveInterest.id);
  // The rap voice in the master's bins, as the lead voice is (silent past the takes' end).
  const rap = args.rapper ? { rapVoice: base.master.map((_, i) => args.rapVoice![i] ?? 0), rap: [...args.rap!] } : {};
  return AvatarVideoInputSchema.parse({ ...base, avatars, ...rap, shots: shotsInSpan(args.shotList, args.span), roles, span: args.span, melody: leadNoteStarts(args.song) });
}
