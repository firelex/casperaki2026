// A MAKE book read like a book: Casperaki 64's book reader (BookPages in firelex/casperaki64 packages/suite/book.js, the
// same as casperaki code's books; its look is book.css), with MAKE's chapters. Pages side by side, a contents page,
// pages that turn; the place is remembered per book.
//
// MAKE's examples play on the page: a score (drawn by abcjs; Play redraws it in that page to light its notes as they
// sound), a drum grid (its steps light), and a before-and-after with an effect switch. The pages are copies, so their
// buttons are handled by one click handler on the book (data-play, data-effect), as code's Try it buttons are.
//
// A chapter that a school practises (src/learn/links.ts) ends with a "Practise it" box: its lessons, and Make it in
// Studio where that fits. Its buttons (data-href) go to those pages inside the app, by `go`.

import abcjs from 'abcjs';

import { BookPages } from '@casperaki64/suite/book.js';

import { practiseFor, SCHOOL_NAME, STUDIO_HREF } from '../../../learn/links';
import { pieceNotes } from '../../../schools/piano/pieces';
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

export class Reader {
  private readonly pages: BookPages;
  readonly root: HTMLElement;
  /** The example playing now (its key "chapter:block"), and how to stop it. */
  private playing: { key: string; sound: Playing; frame: number } | null = null;
  /** Each before-and-after's switch: on unless switched off. */
  private effectOff = new Set<string>();

  constructor(
    private readonly book: Book,
    back: { label: string; go(): void },
    /** Goes to a page of the app (a lesson, Studio). */
    private readonly go: (href: string) => void,
  ) {
    this.pages = new BookPages(
      { id: book.id, title: book.title, subtitle: book.subtitle, blurb: book.blurb, board: book.cover.board, endNote: `That was ${book.title}. Now go and make something with it.`, chapters: book.chapters },
      {
        storageKey: `casperaki-make-book:${book.id}`,
        barTitle: `Book ${book.number} · ${book.title}`,
        series: `Casperaki Make · Book ${book.number}`,
        back,
        inline,
        chapterBody: (c, ci) => this.chapterBody(c as Chapter, ci),
        clickable: '[data-play], [data-effect], [data-href]',
        click: (t) => this.clicked(t),
        // The scores, drawn at the page's width before anything is measured (their height depends on it).
        beforeMeasure: (strip) => strip.querySelectorAll<HTMLElement>('[data-abc]').forEach((box) => abcjs.renderAbc(box, stretched(this.abcOf(box.dataset.abc!)), abcOptions(box.parentElement!.clientWidth))),
        leaving: () => this.stopPlaying(),
        shown: () => this.showSwitches(),
      },
    );
    this.root = this.pages.root;
  }

  /** Stop the sound and stop watching the size (the page is leaving). */
  close() {
    this.stopPlaying();
    this.pages.close();
  }

  /** Open at the start of a chapter. */
  openChapter(id: string) {
    this.pages.openChapter(id);
  }

  /** Keys while the book is open: true when the key turned a page. */
  key(e: KeyboardEvent): boolean {
    return this.pages.key(e);
  }

  /** A chapter's text; "Things to try" and what follows it in a dashed box; then "Practise it" when a school does. */
  private chapterBody(c: Chapter, ci: number): Node[] {
    const out: Node[] = [];
    let into: HTMLElement | null = null;
    c.blocks.forEach((b, bi) => {
      if (b.kind === 'h' && b.text === 'Things to try') {
        into = el('section', 'try');
        into.append(el('h3', 'try-head', b.text));
        out.push(into);
        return;
      }
      const node = this.block(b, `${ci}:${bi}`);
      if (into) into.append(node);
      else out.push(node);
    });
    const practise = this.practiseBox(c);
    if (practise) out.push(practise);
    return out;
  }

  /** The lessons that practise the chapter, by school and volume, and Make it in Studio; null when none does. */
  private practiseBox(c: Chapter): HTMLElement | null {
    const box = practiseFor(this.book.id, c.id);
    if (!box) return null;
    const aside = el('aside', 'mb-practise');
    aside.append(el('h3', 'mb-practise-head', 'Practise it'));
    let list: HTMLElement | null = null;
    let group = '';
    for (const l of box.lessons) {
      const name = `${SCHOOL_NAME[l.school]} · Volume ${l.volume}`;
      if (name !== group) {
        group = name;
        aside.append(el('p', 'mb-practise-school', name));
        list = el('ul', 'mb-practise-list');
        aside.append(list);
      }
      const li = el('li', '');
      const btn = el('button', 'mb-practise-link');
      btn.dataset.href = l.href;
      btn.append(el('span', 'mb-practise-num', String(l.lesson)), el('span', '', l.title));
      li.append(btn);
      list!.append(li);
    }
    if (box.studio) {
      const studio = el('button', 'mb-practise-studio', 'Make it in Studio ›');
      studio.dataset.href = STUDIO_HREF;
      aside.append(studio);
    }
    return aside;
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

  // ---- the examples ------------------------------------------------------------------------------------------------

  private clicked(t: HTMLElement) {
    if (t.dataset.href !== undefined) return this.go(t.dataset.href);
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
    this.root.querySelectorAll<HTMLElement>('.spread [data-effect]').forEach((sw) => {
      const b = this.blockOf(sw.dataset.effect!);
      if (b.kind !== 'listen') return;
      const on = !this.effectOff.has(sw.dataset.effect!);
      sw.textContent = `${EFFECT_NAME[b.effect]}: ${on ? 'on' : 'off'}`;
      sw.setAttribute('aria-pressed', String(on));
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
