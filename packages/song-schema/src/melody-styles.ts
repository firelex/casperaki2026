// The melody styles a new song can be made in, named after what the tune does (docs/superpowers/specs/
// 2026-12-05-melody-styles-design.md). A song without one is in "Catchy hook". No Node here: the web app imports this file.

export const MELODY_STYLES = ['shortAndSweet', 'oneLineLoop', 'growingTune', 'smoothFlow'] as const;
export type MelodyStyle = (typeof MELODY_STYLES)[number];

/** The generator param that records a song's style. */
export const MELODY_STYLE_PARAM = 'melodyStyle';

export const MELODY_STYLE_INFO: Readonly<Record<MelodyStyle | 'catchyHook', { readonly label: string; readonly listenFor: string }>> = {
  catchyHook: { label: 'Catchy hook', listenFor: 'A few notes that come back again and again.' },
  shortAndSweet: { label: 'Short and sweet', listenFor: 'Short phrases with room to breathe between them.' },
  oneLineLoop: { label: 'One-line loop', listenFor: 'One line that keeps coming back with the same tune.' },
  growingTune: { label: 'Growing tune', listenFor: 'A tune that keeps developing instead of repeating.' },
  smoothFlow: { label: 'Smooth flow', listenFor: 'A new tune in each line, with hardly any jumps.' },
};
