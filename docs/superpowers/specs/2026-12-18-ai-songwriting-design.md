# New song: three ways in (Casperaki, AI, Hum)

Owner's request, 2026-12-18. Approved in conversation; built the same day.

## Intent

The New song dialog gets a **Creativity** choice:

- **Casperaki**: as before. The genre's generator writes the melody along with the song.
- **AI**: lyrics are written first; ACE Music Flash (on the Spark) writes the song's form, chords and vocal melody to
  them; the genre's generator writes the orchestration around them.
- **Hum**: the existing Hum a song page, opened with the chosen genre.

Each journey shows a progress window with its steps, ticked off as they finish; the step under way is lit with its time
so far; a failed step shows why. **Hide** closes the window: an AI song carries on in the Tasks menu and appears under
Songs when it is made. There is no Cancel in this first version. The word shown is "AI", never "ACE" (owner).

## What ACE gives

Asked for a score only (`abc: true, music: false`), ACE Music Flash writes ABC notation in 3–20 s: tempo, key, the
sections by name (`% verse`), a chord per bar or half bar, a **vocal line** and one **instrument line** (a lead hook that
answers the singer and carries the tune where nobody sings). The instrument line is thrown away (owner); the vocal line
becomes the Vocal track, played by piano until it is sung, as any unsung melody is.

## The AI journey (brain task `aiSong`, on no song)

1. **Naming the song**: the title model names it, unless the dialog has a title. (First, not last: the lyric writer
   builds the chorus on the title.)
2. **Writing lyrics**: the lyric writer (Write lyrics' own, with the genre's habits and line lengths) writes the parts
   of the genre's usual form, the form the generator draws for the chosen seed: one line per two bars.
3. **AI is writing the melody and chords**: the lyrics go to ACE as a tagged sheet in that form's order, with the
   unsung sections as empty tags (`[Intro]`, `[Instrumental]`, `[Outro]`), in the chosen key and tempo.
4. **Reading the score** (`aiSong/aceScore.ts`): sections → Casperaki sections (`verse1`, `preChorus1`, …), a chord per
   beat, the vocal notes in beats from each section's start (ties joined, key signature and accidentals applied,
   triplets read). 2/4 scores (ACE writes slow songs in 2/4) are read as 4/4 bars two at a time; an opening odd 2/4 bar
   (a pickup) gets half a bar of rest before it. Anything else unknown is an error naming it.
5. **Building the backing** (`aiSong/aiSongBuild.ts`): generator params `structure` (the AI's form) and `chords` (its
   chords) on a fresh song of the genre; the vocal line of each section the genre sings becomes that section's
   `playedMelody` (as if played in from a keyboard: never changed by the generator, followed by the backing vocals,
   strings and brass); the lyrics are fitted onto those notes (`refitLyrics`). A verse takes the words of the verse with
   its number (more verses than written: the verses' words again in turn); a section longer than its words takes its
   lines again, a line per two bars (ACE repeats lines in long choruses). A section the genre sings but the AI left
   silent has its vocal tracks muted. The song is in the score's key; the tempo is the one chosen.

Served by `POST /api/songs/ai`; the task's steps drive the window, and a finished task carries `madeSongId`.

## Casperaki and Hum

- **Casperaki** writes the whole song in one request of about a second; the generator cannot report form, chords,
  melody and backing separately without faking it, so its window has the one step.
- **Hum** opens `/hum?genre=…` (kept when the hum's tempo suits the genre). Its window covers its waits:
  "Transcribing your hum and finding chords", "Completing the melody: version n of 3", then, after a version is chosen,
  "Building the song around your melody".

## Running it

ACE Music Flash answers only requests to a loopback host, so the brain reaches it through an ssh tunnel:
`deploy/datigator/start.sh` session `tunnel-ace-music` (127.0.0.1:16519 → spark 127.0.0.1:23765), and brain.env
`ACE_MUSIC_URL=http://127.0.0.1:16519`. On the Spark, ACE runs in the tmux session `ace-music`
(`~/apps/ace-music-flash`, models in `~/models/ACE-Music-V1-Flash`); it does not start by itself after a reboot.

## Known gaps

- ACE's score has no words under its notes, so the lyrics are laid on the notes in order. Where ACE sings more notes
  than there are syllables (rock verses: about two notes a syllable), the spare notes have no words, and Sing asks for
  words on them first (Refit lyrics or typing).
- A 2/4 score with an odd number of bars in a section after the first fails at Reading the score.
- Measured on the first runs (2026-12-18): the whole journey takes 1½–3½ minutes, most of it the lyric writer.
