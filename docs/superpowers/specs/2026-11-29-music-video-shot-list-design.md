# Music video, part 1: a shot list, and the Casper Pop chorus

Date: 2026-11-29. Status: the owner chose approach B and this scope ("start with the chorus"). Calls marked
**(my call)** were made without the owner and can be changed.

## Intent

The owner wants a real music video for Casper Pop: a story told through a storyboard, a set for each scene, and filming
with close-ups, several cameras and cuts. As with the casting video, the first video may be partly hand-made. What
matters is the system behind it: what is specific to Casper Pop becomes data, so that other songs get their own videos
from the same machinery, and later from a storyboard the language model writes from the lyrics.

The story (agreed with the owner):
- The verses are memories of a romance, told in order by the lyrics: meeting at the corner store, the dropped keys, the
  walk past the parking lot, fingers finding each other in the dark street, the couch at 2 a.m. with shared
  headphones, staying the night, the mom knocking.
- The choruses are "now": the singer alone with her phone ("I hit block then I check / did you notice me yet"), dancing
  and singing with backup dancers. They are filmed with close-ups, frequent cuts and many camera angles.

**This document covers the first part only:** the shot list (the generic storyboard format), DeepSeek writing it
from the song (owner 2026-11-29: "you should write one with DeepSeek"), and the chorus filmed with it. The verses (story sets, acting clips, two-person moments) come in a later part on the same format.

## Goals

1. **A shot-by-shot storyboard as data.** Each shot names its time span, set, people, what each person does, and how
   it is filmed. It is the format every music video uses.
2. **DeepSeek writes it.** It works from the song's lyrics, sections, timing and title, and may use only what the
   engine can film (its sets, actions, framings, roles and phone events). It first writes a story treatment for the
   whole song (what "now" is, what the memories are, the setting of each section), then the shot list for the
   sections being filmed.
3. **A virtual cinematographer.** A shot can leave the camera to it ("auto"). It also turns framing words (close on the
   face, close on the hands, medium, wide, low, over the shoulder) into actual camera positions, and moves them.
4. **The chorus set:** a neon "Casper Pop" space at night, in the stylised neon look the owner liked for the artwork.
5. **The phone:** a phone prop in the singer's hand, with a lit screen, for the lines about blocking and checking.
6. **The first Casper Pop chorus rendered on its own**, about 16 seconds, so each try is quick to look at.

## Non-goals (this part)

- The verses: street, shop, couch and bedroom sets, acting clips, two people touching.
- DeepSeek writing shots for sets and actions that do not exist yet: in this part it may only choose the neon chorus
  set, so it writes shots for chorus sections only. The treatment covers the whole song, for part 2.
- Editing shot lists in the website. In this part the written treatment and shot list are read as files (the task's
  output) and judged on the rendered video.
- Rendering the whole song with a shot list; this part renders the chorus span. Part 2 renders whole songs once the verses exist.

## Anti-goals

- **A "music video" that is the dance floor video with different words on the boxes.** The chorus must look filmed:
  real close-ups of the face and of the hands, cuts that land on the music, at least five clearly different camera
  set-ups in one chorus.
- **A second engine beside the current one.** The shot list sits on the existing avatar video: same avatars, dancing,
  dance clips, lip sync, microphone, levels and audio.
- **Silent substitutes.** A shot that asks for a set, person, action or framing that does not exist fails the render
  with a message naming the shot (owner's standing rule: no fallbacks).

## Constraints

- **Code location.** The video engine lives in `casperaki-video` (GitHub `firelex/casperaki-video`, worked on in
  `~/apps/casperaki-video` on datigator). The brain consumes it as a git dependency pinned by commit.
  The brain and website live in `casperaki` (this repo).
- **Purity.** Everything visible is a pure function of the song time, so frames rendered out of order in parallel tabs
  agree. This includes shots, camera, poses and the phone screen.
- **Rendering.** Remotion with three.js; GPU through the WSL D3D12 driver (`GALLIUM_DRIVER=d3d12`,
  `LD_LIBRARY_PATH=/usr/lib/wsl/lib`), as the casting video does.
- **Avatars.** The singer is the avatar of the singer who sang the song's latest Sing take, as today. The backup
  dancers are chosen by id, as in the casting video's dancer choice. Anime avatars only (owner 2026-11-28: performers
  stay anime). Mixamo clips stay out of git (Adobe terms); they live in `~/casperaki-data/dance-clips`.
