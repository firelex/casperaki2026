import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { Link } from 'react-router-dom';

import type { WriteTab } from '../programs';
import type { Piece } from '../writings';
import { chapterAt, chapterName, findChapters, inOrder, newChapter, renumber } from './chapters';
import { applyFix, IDLE, relocate, runCheck, segments, TOO_LONG, type CheckKind, type CheckState, type Note } from './check';
import { chapterPath } from './learn';
import { words } from './words';
import './ProsePage.css';

type Shown = Extract<CheckState, { phase: 'shown' }>;

/** The page of a prose in make·words (stories and books), with its spelling and writing checker: the notes it finds
 *  are highlighted on a mirror of the text behind the textarea, and listed below it. A book also has its chapters
 *  (chapters.ts): a New chapter button, a list that jumps to a chapter, and a check of the chapter the caret is in. */
export function ProsePage({ piece, tab, onChange }: { piece: Piece; tab: WriteTab; onChange: (change: { title?: string; text?: string }) => void }) {
  // The notes belong to the piece they were made for: another piece opened shows none.
  const [check, setCheck] = useState<{ pieceId: string; state: CheckState }>({ pieceId: piece.id, state: IDLE });
  const state = check.pieceId === piece.id ? check.state : IDLE;
  const textRef = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  // The text as it is now, for a check that finishes after the child has typed on.
  const latest = useRef(piece.text);
  latest.current = piece.text;
  // Where the caret is in this piece, to show the chapter it is in (another piece opened starts at the top).
  const [caretOf, setCaretOf] = useState({ pieceId: piece.id, at: 0 });
  const caret = caretOf.pieceId === piece.id ? caretOf.at : 0;
  const setCaret = (at: number) => setCaretOf({ pieceId: piece.id, at });
  // A new chapter was added: the caret goes to the end of the text once it is on the page.
  const caretToEnd = useRef(false);
  // The check last asked for, to run again on one chapter when the whole book is too long.
  const lastKind = useRef<CheckKind>('spelling');

  /** Puts the caret at `at` and scrolls there (to the bottom for the end of the text). */
  const placeCaret = (at: number) => {
    const ta = textRef.current;
    const mirror = mirrorRef.current;
    if (!ta || !mirror) throw new Error('The page has no text box to put the caret in.');
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(at, at);
    ta.scrollTop = at >= ta.value.length ? ta.scrollHeight : Math.max(0, offsetTop(mirror, at) - ta.clientHeight / 3);
    mirror.scrollTop = ta.scrollTop;
    setCaret(at);
  };

  useLayoutEffect(() => {
    if (!caretToEnd.current) return;
    caretToEnd.current = false;
    placeCaret(piece.text.length);
  });

  const set = (pieceId: string, next: CheckState) => setCheck({ pieceId, state: next });
  const shown = (): Shown => {
    if (state.phase !== 'shown') throw new Error('No notes are shown.');
    return state;
  };

  const onText = (text: string) => {
    if (state.phase === 'shown') set(piece.id, { ...state, notes: relocate(state.notes, text) });
    onChange({ text });
  };

  /** Checks the selected text (or all of it), or the given part of it. */
  const start = (kind: CheckKind, part?: { start: number; end: number }) => {
    const ta = textRef.current;
    if (!ta) throw new Error('The page has no text box to check.');
    lastKind.current = kind;
    const pieceId = piece.id;
    void runCheck({
      kind,
      part: tab.id === 'books' ? 'books' : 'stories',
      text: piece.text,
      selection: part ?? { start: ta.selectionStart, end: ta.selectionEnd },
      fetch: globalThis.fetch.bind(globalThis),
      onState: (next) => set(pieceId, next.phase === 'shown' ? { ...next, notes: relocate(next.notes, latest.current) } : next),
    });
  };

  const show = (note: Note) => {
    const ta = textRef.current;
    const mirror = mirrorRef.current;
    if (!ta || !mirror) throw new Error('The page has no text box to show the note in.');
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(note.start, note.start + note.quote.length);
    const mark = mirror.querySelector<HTMLElement>(`[data-note="${note.id}"]`);
    if (mark) ta.scrollTop = Math.max(0, mark.offsetTop - ta.clientHeight / 3);
    mirror.scrollTop = ta.scrollTop;
    set(piece.id, { ...shown(), active: note.id });
  };

  const fix = (note: Note) => {
    const now = shown();
    const done = applyFix(piece.text, now.notes, note.id);
    set(piece.id, { ...now, notes: done.notes, active: null });
    onChange({ text: done.text });
  };

  const checkChapter = () => {
    const chapters = findChapters(piece.text);
    const at = chapterAt(chapters, caret);
    if (at < 0) throw new Error('The caret is not in a chapter.');
    start(lastKind.current, chapters[at]);
  };

  return (
    <ProseView
      piece={piece}
      tab={tab}
      state={state}
      caret={caret}
      textRef={textRef}
      mirrorRef={mirrorRef}
      onTitle={(title) => onChange({ title })}
      onText={onText}
      onScroll={() => {
        if (textRef.current && mirrorRef.current) mirrorRef.current.scrollTop = textRef.current.scrollTop;
      }}
      onCheck={(kind) => start(kind)}
      onCaret={setCaret}
      onNewChapter={() => {
        const next = newChapter(piece.text);
        if (next.caret !== next.text.length) throw new Error('A new chapter is expected at the end of the book.');
        caretToEnd.current = true;
        onText(next.text);
      }}
      onGoToChapter={(index) => {
        const chapter = findChapters(piece.text)[index];
        if (!chapter) throw new Error(`There is no chapter ${index} to go to.`);
        placeCaret(chapter.start);
      }}
      onRenumber={() => onText(renumber(piece.text))}
      onCheckChapter={checkChapter}
      onShow={show}
      onFix={fix}
      onDismiss={(note) => {
        const now = shown();
        set(piece.id, { ...now, notes: now.notes.filter((n) => n.id !== note.id), active: null });
      }}
      onClose={() => set(piece.id, IDLE)}
    />
  );
}

