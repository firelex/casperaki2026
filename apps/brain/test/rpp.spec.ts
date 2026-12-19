import { describe, expect, it } from 'vitest';

import { readme, sectionTimes } from '../src/export/dawExportService.js';
import { buildRpp } from '../src/export/rpp.js';

/** The 4/4 outputs as they were written before the metre (captured from the code before task 14). */
const BEFORE_4_4 = "<REAPER_PROJECT 0.1 \"7.0\" 0\n  TITLE \"Song\"\n  TEMPO 128 4 4\n  SAMPLERATE 44100 0 0\n  MARKER 1 0 \"intro\" 1\n  MARKER 1 7.5 \"\" 1\n  MARKER 2 7.5 \"verse1\" 1\n  MARKER 2 22.5 \"\" 1\n  <TRACK\n    NAME \"Drums\"\n    PEAKCOL 16777471\n    <ITEM\n      POSITION 0\n      LENGTH 200.5\n      NAME \"Drums\"\n      <SOURCE WAVE\n        FILE \"Audio/Drums.wav\"\n      >\n    >\n  >\n  <TRACK\n    NAME \"Bass\"\n    <ITEM\n      POSITION 0\n      LENGTH 200.5\n      NAME \"Bass\"\n      <SOURCE WAVE\n        FILE \"Audio/Bass.wav\"\n      >\n    >\n  >\n  <TRACK\n    NAME \"MIDI (muted)\"\n    ISBUS 1 1\n    MUTESOLO 1 0 0\n  >\n  <TRACK\n    NAME \"Drums (MIDI)\"\n    <ITEM\n      POSITION 0\n      LENGTH 200.5\n      NAME \"Drums\"\n      <SOURCE MIDI\n        FILE \"MIDI/Drums.mid\"\n      >\n    >\n  >\n  <TRACK\n    NAME \"Bass (MIDI)\"\n    ISBUS 2 -1\n    <ITEM\n      POSITION 0\n      LENGTH 200.5\n      NAME \"Bass\"\n      <SOURCE MIDI\n        FILE \"MIDI/Bass.mid\"\n      >\n    >\n  >\n>\n";
const README_BEFORE = { reaper: "T — exported from Casperaki\n\nTempo 100 BPM, 4/4. Length 10.0 s (the last seconds are the effects' tail).\n\nAudio/: one 24-bit WAV per track, each the full song from bar 1, with Casperaki's\neffects and mix level (the stems add up to the reference mix, also included).\nTracks: Bass.\n\nOpen the .RPP file in REAPER. Sections are regions; the muted \"MIDI\" folder holds each part as MIDI.\n\nSections:\n     0.00 s  verse1\n", logic: "T — exported from Casperaki\n\nTempo 100 BPM, 4/4. Length 10.0 s (the last seconds are the effects' tail).\n\nAudio/: one 24-bit WAV per track, each the full song from bar 1, with Casperaki's\neffects and mix level (the stems add up to the reference mix, also included).\nTracks: Bass.\n\nIn Logic Pro:\n  1. New empty project; set the tempo to 100 BPM and the sample rate to 44.1 kHz.\n  2. Drag the .mid file onto the start of the timeline (bar 1): it brings the parts as MIDI\n     and the sections as markers. Replace the instruments as you like.\n  3. Select all files in Audio/ and drag them in at bar 1, \"Create new tracks\".\n\nSections:\n     0.00 s  verse1\n", stems: "T — exported from Casperaki\n\nTempo 100 BPM, 4/4. Length 10.0 s (the last seconds are the effects' tail).\n\nAudio/: one 24-bit WAV per track, each the full song from bar 1, with Casperaki's\neffects and mix level (the stems add up to the reference mix, also included).\nTracks: Bass.\n\nSections:\n     0.00 s  verse1\n" } as const;

describe('buildRpp', () => {
  const rpp = buildRpp({
    title: 'Song',
    bpm: 128,
    timeSignature: '4/4',
    lengthSec: 200.5,
    sections: [
      { name: 'intro', startSec: 0, endSec: 7.5 },
      { name: 'verse1', startSec: 7.5, endSec: 22.5 },
    ],
    stems: [
      { name: 'Drums', file: 'Audio/Drums.wav', color: '#ff0000' },
      { name: 'Bass', file: 'Audio/Bass.wav' },
    ],
    midi: [
      { name: 'Drums', file: 'MIDI/Drums.mid' },
      { name: 'Bass', file: 'MIDI/Bass.mid' },
    ],
  });

  it('writes tempo and the sections as regions', () => {
    expect(rpp.startsWith('<REAPER_PROJECT')).toBe(true);
    expect(rpp).toContain('TEMPO 128 4 4');
    expect(rpp).toContain('MARKER 1 0 "intro" 1');
    expect(rpp).toContain('MARKER 1 7.5 "" 1');
    expect(rpp).toContain('MARKER 2 7.5 "verse1" 1');
  });

  it('writes a track per stem with its file, and a muted MIDI folder', () => {
    expect(rpp).toContain('NAME "Drums"');
    expect(rpp).toContain('FILE "Audio/Drums.wav"');
    expect(rpp).toContain('LENGTH 200.5');
    expect(rpp).toContain(`PEAKCOL ${0x01000000 + 0xff}`); // red: R in the low byte
    expect(rpp).toContain('NAME "MIDI (muted)"');
    expect(rpp).toContain('ISBUS 1 1');
    expect(rpp).toContain('<SOURCE MIDI');
    expect(rpp.trimEnd().endsWith('ISBUS 2 -1\n    <ITEM\n      POSITION 0\n      LENGTH 200.5\n      NAME "Bass"\n      <SOURCE MIDI\n        FILE "MIDI/Bass.mid"\n      >\n    >\n  >\n>')).toBe(true);
    // Balanced blocks.
    expect((rpp.match(/</gu) ?? []).length).toBe((rpp.match(/^\s*>\s*$/gmu) ?? []).length);
  });
});

