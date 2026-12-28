import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';

import type { WriteTab } from '../programs';
import type { Piece } from '../writings';
import { applyKey, CAPITALS, KIND_LABEL, KIND_PLACEHOLDER, KINDS, newScene, parseScript, sceneAt, scenes, serializeScript, suggestions, upperKeep, withKind, type EditKey, type Kind, type ScriptElement } from './script';
import { words } from './words';
import './script.css';

/** What each kind is for, in the help under "How a script is laid out". */
const KIND_HELP: Record<Kind, string> = {
  scene: 'where and when: INT. (inside) or EXT. (outside), the place, then DAY or NIGHT',
  action: 'what we see and hear in the scene, in the present tense. Screenwriters call this “action”',
  character: 'the name of who speaks, in capitals',
  parenthetical: 'how a line is said, in brackets, under the name',
  dialogue: 'what they say, under their name',
  transition: 'a jump to the next scene, like CUT TO:',
};

/** The key a keyboard event means for the script, or undefined for one the browser handles alone. */
function editKey(e: KeyboardEvent<HTMLTextAreaElement>): EditKey | undefined {
  if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return undefined;
  if (e.key === 'Enter') return 'Enter';
  if (e.key === 'Tab') return e.shiftKey ? 'ShiftTab' : 'Tab';
  if (e.shiftKey) return undefined;
  if (e.key === 'Backspace' || e.key === 'Delete' || e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') return e.key;
  return undefined;
}

/** A textarea as tall as its text. */
function fit(el: HTMLTextAreaElement) {
  el.style.height = '0px';
  el.style.height = `${el.scrollHeight}px`;
}

/**
 * The page of a script in make·words, set out like a screenplay in Final Draft: each element (scene heading, action,
 * character, parenthetical, dialogue, transition) in its place and style. Enter, Tab, Backspace and the arrows follow
 * script.ts's rules; the text is saved as Fountain in piece.text. `titleLocked`: the title is not the writer's to change
 * (a class play's scene, titled by the teacher).
 */
export function ScriptPage({ piece, tab, onChange, titleLocked = false }: { piece: Piece; tab: WriteTab; onChange: (change: { title?: string; text?: string }) => void; titleLocked?: boolean }) {
  // A new, empty script starts with a scene heading, as in Final Draft. (MakeDesk gives each piece its own page.)
  const [elements, setElements] = useState<ScriptElement[]>(() => (piece.text === '' ? [{ kind: 'scene', text: '' }] : parseScript(piece.text)));
  const [at, setAt] = useState(0);
  const boxes = useRef<(HTMLTextAreaElement | null)[]>([]);
  const pendingFocus = useRef<{ index: number; caret: number } | undefined>(undefined);

  const box = (index: number) => {
    const el = boxes.current[index];
    if (!el) throw new Error(`ScriptPage: no box for element ${index}`);
    return el;
  };
  const focusAt = (index: number, caret: number) => {
    const el = box(index);
    el.focus();
    el.setSelectionRange(caret, caret);
    setAt(index);
  };

  useLayoutEffect(() => {
    boxes.current.slice(0, elements.length).forEach((el) => el && fit(el));
    const f = pendingFocus.current;
    if (f) {
      pendingFocus.current = undefined;
      focusAt(f.index, f.caret);
    }
  });
  useLayoutEffect(() => {
    const refit = () => boxes.current.forEach((el) => el && fit(el));
    window.addEventListener('resize', refit);
    return () => window.removeEventListener('resize', refit);
  }, []);

  const commit = (next: ScriptElement[], focus?: { index: number; caret: number }) => {
    setElements(next);
    onChange({ text: serializeScript(next) });
    if (focus) {
      pendingFocus.current = focus;
      setAt(focus.index);
    }
  };
  const replace = (index: number, e: ScriptElement) => elements.map((o, i) => (i === index ? e : o));

  const offered = suggestions(elements, at);

  const onInput = (index: number, ev: FormEvent<HTMLTextAreaElement>) => {
    const el = ev.currentTarget;
    const kind = elements[index].kind;
    let text = el.value;
    // Only action and dialogue run over several lines; the others are one line, names and headings in capitals.
    if (kind !== 'action' && kind !== 'dialogue') text = text.replace(/\n/gu, ' ');
    if (CAPITALS.has(kind)) text = upperKeep(text);
    if (text !== el.value) {
      const { selectionStart, selectionEnd } = el;
      el.value = text;
      el.setSelectionRange(selectionStart, selectionEnd);
    }
    commit(replace(index, { kind, text }));
  };

  const onKeyDown = (index: number, ev: KeyboardEvent<HTMLTextAreaElement>) => {
    const key = editKey(ev);
    if (!key) return;
    const el = ev.currentTarget;
    if (key === 'Tab' && offered.length > 0 && index === at) {
      ev.preventDefault();
      commit(replace(index, { kind: elements[index].kind, text: offered[0] }), { index, caret: offered[0].length });
      return;
    }
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
    const edit = applyKey(elements, index, key, { start: el.selectionStart, end: el.selectionEnd, oneLine: el.scrollHeight < lineHeight * 1.5 });
    if (!edit) return;
    ev.preventDefault();
    if (edit.elements === elements) focusAt(edit.focus.index, edit.focus.caret);
    else commit(edit.elements, edit.focus);
  };

  const setKind = (kind: Kind) => commit(replace(at, withKind(elements[at], kind)), { index: at, caret: box(at).selectionEnd });
  const take = (text: string) => commit(replace(at, { kind: elements[at].kind, text }), { index: at, caret: text.length });
  const addScene = () => {
    const edit = newScene(elements);
    commit(edit.elements, edit.focus);
  };
  const sceneList = scenes(elements);
  const currentScene = sceneAt(elements, at);

  return (
    <div className={`make-paper make-paper-${tab.id}`}>
      <input className="make-paper-title" value={piece.title} placeholder={`Title of your ${tab.one}`} aria-label="Title" readOnly={titleLocked} onChange={(e) => onChange({ title: e.target.value })} />
      <div className="script-tools">
        <div className="script-scenes">
          <button type="button" className="script-tool" onClick={addScene}>
            New scene
          </button>
          {sceneList.length > 0 && (
            <select
              className="script-scene-list"
              aria-label="Go to a scene"
              value={currentScene >= 0 ? String(currentScene) : ''}
              onChange={(e) => {
                if (e.target.value !== '') focusAt(sceneList[Number(e.target.value)].index, 0);
              }}
            >
              {currentScene < 0 && (
                <option value="" disabled>
                  Go to a scene
                </option>
              )}
              {sceneList.map((sc, i) => (
                <option key={sc.index} value={String(i)}>
                  {sc.number}. {sc.text.trim() || '(no heading yet)'}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="script-kinds" role="group" aria-label="Kind of line">
          {KINDS.map((k) => (
            <button key={k} type="button" className="script-kind" aria-pressed={elements[at].kind === k} onMouseDown={(e) => e.preventDefault()} onClick={() => setKind(k)}>
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
        <p className="script-hint">
          {offered.length > 0 ? (
            <>
              <kbd>Tab</kbd> takes the suggestion ·{' '}
            </>
          ) : null}
          <kbd>Enter</kbd> next line (after a scene heading comes its Scene description) · <kbd>Tab</kbd> change the kind · <kbd>Shift</kbd>+<kbd>Tab</kbd> back
        </p>
        <details className="script-help">
          <summary>How a script is laid out</summary>
          <ul>
            {KINDS.map((k) => (
              <li key={k}>
                <b>{KIND_LABEL[k]}</b>: {KIND_HELP[k]}
              </li>
            ))}
          </ul>
          <p>
            Writing a play? Write each speech as a Scene description line, like GRAN: Where have you been? Read more in{' '}
            <Link to="/make/write/learn/writing-scripts/the-page">How a play is set out</Link> and{' '}
            <Link to="/make/write/learn/writing-scripts/film">Writing for film and video</Link>.
          </p>
        </details>
      </div>
      <div className="script-body">
        <div className="script-sheet" role="group" aria-label={`Your ${tab.one}`}>
          {elements.map((e, i) => (
            <div key={i} className={`script-el script-${e.kind}${i === at ? ' is-current' : ''}`}>
              {e.kind === 'parenthetical' ? (
                <span className="script-bracket" aria-hidden="true">
                  (
                </span>
              ) : null}
              <textarea
                ref={(el) => {
                  boxes.current[i] = el;
                }}
                rows={1}
                value={e.text}
                placeholder={KIND_PLACEHOLDER[e.kind]}
                aria-label={`${KIND_LABEL[e.kind]}, line ${i + 1}`}
                onFocus={() => setAt(i)}
                onChange={(ev) => onInput(i, ev)}
                onKeyDown={(ev) => onKeyDown(i, ev)}
              />
              {e.kind === 'parenthetical' ? (
                <span className="script-bracket" aria-hidden="true">
                  )
                </span>
              ) : null}
              {i === at && offered.length > 0 ? (
                <div className="script-offer" role="listbox" aria-label="Suggestions">
                  {offered.map((s) => (
                    <button key={s} type="button" role="option" aria-selected={s === offered[0]} onMouseDown={(ev) => ev.preventDefault()} onClick={() => take(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </div>
      <p className="make-paper-foot">{words(piece.text)} words</p>
    </div>
  );
}
