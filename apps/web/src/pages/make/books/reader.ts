// A MAKE book read like a book, the same reader as casperaki code's books (firelex/casperaki64
// apps/code/src/books/reader.ts; keep the two alike): paper pages side by side (one page on a narrow screen), page
// numbers, a contents page, and pages that turn. The whole book is laid out once as one long strip of page-sized
// columns (CSS columns); each page on screen is a copy of that strip, moved to its column. A turning page is a leaf with
// a page on each side.
//
// MAKE's examples play on the page: a score (drawn by abcjs; Play redraws it in that page to light its notes as they
// sound), a drum grid (its steps light), and a before-and-after with an effect switch. The pages are copies, so their
// buttons are handled by one click handler on the book (data-play, data-effect), as code's Try it buttons are.
//
// Turning: the arrows beside the book, the arrow keys (and Page Up / Page Down), a swipe, or the contents page's
// chapters. The place is remembered per book (chapter and page within it), so it survives a new layout.

import abcjs from 'abcjs';

import { pieceNotes } from '../../../schools/piano/pieces';
import { fitWords } from './fit';
import type { Beat, Block, Book, Chapter, Effect } from './format';
import { audio, beatTimes, play, type Note, type Playing } from './sound';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

/** **bold** in a line of a chapter. */
function inline(text: string): Node[] {
  return text.split(/(\*\*[^*]+\*\*)/gu).filter(Boolean).map((part) => (part.startsWith('**') && part.endsWith('**') ? el('b', '', part.slice(2, -2)) : document.createTextNode(part)));
}

/** Quarter notes a minute: the score's "Q:1/4=96" (or "Q:96"), 100 when it gives none. */
export function abcTempo(abc: string): number {
  const m = /^Q:\s*(?:1\/4\s*=\s*)?(\d+)\s*$/mu.exec(abc);
  return m ? Number(m[1]) : 100;
}

const EFFECT_NAME: Record<Effect, string> = {
  reverb: 'Reverb', echo: 'Echo', 'bass-cut': 'Bass cut', 'treble-cut': 'Treble cut', pan: 'Panning', louder: 'Louder', compress: 'Compressor', distort: 'Distortion',
};
/** A score drawn large enough for a child to read, across its box (`width`: the box's inner width). */
const SCALE = 1.3;
/** A score on one line, as written: one longer than the page scrolls sideways in its box. (abcjs's own line wrapping
 *  made scores many lines tall, taller than the room left on a page, so they were cut off.) */
const abcOptions = (width: number) => ({ add_classes: true, staffwidth: Math.max(160, (width - 8) / SCALE), scale: SCALE, paddingtop: 4, paddingbottom: 4, paddingleft: 0, paddingright: 0 });
/** The score with its last line stretched across the staff too (abcjs stretches only lines that wrap). */
const stretched = (abc: string) => abc.replace(/^(X:.*)$/mu, '$1\n%%stretchlast true');
const LOOPS = 4;
const ON = 'mb-note-on';

/** The space between two columns of the strip (never seen: each page shows one column). */
const GAP = 120;
const TURN_MS = 700;
const placeKey = (book: Book) => `casperaki-make-book:${book.id}`;

interface Place {
  /** null: the front of the book (title and contents). */
  chapter: string | null;
  /** Pages after the chapter's first page (or the front's). */
  offset: number;
}

interface Layout {
  pageW: number;
  pageH: number;
  two: boolean;
  pages: number;
  starts: number[];
  contents: number;
  strip: HTMLElement;
  step: number;
}

export class Reader {
  readonly root = el('section', 'reader');
  private readonly stage = el('div', 'reader-stage');
  private readonly spread = el('div', 'spread');
  private readonly where = el('span', 'reader-where');
  private readonly prevBtn = el('button', 'reader-turn prev', '‹');
  private readonly nextBtn = el('button', 'reader-turn next', '›');
  private layout: Layout | null = null;
  private page = 0;
  private turning: Animation | null = null;
  private observer: ResizeObserver;
  /** The example playing now (its key "chapter:block"), and how to stop it. */
  private playing: { key: string; sound: Playing; frame: number } | null = null;
  /** Each before-and-after's switch: on unless switched off. */
  private effectOff = new Set<string>();

