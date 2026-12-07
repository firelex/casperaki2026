# Piano school, rebuilt on Beyer Op. 101 — design

Date: 2026-12-07. Supersedes the content of volume 1 in `2026-11-29-piano-school-design.md`; the pages, sound, grand
staff, 3D hands, full screen and tempo controls described there stay.

## Intent

The owner wants the piano school to follow a real, open (public-domain) piano school as closely as possible: its
explanations, its pictures and its exercises. It must work for a child **from the age of 3** who plays **alone** (no
teacher or Casperaki accompaniment), the way the owner's 7-year-old learned with Hans Bodenmann's school.

- **Content source:** Ferdinand Beyer, *Vorschule im Klavierspiel* Op. 101, Peters edition revised by Ad. Ruthardt
  (public domain; Ruthardt died 1934). Copy: `~/Downloads/beyer/beyer-op101.pdf` on datigator (IMSLP / archive.org,
  PMLP31149). It has German, English and French text; its English text may be used.
- **Inspiration only (copyrighted, never copied):** John Thompson's *Modern Course, First Grade Book*
  (`~/Downloads/john-thompson-piano-1.pdf`), Thompson's *Easiest Piano Course*, and Bodenmann's schools (the owner will
  get them). Their order of topics and page style may inspire us; their texts, tunes, drawings and photos may not be
  used, traced or re-rendered.

What we take from Thompson/Bodenmann in spirit: one new thing per lesson; a short explanation before each piece; a
full-page pen drawing with each piece; a story title and sing-along words; check-up and recital moments.

## Goals

1. A rebuilt piano school whose exercises come from Beyer Op. 101 note for note wherever the pupil can play them alone,
   plus public-domain folk and children's songs, each credited (`source`, e.g. "Beyer Op. 101, No. 5").
2. A **pre-reading start** for age 3 (finger numbers, black-key groups, high and low, finding middle C, playing from
   finger numbers and coloured keys), before staff reading begins; the staff then comes in step by step.
3. Every exercise page gets: a **parent note** (what to show and say), a **spoken line for the child**, a **drawing**, the
   **hand position**, and the credit. New page kinds: **Learn** (theory in small pieces, nothing to play), **Check-up**
   and **Recital**.
4. **Two modes**, switched on the school page and remembered:
   - **Parent mode:** the parent reads the notes out; nothing is spoken; tutor feedback shows as short text and
     highlights.
   - **Casperaki mode:** Casperaki speaks the child's lines and the tutor's feedback (Kokoro voice, pre-recorded).
5. **Listening with a MIDI keyboard** (Web MIDI): Casperaki follows what the child plays and tutors (below).
6. New **volume 1** (including the pre-reading start) goes live for the owner's review before volumes 2–8 are written.

## Non-goals

- No accompaniment or teacher part (Beyer's "three hands" pieces are used only for the pupil's line, and only where it
  stands up alone).
- No microphone listening (MIDI only). No iPad listening (Safari has no Web MIDI); the school still works there without it.
- No live AI-written lines; the Studio assistant/tutor is not involved.
- No locking of exercises, no scores or grades, no child accounts or progress tracking beyond what exists.
- No "book" page-turn view (approach B, below).

## Anti-goals (a failure even if it works)

- Any text, melody, drawing or photo copied from Thompson or Bodenmann.
- A tutor that nags, scolds or talks while the child is playing well.
- Following that loses the child after a restarted bar or a wrong note, so the child has to start over.
- A page so full of text and buttons that a 3-year-old's eye cannot find the music.

## Approaches (chosen: A)

- **A. Extend the current exercise page (chosen).** Add the parent note, spoken line, drawing, hand position and credit
  around the existing score; add Learn/Check-up/Recital page kinds; a pre-reading notation for the early lessons;
  replace volume 1's content. Least new machinery; keeps full screen, tempo, no count-in, which the owner approved.
- B. A "book" view, each lesson a page with the drawing filling it. Closer to a printed book, but a new page design
  that would rebuild the full-screen score and controls. Rejected for now; A's pages can be restyled later.
- C. Write all content first as a document, change the pages later. Rejected: the owner judges best on the live page.

## Content

### Volume plan (8 volumes; only volume 1 is written now)

