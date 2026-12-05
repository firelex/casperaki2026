# The Studio assistant explains music and production

Approved by the owner on 2026-12-05: "Casperaki is an educational only app. I don't know that we need to recite numbers,
but principles for sure."

**Why:** Casperaki is for learning. The assistant beside the Song tab could change a song but not explain it.

**Goal:** it answers questions about the open song's composition and production, what to set levels to, why things are
routed as they are, and how Casperaki writes songs. It answers from the song itself and from a written guide.

**Not in scope:** new editing powers, other pages, a search over the developer docs.
**It fails if** it changes the song when asked a question, invents a reason, or recites statistics.

## Approaches

1. **A short guide opened by topic, plus tools that read the song** (chosen).
2. Everything in the prompt: simple, but slows every reply.
3. Search over `docs/`: developer notes, partly out of date, full of owner quotes and reference songs.

## Design

- **Guide:** `apps/brain/data/guide/*.md`, about 15 topics, principles in plain English. No Hooktheory statistics (the data
  is licensed for non-commercial use), no named artists. Each answer may use numbers of the open song (dB, bars, notes).
- **Reading tools** (always offered): `read_guide`, `explain_chords`, `explain_melody`, `explain_section` (what plays, what
  changed since the section before, automation), `get_part` (the notes the engine plays), `get_levels`, `get_mix`, `get_bus`.
- **The page sends** the mix (Pro on or off), the measured level of every track per section, and the notes the engine plays.
  Changing the mix still needs Pro.
- **Level advice** rests on measured average levels (RMS after the fader), always as a small step to try and listen to.
- **Answers:** edits one or two sentences; questions as long as they need. A question never changes the song.
- The melody formula on `feat/catchier-melodies` is described in the melody topic when that branch merges.