  constructor(
    private readonly book: Book,
    back: { label: string; go(): void },
  ) {
    this.root.style.setProperty('--board', book.cover.board);
    const bar = el('div', 'reader-bar');
    const backBtn = el('button', 'reader-back', back.label);
    backBtn.onclick = () => back.go();
    const contents = el('button', 'reader-contents', 'Contents');
    contents.onclick = () => this.turnTo(this.contentsPage());
    bar.append(backBtn, el('span', 'reader-title', `Book ${book.number} · ${book.title}`), contents, this.where);
    this.prevBtn.setAttribute('aria-label', 'Previous page');
    this.nextBtn.setAttribute('aria-label', 'Next page');
    this.prevBtn.onclick = () => this.prev();
    this.nextBtn.onclick = () => this.next();
    this.stage.append(this.prevBtn, this.spread, this.nextBtn);
    this.root.append(bar, this.stage);
    this.root.addEventListener('click', (e) => this.clicked(e));
    this.swipes();
    this.observer = new ResizeObserver(() => {
      if (!this.root.isConnected || !this.stage.clientWidth) return;
      const l = this.layout;
      const size = this.size();
      if (l && l.pageW === size.pageW && l.pageH === size.pageH && l.two === size.two) return;
      const place = l ? this.placeOf(this.page) : this.savedPlace();
      this.lay(size);
      this.showPage(this.pageOf(place));
    });
    this.observer.observe(this.stage);
    // The pages are measured with the fonts the page has; when its fonts finish loading (the pixel font of the headings
    // comes later), the text is measured again, keeping the place.
    document.fonts.addEventListener('loadingdone', this.fontsLoaded);
    void document.fonts.ready.then(this.fontsLoaded);
  }

  private readonly fontsLoaded = () => {
    if (!this.layout || !this.root.isConnected || this.turning) return;
    const place = this.placeOf(this.page);
    this.lay(this.size());
    this.showPage(this.pageOf(place));
  };

  /** Stop the sound and stop watching the size (the page is leaving). */
  close() {
    this.stopPlaying();
    this.observer.disconnect();
    document.fonts.removeEventListener('loadingdone', this.fontsLoaded);
  }

  /** Open at the start of a chapter. */
  openChapter(id: string) {
    if (!this.book.chapters.some((c) => c.id === id)) throw new Error(`the book ${this.book.title} has no chapter "${id}"`);
    const place = { chapter: id, offset: 0 };
    localStorage.setItem(placeKey(this.book), JSON.stringify(place));
    if (this.layout) this.showPage(this.pageOf(place));
  }

  /** Keys while the book is open: true when the key turned a page. */
  key(e: KeyboardEvent): boolean {
    if (e.key === 'ArrowRight' || e.key === 'PageDown') this.next();
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') this.prev();
    else if (e.key === 'Home') this.turnTo(0);
    else return false;
    return true;
  }

  // ---- layout ----------------------------------------------------------------------------------------------------

  private size() {
    const W = this.stage.clientWidth - 2 * 56;
    const H = this.stage.clientHeight - 16;
    const pageH = Math.max(420, Math.min(H, 940));
    const pageW = Math.round(Math.min(pageH * 0.72, 640));
    if (2 * pageW <= W) return { pageW, pageH, two: true };
    if (W / 2 >= 360) return { pageW: Math.floor(W / 2), pageH, two: true };
    return { pageW: Math.max(280, Math.min(pageW, W)), pageH, two: false };
  }

  private lay(size: { pageW: number; pageH: number; two: boolean }) {
    this.root.style.setProperty('--page-w', `${size.pageW}px`);
    this.root.style.setProperty('--page-h', `${size.pageH}px`);
    this.spread.classList.toggle('two', size.two);
    const probe = this.sheet(null);
    probe.classList.add('probe');
    this.spread.append(probe);
    const inner = probe.querySelector('.sheet-inner') as HTMLElement;
    const strip = this.strip();
    inner.append(strip);
    const cw = inner.clientWidth;
    strip.style.width = `${cw}px`;
    strip.style.height = `${inner.clientHeight}px`;
    strip.style.columnWidth = `${cw}px`;
    strip.style.columnGap = `${GAP}px`;
    // The title as big as fits the page, no word broken (the largest size the page's height allows, as in the CSS).
    const tp = strip.querySelector<HTMLElement>('.tp-title')!;
    fitWords(tp, Math.min(66, size.pageH * 0.075));
    // The scores, drawn at the page's width before anything is measured (their height depends on it).
    strip.querySelectorAll<HTMLElement>('[data-abc]').forEach((box) => abcjs.renderAbc(box, stretched(this.abcOf(box.dataset.abc!)), abcOptions(box.parentElement!.clientWidth)));
    const step = cw + GAP;
    const origin = strip.getBoundingClientRect().left;
    const pageAt = (e: Element) => Math.round((e.getBoundingClientRect().left - origin) / step);
    // A heading left alone at the foot of a page (what it heads went over to the next) starts the next page instead:
    // CSS's break-after: avoid is not kept in columns. One at a time, as each move shifts the pages after it.
    for (let moved = 0; moved < 200; moved++) {
      const alone = [...strip.querySelectorAll<HTMLElement>('.ch-sub, .try-head')].find((h) => {
        const next = h.nextElementSibling;
        return next !== null && pageAt(next) !== pageAt(h);
      });
      if (!alone) break;
      (alone.classList.contains('try-head') ? alone.parentElement! : alone).style.breakBefore = 'column';
    }
    const starts = [...strip.querySelectorAll('.chapter')].map(pageAt);
    const contents = pageAt(strip.querySelector('.toc')!);
    const pages = pageAt(strip.querySelector('.strip-end')!) + 1;
    strip.querySelectorAll<HTMLElement>('.toc-page').forEach((s) => (s.textContent = String(starts[Number(s.dataset.ch)])));
    probe.remove();
    this.layout = { ...size, pages, starts, contents, strip, step };
  }

