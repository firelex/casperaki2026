// Drum pattern… (owner 2026-12-13): the generator's drum overrides a section can be given by hand. The ids are the
// brain's (packages/arrangement DRUM_PATTERN_CHOICES); a test keeps the two lists the same.

export const DRUM_PATTERNS = [
  { id: 'plain', label: 'The track’s pattern', hint: 'no override' },
  { id: 'fourOnTheFloorBassDrum', label: 'Four on the floor', hint: 'a kick on every beat' },
  { id: 'fourOnTheFloorBassDrumAndHandClap', label: 'Four on the floor + clap', hint: '' },
  { id: 'oneOnTheFloorBassDrum', label: 'One on the floor', hint: 'a kick on the bar' },
  { id: 'oneOnTheFloorBassDrumAndHandClap', label: 'One on the floor + clap', hint: '' },
  { id: 'bassDrumOnly', label: 'Bass drum only', hint: '' },
  { id: 'noBassDrum', label: 'No bass drum', hint: '' },
  { id: 'bassDrumAndSnareDrumOnly', label: 'Bass drum + snare only', hint: '' },
  { id: 'hiHatOnly', label: 'Hi-hat only', hint: '' },
  { id: 'percussionOnly', label: 'Percussion only', hint: '' },
  { id: 'secondaryPattern', label: 'A second pattern', hint: 'another groove' },
] as const;

export type DrumPatternChoice = (typeof DRUM_PATTERNS)[number]['id'];
