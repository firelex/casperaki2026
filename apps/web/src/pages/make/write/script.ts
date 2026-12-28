/**
 * A script in make·write, as a list of elements in the way Final Draft sets out a screenplay: scene headings, action,
 * a character's name, a parenthetical (how a line is said, in brackets), dialogue and transitions.
 *
 * The script is kept as plain text in Fountain (fountain.io), the plain-text screenplay format:
 *   - elements are separated by a blank line, except inside a speech: the character's name, then on the next lines its
 *     parentheticals ("(quietly)") and dialogue;
 *   - a scene heading starts with INT. or EXT. (or EST., INT./EXT., I/E); a character's name is a line in capitals with
 *     the speech right under it; a transition is a line in capitals ending in "TO:";
 *   - where those rules would read an element wrongly, a marker in front forces its kind: "." scene heading, "!" action,
 *     "@" character, ">" transition.
 * Any text at all opens without loss: parseScript then serializeScript gives back exactly the same text (text typed in
 * the old plain box opens as action, unless it happens to follow the rules above).
 *
 * The editing rules (Enter, Tab, Backspace, the arrows) are pure functions here, so the page only wires keys to them.
 */

export type Kind = 'scene' | 'action' | 'character' | 'parenthetical' | 'dialogue' | 'transition';

export interface ScriptElement {
  kind: Kind;
  /** The words of the element; a parenthetical's without its brackets. */
  text: string;
  /** The text carried a Fountain marker (". ! @ >") that forced this kind; kept so the text round-trips exactly. */
  forced?: true;
}

export const KINDS: Kind[] = ['scene', 'action', 'character', 'parenthetical', 'dialogue', 'transition'];

/** The names on screen. */
export const KIND_LABEL: Record<Kind, string> = {
  scene: 'Scene heading',
  // Screenwriters call it "action"; children know it better as the scene's description. (The kind id stays 'action'.)
  action: 'Scene description',
  character: 'Character',
  parenthetical: 'Parenthetical',
  dialogue: 'Dialogue',
  transition: 'Transition',
};

/** What an empty element of each kind shows in grey. */
export const KIND_PLACEHOLDER: Record<Kind, string> = {
  scene: 'INT. KITCHEN - DAY',
  action: 'Rain on the window. Gran counts the jam jars.',
  character: 'NAME',
  parenthetical: 'how it is said',
  dialogue: 'What they say',
  transition: 'CUT TO:',
};

/** The kinds written in capitals. */
export const CAPITALS: ReadonlySet<Kind> = new Set<Kind>(['scene', 'character', 'transition']);

/** The kinds that sit inside a speech, under a character's name. */
const IN_SPEECH: ReadonlySet<Kind> = new Set<Kind>(['parenthetical', 'dialogue']);

const MARKER: Partial<Record<Kind, string>> = { scene: '.', action: '!', character: '@', transition: '>' };

const SCENE = /^(?:INT\.?\/EXT|I\/E|INT|EXT|EST)[. ]/iu;
const PAREN = /^\((.*)\)$/u;

/** Capitals letter by letter, keeping the length (so the caret stays put): "ß" stays "ß" rather than becoming "SS". */
export const upperKeep = (text: string) => [...text].map((c) => (c.toUpperCase().length === c.length ? c.toUpperCase() : c)).join('');

const hasLetter = (s: string) => /\p{L}/u.test(s);
const isCaps = (s: string) => hasLetter(s) && s === s.toUpperCase();

/** A character's name, as Fountain reads it: capitals (an extension like "(cont'd)" may be in small letters). */
function isCue(line: string): boolean {
  if (/^[!.>@]/u.test(line) || SCENE.test(line)) return false;
  const name = line.split('(')[0];
  return isCaps(name);
}