  private strip(): HTMLElement {
    const b = this.book;
    const strip = el('div', 'strip');
    const endpaper = el('div', 'endpaper');
    const title = el('div', 'titlepage');
    title.append(el('p', 'tp-series', `Casperaki Make · Book ${b.number}`), el('h1', 'tp-title', b.title), el('p', 'tp-sub', b.subtitle), el('div', 'tp-rule'), el('p', 'tp-blurb', b.blurb));
    const toc = el('div', 'toc');
    toc.append(el('h2', 'toc-head', 'Contents'));
    b.chapters.forEach((c, i) => {
      const row = el('button', 'toc-row');
      row.dataset.goto = String(i);
      const text = el('span', 'toc-text');
      text.append(el('span', 'toc-title', `${i + 1}. ${c.title}`), el('span', 'toc-sum', c.summary));
      const pg = el('span', 'toc-page');
      pg.dataset.ch = String(i);
      row.append(text, el('span', 'toc-dots'), pg);
      toc.append(row);
    });
    strip.append(endpaper, title, toc);
    b.chapters.forEach((c, i) => strip.append(this.chapter(c, i)));
    const end = el('div', 'the-end');
    end.append(el('p', 'end-mark', 'The end'), el('p', 'end-note', `That was ${b.title}. Now go and make something with it.`));
    strip.append(end, el('span', 'strip-end'));
    return strip;
  }

  private chapter(c: Chapter, ci: number): HTMLElement {
    const box = el('article', 'chapter');
    box.append(el('p', 'ch-kicker', `Chapter ${ci + 1}`), el('h2', 'ch-title', c.title));
    let into: HTMLElement = box;
    c.blocks.forEach((b, bi) => {
      if (b.kind === 'h' && b.text === 'Things to try') {
        into = el('section', 'try');
        into.append(el('h3', 'try-head', b.text));
        box.append(into);
        return;
      }
      into.append(this.block(b, `${ci}:${bi}`));
    });
    return box;
  }

  private block(b: Block, key: string): HTMLElement {
    switch (b.kind) {
      case 'p':
      case 'try': {
        const p = el('p', '');
        p.append(...inline(b.text));
        return p;
      }
      case 'h':
        return el('h3', 'ch-sub', b.text);
      case 'list': {
        const ul = el('ul', 'ch-list');
        for (const t of b.items) {
          const li = el('li', '');
          li.append(...inline(t));
          ul.append(li);
        }
        return ul;
      }
      case 'tip': {
        const box = el('aside', 'ch-tip');
        for (const t of b.text) {
          const p = el('p', '');
          p.append(...inline(t));
          box.append(p);
        }
        return box;
      }
      case 'sample': {
        const box = el('figure', 'mb-sample');
        if (b.label) box.append(el('figcaption', 'mb-sample-label', b.label));
        box.append(lines(b.lines));
        return box;
      }
      case 'rewrite': {
        const box = el('figure', 'mb-rewrite');
        const before = el('div', 'mb-rewrite-part before');
        before.append(el('span', 'mb-rewrite-label', 'Before'), lines(b.before));
        const after = el('div', 'mb-rewrite-part after');
        after.append(el('span', 'mb-rewrite-label', 'After'), lines(b.after));
        box.append(before, after);
        return box;
      }
      case 'abc':
      case 'beat':
      case 'listen': {
        const box = el('div', 'ch-example mb-example');
        box.dataset.example = key;
        const beat = b.kind === 'beat' ? b.beat : b.kind === 'listen' && 'beat' in b.source ? b.source.beat : null;
        if (beat) box.append(grid(beat));
        else {
          // abcjs sets overflow: hidden on the box it draws in, so the scrolling is the box around it.
          const scroll = el('div', 'mb-scroll');
          const score = el('div', 'mb-score');
          score.dataset.abc = key;
          scroll.append(score);
          box.append(scroll);
        }
        const controls = el('div', 'mb-controls');
        const go = el('button', 'mb-play', '▶ Play');
        go.dataset.play = key;
        controls.append(go);
        if (b.kind === 'listen') {
          const sw = el('button', 'mb-switch', `${EFFECT_NAME[b.effect]}: on`);
          sw.dataset.effect = key;
          sw.setAttribute('aria-pressed', 'true');
          controls.append(sw, el('span', 'mb-quiet', 'Switch it while it plays.'));
        } else if (beat) controls.append(el('span', 'mb-quiet', `${beat.tempo} beats a minute`));
        box.append(controls);
        return box;
      }
    }
  }

