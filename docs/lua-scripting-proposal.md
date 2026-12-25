# Lua scripting for Casperaki: a proposal

Read-only research, 2026-12-25. Repository `/Users/mattsinalco/mathias/apps/casperaki2026`, branch `main`.
`git fetch` was run: local `main` and `origin/main` are the same commit (`5e4eae7a`, "c64: only the bare /c64
redirects to /c64/"), so origin/main is **not** ahead and every reference below is to the local files. Nothing in
the repository was changed.

All paths below are relative to the repository root unless they start with `casperaki64/`, which means
`/Users/mattsinalco/mathias/apps/casperaki64/apps/code/`.

**Status (2026-12-25): the first slice (section 6.1) is built**, in `packages/song-script` and the Script panel
(`apps/web/src/editor/script`). One change from this proposal, decided by the owner: it runs **z8lua, PICO-8's Lua**,
the same Lua as the games console (casperaki64), not standard Lua 5.4, so children learn one Lua for both. Scripts
therefore use PICO-8's functions (`add`, `del`, `all`, `count`, `flr`, `sub`, `rnd`, ...) instead of the `string`,
`table` and `math` libraries, and numbers are 16.16 fixed point (checked at every crossing). The API is as in section 4,
with `drums.hits(section)` added; see `packages/song-script/src/prelude.ts` and `src/session.ts`.

---

## 0. The idea in one paragraph

REAPER lets people write small Lua programs ("ReaScripts") that read and change the project: move notes, build
drum patterns, rename tracks, and so on. Casperaki can do the same in a simpler way. A script runs in the browser,
inside a Web Worker, in a Lua interpreter compiled to WebAssembly. It gets a copy of the open song, changes it
through a small set of plainly named functions, and hands the changed song back. The editor applies the whole
result as **one** edit, so one Ctrl+Z undoes the whole script, and the autosave stores it as one version. The
editor's existing code already works this way for the assistant's edits, so very little has to be invented.

---

## 1. The song model

### 1.1 What a song is in data

A song is one JSON object checked by a Zod schema, `SongSchema` (`packages/song-schema/src/schemas/song.ts:26`).
Its main parts:

| Field | What it holds | Where |
|---|---|---|
| `title`, `key`, `bpm`, `genre`, `producer` | Basic facts. `key` is text like `"E"`; `bpm` a positive number. | `song.ts:28-34` |
| `timeSignature` | Only written for three beats a bar; absent means four beats. Read it with `timeSignatureOf(song)`. | `song.ts:33-35` |
| `songStructure` | The sections in playing order. Each has a `name`, a `type` (verse, chorus...), and `bars`, each bar a list of chord symbols. | `song.ts:39`, `schemas/structure.ts:4-25` |
| `arrangement` | A map from section name to what plays there: `instruments` (track on/off), `overrides` (each track's bars of notes, or a drum `pattern`), `fills`, `mutes`, `signalProcessors` (automation curves), `transitions`. | `song.ts:40`, `schemas/arrangement.ts:5-67` |
| `instrumentDefinitions` | The tracks: `name` ("Bass", "Synths 2"), sound type, instrument group, samples, drum kit ids. | `song.ts:43`, `schemas/instrument-def.ts:33-54` |
| `aiArtifacts` | Things made by AI models: sung vocal takes, uploaded audio, vocal effects, and so on, each attached to the song, a section or a track. | `song.ts:44`, `schemas/ai-artifact.ts:156-206` |
| `trackOrder` | The order the user dragged the track list into. | `song.ts:46` |
| `generator` | The generator's name, seed and parameters. The parameters also record many edits (track edits, lyrics, note levels) so the song can be made again. | `song.ts:10-18`, `song.ts:48` |
| `vocals` | The saved "tightening" switch for sung takes. | `song.ts:52` |
| `renderSeeds` | The engine's random seeds, so a song renders the same way every time. | `song.ts:54-67` |

**Notes.** A track's part in a section is `arrangement[section].overrides[track].bars`, one entry per bar. Each bar
has `notes`, a map from a beat position inside the bar (a text key such as `"0.0"`, `"1.5"`; beats count from 0) to a
list of events (`schemas/notes.ts:154-161`, beat key format `schemas/common.ts:7-11`). An event is one of nine kinds
(`schemas/notes.ts:140-150`):

- `note`: a plain pitch (MIDI number 0-127 or a note name) with a `duration` in beats (`notes.ts:18-21`). Bass and
  drums use these. The engine also accepts an optional `velocity` (1-127) on them; without one it chooses the loudness
  by the note's place in the bar (`packages/engine-adapter/src/index.ts:2183-2195`, field described at
  `index.ts:1969-1970`).
- `chord`: a chord symbol played as a voicing (pads, keys) (`notes.ts:24-28`).
- `noteRelative`, `arpeggio`, `EDMArpeggiator`: notes defined relative to a chord (synths) (`notes.ts:38-66`).
- `virtualGuitarist`, `strum`, `fretNoise`: guitar events (`notes.ts:78-110`).
- `vocalNote`: a sung note with its syllable (`fullWord`), phonemes and line marks (`notes.ts:127-137`).

The reference song shows the mix in practice: Bass and Drums are plain `note` events, Pad is `chord` events, the
Synths are `noteRelative`, Guitar is `virtualGuitarist`, the vocals are `vocalNote`
(`reference-songs/casper-pop-new-arrangement-12-no-bridge-claps/song.json`, section `chorus1`). This matters for
scripting: only plain notes can be changed note by note without reinterpreting chords.

**Drums** are plain `note` events at General MIDI pitches (kick 36, snare 38, closed hi-hat 42 and so on; the map
is in `apps/brain/src/assistant/tools.ts:91-95`). The engine turns each drum into an on/off grid per bar, so drum hits
have no velocity (`packages/engine-adapter/src/index.ts:2364-2384`).

**Chord symbols** must match a pattern like `A`, `Am`, `Cmaj7`, `F#m7b5`, `G/B` (`schemas/common.ts:25-31`). In a
song with a stored three-beat metre, each bar must have one chord per pulse and every note must sit inside its bar;
only bar 1 may hold a pickup before the bar (`song.ts:81-111`).

**Mix settings are not in the song.** The "Pro mode" mix (per-track level trims, effect sends, bus routing, bus
plugin settings) is a separate `MixOverrides` value (`packages/song-schema/src/schemas/mix-overrides.ts:1-57`),
stored on the project row, not in the song (`apps/brain/src/store.ts:44-46`), and saved with its own route
`PUT /api/songs/:id/mix` (`apps/brain/src/routes/songs.ts:388-414`). It therefore has no place in the editor's
undo history.

### 1.2 How songs are stored and loaded

- The brain keeps songs in SQLite. Songs are **content-addressed**: the id is the first 16 characters of the hash of
  the song's canonical JSON (`apps/brain/src/routes/songs.ts:288-291`; table `songs` at `apps/brain/src/store.ts:280-289`).
- A **project** is a user's pointer to one song, with title, created date, mix and artwork
  (`store.ts:28-46`, table `projects` at `store.ts:291-298`). Saving an edit creates a new song id and *moves* the
  project to it (`store.ts:462-487`).
- **The "last 20 versions" history**: every move records a row in `project_versions`, labelled `created`, `edit`,
  `task:<kind>` or `back:<time>` (`store.ts:176-181`). `KEPT_VERSIONS = 20` (`store.ts:173-174`), and `addVersion`
  drops older rows and deletes songs nothing else uses (`store.ts:446-452`). The History tab reads
  `GET /api/projects/:key/versions` (`songs.ts:232-237`); going back to one is `POST /api/projects/:key/back`, which
  itself becomes the newest version (`songs.ts:239-252`).
- Loading: `GET /api/songs/:id` and `GET /api/projects/:key` return the song with its project
  (`songs.ts:225-230`, `songs.ts:254-259`). Saving: `PUT /api/songs/:id` parses the song, stores it, moves the
  project, carries the mix along (`songs.ts:264-311`). A save over a version that was changed elsewhere (another tab)
  is refused with 409 `song_changed` (`songs.ts:266-271`).

### 1.3 How edits are made today

There are two kinds of edit.

**Edits done in the browser**, by the pure reducer in `packages/song-edit/src/index.ts`. The editor session holds the
original song and a working copy (`song-edit/src/index.ts:1-17`, `EditState` at `:92-115`). Every command
produces a candidate song, re-checks it with `parseSong` and rejects it with a message if invalid, then pushes the
previous working copy onto the undo stack (`applyMutation`, `:151-171`). The undo stack holds up to 100 songs
(`MAX_UNDO`, `:41`). Commands (`EditCommand`, `:44-86`): duplicate, delete, reorder, move and rename sections; change
or set a section's bar count; turn a drum hit on or off (`setDrumHit`, implemented at `:374-412`); remove a track;
remove or mute a track's clips in sections; set a section effect (filter sweep or fade); **`replaceSong`** (a whole
new song as one undoable edit, `:80-82`, applied at `:294-295`); revert, undo, redo.