/** One block of text with no blank line in it, read as elements. */
function parseBlock(block: string): ScriptElement[] {
  if (block.startsWith('!')) return [{ kind: 'action', text: block.slice(1), forced: true }];
  const lines = block.split('\n');
  if (lines.length === 1) {
    if (block.startsWith('.') && !block.startsWith('..')) return [{ kind: 'scene', text: block.slice(1), forced: true }];
    if (block.startsWith('>') && !block.endsWith('<')) return [{ kind: 'transition', text: block.slice(1), forced: true }];
    if (block.startsWith('@')) return [{ kind: 'character', text: block.slice(1), forced: true }];
    if (SCENE.test(block)) return [{ kind: 'scene', text: block }];
    if (isCaps(block) && block.endsWith('TO:')) return [{ kind: 'transition', text: block }];
    return [{ kind: 'action', text: block }];
  }
  const [cue, ...rest] = lines;
  const forcedCue = cue.startsWith('@');
  if (!forcedCue && !isCue(cue)) return [{ kind: 'action', text: block }];
  const out: ScriptElement[] = [forcedCue ? { kind: 'character', text: cue.slice(1), forced: true } : { kind: 'character', text: cue }];
  for (const line of rest) {
    const paren = PAREN.exec(line);
    const last = out[out.length - 1];
    if (paren) out.push({ kind: 'parenthetical', text: paren[1] });
    else if (last.kind === 'dialogue') last.text += `\n${line}`;
    else out.push({ kind: 'dialogue', text: line });
  }
  return out;
}

/** The text of a script as its elements. Empty text is one empty action. */
export function parseScript(text: string): ScriptElement[] {
  return text.split('\n\n').flatMap(parseBlock);
}

const same = (a: ScriptElement[], b: ScriptElement[]) => a.length === b.length && a.every((e, i) => e.kind === b[i].kind && e.text === b[i].text);

/** One element on its own (not a speech) as a block of text: plain when the plain rules read it back, else marked. */
function soloBlock(e: ScriptElement): string {
  if (e.kind === 'parenthetical') return `(${e.text})`;
  const marker = MARKER[e.kind];
  if (marker && (e.forced || !same(parseBlock(e.text), [e]))) return marker + e.text;
  return e.text;
}

/** A character's name and the speech under it as a block of text. */
function speechBlock(speech: ScriptElement[]): string {
  const [cue, ...rest] = speech;
  const lines = rest.map((e) => (e.kind === 'parenthetical' ? `(${e.text})` : e.text));
  const plain = [cue.text, ...lines].join('\n');
  if (!cue.forced && same(parseBlock(plain), speech)) return plain;
  return ['@' + cue.text, ...lines].join('\n');
}

/**
 * The elements as text. A parenthetical or dialogue goes under the character before it. An empty dialogue that is not
 * the last element is left out (it would make a blank line and split the script there); one with no character before
 * it is written as its own paragraph (a parenthetical in its brackets) and reads back as action.
 */
export function serializeScript(elements: ScriptElement[]): string {
  const blocks: string[] = [];
  let speech: ScriptElement[] | undefined;
  const endSpeech = () => {
    if (speech) blocks.push(speech.length === 1 ? soloBlock(speech[0]) : speechBlock(speech));
    speech = undefined;
  };
  elements.forEach((e, i) => {
    if (e.kind === 'dialogue' && e.text === '' && i < elements.length - 1) return;
    if (e.kind === 'character') {
      endSpeech();
      speech = [e];
    } else if (speech && IN_SPEECH.has(e.kind)) {
      speech.push(e);
    } else {
      endSpeech();
      blocks.push(soloBlock(e));
    }
  });
  endSpeech();
  return blocks.join('\n\n');
}

// ---- The kind rules, as in Final Draft ----

/** Enter at the end of an element: the kind of the new one that follows. */
export const ENTER_NEXT: Record<Kind, Kind> = {
  scene: 'action',
  action: 'action',
  character: 'dialogue',
  parenthetical: 'dialogue',
  dialogue: 'action',
  transition: 'scene',
};

