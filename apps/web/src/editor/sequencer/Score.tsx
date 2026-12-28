import { useEffect, useMemo, useRef } from 'react';
import abcjs, { type NoteTimingEvent } from 'abcjs';

import { watchDragLedgers } from './dragLedgers';
import { beatsPerBar, type TimeSignature } from '@casperaki/song-schema/time-signature';

import { notesToAbc, scoreTempo, type ScoreNote } from './notation';

/** A dragged note and its ledger lines. */
const DRAG_COLOR = '#d32f2f';

const SVG_NS = 'http://www.w3.org/2000/svg';
const ON = 'cs-note-on';
/** Notes and their words in a sung line changed since it was sung (line takes). */
const STALE = 'cs-note-stale';
/** Notes and their words in the detail view's selection. */
const SELECTED = 'cs-note-sel';

/** The timing events whose note starts in one of the ranges (beats from the passage start, end excluded). */
export function eventsInRanges<E extends { milliseconds: number }>(evs: readonly E[], ranges: readonly { startBeat: number; endBeat: number }[], bpm: number): E[] {
  return evs.filter((e) => {
    const beat = (e.milliseconds * bpm) / 60_000;
    return ranges.some((r) => beat >= r.startBeat - 1e-6 && beat < r.endBeat - 1e-6);
  });
}

