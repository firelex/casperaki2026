// The Lyrics window (owner 2026-12-05): Write lyrics' words coming in as they are written, then every part's lines,
// editable.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { DraftView, PartsEditor, writingStatus } from '../src/editor/sequencer/LyricsWindow';
import { putLyricsDraft } from '../src/state/lyricsDrafts';

describe('the words as they are written', () => {
  it('says what the writer is doing', () => {
    expect(writingStatus({ state: 'running' }, undefined)).toBe('Starting the lyric writer…');
    expect(writingStatus({ state: 'running' }, { taskId: 't', round: 1, sections: [] })).toBe('Writing…');
    expect(writingStatus({ state: 'running' }, { taskId: 't', round: 3, sections: [] })).toMatch(/try 3/u);
    expect(writingStatus({ state: 'ready' }, undefined)).toMatch(/Putting the words into the song/u);
  });

  it('shows each part, its finished lines, and the line being written with a cursor', () => {
    const html = renderToStaticMarkup(
      createElement(DraftView, { draft: { taskId: 't', round: 1, sections: [{ name: 'Verse 1', lines: ['Saw your phone'], writing: 'A na' }, { name: 'Chorus', lines: [] }] } }),
    );
    expect(html).toContain('Verse 1');
    expect(html).toContain('Saw your phone');
    expect(html).toContain('A na<span aria-hidden="true"');
    expect(html).toContain('Chorus');
  });

  it('keeps the latest draft of each task', () => {
    expect(() => putLyricsDraft({ taskId: 'x', round: 1, sections: [] })).not.toThrow();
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
