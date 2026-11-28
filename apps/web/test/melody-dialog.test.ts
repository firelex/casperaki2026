import { describe, expect, it } from 'vitest';

import { melodyTypeLabel, melodyTypesOf } from '../src/editor/sequencer/MelodyDialog';

// Owner 2026-11-28: Write melody asks which sections (it had overwritten the whole melody).
describe('Write melody\'s section picker', () => {
  it('lists each kind of sung section once, in song order', () => {
    expect(melodyTypesOf(['verse1', 'preChorus1', 'chorus1', 'verse2', 'chorus2', 'bridge1', 'chorus3'])).toEqual(['verse', 'preChorus', 'chorus', 'bridge']);
  });
  it('names them in plain words', () => {
    expect(['verse', 'preChorus', 'chorus', 'bridge'].map(melodyTypeLabel)).toEqual(['Verses', 'Pre-choruses', 'Choruses', 'Bridges']);
  });
});

describe('All and None in the section pickers (owner 2026-11-28)', () => {
  it('renders the two buttons, each calling its own action', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { AllNone } = await import('../src/editor/sequencer/AllNone');
    const calls: string[] = [];
    const el = AllNone({ onAll: () => calls.push('all'), onNone: () => calls.push('none') });
    expect(renderToStaticMarkup(createElement(() => el))).toMatch(/>All<\/button>.*>None<\/button>/u);
    const buttons = (el.props.children as { props: { onClick(): void } }[]);
    buttons[0]!.props.onClick();
    buttons[1]!.props.onClick();
    expect(calls).toEqual(['all', 'none']);
  });
});
