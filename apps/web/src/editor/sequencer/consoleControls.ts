// The console's pro touches (docs/superpowers/specs/2026-12-05-console-pro-touches-design.md), as pure rules the
// mixer (Mixer.tsx) applies: peak hold and clip lights on the meters, fine fader and send drags, typed fader values,
// and the solo / mute shortcuts.

/** How long a meter holds its highest reading, ms. */
export const PEAK_HOLD_MS = 1500;
/** A reading at or above this (linear, 1 = 0 dBFS) lights the clip light. */
export const CLIP_LEVEL = 1;
/** Shift- (or Cmd/Ctrl-) drag moves a fader or send at this share of the normal speed. */
export const FINE_FACTOR = 0.25;

/** A meter's held peak: the level (dB) and when it was reached (ms). */
export interface PeakHold {
  readonly db: number;
  readonly at: number;
}

/**
 * The held peak after a new reading `levelDb` at `nowMs`: a higher (or equal) reading, or one after the hold ran out,
 * becomes the new hold; otherwise the hold stays. No reading (not playing) clears it.
 */
export function nextPeakHold(hold: PeakHold | undefined, levelDb: number | undefined, nowMs: number): PeakHold | undefined {
  if (levelDb === undefined) return undefined;
  if (!hold || levelDb >= hold.db || nowMs - hold.at >= PEAK_HOLD_MS) return { db: levelDb, at: nowMs };
  return hold;
}

/** Whether a reading (linear peak) clips: 0 dBFS or above. */
export function clips(level: number | undefined): boolean {
  return level !== undefined && level >= CLIP_LEVEL;
}

/** A latched clip light: on until cleared, once a reading clipped. */
export function nextClipLatch(latched: boolean, level: number | undefined): boolean {
  return latched || clips(level);
}

/** Whether a pointer event asks for fine steps (Shift, or Cmd/Ctrl). */
export function isFine(e: { readonly shiftKey: boolean; readonly metaKey: boolean; readonly ctrlKey: boolean }): boolean {
  return e.shiftKey || e.metaKey || e.ctrlKey;
}

/**
 * A fine drag's value: `anchorDb` (where fine steps began) moved by `deltaPx` pointer pixels (positive = up / right)
 * at a quarter of the normal `dbPerPx`.
 */
export function fineDragDb(anchorDb: number, deltaPx: number, dbPerPx: number): number {
  if (!(dbPerPx > 0)) throw new Error(`fineDragDb: dB per pixel must be above 0, not ${dbPerPx}`);
  return anchorDb + deltaPx * dbPerPx * FINE_FACTOR;
}

export type DbInput = { readonly ok: true; readonly db: number } | { readonly ok: false; readonly message: string };

/**
 * A level typed into a fader's value field ("-3.5", "+2", "−6 dB"). Values outside `min`..`max` are refused with a
 * message, never clamped.
 */
export function parseDbInput(text: string, min: number, max: number): DbInput {
  const t = text.trim().replace(/−/gu, '-').replace(/\s*db$/iu, '');
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/u.test(t)) return { ok: false, message: `"${text.trim()}" is not a level in dB` };
  const db = Number(t);
  if (db < min || db > max) return { ok: false, message: `Type a level from ${fmt(min)} to ${fmt(max)} dB` };
  return { ok: true, db };
}

function fmt(db: number): string {
  const r = Math.round(db * 10) / 10;
  return r > 0 ? `+${r}` : String(r);
}

/** Option/Alt-click Solo: only `lane` soloed (every other solo off). */
export function soloOnly(lane: string): string[] {
  return [lane];
}

/** Cmd/Ctrl-click Mute: every track of `lanes` muted except `lane`, which plays. */
export function muteAllBut(lanes: readonly string[], lane: string): string[] {
  if (!lanes.includes(lane)) throw new Error(`muteAllBut: "${lane}" is not one of the tracks`);
  return lanes.filter((l) => l !== lane);
}
