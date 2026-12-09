# Brass writer: generated brass for every genre that has brass

Status: draft for the owner's approval (2026-12-09); the owner's answers to the review questions are in.

## Intent and why

The owner wants brass that works with the singer the way real songs do, and no longer wants it drawn from stored
patterns. The starting point was "If I was boss" (Schlager): its brass played stabs on top of the singer and echoes in
the breaks, which "doesn't feel quite right". The reference the owner chose, "Villa in der Schlossallee" (Helene
Fischer), chorus from 0:48, "does this well". Measured there (Demucs stems, a beat grid and spectrograms, files in
`~/casperaki-data/brass-reference`): no brass while she sings; one bright stab, about a beat long, on the beat after a
line ends, gone before the next line; in a 1.5-bar rest (chorus bars 7–8) a moving brass line (owner confirmed it is
brass).

A first step is built and live (commits 71fab61f, 55f26002; `arrangement-polish/brass-answers.ts`, mark
`brassAnswers`): Schlager brass is silent while sung, answers in the breaths, takes its voicing and its "bit more"
from the stored pattern, and plays in every chorus. The owner's verdict on it: "Better, but the longer stabs are not in
the right place. Think of it as bar 4 and bar 8 – those could have a slide or a longer stab. And in the rest (say 2 and
6) it's shorter. Also, I like the lower stabs better than the higher ones." And then: "I'm thinking of moving away from
pattern-based brass altogether – everywhere, and then every genre that has brass right now gets algo patterns. Maybe we
make it genre specific so Latin gets longer patterns, maybe in different styles." On the other genres: "For Latin,
brass is often used – I don't have a specific reference. For Organic Vibes, I would use it with caution … Organic Vibes
is the genre where we can be a bit more experimental."

## Goals

1. One brass writer, shared by every genre with brass (today Schlager, Latin, Organic Vibes), replaces the stored brass
   patterns (the pattern bank `data/patterns/brass/` and the pattern-lab brass styles) for fresh songs.
2. A brass style per genre, written as data, decides where the brass plays and what it plays.
3. The writer knows the song's phrases: 4-bar phrases inside each section, so it can tell a phrase's end (bars 4 and 8
   of an 8-bar section) from its middle (bars 2 and 6).
4. In sung sections the brass never plays while the lead vocal sounds (every style). It plays in the vocal's breaths.
5. Brass is voiced low (the owner prefers the lower stabs).
6. Brass can play short stabs, long held notes and slides.
7. "If I was boss" is moved onto the new writer.

## Non-goals

- Fitting the brass to what is heard after Sing, Rap, AI vocal layers or uploads (owner 2026-12-09: the written melody
  only, for now). The sung take's timing can differ from the written melody (per-line tempo, stress lengths,
  tightening), so a stab may meet a sung word; re-fitting the brass when Sing or Rap finishes is a follow-up.

- Brass in genres that have none today (Bright Pop, EDM, Urban …): considered separately later (owner).
- Strings: unchanged.
- New samples or new engine features (pitch bends, volume automation).
- The brass level: −6 dB for every brass sound in every genre already (mix-config.json, set 2026-12-07); unchanged.

## Anti-goals (failure even if it works)

- Brass on top of the singer.
- The brass repeating the vocal's last notes as an echo (owner 2026-12-08: "I don't like the echo bit of the brass").
- Busy or ever-present brass in Organic Vibes ("with caution").
- Every song of a genre sounding the same: each style has variants and draws per song.
- Old songs changing on their own: songs made before this keep the brass they were made with when they regenerate.

## Constraints (how things work today)

- Brass events are `noteRelative`: a pitch near middle C (`distanceFromMiddleC`, semitones) that the engine snaps to the
  chord's tones; changing a note's `chord` re-chords it. The chord at a beat is `structure bar.chords[floor(beat)]`.
- Each brass sound exists as a Staccato and a Legato recording (Bright Brass Section, Vintage Brass Section, Reeds
  Section, Reeds Solo, Brass Solo). Staccato samples are short however long the note; held notes need Legato.
- The engine cannot bend pitch: a slide must be written as notes.
- Generation is seeded and deterministic: each lane forks its own rng (`ctx.rng.fork(...)`), so a song regenerates
  identically. Melody edits re-make melody-following tracks from a regeneration (`refollow` in
  `edits/vocal-edits.ts`, "always the original, adjusted"); the writer must be such a track.
