import { describe, expect, it } from 'vitest';

import { currentLines, laneSungNotes, lineFingerprint, sectionFingerprintForLines, vocalTakeFingerprint, STAND_IN_PIANO_TRACK, type AIArtifact } from '@casperaki/song-schema';
import { applyLyricsFirst, LEARN_PIANO_ID, notesAsPiano, orchestrate, previewPiano, STAND_IN_VELOCITY, vocalAsPiano, wordlessMelodyAsPiano } from '../src/index.js';

describe('vocalAsPiano', () => {
  it('plays a sung part on an acoustic piano: same pitches and lengths', () => {
    const full = orchestrate({ genre: 'brightPop', key: 'E', bpm: 110, seed: 'vocal-piano' });
    const seg = full.songStructure.find((s) => s.name === 'chorus1')!;
    const def = full.instrumentDefinitions.find((d) => d.name === 'Vocal')!;
    const vocal = full.arrangement['chorus1']!.overrides['Vocal']!;
    const preview = {
      ...full,
      songStructure: [seg],
      arrangement: { chorus1: { ...full.arrangement['chorus1']!, instruments: { Vocal: true }, overrides: { Vocal: vocal }, signalProcessors: {} } },
      instrumentDefinitions: [def],
    };
    const { song, piano } = vocalAsPiano(preview, 'Vocal');
    expect(piano.lowLevel).toBe('keysAcousticPiano');
    expect(song.instrumentDefinitions).toHaveLength(1);
    expect(song.instrumentDefinitions[0]!.name).toBe('Keys');
    const sung = vocal.bars!.flatMap((b) => Object.values(b.notes ?? {}).flat()) as { note: number; duration: number }[];
    const played = song.arrangement['chorus1']!.overrides['Keys']!.bars!.flatMap((b) => Object.values(b.notes ?? {}).flat()) as { type: string; note: number; duration: number }[];
    expect(played.map((e) => [e.type, e.note, e.duration])).toEqual(sung.map((e) => ['note', e.note, e.duration]));
    expect(() => vocalAsPiano(full, 'Vocal')).toThrow(/only the track/);
  });
});