// Metre (docs/superpowers/plans/2026-12-19-three-four-six-eight, task 14): REAPER's TEMPO line carries the time
// signature; its BPM counts quarter notes in every metre, so the song's bpm goes in as it is and a 6/8 bar (six
// eighths, three quarters) lasts secondsPerBar.
describe('buildRpp in 3/4 and 6/8', () => {
  const base = {
    title: 'Jig',
    bpm: 120,
    lengthSec: 12,
    sections: [{ name: 'verse1', startSec: 0, endSec: 6 }],
    stems: [{ name: 'Keys', file: 'Audio/Keys.wav' }],
    midi: [],
  };

  it('the jig is 6 8 at its quarter-note bpm, the waltz 3 4, common time 4 4', () => {
    expect(buildRpp({ ...base, timeSignature: '6/8' })).toContain('\n  TEMPO 120 6 8\n');
    expect(buildRpp({ ...base, bpm: 96, timeSignature: '3/4' })).toContain('\n  TEMPO 96 3 4\n');
    expect(buildRpp({ ...base, timeSignature: '4/4' })).toContain('\n  TEMPO 120 4 4\n');
  });

  it('a 4/4 project is byte for byte what it was before the metre', () => {
    const rpp = buildRpp({
      title: 'Song',
      bpm: 128,
      timeSignature: '4/4',
      lengthSec: 200.5,
      sections: [
        { name: 'intro', startSec: 0, endSec: 7.5 },
        { name: 'verse1', startSec: 7.5, endSec: 22.5 },
      ],
      stems: [
        { name: 'Drums', file: 'Audio/Drums.wav', color: '#ff0000' },
        { name: 'Bass', file: 'Audio/Bass.wav' },
      ],
      midi: [
        { name: 'Drums', file: 'MIDI/Drums.mid' },
        { name: 'Bass', file: 'MIDI/Bass.mid' },
      ],
    });
    expect(rpp).toBe(BEFORE_4_4);
  });
});

describe('the DAW export in 3/4 and 6/8', () => {
  const jig = { songId: 's', canonical: '{"aiArtifacts":[]}', title: 'Jig', bpm: 120, timeSignature: '6/8' as const, sections: [{ name: 'verse1', bars: 4 }, { name: 'chorus1', bars: 4 }] };

  it('the sections start where the jig\'s bars of three quarter notes put them', () => {
    expect(sectionTimes(jig)).toEqual([
      { name: 'verse1', startSec: 0, endSec: 6 },
      { name: 'chorus1', startSec: 6, endSec: 12 },
    ]);
    expect(sectionTimes({ ...jig, timeSignature: '4/4' })).toEqual([
      { name: 'verse1', startSec: 0, endSec: 8 },
      { name: 'chorus1', startSec: 8, endSec: 16 },
    ]);
  });

  it('the README states 6/8 and the dotted-quarter tempo; the waltz 3/4; common time as before', () => {
    expect(readme(jig, 'reaper', ['Keys'], 12, [])).toContain('Tempo 120 BPM, 6/8 (80 dotted-quarter beats a minute). Length 12.0 s');
    expect(readme({ ...jig, bpm: 96, timeSignature: '3/4' }, 'reaper', ['Keys'], 12, [])).toContain('Tempo 96 BPM, 3/4. Length 12.0 s');
    expect(readme({ ...jig, timeSignature: '4/4' }, 'reaper', ['Keys'], 12, [])).toContain('Tempo 120 BPM, 4/4. Length 12.0 s');
    // Logic: set the time signature too
    expect(readme(jig, 'logic', ['Keys'], 12, [])).toContain('set the tempo to 120 BPM (quarter notes), the time signature to 6/8 and the sample rate to 44.1 kHz.');
  });

  it('a 4/4 README is byte for byte what it was before the metre', () => {
    const song = { songId: 's', canonical: '{"aiArtifacts":[]}', title: 'T', bpm: 100, timeSignature: '4/4' as const, sections: [] };
    for (const [f, text] of [['reaper', README_BEFORE.reaper], ['logic', README_BEFORE.logic], ['stems', README_BEFORE.stems]] as const) expect(readme(song, f, ['Bass'], 10, [{ name: 'verse1', startSec: 0 }])).toBe(text);
  });
});