/** How far down the mirror (and so the textarea) the character at `offset` of the text is, in pixels. */
function offsetTop(mirror: HTMLElement, offset: number): number {
  const walker = document.createTreeWalker(mirror, NodeFilter.SHOW_TEXT);
  let left = offset;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (left < node.data.length) {
      const range = document.createRange();
      range.setStart(node, left);
      range.setEnd(node, left + 1);
      return range.getBoundingClientRect().top - mirror.getBoundingClientRect().top + mirror.scrollTop;
    }
    left -= node.data.length;
  }
  throw new Error(`offsetTop: the mirror has no character ${offset}`);
}

export interface ProseViewProps {
  piece: Piece;
  tab: WriteTab;
  state: CheckState;
  /** Where the caret is in the text (a book shows the chapter it is in). */
  caret: number;
  textRef?: RefObject<HTMLTextAreaElement | null>;
  mirrorRef?: RefObject<HTMLDivElement | null>;
  onTitle: (title: string) => void;
  onText: (text: string) => void;
  onScroll: () => void;
  onCheck: (kind: CheckKind) => void;
  onCaret: (caret: number) => void;
  /** Books: add the next chapter at the end; jump to a chapter (by its index in the list); number them 1, 2, 3...
   *  again; check only the chapter the caret is in. */
  onNewChapter: () => void;
  onGoToChapter: (index: number) => void;
  onRenumber: () => void;
  onCheckChapter: () => void;
  onShow: (note: Note) => void;
  onFix: (note: Note) => void;
  onDismiss: (note: Note) => void;
  onClose: () => void;
}

