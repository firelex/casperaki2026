# AI producer episodes: design

Date: 2026-12-14. Status: draft for the owner's approval.

## Intent

An AI producer makes a whole song in the Casperaki Studio, from an empty project to the export, while the screen is
recorded and the producer talks over it like a producer on YouTube. The owner uploads the finished videos to YouTube.
Later an animated picture of the producer goes in a corner of the screen (Breeze TTS voice, a talking-head animation
such as SoulX FlashHead); that part is not in this build, but this build must leave room for it.

Why: Casperaki is an education app. People want to make music themselves, not type a prompt and get a song; a video
that shows a real producer making a real song in the app, and saying why, teaches and advertises the app at once.

## Goals

- From a short brief by the owner (for example "dark Techno, something about leaving the city"), produce one finished
  MP4 of 5 to 10 minutes with no further input.
- The producer acts as if the idea is its own ("I've been wanting to do something dark…") and runs with it.
- Every change is visibly made in the real Studio: a cursor moves to the real control, opens the real menu and picks.
  What the video shows is what happened.
- Narration in the tone of a YouTube producer: casual, opinionated, the reason slipped in, never a lecture.
- The producer listens back now and then; its reactions rest on something real.
- Extensible: a new Casperaki feature is added to the producer by giving it a tool and a click path; a check fails
  while either is missing.

## Non-goals (this build)

- The animated producer picture and face animation (only a reserved corner and the timed narration it will need).
- A producer that students watch live inside the app.
- The owner reviewing a script or asking for re-takes mid-session.

## Anti-goals (it fails even if it works)

