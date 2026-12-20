# Children's genre: design

2026-12-18. Owner's decisions from the brainstorm; my calls are marked **(my call)**.

## What it is and why

A new genre, **Children's**, for simple songs for children aged 1 to 3: the kind a parent sings at home or a toddler
group sings together. A user generates a song and, if they don't like it, generates again, as with Bright Pop. Each
song is one of three kinds, drawn by chance:

- **Action song:** a steady, bouncy beat; a gap after the lines that name an action (clap, stamp, jump, point to your
  nose) so children have time to do it.
- **Listening song:** gentler, with pretty sounds (music box, harp, flute, glockenspiel), less repetition.
- **Wind-down song:** slow and soft, close to a lullaby. Owner 2026-12-19, on "Time for Bed": "the orchestration sucks.
  There's no drums or percussion - the notes in all the instruments are very long, so there's overall no movement in the
  accompaniment." So since then: a soft shaker and heartbeat kick; keys only from patterns with 4 or more note starts in
  every bar at the song's tempo; and the keys keep every hit under the singing (they still move onto its accents).
  Since 2026-12-20 the moving keys hold for every kind, and the quiet kinds get a finger-picked guitar in half their
  songs (see "Sounds and tracks").

Casperaki is for the education sector; toddler songs are a natural part of that.

## Goals

- Songs that sound like real nursery songs: a narrow melody (about an octave at most), mostly small steps, short lines
  repeated often, mostly the chords I, IV and V.
- The song form of nursery songs: one short tune (4 to 8 bars) sung again with new words each verse, sometimes with a
  refrain between verses (Old MacDonald, Yankee Doodle); about 1 to 2½ minutes. No Verse–Pre-chorus–Chorus–Bridge.
- Light, friendly sounds: toy piano, music box, glockenspiel, xylophone, celesta, acoustic guitar, soft bass, harp,
  flute, recorder, clarinet, oboe, harmonica, fiddle, soft strings; shakers, woodblock and hand percussion; a light
  drum kit at most, and only in action songs.
- English words a 2-year-old knows: animals and their sounds, body parts, colours, counting to five, everyday things
  (bath, breakfast, bedtime) and moving (jump, clap, spin); very short lines; the same line back often; one new word per
  verse (the cow, then the duck); action songs say the action in the line ("clap, clap, clap your hands").
- Sung by Casperaki's regular singers: a warm adult voice. **(my call)** Not the cartoon singer by default; the singer
  choice stays the user's, as in every genre.

## Non-goals

- Christmas songs: a separate genre later, reusing these sounds.
- Film and musical songs (Hakuna Matata, Under the Sea): not this genre.
- German or other languages: Casperaki can't sing German; English only.
- Songs in 6/8 and 3/4 (Row Row Row Your Boat, Itsy Bitsy Spider, Rock-a-Bye Baby): the second step, below; this
  genre is 4/4 (and 2/2) only for now.
- Country and big band: the next genres, after this one.

## Anti-goals (a failure even if it technically works)

- Grown-up pop with a toy piano on top: heavy drums, synth leads, Verse–Chorus–Bridge forms, big jumps, long busy
  lines.
- Anything scary, sad or hard to sing for a toddler (words or melody).
- The nursery feel leaking into other genres. The owner dislikes nursery-tune hooks in grown-up genres: the children's
  melody data, sounds (catalogue style `kids`) and patterns stay with this genre only, as the Techno pack sounds do.

## Approaches considered

1. **A full new genre in 4/4 now, 6/8 and 3/4 as a second step. Chosen by the owner.** Its own melody profile, forms,
   patterns and sound choices; a working genre soon, which 6/8 then plugs into.
2. **A recipe on an existing genre** (for example Organic Vibes with the kids sounds), as Techno and the Bright Pop styles
   are made. Quickest, but it keeps the base genre's drums, forms and grown-up melodies: everything the anti-goals rule
   out. Dropped.
3. **The full genre with 6/8 and 3/4 from day one.** Most complete, but every part of the system (melody writer,
   patterns, lyric lines, singing, rendering) must learn other metres before anyone hears a children's song. Biggest
   job by far; holds everything else up.

## What exists today (2026-12-18)

- **Melody data:** `packages/arrangement/data/vocals/transcriptions/children/` has 28 songs and
  `data/vocals/precedents/mlDataRaw-real-children.json` 51 sections. 19 are nursery or traditional songs (12 written
  down on 2026-12-18 from the tunes, commit 79381f4e); 9 are film songs. Real forms are in
  `data/structures/real-forms-children.json`. 13 more nursery tunes are wanted (see Open work).