// Owner 2026-11-28: "When I have a melody but no lyrics, can the same piano sound that plays the vocals solo in the
// details view play it over the song with the rest of the instruments?"
describe('wordlessMelodyAsPiano (playback of a melody without lyrics)', () => {
  const full = orchestrate({ genre: 'brightPop', key: 'E', bpm: 110, seed: 'vocal-piano' });
  const events = (song: typeof full, track: string) =>
    Object.values(song.arrangement).flatMap((a) => (a.overrides[track]?.bars ?? []).flatMap((b) => Object.values(b.notes ?? {}).flat())) as { type: string; note: number; duration: number }[];

  const asPiano = (song: typeof full) => events(song, 'Vocal').map((e) => ['note', e.note, e.duration, STAND_IN_VELOCITY]);
  const standIn = (song: typeof full) => events(song, STAND_IN_PIANO_TRACK).map((e) => [e.type, e.note, e.duration, (e as { velocity?: number }).velocity]);

  // Owner 2026-12-08: "Maybe the stand-in vocals should get their own lane."
  it('a track of its own plays the lead notes firmly on the preview piano; the lead and every other track stay as they were', () => {
    const out = wordlessMelodyAsPiano(full);
    const def = out.instrumentDefinitions.find((d) => d.name === STAND_IN_PIANO_TRACK)!;
    expect(def.id).toBe(LEARN_PIANO_ID);
    expect(def.lowLevelType).toBe('keysAcousticPiano');
    expect(standIn(out)).toEqual(asPiano(full));
    for (const d of full.instrumentDefinitions) {
      expect(out.instrumentDefinitions.find((x) => x.name === d.name)).toEqual(d);
      expect(events(out, d.name)).toEqual(events(full, d.name));
    }
    for (const [name, a] of Object.entries(out.arrangement)) {
      expect(a.instruments[STAND_IN_PIANO_TRACK]).toBe((full.arrangement[name]!.overrides['Vocal']?.bars ?? []).some((b) => Object.keys(b.notes ?? {}).length > 0));
    }
  });

  const lyrics = {
    verse: ['Met you at the corner store', 'A name I do not know', 'You said it was nothing', 'But I could see it show'],
    chorus: ['Hold me closer in the light', 'We could stay up all the night', 'Every heartbeat feels so right', 'Hold me closer hold me tight'],
  };
  const sha = (c: string) => c.repeat(64);
  const takeOn = (song: typeof full, segment: string, o: { fresh: boolean; muted?: boolean }) => ({
    id: `take-${segment}`,
    kind: 'soulx-vocal' as const,
    modelId: 'soulx',
    modelVersion: 'v1',
    conditioning: { hashes: [o.fresh ? vocalTakeFingerprint(song, segment, 'Vocal') : sha('0')] },
    output: { uri: `takes/${segment}.wav`, sha256: sha('a') },
    attachedTo: { scope: 'segment' as const, segment, instrument: 'Vocal' },
    ...(o.muted ? { muted: true } : {}),
  });
  const pianoSections = (song: typeof full) =>
    Object.entries(song.arrangement).filter(([, a]) => a.instruments[STAND_IN_PIANO_TRACK] === true).map(([n]) => n);

  // Owner 2026-12-07 ("If I could be boss": lyrics written, nothing sung, "I can't hear the piano lead").
  it('a melody with lyrics but not yet sung plays on the piano too', () => {
    const withWords = applyLyricsFirst(full, lyrics);
    const out = wordlessMelodyAsPiano(withWords);
    expect(standIn(out)).toEqual(asPiano(withWords));
  });

  it('a section with a sung take that still fits (muted too) has no piano; a stale take does not count', () => {
    const withWords = applyLyricsFirst(full, lyrics);
    const sections = Object.keys(withWords.arrangement).filter((n) => (withWords.arrangement[n]!.overrides['Vocal']?.bars ?? []).length > 0);
    const [sung, muted, stale, ...rest] = sections;
    const song = { ...withWords, aiArtifacts: [takeOn(withWords, sung!, { fresh: true }), takeOn(withWords, muted!, { fresh: true, muted: true }), takeOn(withWords, stale!, { fresh: false })] };
    const playing = pianoSections(wordlessMelodyAsPiano(song));
    expect(playing).not.toContain(sung);
    expect(playing).not.toContain(muted);
    expect(playing).toContain(stale);
    for (const r of rest) expect(playing).toContain(r);
  });

  // Line takes (docs/superpowers/specs/2026-12-11-line-takes-design.md): only the out-of-date line goes back to the piano.
  it('a take with one out-of-date line: the piano plays only that line in its section; a stale take (tempo) the whole section', () => {
    const withWords = applyLyricsFirst(full, lyrics);
    const seg = Object.keys(withWords.arrangement).find((n) => currentLines(withWords, n).length >= 3)!;
    const lines = currentLines(withWords, seg);
    const take = {
      id: 'lines', kind: 'soulx-vocal', modelId: 'soulx', modelVersion: 'v1',
      conditioning: { hashes: [sectionFingerprintForLines(withWords, seg, 'Vocal')] },
      output: { uri: 'vocal-take:x.ogg', sha256: sha('a') },
      attachedTo: { scope: 'segment', segment: seg, instrument: 'Vocal' },
      lines: lines.map((l, index) => ({ index, startBeat: l.startBeat, endBeat: l.endBeat, fingerprint: lineFingerprint(l.notes), fitTo: l.fitTo, uri: 'vocal-take:y.wav', sha256: sha('b'), startSample: 0, sampleRate: 24000 })),
      gainDb: 0,
      singerId: 's1',
    } as unknown as AIArtifact;
    const song = structuredClone({ ...withWords, aiArtifacts: [take] });
    expect(pianoSections(wordlessMelodyAsPiano(song))).not.toContain(seg);
    // raise every note of line 1 a tone (its notes as written: the lane's notes in order, as the lines group the sung ones)
    const from = lines[0]!.notes.length;
    const line1 = laneSungNotes(withWords, seg, 'Vocal').slice(from, from + lines[1]!.notes.length);
    const starts = new Set(line1.map((n) => n.start));
    const bars = song.arrangement[seg]!.overrides['Vocal']!.bars as unknown as { notes?: Record<string, { type: string; note: number }[]> }[];
    bars.forEach((b, bi) => {
      for (const [k, evs] of Object.entries(b.notes ?? {})) for (const e of evs) if (e.type === 'vocalNote' && starts.has(bi * 4 + Number.parseFloat(k))) e.note += 2;
    });
    const out = wordlessMelodyAsPiano(song);
    expect(pianoSections(out)).toContain(seg);
    const played = (out.arrangement[seg]!.overrides[STAND_IN_PIANO_TRACK]!.bars as unknown as { notes?: Record<string, { note: number }[]> }[])
      .flatMap((b, bi) => Object.entries(b.notes ?? {}).flatMap(([k, evs]) => evs.map((e) => [bi * 4 + Number.parseFloat(k), e.note])));
    expect(played).toEqual(line1.map((n) => [n.start, n.midi + 2]));
    // tempo changed: the whole take is stale and the whole section plays on the piano
    const slower = wordlessMelodyAsPiano({ ...song, bpm: song.bpm + 5 });
    const all = (slower.arrangement[seg]!.overrides[STAND_IN_PIANO_TRACK]!.bars as unknown as { notes?: Record<string, unknown[]> }[]).flatMap((b) => Object.values(b.notes ?? {}).flat());
    expect(all).toHaveLength(lines.flatMap((l) => l.notes).length);
  });

  it('a song whose every section is sung is left as it is', () => {
    const withWords = applyLyricsFirst(full, lyrics);
    const sections = Object.keys(withWords.arrangement).filter((n) => (withWords.arrangement[n]!.overrides['Vocal']?.bars ?? []).some((b) => Object.keys(b.notes ?? {}).length > 0));
    const song = { ...withWords, aiArtifacts: sections.map((n) => takeOn(withWords, n, { fresh: true })) };
    expect(wordlessMelodyAsPiano(song)).toBe(song);
  });

  it('a song without a lead melody is left as it is', () => {
    const noVocal = { ...full, instrumentDefinitions: full.instrumentDefinitions.filter((d) => d.name !== 'Vocal') };
    expect(wordlessMelodyAsPiano(noVocal)).toBe(noVocal);
  });
});

