// ACE layers (docs/superpowers/specs/2026-11-25-ace-layer-design.md): one extra instrument part that ACE-Step's
// "lego" task plays over the song as it is, stored per section like sung takes and played on an audio-only track
// named "ACE <Instrument>" ("ACE Guitar", a second one "ACE Guitar 2"). No node imports: browsers import this file.

/** The AI artifact kind of an ACE layer's section clip. */
export const ACE_LAYER_KIND = 'ace-step-conditioned';

/** The parts ACE lego can add (its track names; percussion and drums copy the song's own drums, bass and vocals
 *  are the song's own lanes). */
export const ACE_INSTRUMENTS = ['guitar', 'electricGuitar', 'strings', 'brass', 'woodwinds', 'keyboard', 'electricPiano', 'organ', 'synth', 'synthPad', 'synthArp', 'synthPluck', 'fx', 'backing_vocals', 'adlibs', 'rap'] as const;
export type AceInstrument = (typeof ACE_INSTRUMENTS)[number];

export const ACE_INSTRUMENT_LABELS: Readonly<Record<AceInstrument, string>> = {
  guitar: 'Acoustic Guitar',
  electricGuitar: 'Electric Guitar',
  strings: 'Strings',
  brass: 'Brass',
  woodwinds: 'Woodwinds',
  keyboard: 'Piano',
  electricPiano: 'Electric Piano',
  organ: 'Organ',
  synth: 'Lead Synth',
  synthPad: 'Synth Pad',
  synthArp: 'Arp Synth',
  synthPluck: 'Plucked Synth',
  fx: 'Effects',
  backing_vocals: 'Backing Vocals',
  adlibs: 'Ad-libs',
  rap: 'Rap',
};

/** The plain description ACE is given for each part (the user's style words are added to it). */
export const ACE_INSTRUMENT_CAPTIONS: Readonly<Record<AceInstrument, string>> = {
  guitar: 'acoustic guitar',
  electricGuitar: 'electric guitar',
  strings: 'warm string section',
  brass: 'brass section',
  woodwinds: 'woodwinds',
  keyboard: 'piano',
  electricPiano: 'electric piano',
  organ: 'organ',
  synth: 'lead synthesizer',
  synthPad: 'synthesizer pad, sustained chords',
  synthArp: 'arpeggiated synthesizer',
  synthPluck: 'plucked synthesizer',
  fx: 'atmospheric sound effects',
  backing_vocals: 'backing vocals',
  adlibs: 'vocal ad-libs and runs answering the lead singer',
  // Asked for the voice alone (owner, 2026-11-27: "a prompt that minimizes the backing track"); every take is separated anyway.
  rap: 'rap vocals, a cappella, dry studio vocal only, no instruments, no beat, no reverb, close-miked',
};

/** The engine instrument type an ACE layer's clips are mixed as (its level and effect sends in mix-config.json): the
 *  type of the ACE track chosen decides the mixer group the layer is routed to (owner 2026-12-09: an electric guitar
 *  layer goes to the electric guitars group, like the song's own electric guitars). */
export const ACE_MIX_TYPES: Readonly<Record<AceInstrument, string>> = {
  guitar: 'acousticGuitarsSteelStereo',
  electricGuitar: 'electricGuitarsStratDriveStereo',
  strings: 'popHighStringsLegato',
  brass: 'popBrassBrightBrassSectionLegato',
  woodwinds: 'orchestralWoodwindsLegato',
  keyboard: 'keysAcousticPiano',
  electricPiano: 'keysElectronicPiano',
  organ: 'keysOrgan',
  synth: 'leadSynthsSoft',
  synthPad: 'synthsSoftPad',
  synthArp: 'synthsArpeggiated',
  synthPluck: 'synthsPlucked',
  fx: 'fxAtmosphere',
  backing_vocals: 'vocalsLaSinger',
  adlibs: 'vocalsLaSinger',
  rap: 'vocalsLaSinger',
};

/** Ad-libs (owner, 2026-11-25): sung by ACE on one of its singing tracks, with the user's words under every chorus,
 *  kept only in the song's final chorus(es). */
/** The tracks an AI track hears by default (Add AI track's "Drums and chords"; owner 2026-12-05: "just give ACE the
 *  harmonies and the drum track"): the drums, the bass and the chord parts, by their track names without a number
 *  ("Keys 2" is Keys). */
export const CHORD_AND_DRUM_TRACKS: readonly string[] = ['Drums', 'Bass', 'Keys', 'Pad', 'Guitar', 'PopStrings'];
/** Whether a track is one of CHORD_AND_DRUM_TRACKS. */
export function isChordOrDrumTrack(track: string): boolean {
  return CHORD_AND_DRUM_TRACKS.includes(track.replace(/\s+\d+$/u, ''));
}
/** What Add AI track's track list calls the song's risers, impacts and sweeps (transition effects: no track of their
 *  own); the drum fills and crashes go with the drums. */
