import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import { Link } from 'react-router-dom';

import type { WriteTab } from '../programs';
import type { Piece } from '../writings';
import { fetchRhymeScheme, IDLE, lookUpRhymes, MARK_A_WORD, ONE_WORD, syllables, wordAt, type RhymeScheme, type RhymeState } from './rhymes';
import { countLabel, fetchSyllables, newStanza, type SyllableCounts } from './stanzas';
import { chapterPath } from './learn';
import { words } from './words';
import './PoemPage.css';

/** How long after the child stops typing the rhyme scheme is worked out again. */
const SCHEME_WAIT_MS = 700;

/** The page of a poem in make·words, with its rhyme suggester: the child marks a word (double-clicks or selects it, or
 *  presses Rhymes with the caret in it) and sees words that rhyme with it. Under the poem: its rhyme scheme. Beside
 *  each line: its syllables (on a mirror of the text behind the textarea); and a New stanza button. */
export function PoemPage({ piece, tab, onChange }: { piece: Piece; tab: WriteTab; onChange: (change: { title?: string; text?: string }) => void }) {
  // The rhymes belong to the piece they were found in: another piece opened shows none.
  const [rhymes, setRhymes] = useState<{ pieceId: string; state: RhymeState }>({ pieceId: piece.id, state: IDLE });
  const state = rhymes.pieceId === piece.id ? rhymes.state : IDLE;
  // The scheme of the text it was worked out for; a changed text shows none until it is worked out again.
  const [scheme, setScheme] = useState<{ text: string; scheme: RhymeScheme } | null>(null);
  // The syllable counts, worked out with the scheme; a line changed since shows no count until they are counted again.
  const [counts, setCounts] = useState<{ pieceId: string; counts: SyllableCounts } | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  // A new stanza was started: the caret goes to the end once the text is on the page.
  const caretToEnd = useRef(false);

  const caretAtEnd = () => {
    const ta = textRef.current;
    const mirror = mirrorRef.current;
    if (!ta || !mirror) throw new Error('The poem page has no text box.');
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    ta.scrollTop = ta.scrollHeight;
    mirror.scrollTop = ta.scrollTop;
  };
  useLayoutEffect(() => {
    if (!caretToEnd.current) return;
    caretToEnd.current = false;
    caretAtEnd();
  });

  useEffect(() => {
    if (!piece.text.trim()) return;
    let live = true;
    const pieceId = piece.id;
    const text = piece.text;
    const timer = setTimeout(() => {
      void fetchSyllables(text, globalThis.fetch.bind(globalThis)).then((answer) => {
        if (live) setCounts({ pieceId, counts: answer });
      });
    }, SCHEME_WAIT_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [piece.id, piece.text]);

  useEffect(() => {
    if (!piece.text.trim()) return;
    let live = true;
    const text = piece.text;
    const timer = setTimeout(() => {
      void fetchRhymeScheme(text, globalThis.fetch.bind(globalThis)).then((answer) => {
        if (live) setScheme({ text, scheme: answer });
      });
    }, SCHEME_WAIT_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [piece.text]);

  const set = (next: RhymeState) => setRhymes({ pieceId: piece.id, state: next });

  /** Looks up the marked word. auto: marked by selecting or double-clicking, so only a selected word is looked up,
   *  and not again when its rhymes are already there. */
  const lookMarked = (auto: boolean) => {
    const ta = textRef.current;
    if (!ta) throw new Error('The poem page has no text box.');
    const marked = wordAt(piece.text, ta.selectionStart, ta.selectionEnd);
    if (marked.kind !== 'word') {
      if (!auto) set({ phase: 'error', message: marked.kind === 'many' ? ONE_WORD : MARK_A_WORD });
      return;
    }
    const same = (w: string) => w.toLowerCase().replace(/’/g, "'") === marked.word.toLowerCase().replace(/’/g, "'");
    const already = (state.phase === 'looking' && same(state.word)) || (state.phase === 'shown' && same(state.rhymes.word));
    if (auto && (ta.selectionEnd === ta.selectionStart || already)) return;
    const pieceId = piece.id;
    void lookUpRhymes({ word: marked.word, fetch: globalThis.fetch.bind(globalThis), onState: (next) => setRhymes({ pieceId, state: next }) });
  };

  const copy = (word: string) => {
    if (state.phase !== 'shown') throw new Error('No rhymes are shown.');
    const shown = state;
    navigator.clipboard.writeText(word).then(
      () => set({ ...shown, copied: word }),
      (err: unknown) => {
        console.error('[make-rhymes] the word could not be copied:', err instanceof Error ? err.name : typeof err);
        set({ phase: 'error', message: 'That word could not be copied. You can type it instead.' });
      },
    );
  };

  return (
    <PoemView
      piece={piece}
      tab={tab}
      state={state}
      scheme={piece.text.trim() && scheme?.text === piece.text ? scheme.scheme : null}
      counts={counts?.pieceId === piece.id ? counts.counts : null}
      textRef={textRef}
      mirrorRef={mirrorRef}
      onTitle={(title) => onChange({ title })}
      onText={(text) => onChange({ text })}
      onScroll={() => {
        if (textRef.current && mirrorRef.current) mirrorRef.current.scrollTop = textRef.current.scrollTop;
      }}
      onNewStanza={() => {
        const next = newStanza(piece.text);
        if (next.caret !== next.text.length && next.text !== '') throw new Error('A new stanza is expected at the end of the poem.');
        if (next.text === piece.text) return caretAtEnd();
        caretToEnd.current = true;
        onChange({ text: next.text });
      }}
      onSelect={() => lookMarked(true)}
      onRhymes={() => lookMarked(false)}
      onCopy={copy}
      onClose={() => set(IDLE)}
    />
  );
}

export interface PoemViewProps {
  piece: Piece;
  tab: WriteTab;
  state: RhymeState;
  /** The rhyme scheme of the text as it is now; null while it is being worked out, or with no text. */
  scheme: RhymeScheme | null;
  /** The syllable counts of the lines; null while they are being counted, or with no text. */
  counts: SyllableCounts | null;
  textRef?: RefObject<HTMLTextAreaElement | null>;
  mirrorRef?: RefObject<HTMLDivElement | null>;
  onTitle: (title: string) => void;
  onText: (text: string) => void;
  onScroll: () => void;
  onNewStanza: () => void;
  onSelect: () => void;
  onRhymes: () => void;
  onCopy: (word: string) => void;
  onClose: () => void;
}

/** What the poem page shows, from its state (PoemPage holds the state; tests render this directly). */
export function PoemView(p: PoemViewProps) {
  const { piece, tab, state } = p;
  const lines = piece.text.split('\n');
  const counted = lines.map((line) => (line.trim() && p.counts && 'lines' in p.counts ? p.counts.lines.get(line) : undefined));
  const unknown = [...new Set(counted.flatMap((c) => (c ? c.unknown : [])))];
  const status =
    state.phase === 'looking' ? `Finding rhymes for “${state.word}”…` : state.phase === 'error' ? state.message : 'Tip: double-click a word to see what rhymes with it.';
  return (
    <div className={`make-paper make-paper-${tab.id}`}>
      <input className="make-paper-title" value={piece.title} placeholder={`Title of your ${tab.one}`} aria-label="Title" onChange={(e) => p.onTitle(e.target.value)} />
      <div className="poem-tools">
        <button type="button" className="poem-tool" onClick={p.onNewStanza}>
          New stanza
        </button>
        <button type="button" className="poem-tool" disabled={state.phase === 'looking'} onClick={p.onRhymes}>
          Rhymes
        </button>
        <span className={`poem-status${state.phase === 'error' ? ' poem-status-error' : ''}`} role="status">
          {status}
        </span>
      </div>
      <div className="poem-write">
        <div className="make-paper-text poem-mirror" ref={p.mirrorRef} aria-hidden="true">
          {lines.map((line, i) => {
            const c = counted[i];
            return (
              <div key={i} className="poem-line">
                {line || '\u200b'}
                {c && (
                  <span className={`poem-count${c.unknown.length ? ' poem-count-unknown' : ''}`}>
                    {countLabel(c)}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <textarea
          ref={p.textRef}
          className="make-paper-text poem-text"
          value={piece.text}
          placeholder={tab.placeholder}
          aria-label={`Your ${tab.one}`}
          onChange={(e) => p.onText(e.target.value)}
          onSelect={p.onSelect}
          onScroll={p.onScroll}
        />
      </div>
      {state.phase === 'shown' && <RhymeBox state={state} onCopy={p.onCopy} onClose={p.onClose} />}
      <p className="make-paper-foot poem-foot">
        {p.scheme && <SchemeLine scheme={p.scheme} />}
        {p.counts && 'error' in p.counts && <span className="poem-scheme-error">{p.counts.error}</span>}
        {unknown.length > 0 && (
          <span className="poem-unknown">
            +? means a word I don’t know ({unknown.map((w) => `“${w}”`).join(', ')}): count its syllables yourself.
          </span>
        )}
        <span>{words(piece.text)} words</span>
      </p>
    </div>
  );
}

function RhymeBox({ state, onCopy, onClose }: { state: Extract<RhymeState, { phase: 'shown' }>; onCopy: (word: string) => void; onClose: () => void }) {
  const { rhymes } = state;
  const word = (w: string) => (
    <li key={w}>
      <button type="button" className={`poem-word${state.copied === w ? ' poem-word-copied' : ''}`} title={`Copy “${w}”`} onClick={() => onCopy(w)}>
        {w}
      </button>
    </li>
  );
  return (
    <section className="poem-rhymes" aria-label={`Rhymes for ${rhymes.word}`}>
      <div className="poem-rhymes-head">
        <strong>Rhymes for “{rhymes.word}”</strong>
        {rhymes.known && <span>{state.copied ? `Copied “${state.copied}”. Paste it where you like.` : 'Click a word to copy it.'}</span>}
        <button type="button" className="poem-close" onClick={onClose} aria-label="Close the rhymes" title="Close the rhymes">
          ×
        </button>
      </div>
      {!rhymes.known ? (
        <p className="poem-none">I don’t know the word “{rhymes.word}”, so I can’t find rhymes for it. Check the spelling, or try another word.</p>
      ) : (
        <>
          <h3 className="poem-kind">Perfect rhymes</h3>
          {rhymes.perfect.length === 0 ? (
            <p className="poem-none">Nothing rhymes perfectly with “{rhymes.word}”. Try a near rhyme, or end the line with a different word.</p>
          ) : (
            rhymes.perfect.map((g) => (
              <div key={g.syllables} className="poem-group">
                <span className="poem-syllables">{syllables(g.syllables)}</span>
                <ul className="poem-words">{g.words.map(word)}</ul>
              </div>
            ))
          )}
          <h3 className="poem-kind">
            Near rhymes <span className="poem-kind-note">(half rhymes): they sound alike, but not exactly, like “home” and “stone”</span>
          </h3>
          {rhymes.near.length === 0 ? <p className="poem-none">No near rhymes found.</p> : <ul className="poem-words">{rhymes.near.map(word)}</ul>}
          <p className="poem-book">
            Pick the word that says what you mean, not just the first one that fits. <Link to={chapterPath('Poems', 2)}>Read: Poems, chapter 2: The sound of words</Link>
          </p>
        </>
      )}
    </section>
  );
}

function SchemeLine({ scheme }: { scheme: RhymeScheme }) {
  if ('error' in scheme) return <span className="poem-scheme poem-scheme-error">{scheme.error}</span>;
  if (!scheme.stanzas.length) return null;
  return (
    <span className="poem-scheme" title="Lines with the same letter rhyme; a new letter is a new sound. ? is a word I don’t know. (Poems, chapter 6)">
      Rhyme scheme: <strong>{scheme.stanzas.map((s) => s ?? 'too long').join(' · ')}</strong>
    </span>
  );
}
