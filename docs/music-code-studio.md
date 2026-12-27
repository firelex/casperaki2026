# Music programs that make songs ("Make song")

Step 4 of the design in casperaki64's `docs/music-code.md` (the language: section 2; the studio: 4.3; saving: 5.2;
decisions: 8), built 2026-12-27 on branch `feat/music-code-songs`. A child writes a music program in the console's
music-library language, for the studio's instruments, presses **Make song**, and gets a normal Casperaki song that
opens and plays with the existing player. This file says what was built, where it differs from the design, how it
was checked, and what steps 5 and 6 should know (the style of the design's section 11).

## 1. Where things are

- **The library** is casperaki64's `apps/code/src/runtime/music.lua`, copied to
  `packages/song-script/src/music/music.lua` by `scripts/sync-music-lua.mjs <casperaki64 checkout> <commit>`, which
  also writes `music-lua.ts` (the same text as a string, which the package runs) and `music-lua.pin.json` (the commit
  and the file's SHA-256). `test/music-lua-copy.spec.ts` fails, with what to do, when the copy differs from its pin
  or from `music-lua.ts` (decision D10: the copy is never edited here).
- **Running a program**: `packages/song-script/src/music/` — `runner.ts` (`runMusicProgram`: a fresh z8lua state with
  the PICO-8 helpers, `music.lua` under the chunk `=music`, the program as `=cart`, then `__music_begin()` and one
  `__music_tick()` to the end of the song; 5 s and 32 MB limits, `MUSIC_LIMITS`), `host.ts` (the studio as the music
  library's host: collects every note into a `MusicPiece`), `prelude.ts` (print, printh, rnd, srand, and `music(n)`
  refused), `piece.ts` (the piece and `StudioSounds` types), `examples.ts` (four examples, Disco Deck among them),
  `worker.ts` (the Web Worker messages).
- **z8lua**: the shim (`wasm/shim.cpp`) now opens the debug library (`music.lua` keeps `debug.getinfo` to name the
  program's line, as in the console; both preludes remove the global `debug` before any script runs, so
  `debug.sethook` cannot undo the time limit) and finds error lines in `=cart` chunks too. `src/wasm/z8lua.*`
  rebuilt with `wasm/build.sh`.
- **The song maker** (brain): `apps/brain/src/musicCode/studioSounds.ts` (the studio's sounds: library names, kits,
  the sound behind each common name), `songFromPiece.ts` (piece to song, with the kept/lost report), and the routes in
  `apps/brain/src/routes/musicCode.ts`: `GET /api/music-code/sounds`, `POST /api/music-code/songs` (201 with the new
  project and `report: { kept, lost }`; 400 with a sentence for a piece no song can hold).
- **Songs made this way** have the generator `@casperaki/song-script.music`
  (`packages/song-schema/src/music-program.ts`), which keeps the program, its seed and its length. Edits that would make
  their parts again from the generator's patterns (Change sound, New pattern, Add here, Add track, Change chords, Add
  section, Drum pattern, New fill) are refused with a sentence (`refuseMusicProgramSong`, arrangement).
- **The page**: the Script panel has two modes, "Change this song" (the song scripts, as before) and "Make a song"
  (`apps/web/src/editor/script/MusicProgramPanel.tsx`): examples, the program, Style, Key and Bars (without arrange),
  Make song, and the output with what the song keeps and could not keep. The program runs in its own worker
  (`musicWorker.ts`, `runMusicInWorker`); the brain makes the song; the panel opens it as the brain stores it and plays
  it as the Play button does.

## 2. Where it differs from the design

- **The panel is the Script panel's second mode**, not a separate page: the panel already runs Lua in a worker, and
  a child finds both Lua tools in one place. "Make song" always makes a **new song** (never replaces the open one): a
  program's song has nothing of the open song, and replacing it would throw away its vocals and edits.
- **Style, key and length are chosen in the panel.** The language has no key and no style; a song needs both. The
  key is the panel's (a visible choice, starting as the open song's), not taken from the loops' `scale` settings
  (the library does not tell its host the scales). Without `arrange`, the song is as long as the panel's Bars box
  (starting at 16), in sections of 8 bars (`part1`, ...).
- **Common names are fixed library sounds**, the same in every style: bass = the first electric bass by catalogue
  id, lead = a bright lead synth, pad = a soft pad, pluck = a plucked synth, strings = high strings legato, brass = a
  bright brass section, organ = an organ, keys = the piano school's concert grand (`studio.Hushed Etude`). So a
  program sounds the same whatever style the song is in. The style chooses the mix and, when no loop names a kit,
  the drum kit.