Number of items per volume is no longer fixed at 20 (Beyer's sets come in 24s; Learn/Check-up pages are items too).

1. **Finding the keys** (pre-reading, our own content, Thompson/Bodenmann-inspired order): finger numbers on both
   hands, the black-key groups, high and low, loud and soft, finding middle C, first tunes from finger numbers (short
   public-domain tunes and short new rhymes), then the first notes on the staff at middle C. Ends with a Check-up and a
   Recital.
2. **The right hand in C position**: Beyer's elements in small Learn pages (staff, treble clef, note values as needed),
   Beyer's "Exercises in touch for the right hand" (Nos. 1–24, p. 8) and the pupil line of the "Theme with 12
   variations" (p. 11) where it stands alone, plus public-domain songs.
3. **The left hand**: Beyer's left-hand touch exercises (p. 8–9) and the pupil line of the "Theme with 8 variations"
   (p. 15), plus songs.
4. **Both hands together**: Beyer's "Exercises for both hands together" (p. 9) and the pupil parts of "Duets when both
   hands first play together" (p. 19) that stand alone.
5.–8. Following Beyer's First Stage in order: notes beyond five-finger position (p. 24–35), quavers (p. 37–38), the bass
   clef in full (p. 40), pieces in quavers (p. 47), ending with a recital. Exact contents decided after volume 1's review.

### Rules for content

- Exercises are written by hand (no generator, no LLM drafts), as before. Beyer's notes are kept exactly; where a
  small child needs words to sing, we add our own words (rhyming, not trite).
- Positions: volume 1 keeps the middle-C position (both thumbs share middle C), as in Thompson's and Bodenmann's
  beginner books. From volume 2, Beyer's C position: right hand C4–G4 (thumb on middle C); left hand C3–G3 (little
  finger on the C below middle C, thumb on G3).
- Beyer writes the early left hand in treble clef at C4–G4; his both-hands exercises (p. 9) only work with the left
  hand an octave lower, so **we play the left hand an octave below Beyer's written notes and show it on the bass staff
  from the start** (as the current school and Thompson do). *(My call.)*
- "Written by hand" means what it meant for the current volume 1: the building agent writes each item, line and word
  itself, one by one, in the session; no generation script, no batch LLM drafting. This includes the line bank.
- Explanations: Beyer's English text where it is short and clear; otherwise our own words. Each item has two texts:
  - `parentNote`: 1–3 short sentences to the parent ("Show your child…").
  - `childLine`: 1–2 short spoken sentences to the child ("Find the two black keys. Middle C lives just below them!").
- `checks.ts` keeps running on all content; it gains the Beyer positions (C position for both hands, notes beyond it in
  later volumes) and the pre-reading items.

## Pages and display

- **Exercise page** (existing, extended): credit line, the drawing (beside or behind the score, faint enough that the
  music stays readable), a hand-position view at the start (the existing 3D hands placed on their keys before playing,
  *my call* rather than separate rendered pictures), the parent note (parent mode) or a speaker button and the spoken
  line on opening (Casperaki mode).
- **Pre-reading notation:** for the pre-reading items the score is replaced by finger numbers over a strip of coloured
  keys (each finger a colour, matching the keys lit on the keyboard). The staff appears when the lessons reach it.
- **Learn page:** a picture and a few short paragraphs, the parent note / spoken line, optional "listen" examples; no
  score to play.
- **Check-up page:** a few short tasks ("Play middle C with your left thumb", "Show me the three black keys"),
  checked by listening when a keyboard is connected, ticked by the parent otherwise.
- **Recital page:** a piece from the volume, played start to finish, with a cheer at the end.
- **Mode switch** (Parent / Casperaki) and a **keyboard indicator** ("Keyboard connected") on the school pages.

### Drawings

New drawings only, in one fixed style so the school looks like one book: full-page black-and-white pen-and-ink
illustration, children's book, each drawn from our own piece's story. Made with MiniMax-H3-Image on casdgx01
(`h3image_still.py`, see memory `h3-image-stills`), one fixed style prompt, reviewed by the owner before going live.
Stored as WebP with the web app's public files (`apps/web/public/schools/piano/`).

## Listening and tutoring

### Following along (when a MIDI keyboard is connected)

