// Add vocal FX previews (docs/superpowers/specs/2026-11-29-vocal-fx-design.md §5): one effect of the owner's song,
// heard with and without it.
//
//   GET /api/songs/:songId/vocal-fx/:fxId/with     -> audio/mpeg: the patch (a replace effect, with its crossfade
//                                                     handles), or the take's span with the effect mixed in (an add
//                                                     effect's previewSha256)
//   GET /api/songs/:songId/vocal-fx/:fxId/without  -> audio/mpeg: the same span without the effect: an add effect's
//                                                     previewWithoutSha256 (the audio its preview mixed the effect into,
//                                                     the previous section's take before the section start), else the
//                                                     take the patch was made from, cut to the span (an add effect's:
//                                                     to its previewEndSec, past the word it is on)
//   409 for an add effect made before previews ran to the word's end (no previewEndSec: OLD_VOCAL_FX_PREVIEW);
//   404 for a song the owner has no project for, an unknown effect, or audio that is gone (the message names it);
//   400 for another :which; 503 when the brain has no takes directory (BRAIN_VOCAL_TAKES_DIR).

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { Router, type Request } from 'express';

import { artifactOutput, BAND_FX_LISTEN, FX_XFADE_SEC, OLD_VOCAL_FX_PREVIEW, VOCAL_FX_KIND, vocalFxTakeOf, type VocalFx } from '@casperaki/song-schema';

/** Why a band effect (a dropout: rap FX plan, Task R4) has no preview: it has no audio of its own. */
export const BAND_FX_NO_PREVIEW = `A dropout has no audio of its own to preview. ${BAND_FX_LISTEN}.`;

import type { SongsStore } from '../store.js';

export interface VocalFxRouterDeps {
  readonly store: SongsStore;
  readonly ownerOf: (req: Request) => string;
  /** The takes directory (BRAIN_VOCAL_TAKES_DIR); unset: previews answer 503. */
  readonly takesDir: string | undefined;
  readonly ffmpegBin: string;
}

class PreviewError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** The audio at `src` as MP3, cut to [from, from + seconds] when `cut` is given. */
function mp3Of(ffmpegBin: string, src: string, cut?: { from: number; seconds: number }): Promise<Buffer> {
  const args = ['-v', 'error', '-i', src, ...(cut ? ['-ss', cut.from.toFixed(6), '-t', cut.seconds.toFixed(6)] : []), '-codec:a', 'libmp3lame', '-q:a', '2', '-f', 'mp3', 'pipe:1'];
  return new Promise((resolve, reject) => {
    execFile(ffmpegBin, args, { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }, (err, out, stderr) => {
      if (err) reject(new Error(`making an MP3 of ${src} failed: ${String(stderr).trim() || err.message}`));
      else resolve(out);
    });
  });
}

/** Seconds of the take (from the section start) that "without" cuts from it, for an effect with no stored "without"
 *  (a replace effect, and an add effect made before previewWithoutSha256): the span "with" plays, a replace patch with
 *  its crossfade handles, an add effect's preview from its previewStartSec (the patch's start, or an echo's copied
 *  words) to its previewEndSec (the later of the patch's end and the word's sung end). An add effect made before
 *  previewStartSec was written has its preview from the patch's start (0 for a swell rising before the section), as
 *  those previews were made. A span starting before the section is not in the take: an error. */
export function withoutSpan(v: VocalFx, fxId: string): [number, number] {
  let span: [number, number];
  if (v.mode === 'band') throw new PreviewError(409, 'band_vocal_fx', BAND_FX_NO_PREVIEW);
  if (v.mode === 'replace') span = [v.startSec - FX_XFADE_SEC, v.endSec + FX_XFADE_SEC];
  else {
    if (v.previewEndSec === undefined) throw new PreviewError(409, 'old_vocal_fx', OLD_VOCAL_FX_PREVIEW);
    span = [v.previewStartSec !== undefined ? v.previewStartSec : Math.max(0, v.startSec), v.previewEndSec];
  }
  if (span[0] < -FX_XFADE_SEC) throw new Error(`the vocal effect "${fxId}" has its "without" span start before the section (${span[0]} s), where its take has no audio, and no stored "without" (previewWithoutSha256)`);
  if (!(span[1] > span[0])) throw new Error(`the vocal effect "${fxId}" has an empty span to play without it (${span[0]}-${span[1]} s)`);
  return span;
}

export function createVocalFxRouter(deps: VocalFxRouterDeps): Router {
  const router = Router();

  router.get('/api/songs/:songId/vocal-fx/:fxId/:which', async (req, res) => {
    const { songId, fxId, which } = req.params;
    try {
      if (deps.takesDir === undefined) throw new PreviewError(503, 'no_takes_dir', 'Vocal FX previews need the takes directory: the brain needs BRAIN_VOCAL_TAKES_DIR.');
      if (which !== 'with' && which !== 'without') throw new PreviewError(400, 'bad_which', `"${which}" is neither "with" nor "without".`);
      const stored = deps.store.getProject(deps.ownerOf(req), songId) ? deps.store.get(songId) : undefined;
      if (!stored) throw new PreviewError(404, 'not_found', `There is no song "${songId}".`);
      const song = stored.song;
      const fx = song.aiArtifacts.find((a) => a.kind === VOCAL_FX_KIND && a.id === fxId);
      if (!fx) throw new PreviewError(404, 'no_vocal_fx', `The song has no vocal effect "${fxId}".`);
      const v = fx.vocalFx;
      if (!v) throw new Error(`the vocal-fx artifact "${fxId}" has no vocalFx`);
      const takeFile = (sha: string, what: string) => {
        const path = join(deps.takesDir!, `${sha}.ogg`);
        if (!existsSync(path)) throw new PreviewError(404, 'no_audio', `${what} (${sha}.ogg) is missing from the takes.`);
        return path;
      };
      // a dropout has no audio: nothing to preview, either way
      if (v.mode === 'band') throw new PreviewError(409, 'band_vocal_fx', BAND_FX_NO_PREVIEW);
      if (v.mode === 'add' && v.previewEndSec === undefined) throw new PreviewError(409, 'old_vocal_fx', OLD_VOCAL_FX_PREVIEW);
      let mp3: Buffer;
      if (which === 'with') {
        if (v.mode === 'add') {
          if (v.previewSha256 === undefined) throw new PreviewError(404, 'no_audio', `The vocal effect "${fxId}" has no preview.`);
          mp3 = await mp3Of(deps.ffmpegBin, takeFile(v.previewSha256, `The preview of the vocal effect "${fxId}"`));
        } else {
          mp3 = await mp3Of(deps.ffmpegBin, takeFile(artifactOutput(fx).sha256, `The audio of the vocal effect "${fxId}"`));
        }
      } else if (v.previewWithoutSha256 !== undefined) {
        mp3 = await mp3Of(deps.ffmpegBin, takeFile(v.previewWithoutSha256, `The audio without the vocal effect "${fxId}"`));
      } else {
        const take = vocalFxTakeOf(song, fx);
        if (!take) throw new PreviewError(404, 'no_take', `The take the vocal effect "${fxId}" was made from is no longer in the song.`);
        const [from, to] = withoutSpan(v, fxId);
        mp3 = await mp3Of(deps.ffmpegBin, takeFile(artifactOutput(take).sha256, `The take the vocal effect "${fxId}" was made from`), { from, seconds: to - from });
      }
      return res.type('audio/mpeg').send(mp3);
    } catch (err) {
      if (err instanceof PreviewError) return res.status(err.status).json({ error: err.code, message: err.message });
      throw err;
    }
  });

  return router;
}
