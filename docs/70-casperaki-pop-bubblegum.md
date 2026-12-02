# 70 — Casperaki Pop – Bubblegum

Owner, 2026-12-02: "Let's create a blueprint for another style" from Kim Petras' "Heart to Break", "call it Casperaki
pop - bubblegum", "also look at synth pattern, etc." Like Casperaki Pop (docs/69), the style imitates the reference
song; nothing of the recording is used (no audio, melody or lyrics). The recipe is `casperakiPopBubblegum` in
`packages/song-schema/src/genres.ts`.

## How it was measured

As in docs/69: yt-dlp, Demucs htdemucs_ft four-stem split, Beat This! beats. Beat This! found the beats (109 BPM,
0.55 s apart) but put many downbeats in the wrong place, so the bar grid was fitted to every 4th beat counted from the
first downbeat; the hits then sit 2-4 ms from the grid. Scripts: `packages/arrangement/scripts/drum-reference/`
(`measure_hits.py`, `regrid.py`, `show.py`, `fold.py`, `arrangement.py`); the synth and bass rhythms per 16th from the
`other` and `bass` stems (onset strength, level, chroma, pYIN).

## What the song does

| | Measured |
|---|---|
| Tempo, loudness | 109 BPM, -7.2 LUFS; the spectrum leans to the bass (20-120 Hz loudest) |
| Chords | One loop all song, IV–V–I–vi (E–F#–B–G#m in B major); the verses sit on B, with B on top of every synth chord |
| Structure (bars) | intro 2, verse 8, pre-chorus 8, chorus 16, verse 8, pre-chorus 8, chorus 16, post-chorus drop 8 (synths out: drums, bass, vocal chops), breakdown 4 (no drums or bass: pad and voice), build 8 (kick and bass back about 12 dB down, rising, the last 2 bars stopped), last chorus 16, outro 3 |
| Kick | Every beat, every section with drums |
| Snare / clap | 2 and 4 (7-10 dB more 300 Hz-2.5 kHz there than on 1 and 3) |
| Hats | None in verse and pre-chorus; chorus 16ths: every beat and & (100%), the "a" 64-85%, the "e" 21-60% |
| Drop | The chorus groove with snare fills (16ths through beat 4, or 8ths over 3 and 4) |
| Bass | One sub note a bar (median MIDI 32) on the chord root, pushed in on the "e" of beat 4 of the bar before and held into beat 2, then silent; slides into some notes |
| Pump | Bass about 12 dB down an eighth of a beat after every kick, back by the next beat; synths about 6 dB. None in the breakdown |
| Synths | Held chords pumping on the beat; a 16th pluck or arpeggio in the chorus; an unpumped pad in the breakdown |
| Vocals | Rest at the end of every 4 bars (about 10 dB down in the verse's 4th bars, 4-5 dB in the chorus's) |

## Built into the recipe (2026-12-02)

- **Structure**: the song's sections, `structure` (the drop is the bridge, the breakdown the break, the build a third
  pre-chorus).
- **Chords**: `chordLoop` IV–V–I–vi, the verse on the I (`chords/index.ts withChordLoop`). Numerals are read in the
  major key: a minor song plays its relative major's loop. Sung sections keep the loop's chords instead of their
  melody's, and the melody's held notes (a beat or longer) move to the nearest chord note (`vocals/fit.ts
  fitHeldNotesToChords`).
- **Drums**: `bubblegumVerse` (intro, verse, pre-chorus), `bubblegumChorus` (chorus, outro), `bubblegumDrop` (bridge),
  in `patterns/drums-authored.ts`; Dr. Luke kick, snare and clap. No drums in the break.
- **Bass**: `pushedBass` (`patterns/bass.ts pushedBass`): the measured line in octave 1 (C1-B1).
- **Pump**: `sidechainPump` (`arrangement-polish/sidechain-pump.ts`): volume automation on the bass (12 dB) and pad,
  synths, plucked synths and keys (6 dB) of every section whose drums play, which the engine already plays
  (Resolver.h, Mixer.h). The engine adapter keeps it beside a section's filter tag (a fade's own volume curve wins).
- **Stop**: `chorusStop: 'last'`, only the build before the last chorus.
- **Parts**: no guitars (`noGuitars`); verse drums, bass and pad; pre-chorus one more; chorus more again, with the
  plucked synth; drop drums, bass, pluck and one more; break the pad alone; intro drums and bass; outro drums and pad.
- **Vocal space**: the voice rests at the end of every 4 bars, every second lyric line short (as Casperaki Pop).
- **Mix and master**: bass +2 dB; mastered towards the song itself (`apps/brain/data/mastering-references/heart-to-break.json`,
  made with `casperaki_master_reference` from the 44.1 kHz download).

## Not built

- Vocal chops in the drop (the generator has none; the drop gets one more synth part instead).
- The build's gradual return (kick and bass 12 dB down, rising) and the 2-bar stop: one stop bar, as Casperaki Pop.
- Bass slides, and a dedicated sub-bass sound: the bass sound is drawn from Bright Pop's basses.
- Voice in the breakdown: break sections are not sung.