  private blockOf(key: string): Block {
    const [ci, bi] = key.split(':').map(Number) as [number, number];
    const b = this.book.chapters[ci]?.blocks[bi];
    if (!b) throw new Error(`${this.book.title}: no block ${key}`);
    return b;
  }

  private abcOf(key: string): string {
    const b = this.blockOf(key);
    if (b.kind === 'abc') return b.abc;
    if (b.kind === 'listen' && 'abc' in b.source) return b.source.abc;
    throw new Error(`${this.book.title}: block ${key} has no score`);
  }

  // ---- pages -----------------------------------------------------------------------------------------------------

  private sheet(n: number | null): HTMLElement {
    const s = el('div', 'sheet');
    const inner = el('div', 'sheet-inner');
    s.append(inner);
    const l = this.layout;
    if (n === null || !l || n < 0 || n >= l.pages) return s;
    s.classList.add(n % 2 ? 'recto' : 'verso');
    if (n === 0) s.classList.add('endsheet');
    const strip = l.strip.cloneNode(true) as HTMLElement;
    strip.style.transform = `translateX(${-n * l.step}px)`;
    inner.append(strip);
    const ci = this.chapterAt(n);
    if (n >= 2 && ci !== null) s.append(el('div', 'running-head', n % 2 ? this.book.chapters[ci]!.title : this.book.title), el('div', 'folio', String(n)));
    return s;
  }

  private chapterAt(n: number): number | null {
    let ci: number | null = null;
    this.layout!.starts.forEach((s, i) => {
      if (s <= n) ci = i;
    });
    return ci;
  }

  private per() {
    return this.layout!.two ? 2 : 1;
  }
  private spreadStart(n: number) {
    return this.layout!.two ? n - (n % 2) : n;
  }

  private showPage(n: number) {
    const l = this.layout!;
    this.stopPlaying();
    this.page = Math.max(0, Math.min(this.spreadStart(n), this.spreadStart(l.pages - 1)));
    this.spread.replaceChildren(...(l.two ? [this.sheet(this.page), this.sheet(this.page + 1)] : [this.sheet(this.page)]));
    this.showSwitches();
    this.after();
  }

  private after() {
    const l = this.layout!;
    const last = l.two && this.page + 1 < l.pages ? this.page + 1 : this.page;
    this.where.textContent = `page ${this.page === last ? this.page : `${this.page}–${last}`} of ${l.pages - 1}`;
    this.prevBtn.disabled = this.page === 0;
    this.nextBtn.disabled = this.page + this.per() >= l.pages;
    localStorage.setItem(placeKey(this.book), JSON.stringify(this.placeOf(this.page)));
  }

  private next() {
    if (!this.layout || this.page + this.per() >= this.layout.pages) return;
    this.turnTo(this.page + this.per());
  }
  private prev() {
    if (!this.layout || this.page === 0) return;
    this.turnTo(this.page - this.per());
  }

