# Transcribing song melodies from Sheet Music Direct

Instructions for the Claude Code session on the Mac that reads sheet music in the owner's Chrome (Claude in Chrome)
and writes down the sung melody of real songs. Another Claude session, on the machine "datigator", checks each file
and turns it into the data the melody generator learns from. You only transcribe; you do not change any other file.

## Why

Casperaki writes melodies for new songs. For each music genre it measures real songs (how often a line starts just
before the bar, how big the jumps are, which chord notes lines end on, how lines repeat) and builds melodies that
sound like the genre without copying any song. For six genres we already have the rhythm of about 75 real songs, but
not their pitches. Your job is to read the pitches (and chords) off the sheet music.

## Rules from the site's terms (the owner's subscription)

- Read only what the site's viewer shows on screen: look at the page, zoom, take screenshots, turn pages.
- Never pull data out from behind the page: no reading the page's code, network traffic, hidden files, downloads or
  the viewer's internal note data. No downloading PDFs.
- Never share the owner's login, and never put the sheet music itself (images, PDFs) in any file or commit.
  Only your own written transcription goes in the repo.

## What to transcribe

Work through `songs.md` in this folder, genre by genre, top to bottom. For each song, transcribe the sections listed
there (for example "Verse" and "Chorus"). Each section is exactly **8 bars**:

- Bar 1 is the first bar of the section: the bar where the section's first strong beat falls (the first bar after
  the section's label, double bar line or rehearsal mark). If the sung line starts a little before that bar (a
  "pickup": for example "and I" sung on the last beat of the bar before), include those notes too, as bar 0.
- Take bars 1 to 8, even if the section goes on longer. If the section is shorter than 8 bars, write the bars it has
  and set `"short": true`. Never invent or repeat bars to fill it up.
- If the song has the section more than once, take its first appearance.
- If a section listed in `songs.md` has two entries of the same kind (for example two choruses), take the first and
  the second appearance.

Search the site for each song by title and artist. Prefer, in this order: "Lead Sheet / Fake Book", "Piano, Vocal &
Guitar Chords (Right-Hand Melody)", "Piano, Vocal & Guitar Chords", "Easy Piano" (last resort: easy versions often
simplify the rhythm; say so in `notes`). Use the original key; do not transpose in the viewer.

## How to read carefully

- Read only the **vocal melody**: the top staff with the lyrics under it (in piano arrangements, the separate vocal
  staff above the piano). Ignore the piano part.
- Zoom in so one line of music (one system) fills the screen. Read one bar at a time.
- Before reading notes, write down the key signature, the time signature and the tempo marking.
- For each note: its pitch with octave (middle C is C4; write sharps as `#` and flats as `b`, for example `Eb4`,
  `F#3`), where it starts in the bar (in beats, counting from 0: in 4/4 the beats are 0, 1, 2, 3; an eighth after
  beat 2 is 2.5; a sixteenth after beat 1 is 1.25) and how long it lasts in beats (quarter 1, eighth 0.5, dotted
  quarter 1.5, half 2, sixteenth 0.25, triplet eighth 0.333).
- Accidentals hold to the end of the bar. Notes tied together are one note: add the lengths (a note tied over the bar
  line belongs to the bar where it starts).
- Write the syllable sung on each note (a held note over several syllables does not exist; a syllable over several
  notes gets `"-"` on the later notes).
- Check every bar: the notes and rests must add up to the bar's length (4 beats in 4/4). If they do not, read the bar
  again.
- Chords: write the chord symbol printed above the staff and the beat where it starts.
- Repeats, first and second endings, "D.S." and "Coda" signs: follow them the way a singer would sing the song and say
  in `notes` what you did.
- When you are unsure of a note (blurry, hidden by a page turn, too small), do not guess silently: give your best
  reading and add `"unsure": true` to that note, and say why in `notes`.

## The file to write

One file per song: `<genre>/<song-title-in-lowercase-with-dashes>.json`, for example
`ballad/someone-like-you.json`. The genre is the heading the song sits under in `songs.md`.

```json
{
  "title": "Someone like you",
  "artist": "Adele",
  "arrangement": "Piano, Vocal & Guitar Chords (Right-Hand Melody)",
  "productId": "123456",
  "key": "A",
  "mode": "major",
  "timeSignature": "4/4",
  "tempo": 67,
  "sections": [
    {
      "type": "Verse",
      "appearance": 1,
      "short": false,
      "bars": [
        { "bar": 0, "notes": [ { "pitch": "E4", "start": 3.5, "length": 0.5, "syllable": "I" } ], "chords": [] },
        { "bar": 1, "notes": [ { "pitch": "A4", "start": 0, "length": 1, "syllable": "heard" } ], "chords": [ { "chord": "A", "start": 0 } ] }
      ],
      "notes": "Bar 0 is the pickup. Bar 5, beat 3: the sixteenth is hard to read, marked unsure."
    }
  ],
  "notes": "Anything about the whole song."
}
```

- `bars` holds bar 0 (only when there is a pickup) and bars 1 to 8. A bar with only rests has `"notes": []`.
- `type` is one of `Verse`, `Pre-chorus`, `Chorus`, `Bridge`, as in `songs.md`.
- A section that comes after a key change (the key signature or the chords move to a new key) gets its own `"key"` (and
  `"mode"` if that changes too), next to its `type`, for example `"key": "D"`.
  Check the key by the section's own chords and notes, not by the song's first page: a chorus a few semitones up, or
  a minor pre-chorus in a major song, needs its own `"key"`/`"mode"`. The converter on datigator refuses a section whose
  notes and chords fit another key's scale much better than the one it is labelled with.
- `productId` is the number in the page address (`.../ID_No/<number>/Product.aspx`).

## When a song is done

1. Check the file is valid JSON and every bar adds up.
2. From the repo root: `git pull --rebase`, then `git add packages/arrangement/data/vocals/transcriptions/<genre>/<file>.json`
   (that file only, never `git add -A` or `.`), `git commit -m "data(transcriptions): <title>"`, `git push`.
3. Go on to the next song. Do one song first and stop, so the owner can check it by ear; after the owner says the
   first one is right, go on through the list without stopping.

If a song is not on the site, add it to `missing.md` in this folder with what you searched for, and go on.
