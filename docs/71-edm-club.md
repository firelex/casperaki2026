# 71 — EDM ("Dance"), club form

Owner, 2026-12-02: "make EDM more varied, more club-like both from a fills perspective and from a patterns/instrumental
perspective", with David Guetta & OneRepublic's "I Don't Wanna Wait" for inspiration; "we can overwrite the base edm".
EDM keeps its genre key (`edm`, shown as Dance); its own recipe, `BASE_GENRE_RECIPES.edm` in
`packages/song-schema/src/genres.ts`, sets the form (a base genre's recipe works like a derived genre's, without a new
genre). Measured as in docs/69 and docs/70 (Demucs four stems, Beat This!, `scripts/drum-reference/`).

## What the reference does (130 BPM, E major, -7.0 LUFS)

| Section | Bars | Measured |
|---|---|---|
| Intro | 8 | Chords (piano-like) and voice, no drums, no bass |
| Verse | 8 | Kick every beat, clap on 2 and 4, almost no hats; bass on every &, silent on the beat; chord stabs on the 8ths, leaning on the & |
| Build (pre-chorus) | 8 | Hats 8ths, then 16ths; snare in 8ths in its second-last bar; the last bar stops |
| Sung chorus | 8 | No kick; held chords, long bass notes, the voice in front |
| Drop | 8 / 16 | Kick, clap on 2 and 4, open hat on every &, closed 16ths on some "a"s; bass rolling 16ths (e, &, a), loudest part; a bright lead stabbing on the e and & of each beat; kick and hats out on the phrase's last beat |
| Outro | 7 | Chords and voice, no drums |

Bass ducks 16 dB after each kick (back by the &), the other music 3 dB. Chords: vi–V–I–IV (C#m–B–E–A) all song.

## Built (2026-12-02)

- **Form**: three forms, one drawn per song (`structureChoices`): the reference's (second round 8+8), a festival one
  (16-bar verse and drops, an 8-bar breakdown), a radio one (4-bar intro and outro). The drop is the bridge; the
  sung chorus has no drums. No stray 1-bar breaks any more.
- **Chords**: one four-chord loop all song, drawn from five club loops (`chordLoopChoices`); melodies fitted to it.
- **Drums**: `clubVerse` (kick, clap; some songs an offbeat closed hat or 16th shaker), `clubBuild` (hats 8ths then
  16ths, snare rolling through the last bar), `clubDrop` (open hats on the &, closed hats on some "a"s, the kick and
  hats out at the phrase end); a stop bar before every sung chorus.
- **Bass** (`bassLines`, `arrangement-polish/club-lines.ts`): offbeat, rolling 16ths or octave offbeat, drawn per song
  and section type, E1 to D#2; held notes under the sung chorus. Pumped 8 dB, the synths 4 dB.
- **Synths**: a bright lead and a plucked synth always in the song; the leads play chord stabs (`stabs`): offbeat or
  8ths in the verse and build, e-and, 3+3+2 or offbeat in the drop.
- **Parts**: no guitars, pop strings or brass. Intro, break: pad. Sung chorus: pad, bass, one more (never drums).
- **Fills**: the club set of the fill vocabulary (gaps, short stutters, open-hat lifts, kick runs, short rolls; no toms
  or flams), at most two beats.
- **Master**: towards the reference (`apps/brain/data/mastering-references/i-dont-wanna-wait.json`).

## Engine fix, same day

The end-of-section drum fill played in the section's second-last bar in both the legacy native engine
(`casperaki_engine/Source/instruments/Drums.h:153`) and the browser engine that ported it; it now plays in the last
bar, leading into the next section (`apps/web/wasm/engine/src/Resolver.h`). Every genre with end fills (Rock, Latin,
Organic) hears the change.