  private turnTo(n: number) {
    const l = this.layout;
    if (!l) return;
    const to = Math.max(0, Math.min(this.spreadStart(n), this.spreadStart(l.pages - 1)));
    if (this.turning) {
      const t = this.turning;
      this.turning = null;
      t.onfinish = null;
      t.cancel();
      this.showPage(this.page);
    }
    if (to === this.page) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return this.showPage(to);
    this.stopPlaying();
    const forward = to > this.page;
    const from = this.page;
    const leaf = el('div', `leaf ${forward ? 'fwd' : 'back'}`);
    const front = el('div', 'face front');
    const back = el('div', 'face back');
    const shade = el('div', 'leaf-shade');
    if (l.two) {
      front.append(this.sheet(forward ? from + 1 : from));
      back.append(this.sheet(forward ? to : to + 1));
      const [left, right] = [this.spread.children[0]!, this.spread.children[1]!];
      if (forward) right.replaceWith(this.sheet(to + 1));
      else left.replaceWith(this.sheet(to));
    } else {
      front.append(this.sheet(forward ? from : to));
      back.append(this.sheet(null));
      if (forward) this.spread.children[0]!.replaceWith(this.sheet(to));
    }
    leaf.append(front, back, shade);
    this.spread.append(leaf);
    const flat = 'rotateY(0deg)';
    const over = forward ? 'rotateY(-180deg)' : 'rotateY(180deg)';
    const frames = !l.two && !forward ? [{ transform: 'rotateY(-180deg)' }, { transform: flat }] : [{ transform: flat }, { transform: over }];
    this.turning = leaf.animate(frames, { duration: TURN_MS, easing: 'cubic-bezier(.45,.05,.25,1)' });
    shade.animate([{ opacity: 0 }, { opacity: 0.55, offset: 0.5 }, { opacity: 0 }], { duration: TURN_MS });
    this.page = to;
    this.after();
    this.turning.onfinish = () => {
      this.turning = null;
      this.showPage(to);
    };
  }

  // ---- places ----------------------------------------------------------------------------------------------------

  private contentsPage() {
    if (!this.layout) throw new Error('reader: the contents page is asked for before the book is laid out');
    return this.layout.contents;
  }

  private placeOf(n: number): Place {
    const ci = this.chapterAt(n);
    if (ci === null) return { chapter: null, offset: n };
    return { chapter: this.book.chapters[ci]!.id, offset: n - this.layout!.starts[ci]! };
  }

  private pageOf(p: Place): number {
    if (p.chapter === null) return p.offset;
    const ci = this.book.chapters.findIndex((c) => c.id === p.chapter);
    if (ci < 0) return 0;
    const l = this.layout!;
    const end = ci + 1 < l.starts.length ? l.starts[ci + 1]! - 1 : l.pages - 1;
    return Math.min(l.starts[ci]! + p.offset, end);
  }

  private savedPlace(): Place {
    const raw = localStorage.getItem(placeKey(this.book));
    if (raw === null) return { chapter: null, offset: 0 };
    const p = JSON.parse(raw) as Place;
    if (typeof p.offset !== 'number' || !(p.chapter === null || typeof p.chapter === 'string')) throw new Error(`the saved place in ${this.book.title} is damaged: ${raw}`);
    return p;
  }

  // ---- the examples ------------------------------------------------------------------------------------------------