/** Enter on an empty element: the kind it turns into (no new element). */
export const ENTER_EMPTY: Record<Kind, Kind> = {
  scene: 'action',
  action: 'character',
  character: 'action',
  parenthetical: 'dialogue',
  dialogue: 'action',
  transition: 'scene',
};

/** Tab: the kind the element changes to. Action → Character → Transition → Scene heading → Action; Dialogue ⇄ Parenthetical. */
export const TAB_NEXT: Record<Kind, Kind> = {
  action: 'character',
  character: 'transition',
  transition: 'scene',
  scene: 'action',
  dialogue: 'parenthetical',
  parenthetical: 'dialogue',
};

/** Shift+Tab: back the other way. */
export const TAB_BACK: Record<Kind, Kind> = {
  action: 'scene',
  scene: 'transition',
  transition: 'character',
  character: 'action',
  dialogue: 'parenthetical',
  parenthetical: 'dialogue',
};

/** An element changed to another kind: names, headings and transitions in capitals. */
export function withKind(e: ScriptElement, kind: Kind): ScriptElement {
  return { kind, text: CAPITALS.has(kind) ? upperKeep(e.text) : e.text };
}

// ---- Keys ----

export type EditKey = 'Enter' | 'Tab' | 'ShiftTab' | 'Backspace' | 'Delete' | 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

export interface Edit {
  elements: ScriptElement[];
  /** Where the caret goes: the element and the position in its text. */
  focus: { index: number; caret: number };
}

export interface Caret {
  start: number;
  end: number;
  /** The element fits on one line of the page (so the up and down arrows leave it straight away). */
  oneLine: boolean;
}

const replaceAt = (elements: ScriptElement[], index: number, ...put: ScriptElement[]) => [...elements.slice(0, index), ...put, ...elements.slice(index + 1)];

/**
 * What a key does to the script with the caret in element `index`; undefined when the browser should do its usual thing
 * (typing, moving inside the element).
 */
export function applyKey(elements: ScriptElement[], index: number, key: EditKey, caret: Caret): Edit | undefined {
  const e = elements[index];
  if (!e) throw new Error(`applyKey: there is no element ${index} (the script has ${elements.length})`);
  const collapsed = caret.start === caret.end;
  switch (key) {
    case 'Enter': {
      const before = e.text.slice(0, caret.start);
      const after = e.text.slice(caret.end);
      if (before === '' && after === '') {
        return { elements: replaceAt(elements, index, withKind(e, ENTER_EMPTY[e.kind])), focus: { index, caret: 0 } };
      }
      if (before === '') {
        // At the start of an element: an empty one of the same kind goes in above it.
        return { elements: replaceAt(elements, index, { kind: e.kind, text: '' }, { kind: e.kind, text: after }), focus: { index: index + 1, caret: 0 } };
      }
      const next = withKind({ kind: e.kind, text: after }, ENTER_NEXT[e.kind]);
      return { elements: replaceAt(elements, index, { kind: e.kind, text: before }, next), focus: { index: index + 1, caret: 0 } };
    }
    case 'Tab':
    case 'ShiftTab': {
      const kind = (key === 'Tab' ? TAB_NEXT : TAB_BACK)[e.kind];
      return { elements: replaceAt(elements, index, withKind(e, kind)), focus: { index, caret: caret.end } };
    }
    case 'Backspace': {
      if (!collapsed || caret.start !== 0 || index === 0) return undefined;
      const prev = elements[index - 1];
      const joined = { kind: prev.kind, text: prev.text + (CAPITALS.has(prev.kind) ? upperKeep(e.text) : e.text) };
      return { elements: [...elements.slice(0, index - 1), joined, ...elements.slice(index + 1)], focus: { index: index - 1, caret: prev.text.length } };
    }
    case 'Delete': {
      if (!collapsed || caret.start !== e.text.length || index === elements.length - 1) return undefined;
      const next = elements[index + 1];
      const joined = { kind: e.kind, text: e.text + (CAPITALS.has(e.kind) ? upperKeep(next.text) : next.text) };
      return { elements: [...elements.slice(0, index), joined, ...elements.slice(index + 2)], focus: { index, caret: e.text.length } };
    }
    case 'ArrowUp':
    case 'ArrowLeft': {
      if (!collapsed || index === 0) return undefined;
      const leave = caret.start === 0 || (key === 'ArrowUp' && caret.oneLine);
      if (!leave) return undefined;
      const prev = elements[index - 1];
      return { elements, focus: { index: index - 1, caret: key === 'ArrowUp' && caret.start > 0 ? Math.min(caret.start, prev.text.length) : prev.text.length } };
    }
    case 'ArrowDown':
    case 'ArrowRight': {
      if (!collapsed || index === elements.length - 1) return undefined;
      const leave = caret.start === e.text.length || (key === 'ArrowDown' && caret.oneLine);
      if (!leave) return undefined;
      const next = elements[index + 1];
      return { elements, focus: { index: index + 1, caret: key === 'ArrowDown' && caret.start < e.text.length ? Math.min(caret.start, next.text.length) : 0 } };
    }
  }
}

