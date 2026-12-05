# Loudness meter on the console's master strip (2026-12-05)

The owner approved a loudness meter ("Do the loudness meter"). It sits on the Master strip of Studio's mixer console,
under the inserts, and reads what the listener hears: the live player's output after the live mastering and the
listening level.

## What it shows

- **Short-term** loudness (3 s window, LUFS), large; about 10 updates a second.
- **Momentary** loudness (400 ms), as a bar (−40 to 0 LUFS) and a number.
- **Integrated** loudness since Play, gated as ITU-R BS.1770-4 / EBU R128 says (absolute gate −70 LUFS, relative gate
  −10 LU). Clicking it starts counting again.
- **True peak** since Play (dBTP, 4× oversampled), red at −1 dBTP or above.
- Before a window is full the value shows "—" (no stand-in number).

Counting starts afresh on Stop, on a new song (a fresh load), on Play after the song ended, and on the click. A pause
and resume keeps counting; a seamless swap of an edit keeps counting.

**No target mark.** The app has no single loudness target: the live and exported master is *matched mastering*
(Matchering against a reference profile's RMS and spectrum, `main_render_wasm.cpp` / `masteringProfileStore.ts`), the
engine's mix-config `constants` hold only `masterVolumeDb`, and the brain's LUFS constants are for casting-video beds and
vocal levelling. So the meter draws no target line.

## How it measures

- `apps/web/public/worklets/casperaki-loudness-worklet.js` (an AudioWorkletProcessor, served same-origin like the
  render worklet, versioned with `?v=` through `ENGINE_FILES` in `vite.config.ts`) hangs off the listening-level gain
  as a side branch (stereo, explicit channel count, no outputs). For every sample it applies the two K-weighting
  biquads per channel and the 4× true-peak interpolator, and posts each 100 ms block's per-channel mean square and
  true peak. No AnalyserNode polling (which drops samples).
- `apps/web/src/audio/loudness.ts` (pure) computes the filters for the context's sample rate and hands them to the
  worklet, and does the windows, gating and integration over the blocks (`LoudnessMeter`).
  - K-weighting: the analog prototypes behind BS.1770's 48 kHz coefficients (shelf 1681.97 Hz / +3.9998 dB /
    Q 0.70718; high-pass 38.135 Hz / Q 0.50033) through the pre-warped bilinear transform; at 48 kHz this gives the
    published coefficients to 1e-8.
  - True peak: a Blackman-windowed sinc, 4 phases × 16 taps, each phase normalised to unity DC gain; phase 0 passes
    the samples through, so the true peak is never below the sample peak.
  - Channels summed with weight 1 each (left, right), loudness = −0.691 + 10·log10(Σ mean squares).
  - Integration: 400 ms gating blocks every 100 ms (75 % overlap) from the 100 ms blocks.
- `LivePlayer.watchLoudness(watcher)` attaches the worklet while anyone watches (the console's
  `LoudnessReadout`), forwards blocks only while a song plays, and detaches it when the console closes.
  `LivePlayer.resetLoudness()` is the reset.

## Checks

- `apps/web/test/loudness.test.ts` runs the real worklet file in a sandbox: 48 kHz coefficients match the standard;
  a 997 Hz sine at −23 dBFS on both channels reads −23.0 LUFS (±0.1) integrated, short-term and momentary at 48 and
  44.1 kHz; silence and a −80 dBFS stretch do not pull the integrated value down; a stretch 17 LU lower is gated out,
  one 6 LU lower counts; a quarter-rate sine sampled 45° off its crests reads its true peak (about 3 dB above the
  sample peak).
- Live vs offline, Bright Pop's first chorus (bars 25–32, 51.43–68.57 s): the meter read −9.4 LUFS integrated and
  −1.0 dBTP; ffmpeg's `ebur128` on the server's mastered WAV over the same stretch reads −9.4 LUFS, peak −1.0 dBFS.
  (The MP3 export reads 2 dB lower, −11.4 LUFS, because of its `MP3_HEADROOM_DB` trim.)

## Seen while testing

While the live master is still the stand-in (before the matched profile arrives), Bright Pop's true peak reached
+1.5 dBTP: the stand-in's peak bound is on samples, not true peaks.