- Track edits recorded in generator params (`trackEdits`: `changeSound`, `newPattern`, `addTrack`) must keep working
  for brass: `newPattern` = a new draw of the writer (variant number in the rng fork), `changeSound` = another sound.
- Today brass patterns are written by `generateBrassPattern` (`patterns/orchestral.ts`, the bank) or by an authored
  lab style (`patterns/index.ts` → `authoredPattern`), then adjusted by `applyFollowMelody`
  (`arrangement-polish/follow-melody.ts`, brass via `brass-answers.ts` when marked).
- Which sections have brass: today the genre's selection rules (`selection/index.ts`): Organic Vibes rosters brass in
  1 song in 5 (`rollOrganicRoster`), Latin in 3 of its 5 roster branches (`rollLatin`), Schlager by its legacy rolls
  (brass only as a verse's extra part); `brassInChoruses` adds choruses for `brassAnswers` songs. For marked songs the
  styles take this over (below).
- Users can add brass to a song of any genre (`USER_ANY_GENRE`); track edits regenerate and splice one track at a time
  (`editTrack`, `spliceTrack` in `edits/track-edits.ts`).
- The Latin drums draw a rhythm per song (`generateLatin`, `patterns/drums-algo.ts`): a son or rumba clave (either
  direction), partido alto, or a bell pattern.

## Approaches

- **A. One brass writer with a style per genre (chosen by the owner).** Shared machinery (find the vocal's lines and
  breaths, know phrase ends, voice low, write stabs, holds and slides); each genre's style is data: where the brass
  plays, which figures at a phrase's end and in its middle, lengths, density, variants. Fits how genre recipes already
  work (data); a new style or genre is a data entry.
- B. A separate generator per genre in code: most freedom per genre, three times the code, the shared parts drift.
- C. Generate patterns offline into the bank: still pattern-based brass, which the owner wants to leave. Dropped.

## Design

### Two brass tracks (my call; the owner can overrule)

A song with brass gets two tracks of the same brass family: **"Brass"** (the Staccato recording) for stabs and
**"Brass long"** (the Legato recording of the same family) for held notes and slides. They are picked together, mixed
together (same −6 dB, the orchestral bus), and a `changeSound` on either moves both to the chosen family (the other
track takes the matching Staccato/Legato row). The alternative, one Legato track for everything, is simpler but makes
stabs less punchy. A style that never holds a note (none planned) gets only "Brass".

### The writer

Input per section: its bars and chords, its type (intro, verse, preChorus, chorus, bridge, break, outro), its position
in the song, the lead vocal's notes (if sung), the genre's style, and an rng fork per section and track.
Output: the two tracks' bars for the section.

Shared building blocks:

- **Lines and breaths**: the lead's sounding spans (held notes count as sung); a breath is a gap of at least a beat
  (as now, `brass-answers.ts`); its room runs to the next line or the section's end.
- **Phrase position**: bars are grouped in fours from the section's start; a breath is at a **phrase end** when its
  answer starts in the last bar of a 4-bar group (bar 4, 8, …), else in the **middle**. (A breath whose line ends just
  before a phrase's last bar, answered on its downbeat, counts as the phrase end.)
- **Low voicing**: solo sounds (Brass Solo, Reeds Solo) play one note, the voicing's top voice (my call); section
  sounds two or three notes, closed, the top note at most E4 (`distanceFromMiddleC` ≤ 4) and the lowest at
  least G3 (−5), no octave doubling on top. The builder picks the exact spread per figure.
- **Figures**:
  - *short stab*: one voicing, half a beat at most (Staccato track);
  - *long stab*: one voicing held up to two beats, ending before the next line (Legato track);
  - *slide*: two or three sixteenth notes rising by step (scale tones of the key) into a long stab on the target
    voicing's top note, the run on the Legato track;
  - *riff*: a rhythm of short stabs over one or two bars, built from rules (below), not stored;
  - *run*: a rising line of eighths or sixteenths over the last beats of a section into the next one;
  - *swell*: a long Legato voicing over a bar or more, at low velocity.
- Every figure ends before the next sung line starts, and nothing plays while the vocal sounds.

### Which songs and sections get brass

For marked songs the style decides, replacing the legacy roster odds (owner 2026-12-09: "if you think your rules are
better, keep them. I don't feel strongly about the legacy rules"): whether a fresh song has brass at all, and in which
sections. Odds: Latin always, Schlager 3 songs in 4, Organic Vibes 1 in 5 (cautious, as today). This changes the other
instruments drawn for fresh songs of these genres a little; old songs are untouched (the mark).

### Styles

The writer reads only the written lead melody (owner: 1(a)); it lives inside the song generator.

Each style is data: a list of section rules (which section types get brass and how often), the figures for a phrase
end and for a middle breath in sung sections, what unsung sections play, density limits, and variants drawn per song.

**Schlager** (from the reference and the owner's notes):
- Sections: every chorus; verses as the genre's selection picks them; intros and outros as picked.
- Sung sections: a middle breath gets a short stab; a phrase-end breath gets a long stab or a slide (drawn per song:
  mostly long stabs, some slides). A phrase-end rest of a bar or more may get a short rising run into the next line
  (the reference's bars 7–8; a variant, not every song).
- Unsung sections (intro, outro, instrumental): the same skeleton without a vocal: a short stab on beat 1 of the middle
  bars of each phrase, a long stab or slide in its last bar.

**Latin** (no reference; written from common Latin-pop and salsa horn practice, owner to judge by ear):
- Sections: brass is a main colour: every chorus, intros and instrumental sections, and about half the verses.
- Rhythm follows the song's drums (my call; horns against the drums' clave sound wrong): the brass reads the clave the
  Latin drums drew and puts its stabs on its strokes and their anticipations (the "and" of 4 tied over); for a song whose
  drums play partido alto or a bell pattern, on that pattern's accents.
- Variants (one drawn per song): *riff* (a 2-bar clave-locked riff of 4–6 stabs played whole in unsung sections and in
  breaths of two beats or more, its last bar of each phrase ending on a long stab); *punches* (sparse tutti hits on the
  clave's accents, a fall-off-style long stab at phrase ends); *mambo* (riff plus a second answering voicing a fourth
  lower on the off-beats in choruses). A *run* into every chorus in all variants.
- Sung sections: the riff only in breaths of two beats or more; short breaths get a single short stab on a clave
  stroke.

**Organic Vibes** (caution; experimental allowed):
- Sections: brass in about half the songs; in those, one section type (chorus or bridge), sometimes the outro too.
- Variants: *swells* (a low Legato swell under the chorus's phrase ends, nothing else); *muted* (the odd low short
  stab on a phrase end, at most one per phrase); *reeds* (the Reeds Solo sound answering a phrase end with a two- or
  three-note figure built from the chord, never the vocal's notes).
- Never more than one brass event per two bars on average.

### User track edits (my calls)

- Add track (brass) adds both tracks, "Brass" and "Brass long"; `changeSound` moves both; `newPattern` redraws both;
  removing a track removes only that one.
- In a genre without a brass style (e.g. Bright Pop), user-added brass is written with the Schlager style.
- A sound change between section and solo sounds regenerates the notes too (the voicing depends on the sound).

### Marks, old songs, and "If I was boss"

- A new mark, `brassWriter`, on fresh songs of genres with a brass style (Schlager, Latin, Organic Vibes). With it the
  writer replaces the stored patterns and `brass-answers.ts`; without it, songs keep what they had (`brassAnswers`
  songs keep the answers; older songs keep the stored patterns), so nothing old changes on regeneration.
- The stored brass bank and the lab brass styles stay in the repo for old songs; fresh songs never use them.
- "If I was boss" gets the mark and is regenerated and spliced as before (vocal checked identical, only the brass
  tracks change), plus the second brass track. Its project mix and its sound (Bright Brass Section) carry over.

### Testing

- Unit tests for the shared blocks (breaths, phrase position, low voicing range, each figure's lengths and track,
  nothing over the vocal) and for each style's rules (sections, variants, density limits).
- A sweep over fresh songs of each genre: brass never sounds while the lead does; Organic Vibes density holds.
- A/B renders with the stand-in piano: "If I was boss" (Schlager), one fresh Latin song and one fresh Organic Vibes
  song, sent to the owner.

## Left to the builder

- Exact voicings per figure within the stated range; velocities; slide and run step choices.
- How the riff rules generate rhythms (within: clave-locked, 4–6 stabs per 2 bars, last bar of a phrase ends long).
- Where the code lives (a new `arrangement-polish/brass-writer/` with styles as data is the expectation) and how the
  second track is rostered and named in the selection.
- Whether the pattern lab hides its brass family for marked genres.
