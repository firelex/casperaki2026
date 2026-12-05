# 1 in 360: design a singer, pick a song, submit a casting

Date: 2026-12-05. Approved by the owner in conversation ("Yes, go ahead"). Follows
`2026-12-05-realtime-casting-design.md` and `2026-12-05-casting-director-design.md`.

## Why

1 in 360 only played castings someone had started through the brain's API: the web app has no way to start one. The
owner: "Shouldn't I be able to design a singer (we had this in the studio, we should move it), pick a song and submit
it?" The site is behind the gateway's password, so 1 in 360 opens to every signed-in user (not only admins).

## Decided by the owner

- The flow lives in 1 in 360: your singers (design one or pick one), pick a song, submit; watch when ready.
- **The singer designer moves from Studio to 1 in 360**; Studio links to it.
- **The casting's performance is recut**: the song's intro, then the pre-chorus before the first chorus if there is
  one, then the first chorus (the verses are skipped). "We have the timestamps so we can cut ourselves."
- **The show decides the verdict**: drawn at random when a casting is submitted, weighted so most acts get through
  (my call on the weights, see below).

## My calls (the owner may correct them)

- Verdict weights: four yeses 30%, three to one 40%, not this time 30%.
- Only songs already sung by the chosen singer's voice (and with a chorus) can be submitted; the page says so and
  links to Studio to sing a song. No automatic singing in this step.
- Submitting chains the two tasks: the casting script, then (when it is done) the casting soundtrack; the user sees
  the casting "in the making" with its progress and a "ready" state, then Watch.
- A rapper is asked for only when the recut performance contains a rap part (the watch page's rapper choice, as
  today). The rapper is chosen at submit when needed.
- Old routes `/avatars`, `/avatars/new`, `/avatars/:id` (and the realistic ones) redirect to the new 1 in 360 routes.

## The recut (brain)

- From the song's timing (`songTiming(song).sections`, names like `intro`, `verse1`, `preChorus1`, `chorus1`; match
  case-insensitively ignoring spaces and hyphens): keep the first section when it is not a chorus or pre-chorus
  ("the intro"), then jump to the pre-chorus right before the first chorus if there is one, else to the first chorus;
  play to the end of that first chorus. When the song starts with the pre-chorus or chorus, nothing is cut.
- Audio: the cut is made from the song's export with a short crossfade (about 30 ms, equal power) at the join; the
  joins fall on section starts, which are on bar lines, so the beat stays in step.
- Everything timed in song time follows the cut through one mapping (song time → performance time): the sections,
  the lyrics and karaoke word times, the rap parts (dropped when cut away), the singer's and rapper's mouth levels,
  the master levels. One module owns the cut (`performanceCut`) and every user of song time goes through it.
- The timeline's performance length is the cut's length.

## The brain's API for 1 in 360 (for every signed-in user)

- `GET /api/talent/singers` → the user's avatars with their singer voice (id, name, portrait, singerId, voiceName or
  null).
- `GET /api/talent/songs?avatarId=<id>` → the user's songs this avatar can perform: sung by the avatar's voice and
  with a chorus: `[{ songId, title, hasRap, rapInPerformance }]`.
- `POST /api/talent/castings { songId, avatarId, backstory?, rapperId? }` → 202 `{ casting }`: draws the verdict,
  starts the script; the soundtrack starts by itself when the script is done. 400 naming the reason (not sung by this
  voice, no chorus, a rapper needed, name clash, …).
- `GET /api/talent/castings` → the user's castings, newest first:
  `[{ songId, title, singerName, state: 'writing' | 'voicing' | 'ready' | 'failed', step?: string, percent?: number,
  message?: string, updatedAt }]` (`percent` from the tasks' steps: the script's moments, the soundtrack's lines).
- The live player's routes (`/api/songs/:id/casting/live`, `…/files/*`, `/api/live-files/*`,
  `/api/songs/:id/casting/soundtrack.wav`) are open to the song's owner, not only admins. `GET /api/castings` stays
  as it is or becomes an alias of the list above.
- The MP4 video task stays admin-only.

## The web (1 in 360)

- `/talent`: "Your castings" (in the making with progress, ready with Watch, failed with the reason) and a
  "New casting" button.
- `/talent/new`: three steps on one page: 1 your singer (cards with portrait and voice; "Design a new singer"),
  2 the song (only songs this singer can perform; a note and a Studio link when there are none), 3 an optional back
  story (at most 1200 characters) and, when needed, the rapper; Submit → back to `/talent`.
- `/talent/singers`, `/talent/singers/new`, `/talent/singers/:id` (and the realistic ones for admins): the existing
  Avatars page and dressing rooms, moved; Studio's navigation links there.
- `/talent` and `/talent/casting/:songId` open to every signed-in user.

## Testing

- The recut: section choice for songs with and without intro, pre-chorus, rap; the mapping of lyrics, levels and rap;
  the cut audio's length and the crossfade (ffmpeg on a synthetic song).
- The API: each route, the eligibility rules, the chaining (script done → soundtrack starts), the verdict draw (all
  three, weights within tolerance over many draws), access for a non-admin user.
- The web: the steps, the eligible-song list, the redirects, the castings list states.
- One real casting through the new flow in the browser on a copy of the live database.
