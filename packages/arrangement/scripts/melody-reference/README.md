# Melody reference

How `data/vocals/habits.json` (each genre's melodic habits) is made. Only numbers are kept: no recording, tune or lyric of
these songs enters the repo, a bank or a prompt.

1. Put each song of `songs.json` at `<work>/<song>/song.wav`, outside the repo (ours: `/mnt/d/casperaki-data/melody-reference`).
2. With the vocals service's Python: `measure-recordings.py prepare <work>` (voice, beats, words), `outline <work> <song>` to
   choose each section's first bar and length for `songs.json`, then `notes <work>`.
3. `pnpm -C packages/arrangement exec tsx scripts/melody-reference/build-habits.ts --recordings <work> --hooktheory <work 2>`

`<work 2>` (ours: `~/casperaki-data/hooktheory/work`) is made by `hooktheory.py` from the Hooktheory data set, for the songs in
`luke-songs.json`.

`export-saved-songs.py` writes our own saved songs' melodies, which the scoring is checked against (`test/catchy-cost.spec.ts`).

`data/vocals/melody-styles.json` (each melody style's melodic and lyric habits, docs/77-catchier-melodies.md) is made from the
same data set: run `hooktheory.py`, then `pnpm -C packages/arrangement exec tsx scripts/melody-reference/build-styles.ts <work 2>`.