- **One drum kit per song.** The engine plays one kit, so every drum loop is on the one `Drums` track; loops that name
  different kits are refused ("a song plays one drum kit, but the loops ask for ..."). Kits are named after the
  styles whose kits they are (`studio.kit.Dance`, `studio.kit.Techno`, ...).
- **Guitars are not offered** as studio sounds: the engine plays a guitar track's chords and strums, and plain notes
  there were not checked. Every other tonal family is (section 4).
- **Every bar holds the key's own chord on every beat.** The design said empty chord lists; the engine cannot build
  a mix with tonal tracks over empty chords (section 4). The notes still play exactly as written.
- **Mix settings are listed as lost, not put into Pro mode**: `pan` has no place in a song's mix, and turning
  0-1 sends into the mix's dB values would guess at levels. volume, accents and fades become velocities (volume 1 =
  velocity 100, an accent 127); on drums they are lost (song drums are on or off). attack, release and cutoff are
  lost. All of these are reported per loop.
- **A second tempo stops the run** (also inside a loop that has played a cycle, where the library would only silence
  the loop for a cycle): a song has one tempo. Its line is not known there; the message says `tempo(140) in a loop`.
- **bar(), beat(), section() and music.since() stop the run**: while a song is made nothing plays.
- Drum hits are placed on the engines' fine grid (48 steps a beat); hits between steps (swing, quintuplets) move to the
  nearest one and are counted in the report. Tonal notes keep their exact positions and lengths.
- `repeat = true` (written `["repeat"] = true`, since `repeat` is a Lua word; the design's example cannot run) gives a
  song of one time round, reported.
- The program's tempo is kept to the hundredth; a program without `tempo()` plays at 120 (the library's tempo, as in
  the console), which the report says.

## 3. What is kept and what is lost (the report)

Kept: the tempo, the metre (4 or 3 beats a bar; others refused), the sections, a track per loop and sound (named as
the engine routes tracks: Bass, Keys, Keys 2, Pad, Synths, PluckedSynths, PopStrings, PopBrass, Orchestral), the drums
on one kit, notes with their velocities, the key's chord. Lost, each listed: notes after the end, notes cut at the end,
drum hits moved to the grid, drum hits doubled by another loop, drum loudness, attack/release, pan/reverb/echo/chorus/
echo_time, cutoff, the library's own reports (a loop that failed and was silent for a cycle), and pictures (`_draw`).

## 4. Plain notes on synth, keys and pad tracks (the design's open question)

**Yes, the engine plays plain notes on every tonal track** — keys (piano and organ), pads, lead synths, plucked
synths, pop strings, pop brass, orchestral and bass — **provided every bar has chord symbols**. Checked by rendering a
song (one sound alone every third bar) with the browser engine (`public/engine/casperaki-engine.js`,
`engine-render.wasm`) and the real sample slices, one lane at a time: each lane has sound in its own bar and silence
elsewhere (RMS 0.016-0.059 in its bar, 0.000 in the others). With empty chord lists (the design's plan), `mixer_build`
fails for any song with a tonal track: `[json.exception.type_error.302] type must be string, but is null`. The piano
school worked because its songs hold a chord a beat. The engine adapter already lowers `note` events to
`noteAbsolute` for every tonal lane, so no resolver change was needed.

## 5. How it was checked

- Tests: `packages/song-script` (`test/music.spec.ts`, `test/music-lua-copy.spec.ts`, and the existing scripts),
  `apps/brain/test/music-code.spec.ts` (every example becomes a song that passes the schema; Disco Deck's sections,
  tempo, kit, tracks, notes and velocities; the same seed gives the same song; lengths; families and lane names; the
  lost list; two kits and five beats a bar refused; 3/4; the refused regeneration; the body check),
  `apps/web/test/music-runner.test.ts`. The console's own 934 tests pass with the master change.
- In the browser (a local brain on its own port with scratch data, the sound files the test songs use copied from
  datigator's library, the built web app): Make song with Disco Deck made "Dance in Am", opened it and played it to
  its end (the page's audio output measured through an analyser: sound for the song's 54 s, then silence); "A first
  beat" played with the transport showing it playing; a wrong sound name showed its line and the names sharing a
  word; two kits showed the brain's sentence.

## 6. After casperaki64's step 2 and library fixes (same day)

The copy now comes from casperaki64 `087096f` (step 4's master change merged with step 2's live changes and the library
fixes). For the song maker: a program is a music program only once it makes a loop (a program with `tempo` alone is
told so by the library, then stopped by the song maker: "the program made no loops"); the host gives the sounds made
with the noise wave (none on the studio, where `noiz` is refused as a chip setting); the host answers
`__music_source` with the program's lines (function loops' signatures) and refuses the live-change calls
(`__music_now`, `__music_drop`, `__music_live`); note volumes above 1.4 (full volume with an accent) are an error,
as in the console's host, and 1.4 becomes velocity 127. The chip's headroom (`MUSIC_LEVEL` 0.7) is the chip's only:
the studio's loudness is the instruments' own, set by velocity.

## 7. For steps 5 and 6

- The studio's host contract is in `packages/song-script/src/music/host.ts`: the source tuple from `__music_use`
  (names list with common names, `studio.<name>`, `studio.kit.<name>` and the drums; honoured and impossible settings;
  notes 0-127), and `__music_settings`' extra values (pan, cutoff, echo, chorus, echo_time, kit). A live host
  (step 5) can reuse `StudioSounds` and `studioLibrary()` for loading sounds; it will need the per-note settings the
  song maker drops.
- The live engine must be given chords (or the live source class must not need them): the song player's tonal lanes
  fail without.
- The library keeps generating up to its horizon in one call; for a live host, `__music_horizon` returns the point to
  generate to, as in the console.
- The console still refuses `music.use("studio")` (its host returns the reason); step 6 changes only its host.
- Vocal edits (Write melody, Rap, ...) are not refused on music-program songs; what they do to such a song was not
  checked (the songs have no vocal tracks).

## 8. Songs from Casperaki 64's console (step 6; step 5 dropped)

Built 2026-12-27 on branch `feat/music-code-console`, with casperaki64's `music/studio-console` (its
`docs/music-code.md` section 14 has the whole design: the console side, the screens, the book chapter, the decisions).
The owner dropped step 5 (live coding inside Casperaki): Casperaki's audio engine is unchanged, and section 7's notes
for a live host no longer apply. A console program that says `music.use("studio")` becomes a song exactly as Make
song makes one, and the console plays the rendered sound.

