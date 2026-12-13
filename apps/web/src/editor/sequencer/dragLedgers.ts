// Ledger lines for a note dragged in the score (owner 2026-12-13: "every note is shown as sitting on a line, whereas
// every other note should of course be between lines"). abcjs moves the dragged note's whole group, its own ledger
// lines with it, so the lines follow the head and it always looks on a line. While a note is dragged its own ledger
// lines are hidden and the ones its new place needs are drawn at the staff's fixed spacing.

const SVG_NS = 'http://www.w3.org/2000/svg';
const EPS = 0.5;

/**
 * The ledger lines (their y, in the staff's units: y grows downwards) a note head at `headY` needs on a staff whose top
 * and bottom lines are at `top` and `bottom` (five lines): one at every line's spacing beyond the staff up to the head,
 * so a head on a line has that line and a head in a space has the lines up to the one before it.
 */
export function ledgerYs(headY: number, top: number, bottom: number): number[] {
  const gap = (bottom - top) / 4;
  if (!(gap > 0)) throw new Error(`ledgerYs: a staff from ${top} to ${bottom} has no spacing`);
  const out: number[] = [];
  for (let y = top - gap; y >= headY - EPS; y -= gap) out.push(y);
  for (let y = bottom + gap; y <= headY + EPS; y += gap) out.push(y);
  return out;
}

/** The vertical move of abcjs's drag transform ("translate(0,12.5)"), 0 when none. */
export function dragOffset(transform: string | null): number {
  if (!transform) return 0;
  const m = /translate\(\s*[-\d.e]+\s*[, ]\s*([-\d.e]+)\s*\)/u.exec(transform);
  if (!m) throw new Error(`dragLedgers: a drag transform abcjs did not write: "${transform}"`);
  return Number(m[1]);
}

const centreY = (el: SVGGraphicsElement) => {
  const b = el.getBBox();
  return b.y + b.height / 2;
};

/** Watches `svg` (an abcjs score with dragging on) and keeps a dragged note's ledger lines right; returns the stop. */
export function watchDragLedgers(svg: SVGSVGElement, color: string): () => void {
  const layer = document.createElementNS(SVG_NS, 'g');
  layer.setAttribute('data-drag-ledgers', '');
  layer.setAttribute('pointer-events', 'none');
  svg.appendChild(layer);
  const hidden = new Set<SVGElement>();
  const clear = () => {
    layer.replaceChildren();
    for (const el of hidden) el.style.removeProperty('visibility');
    hidden.clear();
  };
  const draw = (note: SVGGraphicsElement) => {
    clear();
    const dy = dragOffset(note.getAttribute('transform'));
    if (dy === 0) return;
    const head = note.querySelector<SVGGraphicsElement>('.abcjs-notehead');
    if (!head) return; // a rest or a symbol: nothing on the staff to rule
    const own = [...note.querySelectorAll<SVGGraphicsElement>('.abcjs-ledger')];
    const headBox = head.getBBox();
    const startY = headBox.y + headBox.height / 2;
    // the staff the note is on: the one whose middle is nearest the head where it was engraved
    const staves = [...svg.querySelectorAll<SVGGElement>('.abcjs-staff')].map((g) => {
      const ys = [...g.querySelectorAll<SVGGraphicsElement>('path')].map(centreY).sort((a, b) => a - b);
      return { top: ys[0]!, bottom: ys[ys.length - 1]!, lines: ys.length, thick: g.querySelector<SVGGraphicsElement>('path')?.getBBox().height ?? 1 };
    }).filter((s) => s.lines >= 5);
    if (staves.length === 0) throw new Error('dragLedgers: the score has no five-line staff');
    const staff = staves.reduce((a, b) => (Math.abs((a.top + a.bottom) / 2 - startY) <= Math.abs((b.top + b.bottom) / 2 - startY) ? a : b));
    for (const l of own) {
      l.style.visibility = 'hidden';
      hidden.add(l);
    }
    const x0 = own.length > 0 ? Math.min(...own.map((l) => l.getBBox().x)) : headBox.x - headBox.width * 0.35;
    const x1 = own.length > 0 ? Math.max(...own.map((l) => l.getBBox().x + l.getBBox().width)) : headBox.x + headBox.width * 1.35;
    for (const y of ledgerYs(startY + dy, staff.top, staff.bottom)) {
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', String(x0));
      line.setAttribute('x2', String(x1));
      line.setAttribute('y1', String(y));
      line.setAttribute('y2', String(y));
      line.setAttribute('stroke', color);
      line.setAttribute('stroke-width', String(Math.max(1, staff.thick * 1.4)));
      layer.appendChild(line);
    }
  };
  const observer = new MutationObserver((records) => {
    for (const r of records) {
      const el = r.target as SVGGraphicsElement;
      if (r.attributeName === 'transform' && el.querySelector?.('.abcjs-notehead, .abcjs-ledger')) draw(el);
    }
  });
  observer.observe(svg, { subtree: true, attributes: true, attributeFilter: ['transform'] });
  return () => {
    observer.disconnect();
    clear();
    layer.remove();
  };
}