// Owner 2026-11-29: "pick a different piano sound - something less synthesizer-y"; Learn plays every part on a grand.
describe('the learn piano', () => {
  it('is the concert grand (Basic Concert D), whatever the style', () => {
    expect(previewPiano().id).toBe(LEARN_PIANO_ID);
    expect(previewPiano().lowLevel).toBe('keysAcousticPiano');
  });

  it('notesAsPiano plays any notes of one section on the grand, bar by bar', () => {
    const full = orchestrate({ genre: 'brightPop', key: 'E', bpm: 110, seed: 'vocal-piano' });
    const seg = full.songStructure.find((s) => s.name === 'chorus1')!;
    const preview = { ...full, songStructure: [seg], arrangement: { chorus1: full.arrangement['chorus1']! }, instrumentDefinitions: [full.instrumentDefinitions[0]!] };
    const { song, piano } = notesAsPiano(preview, [
      { pitch: 64, start: 0, length: 1 },
      { pitch: 68, start: 0, length: 1 },
      { pitch: 71, start: 5.5, length: 0.5 },
    ]);
    expect(piano.id).toBe(LEARN_PIANO_ID);
    expect(song.instrumentDefinitions.map((d) => d.name)).toEqual(['Keys']);
    const bars = song.arrangement['chorus1']!.overrides['Keys']!.bars!;
    expect(bars).toHaveLength(seg.bars.length);
    expect(bars[0]!.notes).toEqual({ '0.0': [{ type: 'note', note: 64, duration: 1 }, { type: 'note', note: 68, duration: 1 }] });
    expect(bars[1]!.notes).toEqual({ '1.5': [{ type: 'note', note: 71, duration: 0.5 }] });
    expect(song.arrangement['chorus1']!.instruments).toEqual({ Keys: true });
    expect(() => notesAsPiano(preview, [])).toThrow(/no notes/);
  });
});
