# 3/4 and 6/8 across the platform — design

Status: approved by the owner 2026-12-19 ("go ahead with your design and implement autonomously"). Owner's decisions marked (owner); my calls marked (my call).

## Why

About half of real nursery songs are in 3/4 or 6/8 (Rock-a-bye Baby, Lavender's Blue, Happy Birthday, Row Row Row
Your Boat, Hickory Dickory Dock), and so are waltzes in Schlager, country and big band, and many 6/8 ballads.
Casperaki can only make 4/4 songs. The owner wants 3/4 and 6/8 as a platform capability: "if we support it platform
wide, everything supports it" (owner, 2026-12-19). Casperaki is for education (Learn view, piano and drum schools),
so the bars must be shown and exported correctly, not only sound right.

## Goals

- A song can be in 4/4, 3/4 or 6/8. **Every feature works on a 3/4 or 6/8 song** (owner): generation, regeneration,
  every Studio edit, in-browser playback and click, server render and mastering, Sing and every vocal task (word
  check, tightening, vocal FX, chops, ad-libs, re-sing, transcription), Write lyrics / Write melody / rap, Hum and AI
  song starts, the ACE layer, uploaded and recorded tracks, the piano roll, timeline and chord lane, the score and
  Learn views, the piano, drum and production schools, the pattern lab, the Studio assistant, music and casting
  videos, MIDI, stems, REAPER/Logic and VST3/Tracktion exports.
- Genres that make songs in the new metres: **Children's, Ballad, Schlager, and Country and Big Band** when they are
  built (owner agreed 2026-12-19). Other genres keep making 4/4 songs only; their songs never change.
- **Loops:** every loop records its time signature; a song only uses loops in its own metre, and adding a loop of
  another metre is refused with a plain reason (owner). Today's library loops are all 4/4.

## Non-goals

- Other metres (2/4, 2/2, 5/4, 7/8, 12/8, metre changes inside a song). Transcriptions in 2/4, 2/2, 6/4 and 12/8 stay
  out of the banks as today (my call).
- Changing an existing song's metre (a "make this a waltz" edit) (my call; a later feature).
- New loops in 3/4 or 6/8 (none exist; the platform accepts them once a producer delivers some).

## Anti-goals

- Any change to an existing 4/4 song: its file, its id (song ids are content hashes), its render or how it
  regenerates. A 4/4 song's file never gains a metre field.
- A silent 4/4 default inside the code. The only place "no metre means 4/4" is allowed is reading the song file;
  every helper takes the metre explicitly and throws without it (owner's no-fallback rule).
- A 3/4 or 6/8 song shown or exported with 4/4 bar lines.

## Approaches considered

1. **Native metre (chosen, my call after a research estimate; owner then widened it to the whole platform).** Beats
   stay quarter notes everywhere; a bar is 3 beats in both 3/4 and 6/8 (both last three quarter notes), 4 in 4/4.
   Generalising "4" to "the song's beats per bar" once covers the timing of both new metres; 6/8 differs in feel
   (strong beats, patterns, beaming, click, shown tempo).
2. **Triplet shortcut:** carry two 6/8 or 3/4 bars inside one 4/4 bar split into triplets. Saves the format and
   engine work (about a quarter of the total) but every bar count, bar line, export and click would be wrong for
   good, and 3/4 beats fall between our beats. Rejected.
3. **Children's only:** the minimal native version (about 18–24 agent-days). Rejected by the owner in favour of
   platform-wide support.

## Decisions

### The song

- The song file gains an optional `timeSignature: '3/4' | '6/8'`. Absent means 4/4. It is never written for 4/4.
- `bpm` stays quarter-note beats per minute for every metre. A 6/8 song's tempo is **shown** as dotted-quarter bpm
  (bpm × 2/3) in the Studio, the New-song dialog and exports' tempo text where a human reads it (my call: that is how
  musicians read 6/8). The engine and files keep quarter-note bpm.
- A bar's `chords` has one entry per **pulse**: 4 quarters in 4/4, 3 quarters in 3/4, 2 dotted quarters in 6/8 (my
  call: 6/8 changes chords on the dotted quarter, never on a single eighth). Validation checks the count against the
  metre. One shared helper answers "which chord sounds at beat b of this bar".
- Strong beats: 4/4 as today; 3/4 beat 1 strong, 2 and 3 weak; 6/8 eighth 1 strong, eighth 4 medium, the rest weak.
  This drives lyric stress, the melody rules, drum velocity by position and accents.
- The metronome clicks 4 / 3 / 2 times a bar (6/8 clicks the dotted quarter), with an accent on 1.

### Where a song's metre comes from

- A genre recipe lists the metres it can make with a chance each; a fresh song draws one, like the children's kinds
  (my call). Starting chances are left to the owner's listen; the builder proposes them per genre.