- **The route**: `POST /api/music-code/console/play` (`apps/brain/src/routes/musicCodeConsole.ts`), body
  `{ code, seed, style, key, bars }` (the console sends style `edm`, key `C`, 16 bars). It runs the program with
  `runMusicProgram` (this package's runner, here in the brain, with `MUSIC_LIMITS`), refuses more than 3 minutes of
  music (`CONSOLE_MAX_SECONDS`), makes the song with `songFromPiece`, and renders it. 200: `{ audio (MP3, base64),
  seconds, bpm, bars, report: { kept, lost }, output }`; 400 `program_error` (`kind`, `line`, `message`, `output`),
  `cannot_make_song`, `too_long`, `invalid_body`, `no_login`; 401 `not_the_console`; 503 `console_not_configured` /
  `render_not_configured`; 504 `render_timeout`. Nothing is stored (no project); the render folder
  `<BRAIN_RENDERS_DIR>/../console-songs/<id>/` is removed after the answer (a failed one keeps its logs, not its sound).
- **Trust (decision D8)**: the route is mounted before the session check, since a console child has no Casperaki
  account. Only casperaki code's server may call it: it sends `X-Casperaki64-Key`, compared in constant time with
  `BRAIN_CONSOLE_KEY`, and the child's login as `X-Casperaki64-Login` (for the log only).
- **Rendering with a time limit**: `RenderService.renderConsoleSong` lowers, renders, masters and encodes (ffmpeg with
  `-nostdin`) in the render queue, all within `BRAIN_CONSOLE_RENDER_TIMEOUT_SEC` (default 120) from the moment it is
  queued. Past it, a job still waiting leaves the queue without starting, and a running step is killed by `runBounded`:
  each step is the leader of its own process group and the whole group gets SIGKILL, so no renderer or ffmpeg is left
  running. The same when the console closes the request. Both reject with `RenderStopped` (`why`: `timeout` or
  `cancelled`). Song renders and `renderMix` still use `runLogged` as before.
- **The program runs in the brain's own thread**, within the runner's 5-second limit: a program that loops for ever
  holds the brain for those 5 seconds. A worker thread would avoid that; it was not needed for one family's use.
- **Configuration** (in `brain.env`, never in git): `BRAIN_CONSOLE_KEY` (at least 32 characters; the same text as the
  file casperaki code's config names in `studio.keyFile`; unset: the route answers 503), `BRAIN_CONSOLE_RENDER_TIMEOUT_SEC`
  (optional, seconds). Rendering needs `CASPERAKI_SAMPLE_LIBRARY_ROOT` and the render tools, as song renders do.
- **Tests**: `apps/brain/test/music-code-console.spec.ts`.
- **Not changed**: `music.lua` and its pin (the console's library did not change), the web app, the engine.
- **Deploy this first**, then casperaki64 (its section 14.9).