- **Sounds:** the producer's kids sounds are in the library and catalogue with `mainStyle: 'kids'` (memory
  `kids-sounds-import.md`): mallets (celesta, glockenspiel, vibraphone, xylophone), toy keys (music box, antique toy),
  orchestral harp, fiddle, flute, oboe, clarinet, recorder, harmonica, a mute trumpet, a string ensemble, sleigh bells
  and a woodblock. The catalogue has no ukulele; acoustic guitars, basses and shakers exist from other genres.
- **Tracks the generator can make:** drums, bass, keys, pad, guitar, synths, pluckedSynths, popStrings, popBrass
  (`LANE_BASE_NAME` in `packages/arrangement/src/selection/index.ts`). Orchestral sounds (harp, woodwinds, fiddle) have
  no track type: the generator can't place them and the Studio's "Use in song" refuses them.
- **Genres:** `GenreSchema` (`packages/song-schema/src/schemas/common.ts`) has the 8 base genres; derived genres are
  recipes in `packages/song-schema/src/genres.ts`. Children's is the **first new base genre** since the rebuild: every
  table keyed by base genre needs an entry (tempo ranges, catalogue genre lists in
  `packages/arrangement/src/catalog/{types,build-snapshot}.ts`, pattern banks' genre lists, progressions, phrasing,
  hook strategies, catchy hooks, lyric seed phrases, the lyric writer's genre line in `apps/brain/src/lyrics/lyricist.ts`,
  casting, artwork, the web's genre type, the engine's `casperaki_engine/config/mix-config.json` genre tables, and the
  native engine's copy). A grep for `organicVibes` outside tests and data dumps lists about 40 files.

## The design

### Genre and kinds

- A new base genre `children`, label "Children's", with its own tile, visible to every user from the start (owner,
  2026-12-18).
- Each fresh song draws one kind, action, listening or wind-down, with equal chance **(my call)**, and stores it on
  the song (like the Bright Pop style), so regenerating parts keeps the kind. The kind sets:

| | Action | Listening | Wind-down |
|---|---|---|---|
| Tempo | 100–126 bpm | 84–108 bpm | 60–76 bpm |
| Rhythm section | shaker or claps plus woodblock; a light kit allowed; bouncy bass | hand percussion only, soft bass | soft shaker eighths and a heartbeat kick on 1 (sometimes 1 and 3), owner 2026-12-19; bass optional, very soft |
| Lead sounds | toy piano, xylophone, glockenspiel, acoustic guitar | music box, celesta, harp, flute, glockenspiel | music box, harp, soft strings, celesta |
| Harmony parts (built 2026-12-20) | moving kids keys; an acoustic guitar, picked or strummed | moving kids keys; a finger-picked acoustic guitar in half the songs, beside the keys in the verse; legato strings in half (always with a chorus) | moving kids keys; a finger-picked acoustic guitar in half the songs, beside the keys in the verse, 4 dB down; legato strings as a soft bed |
| Answering lines (between sung lines) | recorder, clarinet, harmonica, fiddle | flute, oboe, clarinet | flute or strings, sparse |
| Lyric brief | the action in the line, a gap after it | a little story or picture (animals, colours) | sleepy things (moon, stars, cuddles), very repetitive |

Tempo ranges are **(my call)**, taken from the transcribed songs and common practice; the owner tunes them by ear.

### Melody

- A melody profile `data/vocals/profiles/children.json`, built from the nursery songs only, not the 9 film songs
  **(my call: the film songs are what the genre is not)**. The German and French tunes count (only the notes are used,
  not the words). It is built now from the 19 nursery songs and rebuilt when more arrive; the build doesn't wait for
  them **(my call)**. Built by `scripts/melody-profile/build-profile.ts` like the
  others.
- Checks on every generated melody: range at most an octave plus a step (a ninth), at least 70% steps or repeated notes
  **(my call)**; lines 2 or 4 bars long.

### Form

- Forms drawn from `real-forms-children.json` (nursery songs only): one tune repeated 3 to 8 times with new words,
  sometimes alternating with a refrain; a 2–4 bar intro and a short ending, about 1 to 2½ minutes. **(my call, after
  the builder check)** Real nursery songs are short (a 4-bar tune three times is half a minute), so length gives way
  first: fast kinds lean on 8-bar tunes and more repeats, and one instrumental verse (the answering instruments play
  the tune) may stand in for a sung one; a song under a minute is allowed. In the song's
  sections the repeated tune is a run of the same section type (Verse, or Chorus when it is the only tune); a refrain is
  the other type.
- Same tune, new words **(my call, after the builder check)**: the melody is written first, once per tune; every
  repeat sings it with new words. The lyric writer aims at the tune's syllable count per line; where a verse has a
  syllable more or less, a note splits or two merge, as real nursery songs do (at most two such changes per line), so
  the rhythm and contour stay recognisably the same. The usual chorus-repeat and variety machinery is off.
- A refrain keeps the same words every time (E-I-E-I-O), like a chorus: the existing chorus reuse, sung take included
  **(my call)**. Only the repeated verse tune gets new words.
- Action gaps **(my call)**: in action songs the tune itself has a gap of 2 beats (sometimes a whole bar) after its
  action lines, so every verse has the gap in the same place; the lyric writer names an action in that line in every
  verse. In the gap the accompaniment plays a short fill (a clap or shaker hit, or an answering instrument's two or
  three notes), never silence.

### Chords

Progressions of I, IV, V and V7 mostly, sometimes vi or ii; one or two chords per bar; the last bar of each tune
ends on I. A `children` entry in `data/progressions.json`.

### Sounds and tracks

- **New track type `orchestral`** (lane family) for harp, the solo woodwinds, harmonica and fiddle, so the generator
  can place them and "Use in song" accepts them. In this genre it plays the answering lines between sung lines and,
  in listening and wind-down songs, can carry the lead. Other genres don't get it yet **(my call: a later decision
  per genre)**.
