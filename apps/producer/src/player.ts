// The player: performs a click path's steps (apps/web/src/producer/clickPaths.ts) on the real Studio with real mouse
// and keyboard events. For each step it waits for the labelled control, moves the drawn cursor to it along a curved
// path, then clicks, right-clicks, hovers, types, picks from a list box or presses keys as a person would.

import type { Page } from 'puppeteer-core';

import type { RollPoint } from '../../web/src/producer/bridge';
import { sliderPresses, type Step, type Target } from '../../web/src/producer/clickPaths';
import { cursorPath, straightPath, submenuPath, type Point } from './cursor.js';
import type { Studio } from './studio.js';

export interface StepEvent {
  /** Epoch milliseconds. */
  readonly atMs: number;
  readonly kind: 'move' | 'click' | 'type' | 'key';
  readonly label: string;
}

export class PlayerError extends Error {
  constructor(
    readonly tool: string,
    readonly stepIndex: number,
    readonly step: Step,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(`${tool}, step ${stepIndex + 1} (${step.do} ${describeTarget(step.target)}): ${message}`, options);
    this.name = 'PlayerError';
  }
}

export const TARGET_TIMEOUT_MS = 10_000;
const POLL_MS = 100;
/** The shortest drag the player makes in the piano roll (pixels): the roll takes a drag under 4 px as a click
 *  (ClipDetail DRAG_THRESHOLD), and the cursor's path is not exact to a pixel. */
const MIN_DRAG_PX = 10;
/** A note dragged sideways: one grid step at least this wide on screen (ClipDetail rounds the drag to whole steps). */
const MIN_STEP_PX = 4;
/** How many times Zoom + may be pressed for one drag. */
const MAX_ZOOMS = 12;
/** Each point of the cursor's path takes this long (a 20 to 45 point path: about 0.5 to 1.1 s). */
const MOVE_POINT_MS = 24;
const KEY_MIN_MS = 90;
const KEY_MAX_MS = 160;
/** A short rest after each click, as a person's hand has before the next move. */
const AFTER_CLICK_MS = 600;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function describeTarget(target: Target): string {
  return target.key === undefined ? `"${target.label}"` : `"${target.label}" [${target.key}]`;
}

function selectorOf(target: Target): string {
  const esc = (s: string) => s.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"');
  return `[data-producer="${esc(target.label)}"]${target.key === undefined ? '' : `[data-producer-key="${esc(target.key)}"]`}`;
}