// ---- Suggestions (Final Draft's SmartType) ----

/**
 * What the element might be finishing, as whole texts to put in its place: a name already used in the script for a
 * character, INT. / EXT. and - DAY / - NIGHT for a scene heading. Empty when there is nothing to offer.
 */
export function suggestions(elements: ScriptElement[], index: number): string[] {
  const e = elements[index];
  if (!e) throw new Error(`suggestions: there is no element ${index} (the script has ${elements.length})`);
  const typed = upperKeep(e.text);
  if (typed.trim() === '') return [];
  if (e.kind === 'character') {
    const names = new Set(elements.filter((o, i) => i !== index && o.kind === 'character' && o.text.trim() !== '').map((o) => upperKeep(o.text.trim())));
    return [...names].filter((n) => n.startsWith(typed) && n !== typed).sort().slice(0, 4);
  }
  if (e.kind === 'scene') {
    const starts = ['INT. ', 'EXT. '].filter((s) => s.startsWith(typed) && s !== typed);
    if (starts.length) return starts;
    const m = /^((?:INT|EXT)\. .*\S)\s+-\s*(\S*)$/u.exec(typed);
    if (!m) return [];
    return ['DAY', 'NIGHT'].filter((t) => t.startsWith(m[2]) && t !== m[2]).map((t) => `${m[1]} - ${t}`);
  }
  return [];
}

// ---- Scenes ----

/** The script's scenes, numbered in order: each scene heading's element index, number and words. */
export function scenes(elements: ScriptElement[]): { index: number; number: number; text: string }[] {
  const out: { index: number; number: number; text: string }[] = [];
  elements.forEach((e, index) => {
    if (e.kind === 'scene') out.push({ index, number: out.length + 1, text: e.text });
  });
  return out;
}

/** The index of the scene (in scenes()) that element `index` is in, or -1 before the first scene heading. */
export function sceneAt(elements: ScriptElement[], index: number): number {
  return scenes(elements).filter((s) => s.index <= index).length - 1;
}

/**
 * A new scene: an empty scene heading at the end of the script, with the caret in it. When the script already ends in
 * an empty element (but a speech's empty dialogue), that element becomes the scene heading instead of leaving it
 * empty above.
 */
export function newScene(elements: ScriptElement[]): Edit {
  const last = elements[elements.length - 1];
  if (last && last.text === '' && last.kind !== 'dialogue' && last.kind !== 'parenthetical') {
    return { elements: replaceAt(elements, elements.length - 1, { kind: 'scene', text: '' }), focus: { index: elements.length - 1, caret: 0 } };
  }
  return { elements: [...elements, { kind: 'scene', text: '' }], focus: { index: elements.length, caret: 0 } };
}