- Keys: the kids mallets and toy keys (catalogue style `kids`), plus a soft acoustic piano.
- Guitar: acoustic guitar from the existing catalogue (light strums or picking). No ukulele exists; if the owner wants
  one, it comes in the producer's next delivery.
- **No song is plain held chords** (owner 2026-12-20: "Just plain chords is probably never a great arrangement. Quiet
  liveliness could come from keys or finger-picked acoustic guitars"; built the same day). In every kind and metre:
  - The keys move: in 4/4 only piano-library patterns with 4 or more note starts in every bar at the song's tempo
    (`packages/arrangement/src/patterns/keys.ts`), in 3/4 and 6/8 only metre styles with a note start on every beat
    (`tonal-metre.ts` `movingStyle`; the 6/8 root-and-fifth keys style is left out), and under the singing they keep every
    hit (`follow-melody.ts` `followKeysBar` keepHits). Before, this held for wind-down songs only (2026-12-19).
  - Listening and wind-down songs get an acoustic guitar in half their songs (`rollChildrenRoster`), finger-picked only,
    never a strum: the recipes' `guitarPatterns: { fingerPicked }`. In 4/4 it plays the single-string patterns (no
    effect samples) of three approved pattern-lab picking styles, travis picking, the ballad arpeggio and the folk
    forward roll (`guitar.ts` `fingerPickedPatterns`), never the Virtual Guitarist bank, whose picking patterns strum a
    chord now and then; in 3/4 the fingerpicked waltz (`guitar/picks-broken`), in 6/8 the rolling six-eight
    (`guitar/picks-rolling`). It plays in the verse beside the keys (`pop-parts.ts` `verseHarmonies`) and wherever the
    pop rules put a second harmony part; the wind-down recipe's starting mix trims it 4 dB.
  - Action songs keep their guitar as before: in 4/4 the Virtual Guitarist bank's children's patterns (picked or
    strummed by the style map), in 3/4 and 6/8 the bass-and-strum or strummed metre styles. A strummed guitar counts as
    moving.
  - Every section's parts include the keys or the guitar (the pop rules put a harmony instrument in every section
    type), so the legato strings are only ever a bed under a moving part. The legacy per-section "add one" sets
    (`ADD_ONE_SPECS`, `BREAK_ADD_ONE_SPECS`) never run for a children's song: every children's genre key has a recipe
    with the pop parts plan, which picks the parts itself.
  - Checked by `packages/arrangement/test/children-lively.spec.ts` over 300 fresh songs in every kind and metre.
- Bass: a soft acoustic or round electric bass, simple root–fifth patterns.
- Strings: the kids string ensemble (`popStrings`), soft, mainly in listening and wind-down songs.
- Percussion: the drum kit's existing parts only in this first version **(my call, after the builder check)**:
  shaker, clap, snap, and a light kick/snare/hi-hat in action songs. The kit (`packages/arrangement/src/drums/kit.ts`
  and the engine) has no woodblock, tambourine or conga part; a hand-percussion part for the kids woodblock (and later
  the Christmas sleigh bells) is a follow-up, not part of this build.
