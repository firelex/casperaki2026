// The player: performs a click path's steps (apps/web/src/producer/clickPaths.ts) on the real Studio with real mouse
// and keyboard events. For each step it waits for the labelled control, moves the drawn cursor to it along a curved
// path, then clicks, right-clicks, hovers, types, picks from a list box or presses keys as a person would.

import type { Page } from 'puppeteer-core';

import type { Step, Target } from '../../web/src/producer/clickPaths';
import { cursorPath, type Point } from './cursor.js';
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
/** Each point of the cursor's path takes this long (a 20 to 45 point path: about 0.3 to 0.7 s). */
const MOVE_POINT_MS = 14;
const KEY_MIN_MS = 60;
const KEY_MAX_MS = 120;
/** A short rest after each click, as a person's hand has before the next move. */
const AFTER_CLICK_MS = 250;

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

/** Runs in the page: where the one visible, enabled element matching the selector is (scrolled into view if needed). */
function probeTarget(selector: string, scrollIfCovered: boolean): Probe {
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
async function waitForTarget(page: Page, target: Target, withinMs: number): Promise<{ at: Point } | { last: Probe }> {
  const selector = selectorOf(target);
  const deadline = Date.now() + withinMs;
  let previous: Probe | undefined;
  let scrolledForCover = false;
  for (;;) {
    const probe = await page.evaluate(probeTarget, selector, !scrolledForCover);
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

/** Where each page's mouse is (the cursor starts in the middle of the screen). */
const mouseAt = new WeakMap<Page, Point>();

async function moveTo(page: Page, to: Point, label: string, log: (e: StepEvent) => void): Promise<void> {
  const viewport = page.viewport();
  if (!viewport) throw new Error('The Studio page has no viewport');
  const from = mouseAt.get(page) ?? { x: viewport.width / 2, y: viewport.height / 2 };
  log({ atMs: Date.now(), kind: 'move', label });
  for (const p of cursorPath(from, to, Math.random).slice(1)) {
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
    const within = step.do === 'clickIfShown' ? step.withinMs : TARGET_TIMEOUT_MS;
    let found: Awaited<ReturnType<typeof waitForTarget>>;
    try {
      found = await waitForTarget(page, step.target, within);
    } catch (err) {
      throw new PlayerError(tool, i, step, `reading the page failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
    if ('last' in found) {
      // The question this step answers was not asked: the path goes on (clickPaths.ts clickIfShown).
      if (step.do === 'clickIfShown' && (found.last.state === 'missing' || found.last.state === 'hidden')) continue;
      throw new PlayerError(tool, i, step, `not ready after ${within} ms: ${lastSeen(found.last)}`);
    }
    if (step.do === 'waitFor') continue;
    await moveTo(page, found.at, label, log);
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