- **Straight to following (owner's choice):** with a keyboard connected, the exercise page waits for the child's first
  note as soon as it opens; a "Listen" button plays the piece first (as now, hands showing) for a child who wants to
  hear it, and following resumes after it.
- The score does not run on a clock: no click, no playback while listening. The marker advances when the expected
  note (or chord) is played, at the child's pace.
- **Robust to children:**
  - a restarted bar (or restarted line) is recognised and the marker jumps back with the child;
  - an extra or repeated note is ignored;
  - a skipped note is let go after the child plays on correctly, so they never get stuck;
  - a wrong note is a wrong note at the marker (it does not move the marker);
  - steadiness is judged loosely (a 3-year-old roughly in time is fine); timing is not corrected in volume 1.
- The follower is a small, unit-tested matcher (expected notes in order vs. played notes, with a short look-ahead and
  look-back window); the exact algorithm is the builder's.
- Without a keyboard, exercises play as now.

### The tutor's steps

The tutor escalates only while the child stays stuck on the same note:

1. **Encourage**: on good playing, sparingly (start, end of a line, end of the piece), never during a good run.
2. **Correct gently** after a wrong note: "That was a D. Look at your right hand, which finger plays this note?"
3. **Show** after a repeated miss: the right key lights on the on-screen keyboard and the note is highlighted in the score.
4. **Play it** after a further miss: Casperaki plays the note (the exercise's piano sound) and says "Listen, this is
   G. Now you."

Thresholds (how many misses or seconds before each step) are the builder's, tuned on the owner's child. In parent
mode the same steps show as short text and highlights, nothing spoken.

End of an exercise: a cheer, "Again?" and "Next one". Nothing locks.

### The line bank (varied lines)

- Hand-written by me (no LLM generation at runtime or for the bank), plain and warm, for ages 3–7; never sarcastic,
  never "wrong!". Lines are short (under ~3 seconds spoken).
- **Situations**, each with many variants (target 20–40 each; more for the common ones):
  starting a piece; good start; end of a line; end of the piece (finished well / finished with help); a wrong note
  (by what went wrong: too high, too low, wrong hand, black key instead of white); showing the key; playing the note;
  a restart noticed ("Good idea, let's start that bar again"); a long pause ("Take your time"); coming back to an
  exercise; Check-up ticks; Recital cheers.
- **Slots** for note names, finger numbers and hands ("That was a {note}", "use finger {finger}", "your {hand} hand")
  are filled with separately recorded pieces, or each slot-filled line is recorded whole when the combinations are few
  (better sound; the builder picks per line).
- **No repeats:** the same line is not used twice within a session's recent lines (e.g. the last 20 of that situation).
- Stored as data (`lines.json`: situation → variants) plus the recorded files; the per-item `childLine`s are recorded
  the same way.
- **Voice:** Kokoro (`apps/models/services/liveact/kokoro`), recorded ahead of time by a script and served as static
  files. The owner picks the voice from 3 samples before the bank is recorded.

## Constraints

- Web MIDI works in Chrome/Edge on computers and Chrome on Android; not on iPad (stated on the page when no MIDI is
  available, quietly).
- Devices: computer and tablet (unchanged).
- Shared working tree: ship through `deploy.sh` only, no local web builds (memory `no-local-web-build-shared-tree`).
- No fallbacks: a missing recording, drawing or note in the data is an error, caught by the content checks.

## Calls made after the builder check (correctable)

- **Old volume 1 and titles:** the old exercises are removed (public-domain songs reused where they fit the new
  order); the 8 volume titles above replace the old ones; old addresses (/schools/piano/1/n) simply show the new items.
- **Piano only:** the new item kinds, the mode switch, keyboard indicator, drawing and credit are built for the piano
  school; shared interfaces gain optional fields only, so drums and production do not change.
- **Pre-reading items** are ordinary exercises (meter, tempo, note lengths, all quarter notes or longer) that play and
  can be followed like the others; only their display differs.
- **Nothing is remembered:** Check-up ticks and recital completions are not saved; the Parent/Casperaki mode is kept in
  the browser (local storage).
- **Releases:** release 1 = the new volume 1 in parent mode with listening and on-screen tutoring, drawings for the
  items whose drawings the owner has approved (an item without an approved drawing has none in release 1; the content
  check lists which). Release 2 = Casperaki mode (voice chosen, line bank recorded) and the remaining drawings.

## Left to the builder

- The follower algorithm and the tutor thresholds.
- How slot-filled lines are joined (separate pieces vs. whole recordings).
- The exact layout of drawing, parent note and score on tablet and computer.
- The pre-reading notation's look (within: finger numbers over coloured keys, colours matching the keyboard).
- Which public-domain songs fill gaps in volume 1, and which Beyer pupil lines "stand up alone" in later volumes.