/** What the page shows, from its state (ProsePage holds the state; tests render this directly). */
export function ProseView(p: ProseViewProps) {
  const { piece, tab, state } = p;
  const notes = state.phase === 'shown' ? [...state.notes].sort((a, b) => a.start - b.start) : [];
  const busy = state.phase === 'checking';
  const book = tab.id === 'books';
  const chapters = book ? findChapters(piece.text) : [];
  const current = chapterAt(chapters, p.caret);
  const status =
    state.phase === 'checking'
      ? state.of > 1
        ? `Checking part ${state.part} of ${state.of}…`
        : 'Checking…'
      : state.phase === 'error'
        ? state.message
        : 'Tip: select a part first to check only that part.';
  return (
    <div className={`make-paper make-paper-${tab.id}`}>
      <input className="make-paper-title" value={piece.title} placeholder={`Title of your ${tab.one}`} aria-label="Title" onChange={(e) => p.onTitle(e.target.value)} />
      <div className="prose-tools">
        {book && (
          <>
            <button type="button" className="prose-tool" onClick={p.onNewChapter}>
              New chapter
            </button>
            {chapters.length > 0 && (
              <select
                className="prose-chapter-list"
                aria-label="Go to a chapter"
                value={current >= 0 ? String(current) : ''}
                onChange={(e) => {
                  if (e.target.value !== '') p.onGoToChapter(Number(e.target.value));
                }}
              >
                {current < 0 && (
                  <option value="" disabled>
                    Go to a chapter
                  </option>
                )}
                {chapters.map((c, i) => (
                  <option key={i} value={String(i)}>
                    {chapterName(c)}
                  </option>
                ))}
              </select>
            )}
            {!inOrder(chapters) && (
              <button type="button" className="prose-tool prose-renumber" title="Your chapter numbers are out of order. This puts them back to 1, 2, 3…" onClick={p.onRenumber}>
                Number the chapters again
              </button>
            )}
          </>
        )}
        <button type="button" className="prose-tool" disabled={busy} onClick={() => p.onCheck('spelling')}>
          Check spelling
        </button>
        <button type="button" className="prose-tool" disabled={busy} onClick={() => p.onCheck('writing')}>
          Check my writing
        </button>
        <span className={`prose-status${state.phase === 'error' ? ' prose-status-error' : ''}`} role="status">
          {status}
        </span>
        {book && state.phase === 'error' && state.message === TOO_LONG && current >= 0 && (
          <button type="button" className="prose-tool" onClick={p.onCheckChapter}>
            Check only {chapterName(chapters[current])}
          </button>
        )}
      </div>
      <div className="prose-write">
        <div className="make-paper-text prose-mirror" ref={p.mirrorRef} aria-hidden="true">
          {segments(piece.text, notes).map((s, i) =>
            s.note ? (
              <mark key={i} data-note={s.note.id} className={`prose-mark prose-mark-${s.note.kind}${state.phase === 'shown' && state.active === s.note.id ? ' prose-mark-active' : ''}`}>
                {s.text}
              </mark>
            ) : (
              <span key={i}>{s.text}</span>
            ),
          )}
          {/* A last line as the textarea has, so a text ending in a new line wraps the same. */}
          {'\n​'}
        </div>
        <textarea
          ref={p.textRef}
          className="make-paper-text prose-text"
          value={piece.text}
          placeholder={tab.placeholder}
          aria-label={`Your ${tab.one}`}
          onChange={(e) => p.onText(e.target.value)}
          onSelect={(e) => p.onCaret(e.currentTarget.selectionStart)}
          onScroll={p.onScroll}
        />
      </div>
      {state.phase === 'shown' && <NotesList {...p} state={state} notes={notes} />}
      <p className="make-paper-foot">{words(piece.text)} words</p>
    </div>
  );
}

function NotesList({ state, notes, onShow, onFix, onDismiss, onClose }: Omit<ProseViewProps, 'state'> & { state: Shown; notes: Note[] }) {
  const spelling = state.kind === 'spelling';
  const count = notes.length === 1 ? '1 note' : `${notes.length} notes`;
  return (
    <section className="prose-notes" aria-label={spelling ? 'Spelling notes' : 'Writing notes'}>
      <div className="prose-notes-head">
        <strong>{spelling ? 'Spelling' : 'Your writing'}</strong>
        <span>{notes.length ? count : spelling ? 'No spelling slips found. Well done!' : 'Nothing to point out. Keep going!'}</span>
        <button type="button" className="prose-close" onClick={onClose} aria-label="Close the notes" title="Close the notes">
          ×
        </button>
      </div>
      {state.unplaced > 0 && (
        <p className="prose-unplaced">
          {state.unplaced === 1 ? '1 note' : `${state.unplaced} notes`} could not be placed in your text, so {state.unplaced === 1 ? 'it is' : 'they are'} not shown.
        </p>
      )}
      {state.praise && <p className="prose-praise">What works well: {state.praise}</p>}
      <ul className="prose-note-list">
        {notes.map((n) => (
          <li key={n.id} className={`prose-note prose-note-${n.kind}${state.active === n.id ? ' prose-note-active' : ''}`}>
            <div className="prose-note-body">
              <button type="button" className="prose-note-main" onClick={() => onShow(n)}>
              {n.kind === 'spelling' ? (
                <span className="prose-note-title">
                  <span className="prose-quote">{n.quote}</span> → <strong>{n.fix}</strong>
                </span>
              ) : (
                <span className="prose-note-title">
                  <strong>{n.rule}</strong> <span className="prose-quote">{n.quote}</span>
                </span>
              )}
              <span className="prose-explain">{n.explain}</span>
              {n.tip && <span className="prose-tip">Try this: {n.tip}</span>}
              </button>
              {n.book && n.chapter !== undefined && (
                <Link className="prose-book" to={chapterPath(n.book, n.chapter)}>
                  Read: {n.book}, chapter {n.chapter}: {n.chapterTitle}
                </Link>
              )}
            </div>
            <span className="prose-note-acts">
              {n.fix !== undefined && (
                <button type="button" className="prose-fix" onClick={() => onFix(n)}>
                  Put in “{n.fix}”
                </button>
              )}
              <button type="button" className="prose-dismiss" aria-label="Dismiss this note" title="Dismiss this note" onClick={() => onDismiss(n)}>
                ×
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