export const TRANSITION_EFFECTS_TRACK = 'Risers and impacts';

export const ACE_ADLIB_VOICES = ['backing_vocals', 'vocals'] as const;
export type AceAdlibVoice = (typeof ACE_ADLIB_VOICES)[number];
export const ACE_ADLIB_DEFAULT_WORDS = '(oh yeah)\n(ooh, ooh)\n(hey!)\n(come on)';
export const ACE_ADLIB_DEFAULT_STYLE = 'female soulful pop ad-libs, call and response';

/** Rap (docs/superpowers/specs/2026-11-28-rap-like-singing-design.md): ACE raps one short line per bar (owner
 *  2026-11-28: a line per two bars was "a tad slow"; 8 lines in an 8-bar verse, "8-line is it"). */
export const RAP_BARS_PER_LINE = 1;
export const RAP_DEFAULT_STYLE = 'male rap vocals, fast high-energy hip hop flow';

/** The lines a section of `bars` bars raps (at least one). */
export function rapLineCount(bars: number): number {
  if (!(bars > 0)) throw new Error(`rapLineCount: a section has ${bars} bars`);
  return Math.max(1, Math.round(bars / RAP_BARS_PER_LINE));
}

/** ACE's own track for the track types that share one (ACE has one guitar, one keyboard and one synth track; which kind
 *  is in the caption, ACE_INSTRUMENT_CAPTIONS). Any other type is played on the ACE track of its own name. */
const ACE_STEMS: Partial<Readonly<Record<AceInstrument, string>>> = {
  electricGuitar: 'guitar',
  electricPiano: 'keyboard',
  organ: 'keyboard',
  synthPad: 'synth',
  synthArp: 'synth',
  synthPluck: 'synth',
};

/** The ACE track that plays a part: the instrument's own or the one it shares (ACE_STEMS), except ad-libs (sung on the
 *  chosen voice's track) and rap (ACE's lead vocals track). */
export function aceTrackOf(instrument: AceInstrument, voice: AceAdlibVoice | undefined): string {
  if (instrument === 'rap') {
    if (voice) throw new Error('aceTrackOf: rap takes no voice (it is rapped on the vocals track)');
    return 'vocals';
  }
  if (instrument === 'adlibs') {
    if (!voice) throw new Error('aceTrackOf: ad-libs need a voice (backing_vocals or vocals)');
    return voice;
  }
  if (voice) throw new Error(`aceTrackOf: only ad-libs take a voice, not ${instrument}`);
  return ACE_STEMS[instrument] ?? instrument;
}

/** The song's final chorus(es): the run of chorus sections at the end of the song (after the last section of another
 *  kind, intros and outros aside). Names, in order; empty when the song ends in no chorus. */
export function finalChoruses(sections: readonly string[]): string[] {
  const kind = (n: string) => (/^[A-Za-z]+/u.exec(n)?.[0] ?? n);
  const out: string[] = [];
  for (let i = sections.length - 1; i >= 0; i--) {
    const k = kind(sections[i]!);
    if (k === 'outro' && out.length === 0) continue;
    if (k !== 'chorus') break;
    out.unshift(sections[i]!);
  }
  return out;
}

/** The name a new AI track takes: "AI <Instrument>", numbered after the first when the name is taken (owner
 *  2026-11-28: "ACE should be referred to as AI throughout"; songs made before keep their "ACE <Instrument>" tracks). */
export function aceTrackName(instrument: AceInstrument, taken: readonly string[]): string {
  const base = `AI ${ACE_INSTRUMENT_LABELS[instrument]}`;
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base} ${n}`)) return `${base} ${n}`;
}

/** The track rap lands on (docs/superpowers/specs/2026-11-28-rap-like-singing-design.md); songs rapped before
 *  2026-11-28 have theirs on "ACE Rap". */
export const RAP_TRACK = 'Rap';

/** Track names from before 2026-12-09, when guitar, keys and synth were split into kinds: "AI Guitar" is an acoustic
 *  guitar, "AI Keys" a piano, "AI Synth" a lead synth (what they were mixed as). */
const OLD_TRACK_LABELS: Readonly<Record<string, AceInstrument>> = { Guitar: 'guitar', Keys: 'keyboard', Synth: 'synth' };

/** The instrument of an ACE layer track ("ACE Guitar 2" → guitar; "Rap" → rap), or undefined for any other track. */
export function aceInstrumentOfTrack(track: string): AceInstrument | undefined {
  if (track === RAP_TRACK) return 'rap';
  const m = /^(?:AI|ACE) (.+?)(?: \d+)?$/u.exec(track);
  if (!m) return undefined;
  return OLD_TRACK_LABELS[m[1]!] ?? ACE_INSTRUMENTS.find((i) => ACE_INSTRUMENT_LABELS[i] === m[1]);
}