/** The index of the last timing event at or before `ms` (-1: none), so a note starting exactly there counts. */
export function eventAtOrBefore(evs: readonly { milliseconds: number }[], ms: number): number {
  let at = -1;
  let lo = 0;
  let hi = evs.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    // (a hair of slack: beats turned into milliseconds and back are floats)
    if (evs[mid]!.milliseconds <= ms + 1e-6) {
      at = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return at;
}

/**
 * Read-only score of a passage (engine-resolved notes) on a grand staff,
 * engraved by abcjs from the ABC that notation.ts writes, four bars a line.
 * While the pattern plays, a cursor marks the current position and the
 * notes sounding there are highlighted (abcjs's own note timings, matched
 * to the pattern player's position).
 */
export function Score<N extends ScoreNote>({
  notes,
  beats,
  songKey,
  bpm: songBpm,
  beat,
  cursorBeat,
  marks,
  barNumbers,
  title,
  subtitle,
  chords,
  caption = 'The notes the engine plays, rounded to 16ths; parts spanning middle C go on a grand staff.',
  onPick,
  onPlace,
  onDragPitch,
  abc: abcText,
  oneLine = false,
  timeSignature,
  staffOf,
  grandStaff,
  voice,
  keepCase,
  barsPerLine,
  staffWidth,
  greyRanges,
  selRanges,
  onExtend,
  onSelectRange,
}: {
  /** A drag across the empty space (not starting on a note): the beats of the notes at or before where it started and
   *  where it is now, while it moves. Absent: a press on the empty space goes to the nearest note as before. */
  onSelectRange?: (from: number, to: number) => void;
  /** The detail view's selection: notes (and their words) starting in these ranges are marked. */
  selRanges?: readonly { startBeat: number; endBeat: number }[];
  /** A Shift+click on a note or the empty space: the beat there (the selection runs from the cursor to it). Absent:
   *  Shift+click is an ordinary click. */
  onExtend?: (beat: number) => void;
  /** The lead's line takes: notes (and their words) starting in these ranges, beats from the passage start, are grey
   *  (lines changed since they were sung). */
  greyRanges?: readonly { startBeat: number; endBeat: number }[];
  /** Bars a line (the piano school's full-screen score); four when absent. */
  barsPerLine?: number;
  /** The staff's width in abcjs units (the full-screen score, scaled to its box afterwards); else from the box. */
  staffWidth?: number;
  /** Keep the words' capitals as stored (the piano school). */
  keepCase?: boolean;
  /** The passage's metre (the song's, or the piano school exercise's); `abc` text carries its own M: line,
   *  which must say the same. */
  timeSignature: TimeSignature;
  /** The staff each note goes on (the piano school: the hand decides, so the notes carry their hand); by pitch at
   *  middle C when absent. */
  staffOf?: (n: N) => 'treble' | 'bass';
  /** Always both staves, whole-bar rests in empty bars, each staff's words under it (the piano school). */
  grandStaff?: boolean;
  /** A vocal part: always one treble staff (notation.ts). */
  voice?: boolean;
  /** Every bar on one line, scrolling sideways to keep the note being played in view (the band view). */
  oneLine?: boolean;
  /** Notation written elsewhere (drum-kit notation): engraved as it is, instead of `notes`. */
  abc?: string;
  notes: readonly N[];
  beats: number;
  songKey: string;
  bpm: number;
  /** The player's position, in beats from the passage start (undefined when stopped). */
  beat: number | undefined;
  /** The detail view's cursor, in beats from the passage start: a line at the note or rest starting there (else the
   *  nearest one before it). */
  cursorBeat?: number;
  /** Labels above bars (section names), for whole-track scores. */
  marks?: ReadonlyMap<number, string>;
  /** Number every bar (whole-song scores). */
  barNumbers?: boolean;
  /** Title and subtitle above the score (whole-song scores). */
  title?: string;
  subtitle?: string;
  /** Chord symbols above the staff (16th position → symbol). */
  chords?: ReadonlyMap<number, string>;
  /** The line under the score. */
  caption?: string;
  /** A note or its word clicked: the beat it is sung at (from the passage start). */
  onPick?: (beat: number) => void;
  /** A click on the score's empty space (not on a note or word): the beat of the note at or before that spot on the
   *  nearest line (owner 2026-12-11: a click in the white space sets the playhead there). */
  onPlace?: (beat: number) => void;
  /** A note dragged up or down (or moved with the arrow keys once picked): the beat it is sung at and the staff
   *  steps it moved (up positive). Absent: the notes stay put. */
  onDragPitch?: (beat: number, steps: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const timings = useRef<NoteTimingEvent[]>([]);
  const cursor = useRef<SVGLineElement | null>(null);
  /** The detail view's cursor (where Play starts), apart from the red playhead. */
  const editCursor = useRef<SVGLineElement | null>(null);
  /** A soft red band behind the notes sounding now (owner 2026-11-29: the score "highlighting the active notes in red"). */
  const band = useRef<SVGRectElement | null>(null);
  /** The timing event lit now (its index), so the highlight is only redrawn when the note changes. */
  const litAt = useRef<number | undefined>(undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const lit = useRef<Element[]>([]);
  const pick = useRef(onPick);
  pick.current = onPick;
  const place = useRef(onPlace);
  place.current = onPlace;
  const extend = useRef(onExtend);
  extend.current = onExtend;
  const selectRange = useRef(onSelectRange);
  selectRange.current = onSelectRange;
  /** Whether Shift was held at the last press (abcjs's note clicks carry no keys). */
  const shift = useRef(false);
  const dragPitch = useRef(onDragPitch);
  dragPitch.current = onDragPitch;
  /** When a drag last ended: the click the browser sends after it is not a pick. */
  const draggedAt = useRef(0);
  /** When abcjs last reported a click on a note (dragging on): the page's click that follows is not white space. */
  const pickedAt = useRef(0);
  const draggable = onDragPitch !== undefined;
  // The score is timed in the metre's beat (abcjs counts 6/8 in dotted quarters, in whole numbers): `bpm` below is the
  // quarter-note tempo that timing comes to (the song's bpm when the beat is a quarter), so its milliseconds and beats
  // agree.
  const { qpm, quarterBpm: bpm } = scoreTempo(timeSignature, songBpm);

  // The notation as text: the score is engraved again only when it changes (notes handed in again unchanged, e.g. on a
  // re-render while playing, leave it and its highlight alone; owner 2026-11-29: the highlight "flickers").
  const abc = useMemo(
    () =>
      abcText ??
      notesToAbc(notes, { beats, key: songKey, bpm: songBpm, timeSignature, oneLine, ...(marks ? { marks } : {}), ...(barNumbers ? { barNumbers } : {}), ...(title ? { title } : {}), ...(subtitle ? { subtitle } : {}), ...(chords ? { chords } : {}), ...(staffOf ? { staffOf } : {}), ...(grandStaff ? { grandStaff } : {}), ...(voice ? { voice } : {}), ...(keepCase ? { keepCase } : {}), ...(barsPerLine ? { barsPerLine } : {}) }),
    [abcText, notes, beats, songKey, songBpm, timeSignature, oneLine, marks, barNumbers, title, subtitle, chords, staffOf, grandStaff, keepCase, barsPerLine],
  );
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const [tune] = abcjs.renderAbc(el, abc, {
      // One line: drawn at its own width (about 170 px a bar) and scrolled; otherwise fitted to the width.
      ...(oneLine ? {} : { responsive: 'resize' as const }),
      staffwidth: staffWidth ?? (oneLine ? Math.max(600, (beats / beatsPerBar(timeSignature)) * 170) : Math.max(480, el.clientWidth - 48)),
      // Lines are broken in the ABC (four measures each), not by abcjs.
      // A short last line spans the width like the others.
      format: { stretchlast: 1 },
      paddingtop: 12,
      paddingbottom: 12,
      paddingleft: 12,
      paddingright: 12,
      foregroundColor: '#15161a',
      add_classes: true,
      ...(draggable
        ? {
            dragging: true,
            dragColor: DRAG_COLOR,
            // abcjs counts steps down the staff; the score is engraved again from the edited song.
            // abcjs takes the mouse while dragging is on: the page's click lands on the whole staff, so a click on a
            // note (no drag) is picked here, and the page's click handler below is left the white space.
            clickListener: (_el: unknown, _tune: number, _classes: string, analysis: { selectableElement: HTMLElement }, drag: { step: number }) => {
              const sel = analysis.selectableElement;
              const ev = timings.current.find((t) => (t.elements ?? []).some((group) => group.some((g) => g === sel || g.contains(sel) || sel.contains(g))));
              if (!drag.step) {
                if (!ev) return;
                const at = (ev.milliseconds * bpm) / 60_000;
                if (shift.current && extend.current) {
                  pickedAt.current = Date.now();
                  extend.current(at);
                  return;
                }
                if (!pick.current) return;
                pickedAt.current = Date.now();
                pick.current(at);
                return;
              }
              if (!dragPitch.current) return;
              draggedAt.current = Date.now();
              sel.removeAttribute('transform');
              if (!ev) throw new Error('Score: the dragged note has no timing');
              dragPitch.current((ev.milliseconds * bpm) / 60_000, -drag.step);
            },
          }
        : {}),
    });
    // One line: abcjs clips its box to the width it had (overflow hidden), so the box takes the staff's own width and
    // the strip around it scrolls (owner 2026-11-29: the band view's score stopped following after the first verse).
    if (oneLine) {
      const svg = el.querySelector('svg');
      if (!svg) throw new Error('Score: abcjs drew no staff');
      el.style.width = `${svg.getAttribute('width')}px`;
    }
    if (!tune) throw new Error('abcjs engraved no tune');
    // Note timings at the song's tempo, in the metre's beat (see `qpm` above).
    timings.current = new abcjs.TimingCallbacks(tune, { qpm }).noteTimings.filter((e) => e.type === 'event');
    const svg = el.querySelector('svg');
    if (!svg) throw new Error('abcjs drew no SVG');
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('stroke', '#e0322b');
    line.setAttribute('stroke-width', '2');
    line.style.display = 'none';
    svg.appendChild(line);
    cursor.current = line;
    const mark = document.createElementNS(SVG_NS, 'line');
    mark.setAttribute('stroke', '#1d4ed8');
    mark.setAttribute('stroke-width', '2');
    mark.setAttribute('data-testid', 'score-cursor');
    mark.style.display = 'none';
    svg.appendChild(mark);
    editCursor.current = mark;
    litAt.current = undefined;
    // a dragged note's ledger lines follow its new place, not abcjs's moved copy of its old ones
    const stopLedgers = draggable ? watchDragLedgers(svg, DRAG_COLOR) : undefined;
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('fill', 'rgba(255, 0, 0, 0.14)');
    rect.setAttribute('stroke', 'none');
    rect.setAttribute('rx', '3');
    rect.style.display = 'none';
    svg.insertBefore(rect, svg.firstChild);
    band.current = rect;
    lit.current = [];
    // A click on a note or its word: the beat of the timing event the clicked element belongs to.
    const onClick = (e: MouseEvent) => {
      if (Date.now() - draggedAt.current < 400 || Date.now() - pickedAt.current < 400) return;
      const extending = e.shiftKey && extend.current !== undefined;
      if (pick.current || extending) {
        for (let node = e.target as Element | null; node && node !== el; node = node.parentElement) {
          const ev = timings.current.find((t) => (t.elements ?? []).some((group) => group.includes(node as HTMLElement)));
          if (ev) {
            (extending ? extend.current! : pick.current!)((ev.milliseconds * bpm) / 60_000);
            return;
          }
        }
      }
      if (!place.current && !extending) return;
      const at = beatAt(e);
      if (at !== undefined) (extending ? extend.current! : place.current!)(at);
    };
    /** The empty space at a mouse position: in the drawing's own units, then the note at or before it on the nearest
     *  line (its beat). */
    const beatAt = (e: MouseEvent): number | undefined => {
      const ctm = svg.getScreenCTM();
      if (!ctm) throw new Error('Score: the staff has no screen position');
      const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
      const ms = eventAtPoint(timings.current, pt.x, pt.y);
      return ms === undefined ? undefined : (ms * bpm) / 60_000;
    };
    const onPress = (e: PointerEvent) => {
      shift.current = e.shiftKey;
    };
    // A press on the empty space (not on a note, its word or a symbol abcjs can pick) with selecting on: a drag from
    // there selects. abcjs does not see it (it would take the nearest note and drag its pitch).
    const onMouseDown = (e: MouseEvent) => {
      if (!selectRange.current || e.button !== 0 || e.shiftKey) return;
      if ((e.target as Element).closest('[selectable]')) return;
      e.stopPropagation();
      const from = beatAt(e);
      if (from === undefined) return;
      const x0 = e.clientX;
      const y0 = e.clientY;
      let moved = false;
      const move = (ev: MouseEvent) => {
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        moved = true;
        ev.preventDefault();
        const to = beatAt(ev);
        if (to !== undefined) selectRange.current?.(from, to);
      };
      const up = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        // The click the browser sends after a drag is not a click on the empty space.
        if (moved) draggedAt.current = Date.now();
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    };
    el.addEventListener('pointerdown', onPress, true);
    el.addEventListener('mousedown', onMouseDown, true);
    el.addEventListener('click', onClick);
    return () => {
      stopLedgers?.();
      el.removeEventListener('pointerdown', onPress, true);
      el.removeEventListener('mousedown', onMouseDown, true);
      el.removeEventListener('click', onClick);
    };
  }, [abc, bpm, qpm, oneLine, staffWidth, draggable]);

  // Follow the player: cursor at the last note event at or before the position; redrawn only when that event changes.
  useEffect(() => {
    const line = cursor.current;
    const rect = band.current;
    if (!line || !rect) return;
    const at = beat === undefined ? -1 : eventAtOrBefore(timings.current, (beat * 60_000) / bpm);
    // One line: the strip glides with the playhead every frame (owner 2026-11-29: "can we make the scrolling smooth?"),
    // its place between the note being played and the next in proportion to the time, a third of the way in.
    const box = scroller.current;
    const svg = ref.current?.querySelector('svg');
    if (oneLine && box && svg && beat !== undefined) {
      const evs = timings.current;
      const ms = (beat * 60_000) / bpm;
      const a = at >= 0 ? evs[at] : undefined;
      const b = evs[at + 1];
      const x0 = a?.left ?? 0;
      const x1 = b?.left ?? x0;
      const t0 = a?.milliseconds ?? 0;
      const t1 = b?.milliseconds ?? t0;
      const x = t1 > t0 ? x0 + ((x1 - x0) * Math.min(1, (ms - t0) / (t1 - t0))) : x0;
      // (the drawing's units to pixels: abcjs may scale its view box)
      const vb = svg.viewBox.baseVal;
      const scale = vb && vb.width > 0 ? svg.getBoundingClientRect().width / vb.width : 1;
      box.scrollLeft = Math.max(0, x * scale - box.clientWidth / 3);
    }
    if (at === litAt.current) return;
    litAt.current = at;
    for (const e of lit.current) e.classList.remove(ON);
    lit.current = [];
    const ev = at >= 0 ? timings.current[at] : undefined;
    if (!ev || ev.left === undefined || ev.top === undefined || ev.height === undefined) {
      line.style.display = 'none';
      rect.style.display = 'none';
      return;
    }
    rect.setAttribute('x', String(ev.left - 6));
    rect.setAttribute('y', String(ev.top - 4));
    rect.setAttribute('width', String((ev.width ?? 10) + 12));
    rect.setAttribute('height', String(ev.height + 8));
    rect.style.display = '';
    line.setAttribute('x1', String(ev.left - 3));
    line.setAttribute('x2', String(ev.left - 3));
    line.setAttribute('y1', String(ev.top));
    line.setAttribute('y2', String(ev.top + ev.height));
    line.style.display = '';
    // Only notes light up: a rest in another voice at the same moment (the resting hand's whole-bar rest) stays black.
    for (const group of ev.elements ?? []) for (const e of group) {
      if (e.classList.contains('abcjs-rest')) continue;
      e.classList.add(ON);
      lit.current.push(e);
    }
  }, [beat, bpm, oneLine]);

  // Lines changed since they were sung: their notes and words grey, marked again when the score is engraved again.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    for (const e of el.querySelectorAll(`.${STALE}`)) e.classList.remove(STALE);
    if (!greyRanges || greyRanges.length === 0) return;
    for (const ev of eventsInRanges(timings.current, greyRanges, bpm)) {
      for (const group of ev.elements ?? []) for (const e of group) if (!e.classList.contains('abcjs-rest')) e.classList.add(STALE);
    }
  }, [greyRanges, bpm, abc, oneLine, staffWidth, draggable]);

  // The selection: its notes and words marked, again when the score is engraved again.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    for (const e of el.querySelectorAll(`.${SELECTED}`)) e.classList.remove(SELECTED);
    if (!selRanges || selRanges.length === 0) return;
    for (const ev of eventsInRanges(timings.current, selRanges, bpm)) {
      for (const group of ev.elements ?? []) for (const e of group) if (!e.classList.contains('abcjs-rest')) e.classList.add(SELECTED);
    }
  }, [selRanges, bpm, abc, oneLine, staffWidth, draggable]);

  // The detail view's cursor: drawn again when it moves or the score is engraved again (a new line each time).
  useEffect(() => {
    const mark = editCursor.current;
    if (!mark) return;
    const at = cursorBeat === undefined ? -1 : eventAtOrBefore(timings.current, (cursorBeat * 60_000) / bpm);
    const ev = at >= 0 ? timings.current[at] : undefined;
    if (!ev || ev.left === undefined || ev.top === undefined || ev.height === undefined) {
      mark.style.display = 'none';
      return;
    }
    mark.setAttribute('x1', String(ev.left - 3));
    mark.setAttribute('x2', String(ev.left - 3));
    mark.setAttribute('y1', String(ev.top - 6));
    mark.setAttribute('y2', String(ev.top + ev.height + 6));
    mark.style.display = '';
  }, [cursorBeat, bpm, abc, oneLine, staffWidth, draggable]);

  return (
    <div className={oneLine ? 'px-4 py-2' : 'p-4'}>
      <div ref={scroller} className={oneLine ? 'overflow-x-auto rounded-[6px] bg-[#fbfbfa]' : ''}>
      <div ref={ref} className={`score-sheet select-none rounded-[6px] bg-[#fbfbfa] text-[#15161a] shadow-[0_2px_10px_rgba(0,0,0,0.4)] ${onPick ? 'cursor-text' : ''}`} aria-label="Score" />
      </div>
      {caption ? <p className="mt-2 text-[11px] text-white/45">{caption}</p> : null}
    </div>
  );
}

