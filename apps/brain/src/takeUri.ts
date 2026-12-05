// A sung take's address: the artifact's uri is vocal-take:<sha256>.ogg and the file is <sha256>.ogg in the takes folder
// (BRAIN_VOCAL_TAKES_DIR). The one rule for the brain; the engine adapter keeps its own copy of the same pattern.

import type { Song } from '@casperaki/song-schema';

const TAKE_URI = /^vocal-take:([0-9a-f]{64})\.ogg$/u;

/** The sha256 in a take uri, or undefined when the uri is not a vocal-take one at all. Throws for a malformed one. */
export function takeShaOf(uri: string, what: string): string | undefined {
  if (!uri.startsWith('vocal-take:')) return undefined;
  const m = TAKE_URI.exec(uri);
  if (!m) throw new Error(`${what} has an unknown take uri "${uri}" (want vocal-take:<sha256>.ogg)`);
  return m[1]!;
}

/** The sha256 of every sung take (and vocal FX patch) a song plays, in order, without repeats. */
export function songTakeShas(song: Song): string[] {
  const shas = new Set<string>();
  for (const a of song.aiArtifacts) {
    const sha = takeShaOf(a.output.uri, `the artifact ${a.id}`);
    if (sha) shas.add(sha);
  }
  return [...shas];
}
