// The Lyrics window (owner 2026-12-05): Write lyrics' words coming in as they are written, then every part's lines,
// editable.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { DraftView, PartsEditor, ReasoningView, shownTab, writingStatus } from '../src/editor/sequencer/LyricsWindow';
import { putLyricsDraft } from '../src/state/lyricsDrafts';

describe('the words as they are written', () => {
  it('says what the writer is doing', () => {
    expect(writingStatus({ state: 'running' }, undefined)).toBe('Starting the lyric writer…');
    // Before the words come, the model is thinking (owner 2026-12-11: "you think it froze").
    expect(writingStatus({ state: 'running' }, { taskId: 't', round: 1, sections: [], reasoning: ['The child'] })).toBe('Thinking…');
    expect(writingStatus({ state: 'running' }, { taskId: 't', round: 1, sections: [{ name: 'Verse', lines: [] }], reasoning: [] })).toBe('Writing…');
    expect(writingStatus({ state: 'running' }, { taskId: 't', round: 3, sections: [], reasoning: [] })).toMatch(/Thinking.*try 3/u);
    expect(writingStatus({ state: 'running' }, { taskId: 't', round: 3, sections: [{ name: 'Verse', lines: [] }], reasoning: [] })).toMatch(/Fixing.*try 3/u);
    expect(writingStatus({ state: 'ready' }, undefined)).toMatch(/Putting the words into the song/u);
  });

  it('shows each part, its finished lines, and the line being written with a cursor', () => {
    const html = renderToStaticMarkup(
      createElement(DraftView, { draft: { taskId: 't', round: 1, sections: [{ name: 'Verse 1', lines: ['Saw your phone'], writing: 'A na' }, { name: 'Chorus', lines: [] }], reasoning: [] } }),
    );
    expect(html).toContain('Verse 1');
    expect(html).toContain('Saw your phone');
    expect(html).toContain('A na<span aria-hidden="true"');
    expect(html).toContain('Chorus');
  });

  it('shows the reasoning in its own tab, whole, one block per answer (owner 2026-12-11)', () => {
    const html = renderToStaticMarkup(createElement(ReasoningView, { answers: ["The child dreams of dad's chair", '', 'Line 3 repeats line 1'], live: true }));
    expect(html).toContain('The lyric writer&#x27;s reasoning');
    expect(html).toContain('First draft');
    expect(html).toContain('The child dreams of dad&#x27;s chair');
    expect(html).toContain('Try 3: the lines the checks refused');
    expect(html).not.toContain('Try 2');
    expect(html).toContain('overflow-y-auto');
    expect(renderToStaticMarkup(createElement(ReasoningView, { answers: [], live: false }))).toContain('No reasoning was kept');
    // markdown, drawn as such
    const md = renderToStaticMarkup(createElement(ReasoningView, { answers: ['**Plan**\n\n- rhyme 2 and 4\n- title in line 1'], live: false }));
    expect(md).toMatch(/<strong[^>]*>Plan<\/strong>/u);
    expect(md).toMatch(/<li[^>]*>rhyme 2 and 4<\/li>/u);
  });

  it('opens on Reasoning while the writer thinks, then on Lyrics; a picked tab stays', () => {
    expect(shownTab(undefined, true, undefined)).toBe('reasoning');
    expect(shownTab(undefined, true, { taskId: 't', round: 1, sections: [], reasoning: ['x'] })).toBe('reasoning');
    expect(shownTab(undefined, true, { taskId: 't', round: 1, sections: [{ name: 'Verse', lines: [] }], reasoning: ['x'] })).toBe('lyrics');
    expect(shownTab(undefined, false, undefined)).toBe('lyrics');
    expect(shownTab('reasoning', false, undefined)).toBe('reasoning');
    expect(shownTab('lyrics', true, undefined)).toBe('lyrics');
  });

  it('keeps the latest draft of each task', () => {
    expect(() => putLyricsDraft({ taskId: 'x', round: 1, sections: [], reasoning: [] })).not.toThrow();
  });
});

describe('the lines, editable', () => {
  it('one input per line, labelled with its part and number; a line with no words says so', () => {
    const html = renderToStaticMarkup(
      createElement(PartsEditor, {
        parts: [{ part: 'chorus', type: 'chorus', label: 'Chorus', section: 'chorus1', lines: ['Take me home tonight', ''] }],
        busy: false,
        onSaveLine: () => {},
      }),
    );
    expect(html).toContain('aria-label="Chorus, line 1"');
    expect(html).toContain('value="Take me home tonight"');
    expect(html).toContain('aria-label="Chorus, line 2"');
    expect(html).toContain('placeholder="no words yet"');
  });
});
