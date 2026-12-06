# Casting: stage and judges only (design, 2026-12-06)

## Intent

The owner: "No more casting show, just a rendition of the song by the singer on stage, followed by judge's comments."
The aim is speed: a casting should start at once in the live player. Today, a
casting needs about 5 minutes of preparation and about 2 minutes of rendering (about 7 minutes in all). The 5 December run
on "Nobody knows" took 20 s for the script, 250 s for the voices, 29 s for the soundtrack export and mix, and about
120 s to render 157 s of video.

## The show (about 75 s)

1. **Performance.** The singer on stage, from the song's intro to the end of its first chorus, as now
   (performanceCut, PERFORMANCE_FADE 3 s). It starts at once: there is no backstage scene, no judges' chat, no stage
   door, no meeting and no question.
2. **The entrance** (owner 2026-12-06): the performance fades out with the song, the applause rises, and the four
   judges' windows fly in one by one before the first judge speaks.
3. **Judges' comments and votes.** Four plain windows in a 2×2 grid, one judge in each (Ice, Nicky, Love, Bob, the
   realistic MakeHuman judges), from the shoulders up against a plain background. The heads are animated: the mouth
   follows the judge's voice (the timeline's levels), and they blink, nod and glance while the others talk. The window
   of the judge who is speaking is highlighted. Each judge's vote (yes or no) appears next to their window when they
   give it; the tally shows once all four have voted. The outcome and votes are chosen as today (outcome, votes).

```
┌──────────┬──────────┐
│   Ice  ✔ │  Nicky ✔ │
├──────────┼──────────┤
│   Love ✘ │  Bob ◀   │  ← speaking, not yet voted
└──────────┴──────────┘
```

## The script: one streamed call

The owner: in one go the script is cohesive (the judges answer each other, callbacks, the build to the votes).
- One DeepSeek call (reasoning off) writes the whole script (all the judges' lines, in plain English instructions) and
  plans it as it goes. There is no separate plan call and no call per scene. Measured 2026-12-06: a whole 22-line show
  took 7.9 s in one call (about 175 tokens a second); the judges' lines alone should take about 3 s.
- The answer streams. Each line is checked and goes to the speech service as soon as it is complete.
- The rule checks (speakers, line lengths, every judge votes as decided) run on the whole script. A script that fails
  is asked for again whole, with the problems named. There is no fallback.

## Voices

The speech service already batches up to 16 lines at once (since 2026-12-05 21:18) and keeps each voice's reference
between shows. The judges' lines (about 9) fit in one batch: about 20 s. Streaming the lines in lets voicing start
before the script is finished.

## Live in the browser; the MP4 stays as it is

The casting plays live in the browser (1 in 360, docs/superpowers/specs/2026-12-05-realtime-casting-design.md); the
MP4 export stays an optional, slower download, unchanged in role. What this work speeds up is the wait before Play and
the playback:
- **Play at once.** The song plays in the browser at once; the judges' lines stream in as they are voiced and the
  browser mixes them in (stage 2 of the real-time plan, "streaming voices and browser mixing", done for this format).
  The judges' speech (about 20 s, ready about 25 s after Play) has the whole 45 s of the song to arrive.
- **Lighter scenes.** Only the stage and the four windows are drawn; the backstage, corridor and stage-door sets and
  their lights go, so the shader warm-up shrinks and no set change mid-show forces a recompile.
- **Measured** on the first real run: the time from Play to the first sound, when the judges' lines are ready, and the
  frame rate through the show.

## Calls made by the agent (the owner may correct them)

- The performance scene stays as it is, with the seated audience (it is built and the owner wanted it to clap
  naturally). If the render is still too slow, the audience is the next thing to look at.
- The heads reuse the current judging scene's people and their mouth and blink animation.
- The old scenes (backstage, door, meeting, question, closing) stay in the code but this format does not use them.
- The singer does not speak.

## Non-goals

- Judges reacting to how the performance actually sounded (their lines are written while the song plays, as today).
- Changing the judges' voices, people or personas.

## Where the work is

- Brain (`apps/brain/src/casting`): writer (one streamed call), timeline (performance, then judges), the voices fed
  line by line, the live manifest; web: the live player mixes the song and the lines as they arrive.
- casperaki-video (`src/casting`): the 2×2 judges' windows and vote badges (one scene source for the live player and
  the MP4). That work goes on casperaki-video main (the film session pins the brain to it).

## Next steps (not in this work)

- **Play at once** (stage B): the song plays in the browser at once and the judges' lines stream in as they are voiced.
- **MP4 made on the user's own machine** (owner 2026-12-06): the browser already draws the show; an export steps it
  frame by frame (as the fast renderer does) and encodes with the browser's WebCodecs (H.264 video, AAC audio on the
  user's graphics chip), packed into an MP4 by a small JavaScript muxer and downloaded. No server GPU per export. A
  browser without WebCodecs is told it cannot export (no ffmpeg.wasm fallback).
