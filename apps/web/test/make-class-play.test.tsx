// make·words's class plays (write/ClassPlay.tsx, api/classPlays.ts): the whole play as one script for export, what a
// writer typed while a save crossed another's kept after the conflict, who sees the class play, and how the left
// panel and a scene read.

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { isSchoolUser, mergeAfterConflict, playText } from '../src/api/classPlays';
import { ClassPlayList, ScriptView } from '../src/pages/make/write/ClassPlay';

describe('class plays in make·words', () => {
  it('exports the scenes in order as one script, leaving out empty ones', () => {
    expect(playText({ scenes: [{ text: 'INT. A - DAY\n\n' }, { text: '  ' }, { text: 'EXT. B - NIGHT' }] as never })).toBe('INT. A - DAY\n\nEXT. B - NIGHT');
  });

  it('keeps what the writer typed while their save crossed another’s', () => {
    const kept = 'AMY’S\n\n!=== line ===\n\nBEN’S';
    expect(mergeAfterConflict(kept, 'BEN’S', 'BEN’S')).toBe(kept);
    expect(mergeAfterConflict(kept, 'BEN’S', 'BEN’S AND MORE')).toBe('AMY’S\n\n!=== line ===\n\nBEN’S AND MORE');
    // A kept text that does not end with what was sent is taken as it is.
    expect(mergeAfterConflict('SOMETHING ELSE', 'BEN’S', 'BEN’S AND MORE')).toBe('SOMETHING ELSE');
  });

  it('is for school pupils and teachers only', () => {
    expect(isSchoolUser('gateway:p.tidal-fox-42')).toBe(true);
    expect(isSchoolUser('gateway:t.abc123')).toBe(true);
    for (const id of ['gateway:c.tidal-fox-42', 'gateway:f.abc', 'gateway:mathias', 'demo-user', undefined]) expect(isSchoolUser(id)).toBe(false);
  });

  it('lists the class’s plays with the pupil’s own and open scenes, and offers a new one to teachers only', () => {
    const list = { me: { kind: 'pupil' as const, login: 'p.amy', name: 'Amy' }, classes: [], plays: [{ id: 'x', title: 'The Lighthouse', classId: 'c', className: 'Robins', locked: false, updatedAt: 0, scenes: 3, mine: 1, open: 1 }] };
    const pupil = renderToStaticMarkup(createElement(ClassPlayList, { list, error: null, openId: null, onOpen: () => undefined, onNew: null }));
    expect(pupil).toContain('Our class play');
    expect(pupil).toContain('The Lighthouse');
    expect(pupil).toContain('3 scenes · 1 yours · 1 open');
    expect(pupil).not.toContain('New class play');
    const teacher = renderToStaticMarkup(createElement(ClassPlayList, { list: { ...list, me: { ...list.me, kind: 'teacher' } }, error: null, openId: null, onOpen: () => undefined, onNew: () => undefined }));
    expect(teacher).toContain('+ New class play');
    expect(teacher).toContain('Robins · 3 scenes');
    expect(renderToStaticMarkup(createElement(ClassPlayList, { list: null, error: 'no answer', openId: null, onOpen: () => undefined, onNew: null }))).toContain('could not be loaded: no answer');
  });

  it('shows a scene as the script editor sets it out, read-only', () => {
    const html = renderToStaticMarkup(createElement(ScriptView, { text: 'INT. LIGHTHOUSE - NIGHT\n\nGRAN\n(quietly)\nWhere is the cat?' }));
    expect(html).toContain('script-el script-scene');
    expect(html).toContain('script-el script-character');
    expect(html).toContain('(quietly)');
    expect(html).toContain('Where is the cat?');
    expect(html).not.toContain('<textarea');
    expect(renderToStaticMarkup(createElement(ScriptView, { text: '' }))).toContain('Nothing written yet.');
  });
});
