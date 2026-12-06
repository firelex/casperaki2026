# Casting: stage and judges only (design, 2026-12-06)

## Intent

The owner: "No more casting show, just a rendition of the song by the singer on stage, followed by judge's comments."
The aim is speed: a casting should be close to real time in the live player and much faster as an MP4. Today, a
casting needs about 5 minutes of preparation and about 2 minutes of rendering (about 7 minutes in all). The 5 December run
on "Nobody knows" took 20 s for the script, 250 s for the voices, 29 s for the soundtrack export and mix, and about
120 s to render 157 s of video.

## The show (about 75 s)

1. **Performance.** The singer on stage, from the song's intro to the end of its first chorus, as now
   (performanceCut, PERFORMANCE_FADE 3 s). It starts at once: there is no backstage scene, no judges' chat, no stage
   door, no meeting and no question.
2. **Judges' comments and votes.** Four plain windows in a 2×2 grid, one judge in each (Ice, Nicky, Love, Bob, the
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

## Expected times (to be measured on the first real run)

- Preparation: about 25 s (script about 3 s, voices about 20 s, soundtrack a few seconds), all during the song.
  The live player starts at once.
- MP4: the performance renders as now (about 0.8 s a second of video, about 40 s); the four windows should take a
  few seconds. In all, about 45 s of rendering after about 25 s of preparation.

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

- Brain (`apps/brain/src/casting`): writer (one streamed call), timeline (performance, then judges), soundtrack
  (voices fed line by line), the live manifest.
- casperaki-video (`src/casting`): the 2×2 judges' windows and vote badges, in the fast renderer and the live
  player. That work goes on casperaki-video main (the film session pins the brain to it).