- **Schema rules.** The shot list schema is zod 4 in the engine. The brain (zod 3) validates it with the engine's
  `safeParse`, as it already does for avatar recipes.

## Approaches considered

- **A. Grow the current music video:** add a neon scene, a faster chorus camera and a phone. Quickest, but the
  storyboard stays one entry per section, which a story video cannot work with, so it would be rebuilt for the verses.
- **B. A shot list on top of the current video's engine (chosen by the owner).** A new shot-level storyboard rendered
  by the existing avatar video. The chorus is its first user; the verses later need new sets, clips and moves, not a
  new system.
- **C. A separate story-video composition, like the casting video.** Cleanest separation, but it duplicates the
  dancing, lip sync and avatar handling for no gain yet.

## The design

### 1. The shot list (engine: `src/schema/shots.ts`)

A video input may carry `shots` in place of the per-section `storyboard`; giving both is an error. Shots are timed in
the music, so they stay on the beat whatever the tempo:

```
Shot {
  from: { bar, beat }     // bar 0-based from the song's first bar; beat 0..beatsPerBar-1 (may be fractional)
  to:   { bar, beat }     // exclusive; shots tile the rendered span with no gaps and no overlaps
  set: SetId              // "neonChorus" in this part; the four current scenes are sets too
  cast: [{
    who: "singer" | "dancer1" | "dancer2" | "dancer3" | "dancer4",   // roles, bound to avatars at render time (see People)
    mark: "front" | "left" | "right" | "backLeft" | "backRight",   // where they stand on the set (my call: named marks, not coordinates)
    action: "sing" | "dance" | "phone" | "singPhone" | "idle"
  }]
}
ShotList {
  shots: Shot[]
  phone?: PhoneScript      // the phone screen's one timeline for the whole video (section 4)
  camera: "auto" | {
    framing: "closeFace" | "closeHands" | "medium" | "wide" | "low" | "high" | "overShoulder",
    on: Role,                                               // who the framing is about
    move: "still" | "pushIn" | "pullOut" | "orbit" | "drift" // over the shot's length
    side?: "left" | "right"                                 // which side of the subject (default by a hash, so cuts alternate)
  }
}
```

- **Actions.**
  - `sing`: the current lead performance, with the microphone at the mouth.
  - `dance`: the current choreography, with the dance clips.
  - `phone`: the phone in the left hand, raised to look at, thumb moving; the right hand holds the microphone low.
  - `singPhone`: singing into the microphone while glancing at the phone, held lower.
  - `idle`: standing, breathing, small sway.

  `phone` and `singPhone` are built procedurally like `sing` (**my call**: they do not wait for Mixamo clips). Clip-based
  actions are added in part 2 as further action ids, with each clip named in the action list.