- Faked work: edits that happen in the data while the screen shows nothing, or a cursor that acts instead of clicking.
- Invented reactions ("that snare is crispy") with nothing measured, read or heard behind them.
- Classroom tone.
- Misclicks, error dialogs or dead air in the final video.
- A producer voice cloned from anyone who has not consented (owner's rule: singers and voices are consented voices).

## Approaches considered

- **A. Music tools + a player that performs each tool by clicking the real app** (chosen). The producer thinks in
  musical actions (the Studio assistant's tools); a separate player performs each one in the Studio with a visible
  cursor, finding controls by stable labels. Reliable and honest; cost: every tool needs a click path.
- **B. The producer drives the browser itself** from screenshots and page labels. Little work per feature, but slow,
  wandering, misclicks on camera, and the model's attention goes to finding buttons instead of the music. Rejected.
- **C. Tools edit the song directly (as today) and a cursor is drawn on afterwards.** Cheapest, but the screen jumps
  and the cursor is fake. Rejected.

The owner chose A on 2026-12-14.

## Decided

- **The producer is Claude** through the Anthropic API (not DeepSeek, which runs the in-app Studio assistant): the
  narration is the product. While testing (owner 2026-12-14) the producer is a Claude Code session driving the
  producer desk from Bash, so no API key is needed; the API driver comes when episodes should run on their own.
- **The producer's tools are the Studio assistant's tools** (`apps/brain/src/assistant/tools.ts`, about 50: sounds,
  patterns, tracks, sections, drums, mix, jobs such as Sing, lyrics, ACE layers, loudness check, play/loop), plus a
  few producer-only tools: start a new song from a genre, say (a narration line), listen.
- **Listening.** Claude cannot hear. Reactions come mainly from what is known for sure: the score (notes, chords, which
  sounds play where), measured track levels and the loudness check. A `listen` tool also sends a rendered clip to an
  audio model, which answers in text; the producer reads it and decides. The listening model sits behind one
  interface so it can be swapped. Owner (2026-12-14): test Gemini against Music Flamingo (already running on the
  Spark for the casting judges, `apps/brain/src/casting/listening.ts`, free) on the same clips; Flamingo is kept unless
  Gemini is clearly better. A listen on screen is the song playing while the producer reacts.
- **The producer is Deejay One** (owner), the Casperaki artist with a profile on /showcase/deejay-one and an avatar
  (anime, demo account, `a-439478ca4c06`): silver buzz cut, white T-shirt, DJ headphones, plays the late set. He speaks
  in the speaking voice already made for his castings (his singer `u-b227dc19d568`, Male singer 1:
  `~/casperaki-data/singers/demo-user/u-b227dc19d568/speaking/`). The owner named Josh's casting voice as the stand-in
  if Deejay One had none; he has one. His persona prompt builds on his backstory.
- **The episode** (guidance in the producer's instructions, not a fixed script): introduce the idea as its own → pick
  the genre and let the app generate a whole song → walk through what it got and why it works → make it its own:
  change sounds and patterns, add or remove tracks, lyrics and Sing, a few mix touches, listening at key moments →
  final listen → export → short outro.
- **Pacing is done afterwards.** The session runs as long as it needs (Sing and renders take minutes) and is recorded
  in full with a timestamped log of every action, narration line, listen and wait. The final video is assembled from
  that log: narration lines sit over the actions they describe, actions can be held or slowed to fit their line,
  waits become a cut or a short sped-up stretch, listen-backs are trimmed to their best 10 to 20 seconds. The producer
  is told the length budget (spoken words, number of listens) so the cut lands at 5 to 10 minutes.
- **Finished videos only**, made offline, uploaded by the owner.

## The parts

1. **Producer session** (Node, beside the brain; a new `producer` module). Takes the brief, runs Claude with the tools
   and a producer persona prompt, and writes the session log. The producer's tool calls are carried out by the player
   (2), one at a time; the result the producer sees is what the page's song is after the clicks, so it always reasons
   about what really happened. Random choices (a new pattern, a generated song) are made once, by the app, as for a
   user.
2. **Player.** Drives the real Studio in a browser (Playwright or puppeteer-core, as browser tests here already do).
   One click path per tool, kept in the web app next to the UI it drives, so a UI change and its click path change in
   one commit. Click paths find controls by stable labels added to the Studio's controls (`data-producer` or ARIA
   labels), never by position or visible text. A visible cursor follows the real mouse, moving with a human-like curve;
   clicks are real mouse events. Reading tools (explain, get levels) get a short "look" path (open the piano roll,
   hover the track) or are marked as needing nothing on screen.
3. **Recorder.** Records the browser's screen at 1920×1080 and the audio the page plays, with timestamps shared with
   the session log.
4. **Narration.** Each `say` line is voiced with Breeze TTS 2 (svc-speech) in the producer's voice; the line audio and
   its length are kept, timed, for the later face animation.
5. **Assembler.** Builds the final MP4 from the recording, the session log and the narration (ffmpeg), keeping a
   corner (bottom right) free of important UI for the producer's picture later. Also writes the edit as JSON so it
   can be re-cut.
6. **Listening service client.** Renders the asked part of the song and sends it to the listening model; returns text.

## Tools the Studio cannot do by hand

Some assistant tools take arguments no control offers today (for example `set_drum_hits` with exact 32nd-note steps,
`new_song` with a key and tempo). The owner's standing rule for the assistant applies: every ability gets an editor
control too. So where a producer tool has no control, the control is added to the Studio (useful to students as well)
and the click path uses it; the producer never gets an ability the video cannot show.

## Calls made by the designer (the owner may overrule)

- **Where it runs:** on the live brain, in the demo account (`demo-user`: the demo sign-in has one owner, and Deejay One's
  singer lives there), so the songs are real demo-account Casperaki songs that are
  kept (and can later go to the showcase). Its jobs queue on the shared GPU workers like any user's. The browser
  reaches the Studio on 127.0.0.1:16500 with the `x-gateway-login` header.
- **AI disclosure:** Deejay One is a Casperaki artist character and never claims to be a human; the uploads carry
  YouTube's "altered or synthetic content" label.
- **Pro mode is shown.** Mix touches are part of real producing and worth teaching; the producer switches Pro on, on
  camera, when it first mixes.
- **Resuming:** "fail loud" stays: a failed step stops the session. The completed steps (their recording, log and the
  saved song version) are kept, and the session can be resumed from the last completed step, so a failure at minute 40
  does not redo Sing. Nothing is replayed or faked: the steps after the failure are done for real.

## Extending

A new feature reaches the producer by (a) a tool in the assistant's tool list and (b) its click path. A test lists
every tool and fails when one has no click path and is not marked "nothing on screen". Each click path has a browser
test against a demo song that checks the page's song changed as the tool says.

## Failure

Fail loud. A click path that cannot find its control, a page error or a job failure stops the session with a clear
message naming the step; nothing continues past it and nothing is papered over. The episode is re-run.

## Where it runs

Datigator: the Studio and brain are there, and so are svc-speech and the browser-test setup (puppeteer-core with the
Playwright Chromium, a second brain with BRAIN_DEMO_LOGIN, `x-gateway-login` header). The Anthropic and listening
API keys are kept with the brain's other secrets in `~/.config/casperaki`, outside git.

## Left to the builder

- Playwright or puppeteer-core; how the screen and page audio are captured.
- The session log format and the assembler's cut rules beyond those above.
- Which Claude model, prompt caching, and how the persona prompt is worded (plain English; the guide topics in
  `apps/brain/data/guide/` are its knowledge).
- Which existing tools need "look" paths and which need nothing on screen.

## Addendum 2026-12-14: episodes rebuild approved songs

Owner, 2026-12-14: episodes rebuild the owner's approved songs (Nobody Knows, Hold Me Now, Casper Pop), so every
episode ends on a song known to be good. The path is charted backwards from the finished song to a starting point and
then retraced forwards on screen: "This is about education. By explaining every step we tell people how to do it."
Nothing is faked: every step is a real Studio action a student can repeat.

- **Starting point: the generated template** (what New song gives for the song's style, key, tempo and seed), not a
  blank song.
- **The route** is planned by comparing the template with the finished song (route analysis:
  `.superpowers/sdd/.../route-analysis.md` on branch feat/ai-producer). Each difference becomes a step whose control
  lands exactly on the finished state (deterministic controls only: a random draw cannot be retraced). Steps are told
  in a producer's order: melody choices, tracks and sounds, drums and transitions, vocals, mix.
- **Batching:** where the same change repeats over sections, one is shown fully and the rest are done for real and cut
  short in the edit ("I did the same for the other sections").
- **Vocals are approved material.** Sing differs on every run, so the episode shows the Write lyrics / Sing step and
  then brings in the approved lyrics, takes and effect choices with a Studio control ("the take I kept").
- **Episode 1 is Nobody Knows:** today's New song with its seed gives its form, chords and sounds; about 30 steps,
  about 16 shown.
- **Hold Me Now and Casper Pop** were generated with an older generator, so today's template differs (Hold Me Now: pad
  and drum fills; Casper Pop: most of the backing). Owner: the producer makes the needed changes by hand on screen.
  They come after Nobody Knows; their missing hand-editing controls are planned then.
- **Exactness check:** after the route, the page song is compared lane by lane with the finished song; differences left
  by generator drift that no control can reproduce are listed for the owner to approve by ear before the episode is
  cut.

## Addendum 2026-12-15: where episodes run, and who may use the producer routes

- Episodes are recorded on the test brain (a copy of the live songs database, `apps/producer/scripts/test-brain.sh`),
  not on the live brain. The route check and the rehearsal refuse any other brain.
- The brain's `/api/producer/*` routes exist only when `BRAIN_PRODUCER_SECRET_FILE` names a secret file, and every call
  must carry that secret in `x-producer-secret`. The live brain has no such file, so it serves no producer routes.
  The demo account is shared by public visitors, so a sign-in alone is never enough.
- Long silent click runs are shown sped up in the cut (at most 64×, about 15 s each) with the real speed on screen.

## Addendum 2026-12-15 (b): owner's notes on the episode-1 draft

Owner, on draft 1 (take 2, 9 min): "Nice, but a bit fast. The DJ also changes instruments, sounds, patterns, but
doesn't always listen to the result, which is odd. When they change something, they need to listen again. Also, the
write lyrics step was skipped. The whole thing would benefit from slowing down a bit, and make sure that every step is
actually shown. I would also have the DJ dither ('hmm, maybe that's better, not sure, let's try again', 'for now let's go
with this, I like it'). The basics are really good." Then: "I would also have the DJ move some notes until they sit
right", and "12-14 minutes is totally fine".

- **Length:** an episode may run up to 15 minutes (12-14 is the aim).
- **Slower:** a long silent click run shows its first 8 s at real speed, so viewers see how the move is done; only the
  rest is sped up, at most 16x (the speed on screen as before). The cursor moves and clicks at an unhurried hand's
  pace, and narration lines get a short breath between them.
- **Listen after every audible change:** after each change viewers could hear (sound, track, melody, notes, drums,
  transitions, roll, mix, vocals) the producer plays the changed stretch and reacts to it, before the next kind of
  change. Edits that belong together (deleting a riff's notes, then drawing the new ones) share one listen. A quick
  check plays about 8-12 s; at most 20 s of a listen is shown.
- **Every step shown, vocals included:** the producer runs Write lyrics on screen (the words arrive in the Lyrics
  window and he reads a line or two), sings the chorus with Sing and listens, then brings in the lyrics and takes he
  kept for the song, comparing them with what he just made. These are real runs that are honestly set aside.
- **Trying and changing his mind:** the producer makes a few real tries he decides against (another sound auditioned
  and put back, a note moved and moved again until it sits right, a melody heard twice before choosing), and says so
  as a producer would. Every try is a real click; the saved song must still match the finished song exactly.
- **Moving notes:** a new Studio-backed tool moves one note of a written-out part by dragging it in the piano roll.
- **The face:** from draft 2 on, Deejay One's animated face (SoulX-FlashHead Pro, Apache-2.0, on the RTX; portrait
  avatars/a-439478ca4c06.png) sits in the 380x380 corner box, lip-synced to the narration and calm between lines.
