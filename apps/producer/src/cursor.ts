// The producer's mouse: the path it moves along to a control, and the arrow drawn on the page so the recording shows
// it (headless Chrome draws no cursor of its own).

import type { Page } from 'puppeteer-core';

export interface Point {
  readonly x: number;
  readonly y: number;
}

const MIN_POINTS = 20;
const MAX_POINTS = 45;

/**
 * A curved path from `from` to `to`: a quadratic curve through one random control point beside the straight line, of
 * 20 to 45 points, moving fast at first and slowing near the target (as a hand does). `rng` gives numbers in [0, 1).
 */
export function cursorPath(from: Point, to: Point, rng: () => number): Point[] {
  const n = MIN_POINTS + Math.min(MAX_POINTS - MIN_POINTS, Math.floor(rng() * (MAX_POINTS - MIN_POINTS + 1)));
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  // The control point: somewhere along the line, pushed to one side by 8 to 25 % of the distance.
  const along = 0.3 + 0.4 * rng();
  const side = (rng() < 0.5 ? -1 : 1) * length * (0.08 + 0.17 * rng());
  const nx = length === 0 ? 0 : -dy / length;
  const ny = length === 0 ? 0 : dx / length;
  const c = { x: from.x + dx * along + nx * side, y: from.y + dy * along + ny * side };
  const points: Point[] = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    // Ease out: each step shorter than the one before, the last ones short.
    const t = 1 - (1 - u) ** 2;
    const a = (1 - t) ** 2;
    const b = 2 * (1 - t) * t;
    const d = t ** 2;
    points.push({ x: a * from.x + b * c.x + d * to.x, y: a * from.y + b * c.y + d * to.y });
  }
  points[0] = { x: from.x, y: from.y };
  points[n - 1] = { x: to.x, y: to.y };
  return points;
}

/**
 * The path of a drag that takes a note in the piano roll: a straight line, easing out, of 20 points (`from` first). The
 * roll decides from the first few pixels whether a note moves up or down or sideways, so the drag goes straight there
 * (a curve could start out the other way).
 */
export function straightPath(from: Point, to: Point): Point[] {
  return [{ x: from.x, y: from.y }, ...easedLine(from, to, MIN_POINTS - 1)];
}

/** Points from `from` to `to` on a straight line, easing out (each step shorter), `to` last and `from` left out. */
function easedLine(from: Point, to: Point, n: number): Point[] {
  return Array.from({ length: n }, (_, i) => {
    const t = 1 - (1 - (i + 1) / n) ** 2;
    return i === n - 1 ? { x: to.x, y: to.y } : { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
  });
}

/**
 * The path from a submenu's trigger into one of its items: along the trigger's row until it is over the item's column,
 * then straight up or down to it. A menu closes an open submenu when the pointer crosses its other items, which a
 * curved path can; this one stays on the trigger until it is in the submenu.
 */
export function submenuPath(from: Point, to: Point): Point[] {
  const corner = { x: to.x, y: from.y };
  const across = Math.max(6, Math.min(24, Math.round(Math.abs(to.x - from.x) / 12)));
  const down = Math.max(4, Math.min(16, Math.round(Math.abs(to.y - from.y) / 12)));
  return [{ x: from.x, y: from.y }, ...easedLine(from, corner, across), ...(to.y === from.y ? [] : easedLine(corner, to, down))];
}

const CURSOR_ID = '__producer-cursor';

/** Runs in the page: draws a 28 px arrow that follows the mouse (pointer events pass through it). */
function drawCursor(id: string): void {
  const ensure = (): HTMLElement => {
    const existing = document.getElementById(id);
    if (existing) return existing;
    const el = document.createElement('div');
    el.id = id;
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText =
      'position:fixed;left:0;top:0;width:28px;height:28px;z-index:2147483647;pointer-events:none;transform:translate(-100px,-100px);will-change:transform;';
    el.innerHTML =
      '<svg width="28" height="28" viewBox="0 0 28 28" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M3 2 L3 23 L8.5 17.5 L12.5 26 L16 24.5 L12 16 L20 16 Z" fill="#ffffff" stroke="#000000" stroke-width="1.6" stroke-linejoin="round"/>' +
      '</svg>';
    document.documentElement.appendChild(el);
    return el;
  };
  const w = window as Window & { __producerCursorInstalled?: boolean };
  if (w.__producerCursorInstalled) return;
  w.__producerCursorInstalled = true;
  const start = () => {
    ensure();
    // Capture phase on the window: drawn wherever the page stops the event. The page may replace the document's
    // children (a new route): the arrow is put back on the next move.
    window.addEventListener(
      'mousemove',
      (e) => {
        ensure().style.transform = `translate(${e.clientX - 3}px, ${e.clientY - 2}px)`;
      },
      { capture: true, passive: true },
    );
  };
  if (document.documentElement) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
}

/** Draws the producer's cursor on the page now and on every page it loads later. */
export async function installCursor(page: Page): Promise<void> {
  await page.evaluateOnNewDocument(drawCursor, CURSOR_ID);
  await page.evaluate(drawCursor, CURSOR_ID);
}