/** The time (ms) of the note at or before the point (x, y) in the drawing's units: on the line whose notes reach
 *  nearest to y, the last event starting at or left of x (the line's first when x is before it). */
export function eventAtPoint(
  events: readonly { milliseconds: number; line?: number | undefined; left?: number | undefined; top?: number | undefined; height?: number | undefined }[],
  x: number,
  y: number,
): number | undefined {
  const lines = new Map<number, { lo: number; hi: number; evs: { ms: number; left: number }[] }>();
  for (const e of events) {
    if (e.line === undefined || e.left === undefined || e.top === undefined || e.height === undefined) continue;
    const l = lines.get(e.line) ?? { lo: Infinity, hi: -Infinity, evs: [] };
    l.lo = Math.min(l.lo, e.top);
    l.hi = Math.max(l.hi, e.top + e.height);
    l.evs.push({ ms: e.milliseconds, left: e.left });
    lines.set(e.line, l);
  }
  let best: { d: number; evs: { ms: number; left: number }[] } | undefined;
  for (const l of lines.values()) {
    const d = Math.max(0, l.lo - y, y - l.hi);
    if (!best || d < best.d) best = { d, evs: l.evs };
  }
  if (!best) return undefined;
  const evs = [...best.evs].sort((a, b) => a.ms - b.ms);
  let at = evs[0]!;
  for (const e of evs) if (e.left <= x) at = e;
  return at.ms;
}
