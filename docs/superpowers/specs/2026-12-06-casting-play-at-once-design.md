# Casting: play at once (design, 2026-12-06)

Stage B of docs/superpowers/specs/2026-12-06-casting-stage-and-judges-design.md.

## Intent

A casting submitted in 1 in 360 starts playing as soon as the song can be heard, not when everything is ready. Today
the live player waits for the whole soundtrack. That means the script (about 7 s), the voices (about 40 s), the song's
export (instant if cached, about 29 s the first time) and the mix: 2 min 24 s from submit to ready in the measured run.
The judges' part is not needed until the panel, about 49 s into the show, so it is prepared while the song plays.

## Approach (owner chose A, 2026-12-06)

Two audio pieces, both mixed by the brain:
- **Performance piece:** the recut song, its fade, and the start of the applause (to the end of the performance
  segment). It is made at submit, from the song's export, without waiting for the script.
- **Judges piece:** everything from the judges' segment start: the applause carrying on, the lines, the music under the
  verdicts and the final applause. It is mixed once the lines are voiced.

The player:
1. Starts on a performance manifest. Its timeline has the performance and a judges' segment whose lines are not
   known yet ("judges pending").
2. Plays the performance piece.
3. When the judges are ready, fetches the judges' part: the final timeline and the judges piece.
4. Hands the scene the final timeline while it is still playing, and schedules the judges piece at the judges'
   segment start.

The alternative was each line sent to the browser and mixed there. It was not chosen: all lines are ready before the
panel anyway, and the mix and its loudness rules stay on the server, where they are tested.

## If the judges are late (agent's call, owner may change it)

The judges are late when the song has ended and the judges' part has not arrived. In that case:
- The windows fly in as usual.
- The judges sit listening, and a caption says "The judges are deliberating…".
- The applause dies down into the verdict music, which keeps going.

When the judges' part arrives:
- The lines start 1 s later.
- The final timeline is shifted by the delay.
- The votes and tally follow the shifted lines.

If the judges' part fails, the player says so in words (the task's error) and stops. Nothing is made up.

## The MP4

The MP4 export still uses the whole soundtrack (casting.wav), which the soundtrack task keeps making.

## 1 in 360

- After submitting, the user goes straight to the player. It shows "Preparing the stage…" until the performance
  manifest is ready.
- A casting is playable once its performance is ready (a new state, "performing ready").

## Not in this work

- Lines starting before every line is voiced.
- The page's load time (about 12 s) and the 0.3–0.4 s hitch after Play on the RTX.
