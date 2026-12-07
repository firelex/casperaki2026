// The exercise page in full screen (owner 2026-11-29: "the score of every exercise in full-screen with the hands
// optionally (by button) showing"): the score fills the screen; the Hands button shows the keyboard below it. The
// state lives above the exercise, so moving to the next exercise in full screen keeps it.

export interface ExerciseView {
  readonly full: boolean;
  /** In full screen: whether the hands show (they start hidden). */
  readonly handsInFull: boolean;
}

/** `handsShown`: the school starts full screen with the instrument shown (the piano school, owner 2026-12-07). */
export type ExerciseViewAction = { type: 'enterFull'; handsShown?: boolean } | { type: 'leaveFull' } | { type: 'toggleHands' };

export const INITIAL_VIEW: ExerciseView = { full: false, handsInFull: false };

export function viewReducer(view: ExerciseView, action: ExerciseViewAction): ExerciseView {
  switch (action.type) {
    case 'enterFull':
      return { full: true, handsInFull: action.handsShown === true };
    case 'leaveFull':
      return { full: false, handsInFull: false };
    case 'toggleHands':
      if (!view.full) throw new Error('viewReducer: the Hands button is only in full screen');
      return { ...view, handsInFull: !view.handsInFull };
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
 *  and time signature, of the tempo line, and of the padding. */
const BAR_UNITS = 230;
const CLEF_UNITS = 70;
const HEAD_UNITS = 20;
const PAD_UNITS = 24;

/**
 * The score's layout in full screen: how many bars a line (an even split of the exercise, so no line is short) draws
 * it largest in a box of `boxW` × `boxH` px (`lineUnits`: the height of one line), and the staff width (abcjs units) for that many bars at a natural spacing.
 */
export function chooseScoreLayout(o: { bars: number; lineUnits: number; boxW: number; boxH: number }): { barsPerLine: number; staffWidth: number } {
  if (!Number.isInteger(o.bars) || o.bars < 1) throw new Error(`chooseScoreLayout: ${o.bars} bars is not a whole number of bars`);
  let best: { barsPerLine: number; scale: number } | undefined;
  for (let n = 1; n <= o.bars; n++) {
    if (o.bars % n !== 0) continue;
    const w = CLEF_UNITS + n * BAR_UNITS + PAD_UNITS;
    const h = HEAD_UNITS + (o.bars / n) * o.lineUnits + PAD_UNITS;
    const scale = Math.min(o.boxW / w, o.boxH / h);
    if (!best || scale >= best.scale) best = { barsPerLine: n, scale };
  }
  return { barsPerLine: best!.barsPerLine, staffWidth: CLEF_UNITS + best!.barsPerLine * BAR_UNITS };
}

const TYPED_INPUTS = new Set(['text', 'search', 'email', 'number', 'password', 'tel', 'url']);

/**
 * Whether a keydown closes the lesson (owner 2026-11-29: "Escape should close out of a lesson"): Esc, once (not held
 * down). Not while in full screen: an Esc pressed then is the browser's own, which leaves full screen (the next one
 * closes). Not while typing in a field.
 */
export function escapeCloses(o: { key: string; repeat: boolean; inFullScreen: boolean; target: { tagName: string; type?: string; isContentEditable?: boolean } | null }): boolean {
  if (o.key !== 'Escape' || o.repeat || o.inFullScreen) return false;
  const t = o.target;
  if (t) {
    if (t.isContentEditable === true || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return false;
    if (t.tagName === 'INPUT' && TYPED_INPUTS.has((t.type ?? 'text').toLowerCase())) return false;
  }
  return true;
}

/** The practice settings, kept above the exercise so Previous / Next keep them: the tempo as a share of the written
 *  one (undefined: as written), the click, and Repeat (off by default; owner 2026-11-29: "no auto-repeat"). */
export interface PracticeSettings {
  readonly tempoFactor: number | undefined;
  readonly click: boolean;
  readonly repeat: boolean;
}

export type PracticeAction = { type: 'tempo'; bpm: number | undefined; writtenBpm: number } | { type: 'click'; on: boolean } | { type: 'repeat'; on: boolean };

export const INITIAL_PRACTICE: PracticeSettings = { tempoFactor: undefined, click: false, repeat: false };

export function practiceReducer(s: PracticeSettings, a: PracticeAction): PracticeSettings {
  switch (a.type) {
    case 'tempo':
      if (!(a.writtenBpm > 0)) throw new Error(`practiceReducer: the written tempo must be positive, got ${a.writtenBpm}`);
      return { ...s, tempoFactor: a.bpm === undefined || a.bpm === a.writtenBpm ? undefined : a.bpm / a.writtenBpm };
    case 'click':
      return { ...s, click: a.on };
    case 'repeat':
      return { ...s, repeat: a.on };
  }
}

/** The practice tempo of an exercise written at `writtenBpm` (undefined: as written): the share carried over, a whole
 *  BPM within the slider (40-120 % of the written tempo). */
export function practiceBpmFor(writtenBpm: number, tempoFactor: number | undefined): number | undefined {
  if (tempoFactor === undefined) return undefined;
  const bpm = Math.round(writtenBpm * tempoFactor);
  return Math.min(Math.round(writtenBpm * 1.2), Math.max(Math.round(writtenBpm * 0.4), bpm));
}