- Not used: the mute trumpet (no Staccato partner, brass writer can't pair it), synths of every kind, heavy kits.
- Patterns for the new genre (drums, bass, keys, guitar, orchestral answering lines) are written through the pattern
  lab, as earlier pattern batches were.

### Words and singing

- The lyric writer gets a children's brief: the rules in Goals above, plus the kind's line from the table. One verse per
  repeat of the tune.
- Singing: Casperaki's regular singers, natural production: no hard tuning, gentle reverb, no ad-libs or vocal chops
  by default **(my call)**.

### Mix and master

The engine's genre tables get a `children` entry, starting from Organic Vibes' values and tuned by ear by the owner
**(my call)**. Mastering uses the default reference until the owner picks a children's reference track.

## Second step: 6/8 and 3/4 (separate design later)

A separate project after this genre works: teach the converter, melody profiles, forms, patterns, lyric lines, Sing and
the engine to write and play 6/8 and 3/4, then add the waltz and lilting nursery songs. Christmas and ballads also gain
from it.

Built 2026-12-20 (docs/superpowers/specs/2026-12-19-three-four-six-eight-design.md): every kind draws its metre, half
4/4, 3 in 10 3/4, 2 in 10 6/8 (a proposal for the owner's listen). In 3/4 and 6/8 a fresh song sings the owner's
transcribed nursery tunes in those metres (the children-3-4 and children-6-8 banks: Happy Birthday, Lavender's Blue, My
Bonnie, Clementine, Rock-a-bye Baby; If You're Happy, Itsy Bitsy Spider, Pop Goes the Weasel, Row Your Boat, The Ants
Go Marching), and it draws one whenever one fits: in 300 sampled songs every 3/4 and 6/8 melody in every kind was one of
them. These tunes leap more than the 4/4 toddler rule (70% of moves steps or repeated notes) allows, so in 3/4 and 6/8
the step share required is the one the transcriptions measure (the profiles' step mean, 45% in 3/4 and 43% in 6/8); the
range stays at most a ninth. The tunes' lines also make derived tunes (lines rotated, mirrored, two tunes' halves
joined, each line's rises and falls kept but made a step each and ending on the original's last note, and a plain walk
from the first note to the last). They are extra material only: drawn for a fresh song only when no owner tune keeps
the rules for that section (none in the 300), and weighed with the owner's tunes when New melody or Write melody must
find a tune other than the one the song has (the walk only when nothing else fits). New rhythm on a 3/4 or 6/8 song
draws the rhythms of its metre's bank and keeps an action song's gaps on the metre's lines. A tune does not end its
section on a pickup into a line that is not there. The kinds keep their drums: action the children's kit, listening a
shaker and a clap, wind-down a soft shaker and a heartbeat kick (no masks or re-rolls), and the keys (wind-down only
until 2026-12-20, every kind since) play only styles with a note start on every beat of the bar.

Open for the owner's listen: whether derived tunes are wanted at all (New melody and Write melody would then only offer
the other owner tunes, a handful a metre, and refuse once they run out), and whether the 3/4 and 6/8 step share should
stay at the transcriptions' measure or move toward the 4/4 rule.

## Open work alongside (does not block the build)

- 13 more traditional nursery tunes in 4/4 (the target is 30 to 40 nursery songs), read from published notation or
  Sheet Music Direct, not guessed. Wanted: Skip to My Lou, She'll Be Coming Round the Mountain, The Muffin Man, Polly
  Put the Kettle On, Hush Little Baby, Baa Baa Black Sheep, Shoo Fly, Bobby Shafto, The Grand Old Duke of York, Johnny
  Works with One Hammer, Lucy Locket, Rain Rain Go Away, Go Tell Aunt Rhody.
- The 12 tunes written down from memory get a listen from the owner (each file says it was not read from a score).

## Left to the builder

- The exact list of places that need a `children` entry, and the order of the work.
- How the kind is stored on the song and passed to selection, patterns and the lyric writer.
- How the orchestral track type is routed in the engine (its effects group already exists: `orchestral`).
- The patterns themselves, the mix values and the exact melody checks, within the limits above.
- How to keep the children's data out of other genres (tests that prove no other genre draws `kids` sounds or the
  children's profile).

## How we know it works

- The owner listens to a batch (for example 6 songs of each kind) and judges: does it sound like a toddler song?
- Automatic checks: every fresh children's song stays in its kind's tempo range, uses no synths or heavy kits, keeps
  melodies within the range and step limits, repeats the same tune with new words (at most two split or merged notes
  per line), and lasts at most 2½ minutes; no other
  genre's fresh songs use `kids` sounds or the children's profile.
