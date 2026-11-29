// The video engine's input for a music video span (docs/superpowers/plans/2026-11-29-music-video-shot-list.md, Task 9):
// the song's timing and words, the master's level and the lead vocal's (measured here, not by the browser), the
// singer and the dancers as roles, and the shots of the written list that lie inside the span.

import { AvatarVideoInputSchema, type AvatarVideoInput, type ShotList } from '@casperaki/video';
import type { Song } from '@casperaki/song-schema';

import { engineAvatarId, songToAvatarInput, type VideoAvatar } from '../video/videoInput.js';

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
  shotList: ShotList;
  span: { fromBar: number; toBar: number };
}): AvatarVideoInput {
  const base = songToAvatarInput({
    title: args.title,
    artist: args.singer.name,
    song: args.song,
    audio: args.audio,
    levels: { binSeconds: args.binSeconds, master: [...args.master], tracks: [{ name: 'Vocal', role: 'leadVocal', levels: [...args.voice] }] },
    avatars: [{ ...args.singer, sings: true }, ...args.dancers.map((d) => ({ ...d, sings: false }))],
  });
  const roles: Record<string, string> = { singer: engineAvatarId(args.singer.id) };
  args.dancers.forEach((d, i) => (roles[`dancer${i + 1}`] = engineAvatarId(d.id)));
  return AvatarVideoInputSchema.parse({ ...base, shots: shotsInSpan(args.shotList, args.span), roles, span: args.span });
}
