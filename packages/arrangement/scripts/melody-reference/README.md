# Melody reference

How `data/vocals/habits.json` (each genre's melodic habits) is made. Only numbers are kept: no recording, tune or lyric of
these songs enters the repo, a bank or a prompt.

1. Put each song of `songs.json` at `<work>/<song>/song.wav`, outside the repo (ours: `/mnt/d/casperaki-data/melody-reference`).
2. With the vocals service's Python: `measure-recordings.py prepare <work>` (voice, beats, words), `outline <work> <song>` to
   choose each section's first bar and length for `songs.json`, then `notes <work>`.
3. `pnpm -C packages/arrangement exec tsx scripts/melody-reference/build-habits.ts --recordings <work>`

`export-saved-songs.py` writes our own saved songs' melodies, which the scoring is checked against (`test/catchy-cost.spec.ts`).
