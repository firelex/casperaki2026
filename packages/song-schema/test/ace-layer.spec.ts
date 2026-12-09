import { describe, expect, it } from 'vitest';

import { ACE_INSTRUMENT_CAPTIONS, ACE_MIX_TYPES, aceInstrumentOfTrack, aceTrackName, aceTrackOf, rapLineCount } from '../src/ace-layer.js';
import { USER_AUDIO_GROUP_TYPES } from '../src/user-audio.js';

describe('rap (ACE layer)', () => {
  it('raps one line per bar, at least one', () => {
    // a line per bar (owner 2026-11-28: 8 lines in an 8-bar verse, "8-line is it")
    expect(rapLineCount(8)).toBe(8);
    expect(rapLineCount(4)).toBe(4);
    expect(rapLineCount(1)).toBe(1);
    expect(() => rapLineCount(0)).toThrow(/0 bars/u);
  });

  it("is rapped on ACE's vocals track, with no voice to choose", () => {
    expect(aceTrackOf('rap', undefined)).toBe('vocals');
    expect(() => aceTrackOf('rap', 'vocals')).toThrow(/no voice/u);
  });

  it('plays on a track "AI Rap" (songs from before keep their "ACE" tracks, still recognised)', () => {
    expect(aceTrackName('rap', ['AI Rap'])).toBe('AI Rap 2');
    expect(aceTrackName('guitar', [])).toBe('AI Acoustic Guitar');
    expect(aceInstrumentOfTrack('AI Acoustic Guitar 2')).toBe('guitar');
    expect(aceInstrumentOfTrack('ACE Rap 2')).toBe('rap');
    expect(aceInstrumentOfTrack('Rap')).toBe('rap');
    expect(aceInstrumentOfTrack('Rap 2')).toBeUndefined();
  });
});

describe('guitar (ACE layer)', () => {
  it('acoustic and electric guitar are two track types, both played on ACE\'s guitar track', () => {
    expect(aceTrackOf('guitar', undefined)).toBe('guitar');
    expect(aceTrackOf('electricGuitar', undefined)).toBe('guitar');
    expect(aceTrackName('electricGuitar', ['AI Electric Guitar'])).toBe('AI Electric Guitar 2');
    expect(aceInstrumentOfTrack('AI Electric Guitar')).toBe('electricGuitar');
    expect(aceInstrumentOfTrack('AI Acoustic Guitar')).toBe('guitar');
  });

  it('each is described to ACE as what it is (no "acoustic guitar" in front of an electric one)', () => {
    expect(ACE_INSTRUMENT_CAPTIONS.guitar).toBe('acoustic guitar');
    expect(ACE_INSTRUMENT_CAPTIONS.electricGuitar).toBe('electric guitar');
  });

  it('routes to its own mixer group: acoustic guitars or electric guitars', () => {
    expect(ACE_MIX_TYPES.guitar.startsWith('acousticGuitars')).toBe(true);
    expect(ACE_MIX_TYPES.electricGuitar).toBe(USER_AUDIO_GROUP_TYPES.electricGuitars);
  });

  it('guitar tracks made before 2026-12-09 ("AI Guitar", "ACE Guitar 2") are acoustic', () => {
    expect(aceInstrumentOfTrack('AI Guitar')).toBe('guitar');
    expect(aceInstrumentOfTrack('ACE Guitar 2')).toBe('guitar');
  });
});
