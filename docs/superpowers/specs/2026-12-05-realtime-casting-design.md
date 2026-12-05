# Real-time casting show

Date: 2026-12-05. Status: draft for the owner's approval.

## Why

A user writes a song in Casperaki in seconds. The owner wants the casting show (the talent-show video in which the
user's singer performs the song and four judges judge it) to be just as immediate: write a song, press a button, and
watch it performed and judged, without significant CPU or GPU work on our side. Today the casting show exists only as
a rendered MP4: a 142 s preview takes about 111 s to render on the RTX after the script and voices are made, and the
public offer means render time is user waiting time and GPU cost.

The owner is moving away from live-action (H3) casting back to animation: anime singers, rappers and dancers, with the
realistic (MakeHuman) judges that were already designed (the owner's earlier verdict: "the mix of realistic judges and
avatar singers actually works").

## Where it lives

In **1 in 360 Talent**, the fourth app on the start page (today "Coming soon"). The owner is moving the avatar builder
there too: users build their characters in 1 in 360 and cast them. Moving the avatar builder is a separate project and
not part of this design; this design only needs the singer's avatar as it exists today.

## Goals

- The casting show plays **live in the browser**, as a three.js scene in sync with the audio, starting within a second
  or two of the user pressing "cast".
- Our servers do only the LLM work (the script) and the speech (Breeze TTS voices the lines). No video rendering, no
  video encoding and no server-side mixing for the live show.
- The show **never freezes** to wait for audio once it has started.
- The MP4 export stays, as a slower extra for users who want a file. It may take as long as it takes.

## Non-goals

- Making the singer's vocal. The song (backing and sung takes) is already rendered before a casting starts.
- Changing the judges' speaking voices or the speech model. Breeze stays, because its voices are defined by a written
  description (the owner: "the good thing about Breeze is we can define how a voice sounds").
- Live-action (H3) casting. It stays as it is and is not touched.
- Moving the avatar builder into 1 in 360 (separate project, see above).

## Anti-goals (a failure even if it technically works)

- A loading screen. The wait must be filled by the show itself.
- Two diverging copies of the scene: the live show and the MP4 export must come from the same scene files.
- A show that stutters, stalls or drops lines on an ordinary laptop.

## Approaches considered

- **A. Play the existing casting scene live (chosen by the owner).** The anime casting scene in casperaki-video
  (`src/casting/*`) is already computed purely from the clock (positions, poses, mouths, dancing, lyrics), and the fast
  renderer already drives it by stepping its clock itself, outside Remotion. A live player in the web app sets that
  clock from the audio clock every frame; the browser mixes the audio with the Web Audio API instead of ffmpeg. Live
  show and MP4 share one scene.
- B. A separate lightweight three.js player written like a game. Fastest on weak hardware, but every set, shot and
  gesture would exist twice and drift apart. Rejected.
- C. Render on our GPU and stream video to the viewer. Keeps the GPU cost per viewer the owner wants gone. Rejected.

For filling the wait, the owner rejected a faster speech model (it would lose the described voices) and chose a
**stock opening**: fixed, pre-voiced audio whose pictures are drawn live and so can already show this act's singer.

## How it works

### 1. The stock opening (fills the wait)

When the user presses "cast", the show starts at once with:

1. The logo reveal (exists: `LogoReveal` in the casting video).
2. One of several **stock opening scenes**, picked at random so frequent users do not keep seeing the same one. Each
   is a fixed piece of the show with fixed, pre-voiced audio: the audience fills the seats, the judges walk to their
   desk and chat among themselves in character (Ice dry about the last act, Love teasing Bob, ...), the narrator warms
   the room up. The judges' lines are voiced once with Breeze in their approved voices (Ice and Love from their
   recordings as today) and stored as files; playing them costs nothing.
3. **This act's singer appears in it.** The pictures are drawn live, so the stock scene cuts to the user's own singer
   avatar backstage: pacing, warming up, checking the mirror, peeking through the curtain. These are pose and dance
   clips we already have. Nobody says the singer's name (the audio is fixed), but on-screen captions carry it (singer's
   name, song title), which costs nothing.
4. A **fixed hand-over moment**: the narrator's stock line ("... and here is our first act") after which the
   personalised backstage scene begins.

The stock scenes are data: a fixed timeline of shots, the judges' gestures and the stock lines (each with its file,
text, speaker, start and mouth levels), with placeholder slots where the singer appears. How many stock scenes to make
at first: the builder's call, at least three.

### 2. Making the personal part while the opening plays

Behind the opening, the brain writes this act's script with the LLM (as today, scene by scene: backstage, banter,
verdicts) and Breeze voices its lines **in the order they will play**, so the first scene's lines are ready first. The
work is pipelined: as soon as the backstage scene is written, its lines are voiced while the banter and the verdicts are
being written.

The client receives each finished line (its audio, its length, its mouth levels, its gain) as soon as it exists, and
schedules it.

### 3. The never-freeze rule

The show's timeline is laid out incrementally: a line's start depends on the lengths of the lines before it, which are
only known once those are voiced. The player plays a segment only once every line in it is voiced (backstage, then the
banter, then the verdicts), so a line is never late inside a segment.