- The New-song dialog shows the drawn metre on the song card, and lets the user pick one of the genre's metres
  instead of chance (my call — mirrors key and tempo).
- Regenerating keeps the song's metre.
- An empty song (the upload-a-backing-track path) offers all three metres in every genre, since the user's own audio
  sets it (my call, from the builder check).
- A hummed song start detects the metre from the hum (the beat tracker already reports downbeats), shows it, and the
  user can change it before the song is made; the genre's draw does not apply (my call, from the builder check).

### Content per genre

- The genres above get patterns (drums, bass, keys, piano, guitar picks and strums, strings, brass, the brass writer,
  orchestral answers) and melody rules for 3/4 and 6/8, learned from real songs in those metres. Patterns are new
  files beside the 4/4 ones; the 4/4 banks are not edited.
- **The accompaniment patterns are written by us (the agents), not measured from recordings** (owner, 2026-12-19):
  drums, bass, keys, piano, guitar picks and strums, strings and brass for 3/4 and 6/8. The owner judges them by
  listening; they can also be seen and changed in the pattern lab.
- Melody rules come from transcriptions: the owner supplies 8–12 children's tunes in 3/4 and 6/8 first (Rock-a-bye
  Baby, Lavender's Blue, Happy Birthday, Brahms' Lullaby, Clementine; Row Row Row Your Boat, Hickory Dickory Dock,
  Humpty Dumpty, Pop Goes the Weasel, Itsy Bitsy Spider), then waltzes and 6/8 ballads per genre. The converter
  learns 3/4 and 6/8.
- The owner's first delivery (2026-12-19) is in `packages/arrangement/data/vocals/transcriptions/children/non-4-4/`
  and `christmas/non-4-4/`: 3/4 Rock-a-bye Baby, Lavender's Blue, Happy Birthday, Clementine, My Bonnie, O Christmas
  Tree, Silent Night (Brahms' Lullaby is form only); 6/8 Row Row Row Your Boat, Hickory Dickory Dock (piano solo, no
  words), Pop Goes the Weasel, Itsy Bitsy Spider, If You're Happy, The Ants Go Marching. In 6/8 files note times and
  lengths count **eighth notes** (the converter halves them to quarter beats); 3/4 files count quarters. Notes may be
  tied over the bar line (length past the bar's end). Do-Re-Mi and Twinkle are 2/4 and stay out (non-goal).
- A lyric line is about 4 bars in 3/4 (12 beats) and 2 bars in 6/8 (6 beats) by default, then whatever the real-song
  profile measures (my call).

### Loops

- Every loop in the catalogue gets a `timeSignature` (all existing ones 4/4, set in the library metadata, which is
  the source of truth for samples). Selection only draws loops in the song's metre; Add sound / Change sound on a loop
  lane of another metre is refused: "This loop is in 4/4; this song is in 3/4."

- **Drum fills and build-ups in 3/4 and 6/8 songs are written as drum-kit notes, never audio** (owner): the
  tempo-matched fill, build-up and percussion-loop audio in the library is 4/4 recording and counts as a loop, so it is
  blocked. "New fill" and the section transitions write kit fills instead; a waltz has no percussion-loop lane, the
  drum kit covers it.

### Features that exist in one metre only

- The schools' existing 4/4 lessons stay 4/4 (they are fixed lessons); the piano school's 3/4 exercises keep working.
  Lesson songs are not regenerated.

## Order of work (my call)

1. Platform: song format and validation, the shared time helpers with the metre required, the engine adapter, the
   shared C++ engine (browser and server render), the native Tracktion engine and VST3 export, playback and click,
   piano roll / timeline / chord lane, score and Learn views, MIDI / REAPER / Logic export, Sing and the Python
   vocal pipeline, every brain task and edit. Proven on hand-made 3/4 and 6/8 test songs before any genre makes one.
2. Children's: the owner's tunes, the converter, the children's profile and patterns in both metres. First genre to
   make 3/4 and 6/8 songs.
3. Ballad, then Schlager (each its own plan), then Country and Big Band built metre-aware from their start.

## How we know it works

- Every existing test passes unchanged, and a snapshot of fresh songs in every genre is byte-identical before and
  after (the check that 4/4 is untouched).
- For each feature in the Goals list, a test runs it on a 3/4 and a 6/8 song.
- A sweep of a few hundred fresh songs per new metre per genre generates without error.
- Rendered 3/4 and 6/8 songs: bar lines in the piano roll, score and exported MIDI match the metre; the owner listens.

## Left to the builder

- How the metre is threaded through the ~40 local `BEATS_PER_BAR = 4` copies and literal 4s (one shared helper is
  expected), the drum step grids per metre (24/144 steps for 3 beats), the engine's accent tables, and the per-genre
  metre chances to propose.
- Test layout and the order of steps inside the platform phase.
