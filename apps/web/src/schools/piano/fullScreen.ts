// The exercise page in full screen (owner 2026-11-29: "the score of every exercise in full-screen with the hands
// optionally (by button) showing"): the score fills the screen; the Hands button shows the keyboard below it. The
// state lives above the exercise, so moving to the next exercise in full screen keeps it.

export interface ExerciseView {
  readonly full: boolean;
  /** In full screen: whether the hands show (they start hidden). */
  readonly handsInFull: boolean;
}

export type ExerciseViewAction = { type: 'enterFull' } | { type: 'leaveFull' } | { type: 'toggleHands' } | { type: 'exerciseChanged' };

export const INITIAL_VIEW: ExerciseView = { full: false, handsInFull: false };

export function viewReducer(view: ExerciseView, action: ExerciseViewAction): ExerciseView {
  switch (action.type) {
    case 'enterFull':
      return { full: true, handsInFull: false };
    case 'leaveFull':
      return { full: false, handsInFull: false };
    case 'toggleHands':
      if (!view.full) throw new Error('viewReducer: the Hands button is only in full screen');
      return { ...view, handsInFull: !view.handsInFull };
    case 'exerciseChanged':
      return view;
  }
}

/** Whether the keyboard with the hands shows: always outside full screen; in it, when asked for. */
export const handsShown = (view: ExerciseView): boolean => !view.full || view.handsInFull;

/**
 * The width to give the score (its drawing plus `extraW` × `extraH` of padding round it) so the whole of it fits a box
 * of `boxW` × `boxH`: the drawing keeps its `aspect` (width / height), so it is as wide as the box allows, or narrower
 * when the box's height limits it.
 */
export function fitScoreWidth(o: { boxW: number; boxH: number; extraW: number; extraH: number; aspect: number }): number {
  if (!(o.aspect > 0)) throw new Error(`fitScoreWidth: the score's aspect must be positive, got ${o.aspect}`);
  const roomW = o.boxW - o.extraW;
  const roomH = o.boxH - o.extraH;
  if (roomW <= 0 || roomH <= 0) throw new Error(`fitScoreWidth: no room for the score in ${o.boxW} × ${o.boxH} px`);
  return Math.min(roomW, roomH * o.aspect) + o.extraW;
}

/** abcjs units of a bar of the school's notes at a natural spacing (quarter notes with their words), of a line's clefs
 *  and time signature, of one grand-staff system (fingers above, words below), of the tempo line, and of the padding. */
const BAR_UNITS = 230;
const CLEF_UNITS = 70;
const SYSTEM_UNITS = 175;
const HEAD_UNITS = 20;
const PAD_UNITS = 24;

/**
 * The score's layout in full screen: how many bars a line (an even split of the exercise, so no line is short) draws
 * it largest in a box of `boxW` × `boxH` px, and the staff width (abcjs units) for that many bars at a natural spacing.
 */
export function chooseScoreLayout(o: { bars: number; boxW: number; boxH: number }): { barsPerLine: number; staffWidth: number } {
  if (!Number.isInteger(o.bars) || o.bars < 1) throw new Error(`chooseScoreLayout: ${o.bars} bars is not a whole number of bars`);
  let best: { barsPerLine: number; scale: number } | undefined;
  for (let n = 1; n <= o.bars; n++) {
    if (o.bars % n !== 0) continue;
    const w = CLEF_UNITS + n * BAR_UNITS + PAD_UNITS;
    const h = HEAD_UNITS + (o.bars / n) * SYSTEM_UNITS + PAD_UNITS;
    const scale = Math.min(o.boxW / w, o.boxH / h);
    if (!best || scale >= best.scale) best = { barsPerLine: n, scale };
  }
  return { barsPerLine: best!.barsPerLine, staffWidth: CLEF_UNITS + best!.barsPerLine * BAR_UNITS };
}

/** How long after the browser left full screen an Esc is still taken for the one that left it (ms). */
export const ESC_AFTER_FULL_SCREEN_MS = 600;
const TYPED_INPUTS = new Set(['text', 'search', 'email', 'number', 'password', 'tel', 'url', 'range']);

/**
 * Whether a key closes the lesson (owner 2026-11-29: "Escape should close out of a lesson"): Esc, except the Esc the
 * browser uses to leave full screen (while in it, or arriving just after it left), and except while typing in a field
 * or moving a slider.
 */
export function escapeCloses(o: {
  key: string;
  inFullScreen: boolean;
  msSinceLeftFullScreen: number | undefined;
  target: { tagName: string; type?: string; isContentEditable?: boolean } | null;
}): boolean {
  if (o.key !== 'Escape' || o.inFullScreen) return false;
  if (o.msSinceLeftFullScreen !== undefined && o.msSinceLeftFullScreen < ESC_AFTER_FULL_SCREEN_MS) return false;
  const t = o.target;
  if (t) {
    if (t.isContentEditable === true || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return false;
    if (t.tagName === 'INPUT' && TYPED_INPUTS.has((t.type ?? 'text').toLowerCase())) return false;
  }
  return true;
}