The React app wraps this in `SessionProvider` (`apps/web/src/state/session.tsx:61-115`); every change goes through
`applyEdit(command)` (`session.tsx:79-103`). Changes are saved automatically 2 seconds after the last one
(`AUTOSAVE_DELAY_MS`, `apps/web/src/state/saver.ts:49`; the saver is wired in `apps/web/src/state/autosave.tsx:12-16`,
`:86-87`). Each autosave is a `PUT /api/songs/:id`, so it becomes one entry in the 20-version history.

**Edits done in the brain**, because they need the generator, the sound catalogue and its data files, which live
in `packages/arrangement` and are not part of the web app (the web app depends only on `music-theory`, `song-edit`
and `song-schema`: `apps/web/package.json:15-18`). The browser posts the working song and an operation to
`POST /api/tracks/edit` and gets a new song back (`apps/brain/src/routes/tracks.ts:286`; the list of operations is
documented at `tracks.ts:1-62`). The web app then applies the answer with `replaceSong`
(`apps/web/src/editor/sequencer/useTrackEdits.ts:72`, `:109`, `:125`). Many of these operations are recorded in the
song's generator parameters (`tracks.ts:59-61`; recorded edit kinds in
`packages/arrangement/src/edits/recorded.ts:12-29`), and some rebuild whole parts: setting a section's chords
makes every track but the lead again over the new chords (`tracks.ts:57-58`).

