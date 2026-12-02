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

## Built (2026-12-02), then reviewed the same day

Owner after the first version: "review the algo/pattern and adjust as necessary ... work your new stuff into it ...
make sure that the chosen drum and bass pattern work with each other ... on the instrumentation, look at the rules that
are there ... come up with your own", and "the instrument picker (which instruments, which combinations, which get
doubled) and making the patterns work with each other is key". So the club material joins the pattern library instead of
replacing it, and EDM has its own instrument picker.

- **Form**: three forms, one drawn per song (`structureChoices`): the reference's, a festival one (16-bar verse and
  drops, an 8-bar breakdown), a radio one (4-bar intro and outro). The drop is the bridge; the sung chorus has no drums.
- **Chords**: one four-chord loop all song, drawn from five club loops (`chordLoopChoices`); melodies fitted to it.
- **Drums** (`drumStyles`): each section type draws from the club patterns and the library styles that suit its role:
  verse club verse, house, garage; build club build, trance; drop club drop, house, big room, trance, half time; intro
  and outro (when they have drums) club verse or house. A stop bar before every sung chorus.
- **Bass that fits the drums** (`patterns/bass-fit.ts`): one pool, the library's EDM lines (simple, complex, the
  pattern-lab offbeat set) and the club lines (offbeat, rolling 16ths, octaves, kick-locked, in the kick's gaps; held
  under the sung chorus). Only lines that sit with the drawn kick are kept: over four on the floor the bass leaves the
  kicks alone (the bar's downbeat aside); over a broken kick it locks to the kick or stays clear of it. 400 generated
  songs: no clash. The legacy bass override leaves a fitted bass alone.
- **Instrument picker** (`selection/club-parts.ts`, the recipe's `partsPlan: 'club'`): roster = drums, bass, pad, a
  pluck and a bright lead, keys (house or electric piano) in 60% of songs, a second lead in 40%; no guitars, strings or
  brass. Each part has a role: one sustained chord part (pad, or keys), one rhythm part (pluck, or keys when the pluck
  is out), the lead in the drop (sometimes the build). Never pad, keys and pluck together. Energy climbs: intro and break
  chords alone (a DJ intro with drums in a quarter of songs), verse drums, bass and one or two parts, build plus the pad,
  sung chorus chords and bass with no drums, drop the most, the last drop one more. Every track of the song plays
  somewhere (400 songs checked).
- **Doubling, by design** (`arrangement-polish/club-lines.ts`): the rhythm part plays the section's stab rhythm (offbeat,
  8ths, e-and, 3+3+2) or its own library pattern, drawn per song. In the drop the lead doubles the stabs an octave up
  (60%) or answers with a sparser rhythm; a second lead or pluck layers in unison. Stabs are close-voiced in C4-B4.
- **Pump, fills, master**: bass 8 dB, synths 4 dB where the drums play; the club fill set (gaps, short stutters,
  open-hat lifts, kick runs, short rolls; at most two beats); mastered towards the reference
  (`apps/brain/data/mastering-references/i-dont-wanna-wait.json`).
- **Vocal effects**: EDM, Casperaki Pop and Bubblegum take twice the standard vocal-effect limits (`vocalFx` in the
  recipe: 20 suggested, 6 of one effect, 12 ticked, 4 of one; owner: "a fair amount of vocal fx, no need to hold back").

## Drop effects, run-up and vocal chops (2026-12-02, later)

Owner: "is there anything on special FX to be added on the instrumental tracks ... ?", then "please go ahead" and "the
vocal chops track should be visible in the app, too".

- **The drop** (recipe `drop: { sectionType: 'bridge' }`, EDM and Bubblegum): none of the bridge's transitions or its
  filtered drums; a crash and a low impact (the sub drop) on its first beat (`transitions.ts dropTransitions`).
- **The run-up** (the section before the drop): a noise riser, an uplifter and a snare roll at its end; a low-pass filter
  opening on its synths, pad and keys from 300 Hz to open when it has no drums (EDM's sung chorus); the last half beat
  silent but for the voice (`arrangement-polish/drop.ts`).
- **Vocal chops** (`apps/brain/src/sing/dropChops.ts`): the drop is no longer sung; after Sing, up to three held
  syllables of the sung chorus (title words first) are cut from its take, each re-pitched to the chord under it by
  playing it faster or slower, and laid out in a club rhythm (one of four per song) over every drop, every fourth bar
  breathing. One clip on a "Vocal chops" track (an uploaded-track artifact, group Vocals): the app shows, mutes, moves
  and mixes it. Sing makes it again each time.
- **Songs made before**: fresh EDM songs carry `baseRecipe: true` in their generator params (brain `generateProject`,
  `freshGenerateParams`); only they get the club rules, so EDM songs made before regenerate as they were and can still
  be sung. Mastering and the vocal-effect limits apply to every EDM song.

## Engine fix, same day

The end-of-section drum fill played in the section's second-last bar in both the legacy native engine
(`casperaki_engine/Source/instruments/Drums.h:153`) and the browser engine that ported it; it now plays in the last
bar, leading into the next section (`apps/web/wasm/engine/src/Resolver.h`). Every genre with end fills (Rock, Latin,
Organic) hears the change.