Measured today: Breeze makes speech at about 0.6x real time (15 lines, 77 s of speech, about 2 minutes). The slack comes
from:
- the stock opening (its length chosen from measurements so the backstage scene is ready at the hand-over in the normal
  case);
- the backstage scene and the stage-door walk playing while the banter is voiced;
- the performance (about 60 s of song, no talking) while the verdicts are voiced.

When the needed segment is not ready at its hand-over point (a slow LLM, a busy GPU), the show plays a **holding
moment** that is part of the show, not a loading screen: for the opening, the audience cheering with the camera on the
curtain and the singer backstage; before the verdicts, the applause and the judges conferring silently (no words). The
hold ends the moment the segment is ready. This is a designed pause in the show, not an error path. A real failure (the
LLM's answer is invalid, the speech service fails) is not hidden: the show stops with a clear message saying what
failed, as everywhere else in Casperaki.

Making Breeze faster without changing the voices (voicing several lines at once on the GPU) is a possible later
improvement if the holds come up often; it is not part of this design.

### 4. The live player

- A new page in 1 in 360 hosts the casting scene from `@casperaki/video` (the web app already consumes that package
  for the dressing rooms).
- The scene's inner layer is separated from Remotion: file loading (today `delayRender`/`continueRender`/`staticFile`)
  and the frame clock (today `useCurrentFrame`/`useVideoConfig`) come in through a small interface that Remotion (for
  previews and the MP4 export), the fast renderer, and the live player each provide. The scene files stay the single
  source.
- The clock is the audio clock (Web Audio `AudioContext.currentTime`), so pictures follow the sound and never drift.
- The browser mixes the audio: stock opening audio, the beds and stingers (backstage music, the door fanfare, verdict
  beds, applause, outro), each spoken line at its gain, and the song (the existing exported master and, for mouths and
  the singing arms, the singer's and rapper's take levels as today). The loudness targets of today's ffmpeg mix
  (`apps/brain/src/casting/mix.ts`) are kept: each file's gain to its target is measured on the server when the file
  is made (cheap) and sent with it.
- Everything the scene needs from the timeline (line starts, mouth levels, the performance window, the applause) comes
  from the same timeline data the MP4 uses; the live player builds it up as lines arrive.

### 5. Making it fast enough on ordinary laptops

The live scene must hold a steady frame rate on an ordinary laptop's integrated GPU. Known costs and levers (from the
fast-renderer work):
- the 30-seat audience is about 70% of the scene objects: one shared skeleton per audience look, each seat on its own
  timing (the owner: "they just sit, but must clap naturally");
- load each avatar once;
- a quality setting (resolution scale, crowd size, shadows) chosen from the device, applied the same way every time.

The target frame rate and the reference laptop are the builder's to set with the owner (see "Left to the builder").

### 6. The MP4 export

Unchanged in principle: once the show has played (or on request), the brain renders the same scene to MP4 with the fast
renderer, including the stock opening. The export uses the finished timeline (holding moments that happened live are
left out of the export).

## Decided by the owner

- Approach A (the existing scene, played live in the browser; one scene for live and export).
- Breeze stays; no faster speech model.
- A stock opening with fixed pre-voiced audio, several variants, ending on a fixed hand-over line; the singer's avatar
  is shown in it; captions personalise it.
- The judges are the realistic MakeHuman judges already designed; singers, rappers and dancers stay anime.
- The casting lives in 1 in 360, where the avatar builder is moving.
- The MP4 export may take its time.
- The 3D files (Character Studio pack parts, Mixamo clips, sets) may be served to the public's browsers for now; the
  licences (packs: unknown; Mixamo: Adobe terms) must be settled before a paid launch.
- Laptops and desktops in landscape first; phones (portrait, a low quality tier, tap-to-start audio) are a later step.

## My calls (the owner may correct them)

- Holding moments inside the show when a segment is late, instead of a pause or a loading screen.
- Segments are played only when complete (no line-by-line streaming inside a scene).
- Gains measured on the server per file and applied in the browser.
- At least three stock opening scenes to start.
- Loading in stages: the logo reveal needs almost nothing and plays first; the judges, sets and crowd load behind it;
  the 1 in 360 page starts caching the scene's files before "cast" is pressed. Files are cached by the browser.
- One casting voiced at a time on datigator's GPU, others queued with their position shown (their opening plays only
  when their turn starts). Parallel voicing comes when queues form.
- The MP4 is rendered only when the user asks for it, never after every show.
- The stock openings use the existing Mixamo clips and walk code where they fit; any moves we lack (curtain peek,
  mirror check, sitting down in the audience) are listed for the owner to download from Mixamo, as with the dance clips.
- The live show and the MP4 need not match frame for frame: show time = timeline time plus the holds, which sit only
  between segments; shots are planned per segment, so adding a later segment never changes an earlier one.

## Left to the builder

- The shape of the clock/loading interface between the scene and its hosts.
- How finished lines reach the browser (polling the task, server-sent events, or a WebSocket).
- The stock scenes' exact shots and lines (written with the same cast profiles as the LLM uses; the owner approves the
  lines before they are voiced).
- Target frame rate and reference device, agreed with the owner.