type Probe =
  | { readonly state: 'missing' }
  | { readonly state: 'hidden'; readonly count: number }
  | { readonly state: 'many'; readonly count: number }
  | { readonly state: 'disabled' }
  | { readonly state: 'scrolled' }
  | { readonly state: 'covered'; readonly by: string }
  | { readonly state: 'ready'; readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/** Runs in the page: where the one visible, enabled element matching the selector is (scrolled into view if needed).
 *  `whole`: an area aimed into at a place of its own (the piano roll; the bridge scrolls the place into view), so its
 *  middle need not show: a zoomed-in roll is wider than the window. */
function probeTarget(selector: string, scrollIfCovered: boolean, whole: boolean): Probe {
  const all = [...document.querySelectorAll<HTMLElement>(selector)];
  if (all.length === 0) return { state: 'missing' };
  const visible = all.filter((el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
  });
  if (visible.length === 0) return { state: 'hidden', count: all.length };
  if (visible.length > 1) return { state: 'many', count: visible.length };
  const el = visible[0]!;
  if ((el as HTMLButtonElement).disabled === true || el.hasAttribute('data-disabled') || el.getAttribute('aria-disabled') === 'true') return { state: 'disabled' };
  const r = el.getBoundingClientRect();
  if (whole) return { state: 'ready', x: r.left, y: r.top, w: r.width, h: r.height };
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  // Off the screen, or cut off by a scrolled box it sits in: scrolled to (as a person would scroll to it).
  let clipped = cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight;
  for (let a = el.parentElement; a && !clipped; a = a.parentElement) {
    const o = getComputedStyle(a);
    if (o.overflowX === 'visible' && o.overflowY === 'visible') continue;
    const ar = a.getBoundingClientRect();
    clipped = cx < ar.left || cx > ar.right || cy < ar.top || cy > ar.bottom;
  }
  if (clipped) {
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    return { state: 'scrolled' };
  }
  // Something on top of it (a dialog, a menu): a click would land there instead.
  const top = document.elementFromPoint(cx, cy);
  if (!top || !(top === el || el.contains(top))) {
    // Under a bar that floats over the scrolled box it sits in (the transport over the tracks): scrolled once.
    if (scrollIfCovered) {
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      return { state: 'scrolled' };
    }
    const what = top ? `${top.tagName.toLowerCase()}${top.id ? `#${top.id}` : ''}${top.getAttribute('role') ? `[role=${top.getAttribute('role')}]` : ''} "${(top.textContent ?? '').trim().slice(0, 40)}"` : 'nothing';
    return { state: 'covered', by: what };
  }
  return { state: 'ready', x: r.left, y: r.top, w: r.width, h: r.height };
}

/** Waits until the target shows (one, visible, enabled) and has stopped moving (menus and dialogs animate in). Returns
 *  its centre, or the last state seen when `withinMs` ran out. */
async function waitForTarget(page: Page, target: Target, withinMs: number, whole = false): Promise<{ at: Point } | { last: Probe }> {
  const selector = selectorOf(target);
  const deadline = Date.now() + withinMs;
  let previous: Probe | undefined;
  let scrolledForCover = false;
  for (;;) {
    const probe = await page.evaluate(probeTarget, selector, !scrolledForCover, whole);
    if (probe.state === 'scrolled') scrolledForCover = true;
    if (probe.state === 'ready' && previous?.state === 'ready' && probe.x === previous.x && probe.y === previous.y && probe.w === previous.w && probe.h === previous.h) {
      return { at: { x: probe.x + probe.w / 2, y: probe.y + probe.h / 2 } };
    }
    previous = probe;
    if (Date.now() > deadline) return { last: probe };
    await sleep(POLL_MS);
  }
}

function lastSeen(p: Probe): string {
  switch (p.state) {
    case 'missing':
      return 'no element has this label';
    case 'hidden':
      return `${p.count} element(s) have this label but none is visible`;
    case 'many':
      return `${p.count} visible elements have this label (it must name one control)`;
    case 'disabled':
      return 'the control is disabled';
    case 'scrolled':
      return 'the control was still being scrolled into view';
    case 'covered':
      return `the control is covered by ${p.by}`;
    case 'ready':
      return 'the control was still moving';
  }
}

/** Runs in the page: sets the one visible list box (`<select>`) matching the selector to `value` and fires its input
 *  and change events, as choosing the option does. Says what is wrong instead when it is not a list box or the value
 *  is not one of its options. */
function selectInPage(selector: string, value: string): { readonly ok: true } | { readonly problem: string } {
  const el = [...document.querySelectorAll<HTMLElement>(selector)].find((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
  if (!el) return { problem: 'no visible element has this label' };
  if (el.tagName !== 'SELECT') return { problem: `the control is a ${el.tagName.toLowerCase()}, not a list box` };
  const select = el as HTMLSelectElement;
  const options = [...select.options].map((o) => o.value);
  if (!options.includes(value)) return { problem: `"${value}" is not one of its options: ${options.join(', ')}` };
  select.value = value;
  select.dispatchEvent(new Event('input', { bubbles: true }));
  select.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true };
}

/** Runs in the page: focuses the one visible slider (`<input type="range">`) matching the selector and reads it (the
 *  browser keeps its value on a step), or says what is wrong. */
function sliderInPage(selector: string): { readonly value: number; readonly step: number; readonly min: number; readonly max: number } | { readonly problem: string } {
  const el = [...document.querySelectorAll<HTMLElement>(selector)].find((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
  if (!el) return { problem: 'no visible element has this label' };
  const input = el as HTMLInputElement;
  if (el.tagName !== 'INPUT' || input.type !== 'range') return { problem: 'the control is not a slider' };
  const [value, step, min, max] = [input.value, input.step, input.min, input.max].map(Number) as [number, number, number, number];
  if (![value, step, min, max].every(Number.isFinite) || !(step > 0)) return { problem: `the slider has no numeric value, step, min and max (${input.value}, ${input.step}, ${input.min}, ${input.max})` };
  input.focus();
  if (document.activeElement !== input) return { problem: 'the slider could not take the keyboard focus' };
  return { value, step, min, max };
}

/** Runs in the page: focuses the one visible element matching the selector; whether it has the focus now. */
function focusInPage(selector: string): boolean {
  const el = [...document.querySelectorAll<HTMLElement>(selector)].find((e) => {
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
  if (!el) return false;
  el.focus();
  return document.activeElement === el;
}

/** Runs in the page: where places of the open piano roll are (viewport pixels), the roll scrolled so they show (the
 *  Studio's producer bridge, bridge.ts pianoRollPoints; it throws when no roll is open or a place is not on it). */
function rollPointsInPage(places: readonly RollPoint[]): { x: number; y: number }[] {
  const bridge = window.__casperakiProducer;
  if (!bridge) throw new Error('the Studio has no producer bridge (window.__casperakiProducer)');
  return bridge.pianoRollPoints(places);
}

/** Runs in the page: the middle of the note drawn at a point of the piano roll, or null when no note is drawn there. A
 *  short note is drawn wider than its length (ClipDetail: a few pixels at least), and a press near a drawn note's edge
 *  takes its length, so a click that selects it goes to the middle of what is drawn, as a hand does. */
function noteMiddleAt(x: number, y: number): { x: number; y: number } | null {
  const note = document.elementFromPoint(x, y)?.closest('[data-note]');
  if (!note) return null;
  const b = note.getBoundingClientRect();
  return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 };
}

/** Runs in the page: whether a point is on the piano roll's note area (not under the key labels or a menu). */
function onRollAt(x: number, y: number): boolean {
  return document.elementFromPoint(x, y)?.closest('[data-producer="piano-roll"]') != null;
}

/** Where each page's mouse is (the cursor starts in the middle of the screen). */
const mouseAt = new WeakMap<Page, Point>();

/** Moves the mouse to `to`: along a curve, or (`intoSubmenu`, from a submenu trigger just hovered) along the trigger's
 *  row and then straight to the item (submenuPath), so the submenu stays open. */
async function moveTo(page: Page, to: Point, label: string, log: (e: StepEvent) => void, intoSubmenu = false): Promise<void> {
  const viewport = page.viewport();
  if (!viewport) throw new Error('The Studio page has no viewport');
  const from = mouseAt.get(page) ?? { x: viewport.width / 2, y: viewport.height / 2 };
  log({ atMs: Date.now(), kind: 'move', label });
  for (const p of (intoSubmenu ? submenuPath(from, to) : cursorPath(from, to, Math.random)).slice(1)) {
    await page.mouse.move(p.x, p.y);
    await sleep(MOVE_POINT_MS);
  }
  mouseAt.set(page, to);
}

/** Puts the mouse where it was last: the drawn cursor shows there on a page that has just loaded. */
async function showMouse(page: Page): Promise<void> {
  const at = mouseAt.get(page);
  if (at) await page.mouse.move(at.x, at.y);
}

/** Performs a click path's steps for `tool`. A control that does not show within 10 s throws a PlayerError naming the
 *  tool, the step and the label. */
export async function perform(studio: Studio, steps: readonly Step[], log: (event: StepEvent) => void, tool: string): Promise<void> {
  const page = studio.page;
  await showMouse(page);
  for (const [i, step] of steps.entries()) {
    const label = step.target.label;
    // A hover opens a submenu (clickPaths.ts): the next control is in it.
    const intoSubmenu = steps[i - 1]?.do === 'hover';
    const within = step.do === 'clickIfShown' ? step.withinMs : step.do === 'waitFor' ? (step.withinMs ?? TARGET_TIMEOUT_MS) : TARGET_TIMEOUT_MS;
    let found: Awaited<ReturnType<typeof waitForTarget>>;
    try {
      found = await waitForTarget(page, step.target, within, step.do === 'dragInRoll' || step.do === 'clickInRoll');
    } catch (err) {
      throw new PlayerError(tool, i, step, `reading the page failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
    if ('last' in found) {
      // The question this step answers was not asked: the path goes on (clickPaths.ts clickIfShown).
      if (step.do === 'clickIfShown' && (found.last.state === 'missing' || found.last.state === 'hidden')) continue;
      throw new PlayerError(tool, i, step, `not ready after ${within} ms: ${lastSeen(found.last)}`);
    }
    if (step.do === 'waitFor') continue;
    if (step.do === 'dragInRoll' || step.do === 'clickInRoll') {
      // Aimed at a beat and a note of the open piano roll, not at the roll's middle.
      let points: { x: number; y: number }[];
      try {
        points = await page.evaluate(rollPointsInPage, step.do === 'dragInRoll' ? [step.from, step.to] : [step.at]);
      } catch (err) {
        throw new PlayerError(tool, i, step, `the piano roll cannot show the place: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
      }
      const takesNote = step.do === 'dragInRoll' && step.takesNote === true;
      if (step.do === 'dragInRoll') {
        // A drag shorter than the roll's drag threshold is a click (it draws nothing): the roll is zoomed in first
        // (Zoom +), as a hand does with a note too small to draw. A note dragged up or down (no way sideways) is not:
        // it moves a row at a time, however wide the roll is.
        // A note dragged sideways moves by whole grid steps, rounded from the pixels: a step narrower than MIN_STEP_PX on
        // screen could land a step off, so the roll is zoomed in until a step is that wide.
        const sideways = takesNote && step.from.beat !== step.to.beat;
        if (sideways && !(step.gridBeats !== undefined && step.gridBeats > 0)) throw new PlayerError(tool, i, step, 'a drag that moves a note in time needs the grid step (gridBeats)');
        const stepPx = () => (Math.abs(points[1]!.x - points[0]!.x) / Math.abs(step.to.beat - step.from.beat)) * step.gridBeats!;
        const tooShort = () =>
          (Math.abs(points[1]!.x - points[0]!.x) < MIN_DRAG_PX && !(takesNote && step.from.beat === step.to.beat)) || (sideways && stepPx() < MIN_STEP_PX);
        for (let zooms = 0; tooShort(); zooms++) {
          if (zooms === MAX_ZOOMS) throw new PlayerError(tool, i, step, `the drag is ${Math.abs(points[1]!.x - points[0]!.x).toFixed(1)} px long after ${MAX_ZOOMS} presses of Zoom +: too short to draw`);
          await perform(studio, [{ do: 'click', target: { label: 'roll-zoom-in' } }], log, tool);
          try {
            points = await page.evaluate(rollPointsInPage, [step.from, step.to]);
          } catch (err) {
            throw new PlayerError(tool, i, step, `the piano roll cannot show the place after Zoom +: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
          }
        }
      }
      let [first, second] = points as [Point, Point | undefined];
      if (step.do === 'clickInRoll' || takesNote) {
        // A note just drawn shows once its edit is in: waited for, as a hand waits to see it.
        const at = step.do === 'clickInRoll' ? step.at : step.from;
        const deadline = Date.now() + TARGET_TIMEOUT_MS;
        let middle = await page.evaluate(noteMiddleAt, first.x, first.y);
        while (middle === null) {
          if (Date.now() > deadline) {
            const where = `beat ${at.beat}, note ${at.midi}`;
            if (await page.evaluate(onRollAt, first.x, first.y)) throw new PlayerError(tool, i, step, `no note is drawn at ${where} of the piano roll after ${TARGET_TIMEOUT_MS} ms`);
            const view = page.viewport();
            if (!view) throw new Error('The Studio page has no viewport');
            const outOfView = first.x < 0 || first.y < 0 || first.x >= view.width || first.y >= view.height;
            throw new PlayerError(tool, i, step, outOfView ? `the place ${where} is out of view (at ${Math.round(first.x)}, ${Math.round(first.y)}): the roll did not scroll to it` : `the place ${where} is not on the piano roll's notes: something covers it there`);
          }
          await sleep(POLL_MS);
          try {
            [first, second] = (await page.evaluate(rollPointsInPage, step.do === 'clickInRoll' ? [step.at] : [step.from, step.to])) as [Point, Point | undefined];
          } catch (err) {
            throw new PlayerError(tool, i, step, `the piano roll cannot show the place: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
          }
          middle = await page.evaluate(noteMiddleAt, first.x, first.y);
        }
        // a note is taken by the middle of what is drawn (its edges take its length), and let go as far from there as
        // the places are apart
        if (second !== undefined) second = { x: second.x + middle.x - first.x, y: second.y + middle.y - first.y };
        first = middle;
      } else if (!(await page.evaluate(onRollAt, first.x, first.y))) {
        throw new PlayerError(tool, i, step, `the place where the drag starts (beat ${step.from.beat}, note ${step.from.midi}) is not on the piano roll's notes: something covers it there`);
      } else if ((await page.evaluate(noteMiddleAt, first.x, first.y)) !== null) {
        throw new PlayerError(tool, i, step, `a note is drawn where the drag starts (beat ${step.from.beat}, note ${step.from.midi}): the press would take that note instead of drawing one`);
      }
      await moveTo(page, first, label, log);
      log({ atMs: Date.now(), kind: 'click', label });
      if (step.do === 'clickInRoll') {
        await page.mouse.click(first.x, first.y);
      } else {
        if (second === undefined) throw new PlayerError(tool, i, step, 'the producer bridge gave one place for a drag');
        // Pressed, drawn along to the end with the button held, let go there.
        await page.mouse.down();
        for (const p of (takesNote ? straightPath(first, second) : cursorPath(first, second, Math.random)).slice(1)) {
          await page.mouse.move(p.x, p.y);
          await sleep(MOVE_POINT_MS);
        }
        await page.mouse.up();
        mouseAt.set(page, second);
      }
      await sleep(AFTER_CLICK_MS);
      continue;
    }
    await moveTo(page, found.at, label, log, intoSubmenu);
    switch (step.do) {
      case 'click':
      case 'clickIfShown':
        log({ atMs: Date.now(), kind: 'click', label });
        await page.mouse.click(found.at.x, found.at.y);
        await sleep(AFTER_CLICK_MS);
        break;
      case 'rightClick':
        log({ atMs: Date.now(), kind: 'click', label });
        await page.mouse.click(found.at.x, found.at.y, { button: 'right' });
        await sleep(AFTER_CLICK_MS);
        break;
      case 'hover':
        await sleep(step.ms);
        break;
      case 'select': {
        // The cursor is on the list box; the option is picked without opening its list (a native list does not show
        // in a headless browser's picture).
        log({ atMs: Date.now(), kind: 'click', label });
        const done = await page.evaluate(selectInPage, selectorOf(step.target), step.value);
        if ('problem' in done) throw new PlayerError(tool, i, step, done.problem);
        await sleep(AFTER_CLICK_MS);
        break;
      }
      case 'slideTo': {
        const at = await page.evaluate(sliderInPage, selectorOf(step.target));
        if ('problem' in at) throw new PlayerError(tool, i, step, at.problem);
        if (step.value < at.min || step.value > at.max) throw new PlayerError(tool, i, step, `the slider goes from ${at.min} to ${at.max}, so it cannot be set to ${step.value}`);
        // Counted from where the slider stands now.
        const moves = sliderPresses(at.value, step.value, at.step);
        log({ atMs: Date.now(), kind: 'key', label });
        for (let n = 0; n < Math.abs(moves); n++) {
          await page.keyboard.press(moves > 0 ? 'ArrowRight' : 'ArrowLeft');
          await sleep(KEY_MIN_MS + Math.random() * (KEY_MAX_MS - KEY_MIN_MS));
        }
        const now = await page.evaluate(sliderInPage, selectorOf(step.target));
        if ('problem' in now) throw new PlayerError(tool, i, step, now.problem);
        if (Math.abs(now.value - step.value) > at.step / 2 + 1e-9) throw new PlayerError(tool, i, step, `the slider stands at ${now.value}, not ${step.value} (after ${Math.abs(moves)} presses ${moves > 0 ? 'right' : 'left'} from ${at.value})`);
        await sleep(AFTER_CLICK_MS);
        break;
      }
      case 'press': {
        // Focused, not clicked: a click on a slider would move it to where the mouse is.
        if (!(await page.evaluate(focusInPage, selectorOf(step.target)))) throw new PlayerError(tool, i, step, 'the control could not take the keyboard focus');
        const times = step.times ?? 1;
        if (!Number.isInteger(times) || times < 1) throw new PlayerError(tool, i, step, `times must be a whole number from 1, not ${times}`);
        log({ atMs: Date.now(), kind: 'key', label });
        for (let n = 0; n < times; n++) {
          await page.keyboard.press(step.key as Parameters<Page['keyboard']['press']>[0]);
          await sleep(KEY_MIN_MS + Math.random() * (KEY_MAX_MS - KEY_MIN_MS));
        }
        await sleep(AFTER_CLICK_MS);
        break;
      }
      case 'type': {
        await page.mouse.click(found.at.x, found.at.y);
        // What the field holds is replaced: select it all, then type over it.
        await page.keyboard.down('Control');
        await page.keyboard.press('KeyA');
        await page.keyboard.up('Control');
        log({ atMs: Date.now(), kind: 'type', label });
        for (const ch of step.text) {
          await page.keyboard.type(ch);
          await sleep(KEY_MIN_MS + Math.random() * (KEY_MAX_MS - KEY_MIN_MS));
        }
        await sleep(AFTER_CLICK_MS);
        break;
      }
    }
  }
}
