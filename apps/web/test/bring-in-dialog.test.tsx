// Bring in from another song… (Plan 2 Task 5): pick one of your other saved songs, then tick its vocals (when it has
// sung takes) and the uploaded tracks to bring in as they are there (the brain's bringIn op). The web tests run in node
// without a DOM: the dialog's body is tested through its markup.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { BringInBody, sourceMaterial, type BringInSource } from '../src/editor/sequencer/BringInDialog';

const projects = [
  { projectId: 'p-nobody', title: 'Nobody knows' },
  { projectId: 'p-boss', title: 'If I was boss' },
];

const html = (source: BringInSource | undefined, vocals: boolean, ticked: string[]) =>
  renderToStaticMarkup(
    createElement(BringInBody, { projects, chosen: source === undefined ? undefined : 'p-nobody', source, vocals, ticked, onChoose: () => {}, onVocals: () => {}, onTick: () => {}, onBring: () => {}, onClose: () => {} }),
  );
const confirm = (markup: string) => /<button[^>]*data-producer="bring-in-confirm"[^>]*>/u.exec(markup)?.[0];

describe('Bring in from another song…', () => {
  it('lists the other songs by title, their project id as the value, nothing to tick before one is picked', () => {
    const none = html(undefined, false, []);
    expect(none).toMatch(/<select[^>]*data-producer="bring-in-song"/u);
    expect([...none.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)</gu)].map((m) => [m[1], m[2]])).toEqual([
      ['', 'Choose a song'],
      ['p-nobody', 'Nobody knows'],
      ['p-boss', 'If I was boss'],
    ]);
    expect(none).not.toContain('bring-in-vocals');
    expect(confirm(none)).toMatch(/\sdisabled=""/u);
  });

  it('once the song is read: a Vocals tick when it has sung takes, one tick per uploaded track; Bring in needs a tick', () => {
    const source: BringInSource = { sung: true, uploads: ['Vocal chops', 'Guitar'] };
    const nothing = html(source, false, []);
    expect(nothing).toMatch(/<label[^>]*data-producer="bring-in-vocals"/u);
    expect([...nothing.matchAll(/data-producer="bring-in-upload" data-producer-key="([^"]+)"/gu)].map((m) => m[1])).toEqual(['Vocal chops', 'Guitar']);
    expect(confirm(nothing)).toMatch(/\sdisabled=""/u);
    expect(confirm(html(source, true, []))).not.toMatch(/\sdisabled=""/u);
    expect(confirm(html(source, false, ['Guitar']))).not.toMatch(/\sdisabled=""/u);
    expect(html({ sung: false, uploads: [] }, false, [])).toContain('has no sung vocals and no uploaded tracks');
    expect(html('loading', false, [])).toContain('Reading');
    expect(html({ error: 'boom' }, false, [])).toContain('boom');
  });

  it('reads what a saved song has to bring in: sung takes, uploaded tracks by name', () => {
    const take = { id: 't', kind: 'soulx-vocal', attachedTo: { scope: 'segment', segment: 'verse1', instrument: 'Vocal' } };
    const upload = (name: string) => ({ id: `u-${name}`, kind: 'user-audio', attachedTo: { scope: 'track', instrument: name, group: 'synths', startSec: 0 }, output: { uri: 'x', durationSeconds: 1 } });
    expect(sourceMaterial({ aiArtifacts: [take, upload('Drop pad'), upload('Guitar')] } as never)).toEqual({ sung: true, uploads: ['Drop pad', 'Guitar'] });
    expect(sourceMaterial({ aiArtifacts: [] } as never)).toEqual({ sung: false, uploads: [] });
  });
});