  private clicked(e: MouseEvent) {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-goto], [data-play], [data-effect]');
    if (!t) return;
    if (t.dataset.goto !== undefined) return this.turnTo(this.layout!.starts[Number(t.dataset.goto)]!);
    if (t.dataset.effect !== undefined) return this.toggleEffect(t.dataset.effect);
    const key = t.dataset.play!;
    if (this.playing?.key === key) return this.stopPlaying();
    this.startPlaying(key, t.closest<HTMLElement>('.mb-example')!);
  }

  private startPlaying(key: string, box: HTMLElement) {
    this.stopPlaying();
    const b = this.blockOf(key);
    const effect = b.kind === 'listen' ? b.effect : undefined;
    const effectOn = !this.effectOff.has(key);
    const beat = b.kind === 'beat' ? b.beat : b.kind === 'listen' && 'beat' in b.source ? b.source.beat : null;
    let sound: Playing;
    let length: number;
    let light: (t: number | null) => void;
    if (beat) {
      const { step, length: once } = beatTimes(beat);
      sound = play({ beat, loops: LOOPS, effect, effectOn });
      length = once * LOOPS;
      const steps = beat.rows[0]!.steps.length;
      light = (t) => box.querySelectorAll<HTMLElement>('.mb-cell').forEach((c) => c.classList.toggle('mb-cell-now', t !== null && Number(c.dataset.step) === Math.floor(t / step) % steps));
    } else {
      // Drawn again in this page, so the notes to light are this page's.
      const scoreBox = box.querySelector<HTMLElement>('.mb-score')!;
      const abc = this.abcOf(key);
      const [tune] = abcjs.renderAbc(scoreBox, stretched(abc), abcOptions(scoreBox.parentElement!.clientWidth));
      if (!tune) throw new Error(`${this.book.title}: abcjs drew no tune for ${key}`);
      const perQuarter = 60 / abcTempo(abc);
      const notes = pieceNotes(tune.setUpAudio({}).tracks).map((n) => {
        const item = n.startChar === undefined ? null : (tune.getElementFromChar(n.startChar) as { abselem?: { elemset: SVGElement[] } } | null);
        const note: Note = { pitch: n.pitch, at: n.start * perQuarter, length: n.length * perQuarter * 0.95, loudness: Math.min(1, n.velocity / 100) };
        return { note, els: item?.abselem?.elemset ?? [] };
      });
      sound = play({ notes: notes.map((n) => n.note), effect, effectOn });
      length = Math.max(...notes.map((n) => n.note.at + n.note.length)) + (effect === 'reverb' || effect === 'echo' ? 2 : 0);
      let lit: SVGElement[] = [];
      light = (t) => {
        const next = t === null ? [] : notes.filter(({ note }) => note.at <= t && t < note.at + note.length).flatMap((n) => n.els);
        for (const x of lit) x.classList.remove(ON);
        for (const x of next) x.classList.add(ON);
        lit = next;
      };
    }
    const btn = box.querySelector<HTMLElement>('.mb-play')!;
    btn.textContent = '■ Stop';
    const tick = () => {
      const t = audio().currentTime - sound.t0;
      if (t > length + 0.4) return this.stopPlaying();
      light(t);
      this.playing!.frame = requestAnimationFrame(tick);
    };
    this.playing = { key, sound, frame: requestAnimationFrame(tick) };
    this.stopLight = () => {
      light(null);
      btn.textContent = '▶ Play';
    };
  }

  private stopLight: (() => void) | null = null;

  private stopPlaying() {
    if (!this.playing) return;
    cancelAnimationFrame(this.playing.frame);
    this.playing.sound.stop();
    this.playing = null;
    this.stopLight?.();
    this.stopLight = null;
  }

  private toggleEffect(key: string) {
    const b = this.blockOf(key);
    if (b.kind !== 'listen') throw new Error(`${this.book.title}: block ${key} has no effect to switch`);
    const on = this.effectOff.has(key);
    if (on) this.effectOff.delete(key);
    else this.effectOff.add(key);
    if (this.playing?.key === key) this.playing.sound.setEffect(on);
    this.showSwitches();
  }

  /** The effect switches on the pages show their example's state. */
  private showSwitches() {
    this.spread.querySelectorAll<HTMLElement>('[data-effect]').forEach((sw) => {
      const b = this.blockOf(sw.dataset.effect!);
      if (b.kind !== 'listen') return;
      const on = !this.effectOff.has(sw.dataset.effect!);
      sw.textContent = `${EFFECT_NAME[b.effect]}: ${on ? 'on' : 'off'}`;
      sw.setAttribute('aria-pressed', String(on));
    });
  }

  private swipes() {
    let start: { x: number; y: number } | null = null;
    this.spread.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') start = { x: e.clientX, y: e.clientY };
    });
    this.spread.addEventListener('pointerup', (e) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      start = null;
      if (Math.abs(dx) < 50 || Math.abs(dy) > Math.abs(dx)) return;
      if (dx < 0) this.next();
      else this.prev();
    });
  }
}

/** A passage's lines as written (a blank line: a gap), **bold** kept. */
function lines(text: string[]): HTMLElement {
  const box = el('div', 'mb-lines');
  for (const t of text) {
    const line = el('p', t.trim() ? 'mb-line' : 'mb-line mb-gap');
    line.append(...inline(t));
    box.append(line);
  }
  return box;
}

/** A drum grid: a row of steps per drum, the steps that play filled. */
function grid(beat: Beat): HTMLElement {
  const g = el('div', 'mb-grid');
  g.style.setProperty('--steps', String(beat.rows[0]!.steps.length));
  for (const r of beat.rows) {
    const row = el('div', 'mb-grid-row');
    row.append(el('span', 'mb-grid-name', r.drum));
    r.steps.forEach((on, i) => {
      const c = el('span', `mb-cell${on ? ' mb-cell-on' : ''}${i % beat.stepsPerBeat === 0 ? ' mb-cell-beat' : ''}`);
      c.dataset.step = String(i);
      row.append(c);
    });
    g.append(row);
  }
  return g;
}