The assistant already uses exactly the pattern a script runner needs: each tool returns a whole changed song, and the
page applies it as one undoable edit (`apps/web/src/editor/AssistantPanel.tsx:297-304`).

---

## 2. Operations that already exist

### 2.1 Reading the song

| Operation | Where |
|---|---|
| Sections, bar counts, chords per bar | `song.songStructure` (`schemas/structure.ts:4-25`) |
| Tracks and their sound types | `song.instrumentDefinitions` (`schemas/instrument-def.ts:33-54`) |
| A track's written notes in a section | `song.arrangement[section].overrides[track].bars` (`schemas/arrangement.ts:5-13`) |
| The notes **as heard** (chords voiced, octaves and lengths resolved by the engine's own resolver) | `resolveEngineNotes(payload)` in the browser (`apps/web/src/audio/resolveNotes.ts:1-6`, `:21-35`, `:125`) |
| Metre helpers: beats per bar, drum steps per bar | `packages/song-schema/src/time-signature.ts` (used at `song-edit/src/index.ts:29`) |
| Music theory: parse a chord and get its notes, parse a key, scale pitch classes, transpose a MIDI note, note names | `packages/music-theory/src/chord.ts:65`, `:89`; `scale.ts:22`, `:43`; `note.ts:25`, `:40`, `:48`; seeded random `rng.ts:26` |
| Assistant read tools: `get_song`, `get_track_options`, `search_sounds`, `get_transitions`, `get_drum_kit`, `explain_chords`, `explain_melody`, `explain_section`, `get_part`, `get_levels`, `get_mix`, `get_bus` | `apps/brain/src/assistant/tools.ts:183-329` |

### 2.2 Editing sections and structure

- Browser reducer: duplicate, delete, move, rename sections; set bar counts; section effects
  (`packages/song-edit/src/index.ts:44-86`, effects list `:306`).
- Brain: add a section written in the song's style, `addSection` (`packages/arrangement/src/index.ts:358`),
  route `POST /api/sections/add` (`tracks.ts:412`).
- Assistant tools: `add_section`, `delete_section`, `rename_section`, `duplicate_section`, `move_section`,
  `set_section_bars`, `set_transition` (`tools.ts:375-475`).

### 2.3 Editing notes and chords

- Drums: `setDrumHit` in the browser reducer (`song-edit/src/index.ts:64-69`, `:374-412`); the assistant's
  `set_drum_hits` loops over it (`tools.ts:485-503`). Whole drum patterns and fills come from the brain:
  `setDrumPattern`, `newSectionFill` (`tracks.ts:44-47`, schema `:172-173`).
- Lead vocal melody (brain): `setLeadPitch`, `addLeadNote`, `setLeadTiming`, `moveLeadNotes`, `setLeadMelody`,
  `copyLeadMelody`, `setNoteLevel`, `newMelody`, `newRhythm`, `refitLyrics` (`tracks.ts:31-56`, schemas `:130-179`).
  Implementations in `packages/arrangement/src/edits/` (for example `played-melody.ts:33`, `note-levels.ts:33`,
  `vocal-edits.ts:178`, `:317`, `:834`).
- Chords: `setSectionChords` (`packages/arrangement/src/edits/section-chords.ts:35`; route note at `tracks.ts:57-58`);
  chords that fit the melody, `POST /api/tracks/chord-fit` (`tracks.ts:63-64`, `:386`).
- Lyrics: `editLyrics`, `setLyrics`, `applyLyrics`, `applyLyricsFirst`, `setRapLyrics` (`tracks.ts:27-33`, `:141-151`).
- There is **no** existing operation that edits individual notes of bass, keys or synth tracks, and none that sets
  velocities on them. A scripting layer would add these, as pure functions over the song (the engine already honours
  per-note velocity, `engine-adapter/src/index.ts:2183-2195`).

### 2.4 Editing tracks

- Brain `editTrack` (`packages/arrangement/src/edits/track-edits.ts:165-170`): `changeSound`, `newPattern`,
  `addTrack`, `addClip`, `setDrumSound`, `setDrumKit` (`tracks.ts:6-10`).
- Browser reducer: `removeTrack`, `removeClip`, `setClipsMuted` (`song-edit/src/index.ts:70-77`).
- Uploaded and recorded audio, chops, track order (`tracks.ts:24-26`, schemas `:180-200`).
- Assistant: `change_sound`, `new_pattern`, `add_track`, `remove_track`, `set_drum_sound` (`tools.ts:332-483`).

### 2.5 Mixing

- Pro-mode mix per project, `PUT /api/songs/:id/mix` (`songs.ts:388-414`), applied by `applyMixOverrides`
  (`songs.ts:405`).
- Assistant (Pro mode only): `set_track_mix`, `set_bus_setting`, `reset_mix` (`tools.ts:707-735`); these return page
  actions that the mixer code carries out (`tools.ts:41-45`).
- Live mute and solo in the player (`apps/web/src/audio/livePlayer.ts:31-34`).

### 2.6 Rendering and playback

- Playback: the brain turns the song into the engine's form and serves the samples
  (`POST /api/playback` for an unsaved working copy, `GET /api/songs/:id/playback` for a saved one,
  `apps/brain/src/routes/playback.ts:93-123`); the browser plays it live with the WebAssembly engine in an
  AudioWorklet (`apps/web/src/audio/livePlayer.ts:1-11`, `play` at `:451`, `stop` at `:989`;
  hook `apps/web/src/audio/useLiveTransport.ts:26-55`). The engine's source is `apps/web/wasm/engine`
  (`apps/web/wasm/engine/README.md:1-25`).
- Server render of the full mix: `POST /api/songs/:id/render` and its status and file routes (`songs.ts:416-470`).
- Assistant page actions: `play`, `stop`, `loop_section`, `go_to`, `export_audio` (`tools.ts:637-686`), as the
  `ClientAction` type (`tools.ts:26-46`).

### 2.7 Generation by AI models

- Whole songs: `POST /api/songs/generate` and `POST /api/songs/empty` (`songs.ts:173-223`), using `orchestrate`
  (`songs.ts:129`).
- Background tasks (kinds listed at `apps/brain/src/store.ts:106`): sing, write lyrics, write rap lyrics, add an AI
  instrument layer (ACE), ad-libs, rap, vocal effects, transcribe a track, clean a track, AI melody, and others. The
  assistant starts them with `sing`, `write_lyrics`, `write_rap_lyrics`, `add_ai_track`, `add_adlibs`, `rap`,
  `add_vocal_fx`, `transcribe_track`, `clean_track` (`tools.ts:518-635`). These cost model time and run for minutes.

---

## 3. Where the Lua layer should live

### 3.1 The options

| | In the browser (Web Worker) | In the brain (Node) |
|---|---|---|
| **Safety** | Runs on the user's own machine. A runaway script can only hurt that tab, and the worker can be killed at once with `Worker.terminate()`. | The brain is one Node process for every user. A script must run in a separate thread or process with hard limits, or one child's endless loop stalls everyone. |
| **Speed** | No network round trip. Thousands of note edits take milliseconds. | One round trip per run, plus the cost of sending the song both ways. Fine, but not instant. |
| **Access to audio** | Next to the live player: a script can ask the page to play, loop or stop when it finishes. | No audio; it would have to send page actions back, as the assistant does (`tools.ts:26-46`). |
| **Access to generation** | The generator and sound catalogue are brain-only (`apps/web/package.json:15-18`), so those functions need a call to the brain. | Direct access to `packages/arrangement` and the tasks. |
| **Undo** | Natural: the result is one `replaceSong` on the editor's working copy (`session.tsx:79`), the same path as assistant edits (`AssistantPanel.tsx:303`). | Same, if the brain returns the new song to the page instead of saving it. |
| **Several users / tabs** | Works on the page's working copy; the normal save conflict rule applies (`songs.ts:266-271`). | Same, if it never saves by itself. |

### 3.2 Recommendation: run in the browser, call the brain only for what lives there

1. **The script runs in a Web Worker in the browser**, with its own copy of the working song. Pure operations
   (read anything, change plain notes and velocities, drum hits, section structure through the `song-edit` commands)
   run there with no network.
2. **Operations that need the generator** (new pattern, change sound, add a track, set a section's chords) are
   added later as calls the worker passes to the page, which posts them to the existing `POST /api/tracks/edit`
   route, exactly as the editor does today. Nothing new on the brain side.
3. **When the script ends**, the worker sends back the final song, the printed output and any requested page actions
   (play, loop). The page applies the song with one `applyEdit({ kind: 'replaceSong', song })`, which re-checks it with
   `parseSong` and makes it one undo step (`song-edit/src/index.ts:151-171`).
4. **Later, the same runtime can run in the brain** for the assistant ("write me a script that..."): an Emscripten
   build can target Node too, as the casperaki64 build already does (`casperaki64/wasm/build.sh:19`,
   `-sENVIRONMENT=web,worker,node`). In the brain it must run in a worker thread with the same limits.

### 3.3 Which Lua

| Option | For | Against |
|---|---|---|
| **Reuse casperaki64's z8lua** (PICO-8 Lua, a Lua 5.2 dialect, in WebAssembly: `casperaki64/wasm/build.sh`, `casperaki64/wasm/shim.cpp`, `casperaki64/src/runtime/lua.ts`) | Already built and tested by the same team; a time limit that works (instruction-count hook asking the host, `shim.cpp:84-93`, `lua.ts:119-136`); error line numbers (`shim.cpp:95-110`); a clean host-function bridge (`shim.cpp:69-82`, `lua.ts:138-`). A child who knows the PICO-8 console's Lua feels at home. | Numbers are 16.16 fixed point (`shim.cpp:45`, `:63`): whole numbers only up to 32767 and 1/65536 steps. That is enough for pitches, beats and velocities but surprising for anything else. The prelude removes the standard `string`, `table` and `math` libraries to match PICO-8 (`casperaki64/src/runtime/prelude.lua:194-196`). Tables cannot cross the bridge (`shim.cpp:53`, `:65`). Memory may grow without limit (`build.sh:20`). Its dialect is not what tutorials and ReaScript users know. |
| **Standard Lua 5.4 compiled by us, with a copy of casperaki64's shim** | The real language (REAPER's ReaScript is also Lua 5.4), ordinary numbers, the usual `string`/`table`/`math`. We keep the proven bridge, hook and error-line code, and we can add a memory cap through our own allocator. | A few days to adapt the shim and build script (change the number conversion, drop the PICO-8 RAM, add the allocator). Needs Emscripten in the build, as the engine already does (`apps/web/wasm/build.sh:9-13`). |
| **wasmoon** (Lua 5.4 in WebAssembly, an npm package) | Quickest to start; converts tables to and from JavaScript objects. | Less control over the time hook and memory than our own shim; one more dependency. Check its current limits before choosing. |
| **Fengari** (Lua 5.3 written in JavaScript) | No WebAssembly; easy interop. | Slower, an older Lua, and little maintained in recent years; a runaway script can only be stopped by its own hook or by killing the worker. |
| **Lua on the server only** (native Lua or any of the above in Node) | Direct access to everything in the brain. | All the safety and load problems of 3.1, and no instant feedback. |

**Recommended: standard Lua 5.4, built with a copy of casperaki64's shim and build script**, run in a Web Worker.
It reuses the working parts of casperaki64 (bridge, count hook, error lines, module reuse) without the PICO-8
number limits. If the first slice has to be faster still, wasmoon is an acceptable stand-in for the prototype; the
script API below does not depend on which interpreter runs it.

---

## 4. The proposed Lua API

### 4.1 Rules that keep it simple

- **Always a dot, never a colon.** `song.track("Bass")`, `bass.notes("chorus1")`. (Functions are closures, so
  children never meet `self`.) ReaScript's `reaper.Function(...)` style is the model, but split into a few objects.
- **Positions are musical.** `bar` counts from 1 inside a section; `beat` counts from 1 inside the bar and may be a
  fraction (`1.5` is "the and of one"). `length` is in beats. Pitch is a MIDI number; `note("C4")` turns a name into
  one. Velocity is 1 to 127.
- **Section and track names are the names shown in the editor** (`"chorus1"`, `"Synths 2"`).
- **Mistakes stop the script with a clear message and its line number.** Nothing is guessed or quietly skipped, and
  a failed script changes nothing at all.

Internally a note at `bar`, `beat` is the event in `bars[bar - 1].notes[beatKey(beat - 1)]` (the beat key format of
`song-edit/src/index.ts:370-372`), which is why these units map straight onto the song model.

### 4.2 The objects and functions

**`song`**
- `song.title`, `song.key`, `song.tempo`, `song.genre`, `song.beats_per_bar`: read only in the first slice.
- `song.sections()`: the sections in playing order. `song.section(name)`: one section.
- `song.tracks()`: the tracks. `song.track(name)`: one track.

**A section** (`local s = song.section("verse1")`)
- `s.name`, `s.type` (verse, chorus...), `s.bars` (how many bars).
- `s.chords()`: a list with one entry per bar, each a list of chord symbols.
- `s.copy()`, `s.delete()`, `s.rename(new_name)`, `s.move_to(position)`, `s.set_bars(n)`: the `song-edit` commands.
- Later: `s.set_chords(list)`, which calls the brain's `setSectionChords` and remakes the other tracks.

**A track** (`local bass = song.track("Bass")`)
- `bass.name`, `bass.kind` (drums, bass, keys, pad, guitar, synths, vocal...).
- `bass.notes(section)`: the track's plain notes in that section. Each note is a table with `pitch`, `bar`, `beat`,
  `length` and `velocity` (nil when the engine chooses). **Changing a field changes the song**
  (`n.pitch = n.pitch + 12`).
- `bass.add_note(section, { pitch = 40, bar = 1, beat = 1, length = 1, velocity = 100 })`.
- `bass.remove_note(section, n)` and `bass.clear(section)`.
- For drums: `drums.hit(section, "snare", bar, beat)`, `drums.unhit(section, "snare", bar, beat)`, `drums.clear(section)`.
  Drum names are plain: `kick`, `kick2`, `snare`, `snare2`, `clap`, `snap`, `hihat`, `hihat2`, `open_hihat`, `ride`,
  `crash`, `crash2`, `shaker`, `tom1`, `tom2`, `tom3` (mapped to the pitches in `tools.ts:91-95`).
- `bass.mute(section)` and `bass.unmute(section)`: the existing `setClipsMuted` command.
- Later: `bass.heard_notes(section)` (read only, from the engine's resolver), `bass.new_pattern()`,
  `bass.change_sound(id)`, and `song.add_track(kind, sections)`.

**Music helpers**
- `note("C#4")` gives 61; `note_name(61)` gives `"C#4"` (`music-theory/src/note.ts:25`, `:40`).
- `chord_notes("Am7")` gives `{57, 60, 64, 67}` (`music-theory/src/chord.ts:65`, `:89`).
- `scale("C major")` gives the scale's notes in one octave (`music-theory/src/scale.ts:22`, `:43`).
- `random(low, high)` gives a whole number; `seed(n)` makes the run repeatable. Each run prints the seed it used, so a
  result the child liked can be made again (seeded generator: `music-theory/src/rng.ts:26`).

**The page**
- `print(...)` writes to the script's output box.
- `play()`, `play(section)`, `loop(section)`, `stop()`: carried out after the script ends, as the assistant's page
  actions are (`tools.ts:26-30`).

**What is not changeable in the first slice, and says so:** vocal tracks (editing sung notes makes the sung takes
out of date, `packages/song-schema/src/vocal-takes.ts:19`, and moves lyrics), tracks written as chords or
chord-relative notes (pads, synths, guitar: there are no single notes to change), tempo and key, and the mix.
Asking for one of these stops the script with a sentence explaining why.

### 4.3 Example scripts

**1. Move the bass up in the chorus** (first slice)

```lua
-- Play the bass of the chorus two semitones higher.
local bass = song.track("Bass")
for _, n in ipairs(bass.notes("chorus1")) do
  n.pitch = n.pitch + 2
end
play("chorus1")
```

**2. A simple rock drum beat** (first slice)

```lua
-- Kick on 1 and 3, snare on 2 and 4, hi-hat on every half beat.
local drums = song.track("Drums")
local verse = song.section("verse1")
drums.clear(verse.name)
for bar = 1, verse.bars do
  drums.hit(verse.name, "kick", bar, 1)
  drums.hit(verse.name, "kick", bar, 3)
  drums.hit(verse.name, "snare", bar, 2)
  drums.hit(verse.name, "snare", bar, 4)
  for beat = 1, song.beats_per_bar, 0.5 do
    drums.hit(verse.name, "hihat", bar, beat)
  end
end
loop(verse.name)
```

**3. Make the bass sound more human** (first slice)

```lua
-- Give every bass note a slightly different loudness, a little louder on beat 1.
local bass = song.track("Bass")
for _, section in ipairs(song.sections()) do
  for _, n in ipairs(bass.notes(section.name)) do
    local base = 88
    if n.beat == 1 then base = 104 end
    n.velocity = base + random(-10, 10)
  end
end
```

(Velocity only works on plain notes of tonal tracks; drums are on/off hits, `engine-adapter/src/index.ts:2364-2384`.
Setting a velocity replaces the engine's own variation for that note, `index.ts:1969-1970`.)

**4a. A bass line that follows the chords** (first slice)

```lua
-- In every bar, play the chord's lowest note on each beat, one octave down.
local bass = song.track("Bass")
local s = song.section("verse1")
bass.clear(s.name)
for bar, chords in ipairs(s.chords()) do
  local root = chord_notes(chords[1])[1] - 12
  for beat = 1, song.beats_per_bar do
    bass.add_note(s.name, { pitch = root, bar = bar, beat = beat, length = 1 })
  end
end
```

**4b. A chord progression from a list** (second slice: needs the brain)

```lua
-- Give the verse the chords C, G, Am, F, one per bar, round and round.
local progression = { "C", "G", "Am", "F" }
local verse = song.section("verse1")
local bars = {}
for i = 1, verse.bars do
  bars[i] = { progression[(i - 1) % #progression + 1] }
end
verse.set_chords(bars)  -- every track but the singing is played again over the new chords
play(verse.name)
```

---

## 5. Safety

### 5.1 The sandbox

- **Only the functions above exist.** The script runs in a fresh Lua state with the base functions, `string`,
  `table` and `math`, and nothing else: no `io`, `os`, `package`, `require`, `debug`, `load`, `loadstring`,
  `dofile`, `loadfile`, `collectgarbage` or `string.dump`. (casperaki64 removes libraries the same way in its
  prelude, `prelude.lua:194-196`.) `math.random` is replaced by the seeded `random`.
- **No network, files or other songs.** Lua can only reach the registered host functions; the worker holds a copy of
  one song and has no session data. Scripts cannot save, cannot start AI tasks (they cost model time) and cannot
  change the mix in the first slice.
- **Time limit.** An instruction-count hook checks the elapsed time every few thousand instructions and stops the
  script with "the script took too long (more than 2 seconds) and was stopped" (the same mechanism as
  `casperaki64/wasm/shim.cpp:84-93` and `casperaki64/src/runtime/lua.ts:119-136`). If even that fails, the page
  terminates the worker after a few seconds more and says so.
- **Memory limit.** Our build gives Lua an allocator that refuses to go past a cap (for example 64 MB), which becomes
  a Lua "not enough memory" error. (The z8lua build has no such cap: `casperaki64/wasm/build.sh:20`.)
- **Size limits on the result**: a cap on notes added (for example 20,000 per run) and on printed lines, each with a
  clear message.
- **The result is checked twice**: every host function checks its input at the call (so the message names the line),
  and the final song goes through `parseSong` inside `applyEdit` (`song-edit/src/index.ts:159-162`); a song that
  fails the schema is refused whole.

### 5.2 One script, one undo step

1. The worker receives a copy of `editor.working` (the song the page shows, `session.tsx:128`).
2. All changes happen on that copy. If the script fails at any point, the copy is thrown away and the song is as
   before; the output shows the error and the line.
3. On success, the page calls `applyEdit({ kind: 'replaceSong', song })` once (`session.tsx:79`;
   `song-edit/src/index.ts:294-295`). That pushes the previous song onto the undo stack, so **one Ctrl+Z undoes the
   whole script**, and redo brings it back (`song-edit/src/index.ts:163-171`).
4. The autosave saves it about 2 seconds later (`saver.ts:49`) as one version in the History tab, labelled `edit`
   (`store.ts:485`). A small later change could label it `script: <name>`: `PUT /api/songs/:id` would take an
   optional label (`SaveBodySchema`, `songs.ts:74-78`) and pass it to `moveProject`, which already accepts one
   (`store.ts:463`).
5. Running a script with no changes adds no undo step.

Things to keep in mind:
- **Twenty versions go quickly.** Each autosave is a version (`store.ts:446-452`), so twenty quick script runs push
  older versions out of the History. Undo within the page (up to 100 steps) is unaffected.
- **Regeneration can overwrite script changes.** Edits that rebuild parts in the brain (new pattern, new melody,
  setting chords: `tracks.ts:57-61`) write those parts again and replace hand-made notes there. This is already
  true of today's drum-hit edits; the script panel should say so in its help text.
- **Mix changes are outside the undo history** (`store.ts:44-46`, `songs.ts:388-414`). When scripts may change the
  mix (later), that has to be its own step with its own "undo mix" or be left out.
- **Background singing.** The brain lets edits through while Sing runs only outside the sections being sung
  (`tracks.ts:299-300`). As long as scripts cannot touch vocal tracks this does not arise; when they can, the runner
  must apply the same rule.

---

## 6. The first slice, and after

### 6.1 First slice (a few days)

Goal: a child opens a song, opens a **Script** panel next to the assistant (the assistant panel sits in the Song tab,
`apps/web/src/pages/EditorPage.tsx:101-107`), picks or types a script, presses Run, hears the result, and can undo it
with one Ctrl+Z.

1. **`packages/song-script`** (new, pure TypeScript, safe for the browser like `song-edit`): the functions behind the
   API, working on a `Song` copy: list sections and tracks, read section chords, read, add, change and remove plain
   notes and velocities on non-vocal tonal tracks, drum hits (through `applyCommand` with `setDrumHit`, as the
   assistant does at `tools.ts:115-119`), section copy, delete, rename, move and bar count (the `song-edit` commands),
   mute and unmute, and the music helpers from `music-theory`. Unit tests with vitest, using the reference song.
2. **The Lua runtime**: Lua 5.4 compiled to WebAssembly with a shim adapted from `casperaki64/wasm/shim.cpp` and
   `casperaki64/wasm/build.sh` (double numbers, no PICO-8 memory, a capped allocator, the count hook, error lines). A
   short Lua prelude builds the `song`, section, track and note objects over the host functions.
3. **A Web Worker** that takes the song and the script, runs it with the time and memory limits, and returns the new
   song, the output and the page actions (play, loop, stop).
4. **The Script panel**: a text box, Run, an output box, four built-in examples (section 4.3: 1, 2, 3 and 4a), and an
   error shown with its line. The result is applied with one `replaceSong`.
5. **Tests that run the example scripts** end to end in Node (the WebAssembly build can target Node).

Not in the first slice: brain operations, vocal edits, mix, tempo and key changes, saving scripts on the server.

### 6.2 After it

- **Second slice: the brain's operations.** `section.set_chords`, `track.new_pattern`, `track.change_sound`,
  `song.add_track`, `section.add_after`, drum patterns and fills, each a call through the page to
  `POST /api/tracks/edit` (the script pauses while it waits; the whole run is still one undo step). Read-only
  `heard_notes` from the engine's resolver (`resolveNotes.ts:125`). Version labels `script: <name>` (section 5.2,
  point 4).
- **Third slice: a script library.** Scripts saved per user in the brain (a new table next to `projects`), shared
  between children in a school, with a "run on this song" button; the examples grow into a small tutorial.
- **Then: the assistant writes scripts.** A tool `run_script` that runs Lua in the brain (worker thread, same limits)
  on the assistant's working copy, so "make the hi-hats busier in every chorus" can become a short script the child
  can read, change and run again. The production school's tutor stays read-only (`tools.ts:753-758`).
- **Then: vocal and mix scripting.** Lead melody changes through the existing lead edits (`setLeadPitch`,
  `moveLeadNotes`, `tracks.ts:39-52`), with a warning that sung takes go out of date; Pro-mode mix changes as a
  separate, clearly labelled step.
- **Not planned:** scripts that run while audio plays (inside the audio engine), or REAPER's repeating background
  scripts (`reaper.defer`). They add risk and complexity and are not needed for editing songs.

---

## Notes on this research

- The shared Agent Notes space could not be searched: its MCP server was not signed in in this session.
- Tool and library facts about wasmoon and Fengari come from general knowledge, not from this repository; check
  their current state before choosing one.