- **Checks** (input parse, each failing with the shot's number and time):
  - shots tile the rendered span;
  - every avatar named is in the video;
  - one person per mark;
  - `on` is in the shot's cast;
  - every set and action exists;
  - `closeHands` needs an action with something in the hands.
- **People are roles, not avatar ids** **(my call, from the review)**. A shot list says "singer" and "dancer1" to
  "dancer4", so a checked-in shot list, and later one written by the language model, works for any user. At render
  time the brain binds them, as the casting video does:
  - the singer is the avatar of the singer who sang the song's latest Sing take, found automatically; the render fails
    if there is none;
  - the dancers are the `dancerIds` of the request, in order.

  A role used in the shot list but not bound fails the render.
- **The per-section storyboard keeps its own camera path** **(my call, from the review)**. The website's storyboard
  and today's camera rules (`planShots`, with its per-section choices wide, on the singer, orbit, low, crane) stay as
  they are. A video input carries either a storyboard or a shot list, never both. The new cinematographer serves shot
  lists only. Current videos therefore render exactly as before. The regression test is that the storyboard code path
  is untouched and its existing tests pass. Merging the two paths is left for later, once shot lists cover what
  storyboards do.

### 2. The cinematographer (engine: `src/film/`)

- **Framing to a camera.** Each framing is a camera position and aim relative to the subject's bones, at the head,
  chest or hands, read from the posed avatar so the aim follows the moves. Each framing also has a lens, kept within
  the set's camera limits.
  - `closeFace`: head and shoulders, long lens.
  - `closeHands`: the hands, from the side, the phone screen readable.
  - `medium`: waist up.
  - `wide`: the whole group and the set.
  - `low`: from knee height, looking up.
  - `high`: from above, looking down.
  - `overShoulder`: behind the subject's shoulder, onto what they hold or the camera beyond.
- **Moves.** Eased over the shot: `pushIn` and `pullOut` change distance by about 20%, `orbit` turns about 25°
  around the subject, and `drift` is a slow sideways slide. `still` has a faint hand-held sway (**my call**), so no shot is dead.
- **"auto" shots.** The cinematographer picks the framing per sub-shot by fixed, seeded rules:
  - cut every bar, plus a cut on the downbeat of each new lyric line;
  - face close-ups on the hook words, the hands while someone's action is `phone`, and wides on the bars without singing;
  - no framing twice in a row, and the side alternates.

  These rules are for shot lists only. The storyboard's camera rules are unchanged.
- **The chorus pulse** (the punch-in on every beat) stays for wide and medium shots only; never in close-ups.
- **Depth of field** on close-ups, if the GPU budget allows a bokeh pass. It is the builder's call whether it is worth
  it; if built, it is on for every close-up, not optional per shot.

### 3. The neon chorus set (engine: a new scene module, `neonChorus`)

A dark, wet-looking floor that reflects, with a back wall of neon tubes and a large neon sign reading "CASPER POP"
(the song title, from the input: the set is generic, the sign shows the title). Haze, coloured beams following the
music's level, and pinks, cyans and violets that change per section with the existing palettes. Marks for five people.
Camera limits allow low and close work. It must hold up in close-ups: no visible seams near the marks.

### 3b. Nothing over the picture **(my call; the owner's to confirm)**

A shot-list video draws no lyric band and no logo over the picture, as filmed music videos do. The avatar video's
`Overlay` becomes an option that storyboard videos keep. The casting video's logo reveal and closing card open and
close the full video (part 2). The chorus excerpt has neither.

### 4. The phone (engine: a prop beside `mic.ts`)

A modern phone in the left hand, attached to the hand bone like the microphone. It shows whenever the holder's action
is `phone` or `singPhone`.

Its screen is a lit texture, drawn as a function of the song time from the shot list's one `phone` script for the whole
video **(my call, from the review)**. One timeline is used because the phone is on screen across several shots, and the
screen must carry on from one shot to the next:

```
PhoneScript {
  contact: string                       // the name at the top of the chat
  events: [{ at: { bar, beat }, kind, text? }]   // in time order
}
kind: "send"        // the singer's message bubble appears (text)
    | "receive"     // a message from the contact appears (text)
    | "typing"      // the contact's "typing…" dots start
    | "stopTyping"  // they stop
    | "blockPress"  // the Block button lights and the chat greys ("blocked")
    | "unblock"     // the chat comes back
```

The shot list writes the script; nothing is read from the lyrics automatically. A later language-model writer will
fill it from the lyrics.

For Casper Pop's chorus, the plan is:
- a sent message, "u up?";
- blockPress on "I hit block";
- unblock on "then I check";
- typing on "did you type back", stopping before "I bet", with no reply.

### 5. Rendering only the chorus (engine + brain)

- **Engine:** the video request takes an optional span `{ fromSeconds, toSeconds }`, and renders only those frames,
  with the audio cut to match.
- **Brain:** a new route, `POST /api/songs/:id/video/shots` **(my call, from the review)**, takes `{ shotList, span,
  dancerIds, orientation, quality }`.
  - It is separate from the website's storyboard video, so the website's full video file is never replaced.
  - Levels are measured in the brain, not by the browser, as the casting video does: the music from the exported
    master, and the voice from the lead's vocal takes. This reuses `takeLevels` and the soundtrack levels code from
    `src/casting/video.ts`.
  - The result is written beside the song's other videos as `shots-<orientation>-<quality>.mp4`, with its own status
    file. The owner gets it by scp until the website shows it (part 2).
- **The first run:** through the brain API. First `writeShotList` for Casper Pop, then the render of the first chorus
  from that task. The written list is copied into the repo as `apps/brain/test/fixtures/shot-lists/casper-pop.json`,
  where it is reviewable and becomes a test fixture.
- **Orientation:** landscape only in this part **(my call)**; portrait framings come later, since every close-up has
  to be framed and checked again for it.
- **Span:** the first chorus, bars 28–35 (56–72 s at 120 bpm), plus the last bar of the pre-chorus as a lead-in, so
  the first cut lands on the chorus downbeat. **(my call)**

### 6. DeepSeek writes the shot list (brain: `src/musicVideo/writer.ts`)

The same pattern as the casting writer (`src/casting/writer.ts`), through the same chat model (`ASSISTANT_LLM_URL`,
DeepSeek):
- **No repairs.** An answer that is not what was asked for fails the task, quoting the answer.
- **The prompts are plain English.** They spell out every term (what a framing, a mark and a role are) and assume
  nothing about Casperaki.

The steps:
1. **The treatment.** One call. The input is the title, the genre, the tempo, every section in order with its lyrics
   (the rap's lines too), and how long each lasts. DeepSeek returns, per section: whether it is "now" or a memory, the
   setting in a sentence, and what happens.
2. **The shot list, one section at a time.** For each section being filmed (the choruses in this part), one call. It
   sees the treatment, the section's lyric lines with the bar and beat each starts on, the bars, and the closed lists
   of what can be filmed:
   - the sets with a sentence each;
   - the marks;
   - the roles with how many dancers there are;
   - the actions with a sentence each;
   - the framings, the moves, and the phone event kinds.

   DeepSeek returns the shots and the phone events for that section as JSON. It is told the rules the checks enforce:
   shots tile the section, cut on bar lines or on a lyric line's first beat, at least five different framings, no
   framing twice in a row, and close on the hands only with something in them.
3. **The check.** The brain checks the whole list with the engine's `ShotListSchema.safeParse` plus the span checks.
   A failure fails the task with the reason and DeepSeek's answer.

It runs as a background task, `writeShotList`, like the casting script. Its result is the treatment and shot list,
stored as `<task files>/<task id>/shot-list.json`. The render route (section 5) takes `{ shotListTaskId, … }` and uses
that task's list instead of a list in the request.

The bar DeepSeek's chorus must reach is the one sketched for Casper Pop below. It is not given to DeepSeek; it is what
the owner judges by:

| Bars | Lyric | Shot |
|---|---|---|
| 1 | "Casper pop" | wide, low; the whole group hits the first move |
| 2 | "I hit block" | close on the hands: the phone, Block lighting up |
| 2½ | "then I check" | close on the face, side; she looks down at the phone |
| 3–4 | "did you notice me yet" | medium, push in; the dancers behind |
| 5 | "Casper pop" | high wide; everyone dancing, sign above |
| 6 | "I go back just to peek" | over the shoulder onto the phone screen |
| 7 | "did you type back" | close on the face, other side; typing dots on the phone |
| 7½ | "did you miss me" | medium on a dancer pair, orbit |
| 8 | "I bet" | low hero on the singer, pull out to wide |

## Testing

- **Unit tests in the engine:**
  - shot list parsing and every check above;
  - shot tiling over the span;
  - the per-section storyboard turned into shots (one per section, camera "auto");
  - "auto" chorus cuts landing on bar lines and lyric-line downbeats;
  - no repeated framing;
  - framing poses within the set's camera limits;
  - the phone screen's state at given times.
- **Regression:** a current storyboard video renders the same as before. Compare frame stills from a short preview
  render before and after.
- **Writer:** unit tests with a scripted fake chat model, as the casting writer has. They cover:
  - the prompts carry the closed lists and the section's timed lines;
  - an answer naming an unknown set, action or role, or breaking the tiling, fails, quoting the answer;
  - a good answer becomes a valid shot list.
- **Visual:** stills at each of the chorus's shots (the engine's `render-avatar-still` script), looked at before the
  full chorus render. Then the chorus render, given to the owner.

## Left to the builder

The exact lens and distances per framing; how the hand-held sway feels; the neon set's geometry and palette; the
phone model and screen art; whether depth of field is affordable; the order of work.
