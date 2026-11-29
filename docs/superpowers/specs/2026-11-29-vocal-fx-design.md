# Add vocal FX: word-painting effects on the lead vocal

Date: 2026-11-29. Status: design, awaiting the owner's approval.

## Intent

The vocals now sound good. What they lack is the producer's finishing touch: the effects a professional pop record puts
on single words and lines. Examples are a hard-tuned held note (the Cher "Believe" sound), a delay throw on a line's
last word, a stutter ("b-b-b-baby"), or a telephone filter on a "call me" line.

These are **word painting**, not a blanket genre setting. An effect goes only where the melody or the lyrics call for
it. Casperaki can find those places because it knows every sung note: its pitch, its timing in beats and its syllable.
The person does not hunt for moments. The app suggests them and the person chooses which ones stay.

## What the person sees (the owner's decisions)

- **"Add vocal FX"** is a new background task, started like Write lyrics.
- When it finishes, its effects are in the song and a **list** shows where each one is: the section, the word or
  line, the effect, and a short reason.
- An **Edit** button on the list lets the person tick which suggested effects are actually used.
- **Hear, then choose** (option B): every suggestion is rendered by the task. Each row can be heard with and without
  its effect, and ticking or unticking needs no new render.

Sketch of the list:

```
Vocal FX                                                         [Edit]
 ✓ Chorus 1  "believe"      Hard tune      held note, top of the hook     ▶ with  ▶ without  ▶ in song
 ✓ Verse 1   "…on the line" Telephone      the words talk about a phone    ▶ with  ▶ without  ▶ in song
 ✓ Chorus 1  "away"         Delay throw    one-beat gap after the line     ▶ with  ▶ without  ▶ in song
   Bridge    "falling"      Tape stop      the word is "falling"           ▶ with  ▶ without  ▶ in song
```

In Edit mode the ticks become checkboxes. Save stores the choice and Cancel throws it away.

## Goals

- Suggest a small number of well-placed effects per song, each tied to a word or line and to a reason.
- Make professional-sounding effects: the level matched to the surrounding take, no clicks at the edges, and tails
  that ring out naturally.
- Let the person hear each one and keep only the ones they like. Ticking and unticking never re-renders.
- Work everywhere a song plays:
  - the web player;
  - the server render (`casperaki_render`), and through it the stem, REAPER and Logic exports and the videos.

  The older native-engine `casperaki.zip` export plays no audio clips at all and is out of scope.

## Non-goals (this version)

- Effects on the rap track, backing vocals or AI layers. Only the lead vocal (track `Vocal`) gets effects. The rap
  has no note-level melody to place effects against. Backings stay as they are, even under a hard-tuned word.
  *(Builder's note: my call. The owner had heard "lead vocal and rap" as a default; rap is left for a later version.)*
- Effects the person places by hand at a word the task did not suggest.
- Adjustable effect settings (delay time, amount). The settings are fixed when the task runs; to change them, run the
  task again.
- Any change to the render engine (C++, WASM and native).

## Anti-goals (a failure even if it technically works)

- **A gimmick song.** Effects on every line. By default at most 6 are switched on per song (my call), and no two in a
  row on adjacent lines.
- **Wrong notes.** Hard tune must snap to the note the melody asks for, not to whatever is nearest.
- **Audible seams.** A click, a level jump or a doubled word at the edge of an effect.
- **Silent wrong output.** If a moment cannot be found in the audio, or an effect fails, the task fails loudly with
  the moment named. It never quietly leaves the effect out (the owner's rule: no fallbacks).

## Constraints from the code as it is

- **Tasks:** brain `apps/brain/src/tasks/tasks.ts`. Kinds are listed in `apps/brain/src/store.ts` (`TaskKind`,
  `TASK_KINDS`). The pattern is a `startX` method, a branch in `work()`, a result schema, and `resultInto` plus
  `apply`. Finished tasks are applied automatically when playback stops (`apps/web/src/state/tasks.tsx`,
  `useApplyReadyTasks`), and merged into unsaved edits through a track edit.
- **Python vocals service:** reached through `apps/brain/src/sing/vocalsClient.ts`
  (`/generate`, `/result`, `/file`, `/cancel`). `params.stage` selects the pipeline
  (`apps/models/services/_serving/adapters/vocals.py`). A new stage `fx` is added.
- **Sung takes:** one `soulx-vocal` artifact per section × track in `song.aiArtifacts`, with the audio at
  `vocal-take:<sha256>.ogg` (44.1 kHz stereo, OGG q6, level-matched, with 6 ms of delay built in). Only the chained take
  is kept. There is no dry take. A take is stale when its fingerprint (tempo, the section's bars, the lane) changes.
- **Notes and words:** `params.sungMelody[section]` holds `SungNote {start (beats from the section start), duration,
  midi, word?, phonemes?}`, one syllable per note. The lane's `vocalNote` events also carry `fullWord` and
  `endOfPhrase`. Lyrics per section and line are in `params.lyrics`. No word timings measured from the audio are
  stored. Tightening (`pipeline/tighten.py`) puts notes on the score's beats, so score time ≈ audio time.
- **Playback:** `packages/engine-adapter/src/audio-clips.ts` lowers takes to `audioClips` lanes (`Vocal wet` for SoulX
  takes, with fixed sends: reverb -14 dB, delay -24 dB). Overlapping clips on one lane **add together**
  (`Mixer.h` `WaveSource`).
- A clip placed at an absolute `startSec` can already be trimmed and faded (`offsetSec`, `fadeInSec`, `fadeOutSec`;
  `Resolver.h:690-702`, `Mixer.h:629-630`). Uploaded tracks use this (`buildUserAudioInsts`). The adapter accepts only
  `vocal-take:<sha256>.ogg` files.
- **Two decoders:** the server render decodes OGG with stb_vorbis. The web player gets every take re-encoded to Vorbis
  q6 (`apps/brain/src/render/playbackService.ts`) and decodes it in the browser. No design may rely on two files
  cancelling each other sample for sample.
- **LLM:** the DeepSeek chat model (`apps/brain/src/llm/chatModel.ts`, `deps.lyricModel`). Prompts are inline
  strings in the brain.
- **Libraries already in the vocals service's environment:** pedalboard 0.8.9 (JUCE: delay, reverb, filters,
  distortion), python-stretch 0.3.1 (Signalsmith: pitch and formant shifting, MIT), SwiftF0 (pitch tracking), librosa,
  scipy. RMVPE weights are also on disk (`pipeline/paths.py`, `SOULX_RMVPE`). Nothing GPL may be added (no Rubber
  Band, no Praat).

## Approaches considered

1. **Effect patches made offline in the Python vocals service (chosen).** Each effect is rendered once, as a short
   audio patch for its moment, and played as an extra clip. Switching it on or off is a song-data change. The
   renderers need no new DSP, and hard tune can use proper offline pitch tracking.
2. **Real-time effects in the render engine.** Effects as data, applied while playing. Fully adjustable, but every
   effect would be built in C++ for WASM and native, and real-time hard tune is a project of its own. Several times
   the work.
3. **A mix:** pitch effects as patches, filters and throws in the engine. Two systems to keep in step, for little gain
   over 1.

The owner chose 1 (2026-11-29). The owner also asked whether this meant a new language or framework. It does not: the
vocal pipeline is already Python on pedalboard (JUCE), and the render engine is untouched.

## The design

### 1. How a patch plays: split clips

*(Builder check, 2026-11-29: an earlier draft used "difference" patches that cancel against the take. They cannot
cancel in the web player, which re-encodes every file, so this design uses split clips instead. My call.)*

- **Replace effects** (hard tune, stutter, telephone, underwater, tape stop): when a replace patch is switched on, the
  adapter plays that section's take as **pieces around the moment**.
  - The take is cut into clips at absolute times, using `startSec`, `offsetSec` and the clip's length.
  - The patch, which is the wet audio for the span, plays in the gap between the pieces.
  - Short crossfades (about 10 ms, my call) join the pieces at both edges, using `fadeInSec` and `fadeOutSec`.
  - The patch is rendered with matching handles, so each crossfade overlaps real audio on both sides.
- **Add effects** (delay throw, reverse swell) are one extra clip on top of the take, holding only the echoes or the
  swell. The take stays whole.
- A section with nothing switched on plays its take as one clip, exactly as today.

All clips stay on the take's own lane (`Vocal wet`), so patches follow its volume, pan, sends, mute and solo.

**Storage and timing:** patches are stored like takes, as `vocal-take:<sha256>.ogg` (OGG q6, 44.1 kHz stereo,
through the brain's existing `encodeTake` with the level unchanged). Both decoders and the playback service then
handle them as they are. Patches are rendered from the stored take, so they inherit its 6 ms delay.

**Required test:** the split take with no effect applied (pieces plus crossfades) matches the whole take within
0.5 dB over the span, with no click.

### 2. Song data

A new artifact kind `vocal-fx` in `AIArtifactSchema` (`packages/song-schema/src/schemas/ai-artifact.ts`), one per
moment:

- `attachedTo: { scope: 'segment', segment, instrument: 'Vocal' }`
- `output.uri`: the patch file in the takes directory (content-addressed, like takes)
- `muted`: true when unticked (reusing the existing field)
- `conditioning.hashes`: `[the take's sha256]`. A patch plays only while its take is the one it was made from, and that
  take is fresh and not muted (for example by a rap in that section).
- new fields:
  - `effect`: one of the effects listed below;
  - `startSec` and `endSec`: the patch's place in the take, from the section start, after the onset refinement;
  - `words`: the text shown in the list;
  - `reason`: one short sentence;
  - `mode`: `replace` or `add`.
- **Previews:** for a replace effect, the patch itself is the "with" preview. For an add effect, the task also stores
  `previewUri`: the take's span with the effect mixed in, and the same span without it (`previewWithoutSha256`). The
  span starts where the patch starts (owner 2026-11-29: a reverse swell starts before its chorus): before the section
  start it plays the previous section's lead take at its place in the song, silence where none sang.

`buildVocalClipsInsts` (`packages/engine-adapter/src/audio-clips.ts`) handles patches only while their take is
playing:
- it splits the take around each unmuted replace patch;
- it adds each unmuted add patch as an extra clip.

So patches play wherever the take plays: the web player, the server render, the stem and DAW exports, the videos, and
the backing mix sent to Add ACE layer. *(My call: an effect is part of the vocal.)*

Each `vocal-fx` artifact is in one of three states (owner 2026-11-29): **pending**, a suggestion (no marker; the default
picks are ticked and play, and the person ticks it on and off by muting it); **approved** (`vocalFx.approved: true`,
the `approveVocalFx` edit): it always plays (never muted) and later runs keep it; **rejected**: removed, and
remembered (below). Running the task again keeps every `vocal-fx` artifact that is approved and whose take is unchanged and
fresh (a take only muted, under a rap say, silences it but it is kept) and replaces the others (pending ones, ticked
or not, and ones whose take was re-sung or went stale) with the new suggestions (owner 2026-11-29; this replaced
"keeps the ticked ones"). A task result is applied with every effect it kept as the person has it then. The new run
treats the kept effects as already chosen: no new effect overlaps one, and they count in the one-effect-per-line rule,
the caps and the ticking rules (2026-11-29, owner 2026-11-29). Each row of the list also has **Reject**: it removes
that artifact and records `{segment, effect, words}` in the generator params (`vocalFxRejected`), and no later run
suggests that effect on those words in that section again (2026-11-29, owner 2026-11-29). Re-singing a section leaves
that section's old patches unplayed (their take hash no longer matches), and the list shows them as "out of date: run
Add vocal FX again". *(My call.)*

### 3. The effects (version 1)

| Effect | Mode | Sound |
|---|---|---|
| Hard tune | replace | Pitch snapped to the melody's own note per frame with zero retune time, so steps jump and vibrato warbles. Formants kept. |
| Delay throw | add | The phrase's last word into a tempo-synced delay (dotted 1/8, about 4 repeats), band-passed and fading out. |
| Stutter | replace | The word's first slice (1/16 note) retriggered through the empty beat **before** the word, then the word plays on time. Needs a gap of at least 1 beat before the word. |
| Telephone | replace | A band-pass (about 300 Hz to 3.4 kHz) with light saturation over the line. |
| Underwater | replace | A low-pass (about 800 Hz) with a band-stop sweep through the line. |
| Reverse swell | add | The section's first word, reversed through a big reverb, rising into the word. |
| Tape stop | replace | The vocal alone, while the band plays on. The last word before a vocal gap of at least 1 bar at a section's end is slowed to a stop over its last half beat (pitch and speed fall together). |

The exact settings are the builder's to tune by ear against the table. Each effect is one function in a new module
`apps/models/services/vocals/pipeline/fx.py`, taking the take, the span and the notes, and returning the patch.

**Hard tune:**
- Track the pitch of the take over the span with SwiftF0 (or RMVPE if SwiftF0 is not steady enough on sung audio).
- Take the target from the `SungNote` playing at each frame.
- Shift each frame by the difference using python-stretch with formant preservation.
- The test of the sound is the owner's ear on a held note and a two-note step.

**Finding the moment in the audio:**
- Convert score beats to seconds (`beats × 60 / bpm`), plus the take's 6 ms delay.
- Refine each word's start to the nearest onset within ±80 ms.
- Start the span at the consonant. Tightening puts the vowel on the beat, so the span begins 30 ms before the onset
  found (my call, to be tuned).
- If no onset is found (legato words often have none), drop that suggestion and name it in the step text, as is done
  for an LLM cue that fails the rules. The task fails only if every suggestion is dropped. *(My call: a suggestion
  nobody has seen yet should not stop the whole task, and the drop is never silent.)*

### 4. Choosing the moments

Two sources, both producing candidates `{section, note indices, effect, reason}`:

1. **Rules on the melody** (TypeScript in the brain, pure and unit-tested):
   - a line whose melody changes note at least twice → hard tune, on the whole line, ranked by its note changes
     (owner 2026-11-29: SoulX already sings a held note on its pitch, so hard tune is heard only where the pitch
     changes; it was a held-note word effect before);
   - a gap of at least 1 beat after a phrase's last word (`endOfPhrase`) → delay throw;
   - the first word after a section boundary going into a chorus → reverse swell;
   - the last word before a vocal gap of at least 1 bar at a section's end → tape stop.
2. **DeepSeek reading the lyrics.** It gets each sung line, with its section and the words' note numbers. It returns
   meaning-driven cues, choosing only from the effect list, each with a one-sentence reason. For example:
   - phone or radio words → telephone;
   - "echo" or "again" → delay throw or stutter;
   - "falling" or "slowing" → tape stop;
   - "robot" or "electric" → hard tune;
   - "far away" or "in my head" → underwater.

   The prompt is written in plain English and fully explains the task (the owner's rule). The model's JSON answer is
   checked against a schema. A malformed answer fails the task.

All ends and gaps are measured from where the voice stops: SoulX sings a phrase's last note up to a beat past its
written end (`apps/brain/src/vocalFx/sung.ts` mirrors `soulx.py`).

**Merging:**
- The rules check each LLM cue against the melody: a stutter needs a short word (one or two syllables) whose first
  note starts on a beat or half beat, with a gap of at least 1 beat before it. A throw needs a gap of at least 1 beat
  after the word, and a tape stop needs the gap its rule names. A cue that fails is dropped and logged in the task's
  step text, so it is visible.
- No two effects may overlap.
- At most **10** suggestions per song.
- The best **6** are ticked by default. Ranking (my call): meaning cues first, then the strongest melody moments,
  spread across sections, with at most one effect per line.
- At most **3** suggestions of one effect, and at most **2** of them ticked (owner 2026-11-29: the list was flooded by
  hard tune). No two ticked effects on adjacent lines, a section's last line and the next section's first line
  included. A ticked moment the service drops is replaced by the next suggestion these rules allow.

### 5. Task flow

- **Start:** the task kind `vocalFx` (label "Add vocal FX", running words "adding vocal FX"), started from the Tasks
  menu and the Vocal track's menu. It is disabled, with a hint, when the lead vocal has no fresh sung take.
- **Brain steps:**
  1. Pick the moments (rules and the LLM).
  2. Call the vocals service with `{stage: 'fx', bpm, sections: [{segment, take_path, notes, moments}]}`.
  3. The service writes one patch and one preview per moment, as step files, and the brain stores them in the takes
     directory.
- **Result and apply:** the result holds the patches. `resultInto` replaces the song's `vocal-fx` artifacts, with the
  default ticks, through a new track edit (`applyVocalFx`) so it merges into unsaved edits like the other tasks. It
  goes in automatically when playback stops, like every task.
- **Then the list opens** (or is reachable from the Vocal track's menu as "Vocal FX…"). It is modelled on
  `TransitionsWindow.tsx`.
  - "With" plays the effect in place (the patch, or `previewUri` for an add effect). "Without" plays the same span cut from the take. "In song" starts the player one bar
    before the moment.
  - Edit, then Save, issues one track edit `setVocalFxMuted` (as `setTakesMuted` does for takes). The player swaps in
    the new version seamlessly, so no audio is rendered.
- **Staleness:** a patch whose take changed shows as out of date and does not play.

### 6. Tests (the owner prefers tests first)

- Python: one test per effect on a short synthetic sung tone (level matched within 1 dB outside the tails, no clicks at
  the edges).
- Hard-tune test: a sliding tone comes out stepped onto the target notes within 10 cents.
- Brain: unit tests for the rules, the LLM answer schema, the merge and limits, and `applyVocalFx` and
  `setVocalFxMuted`.
- Engine adapter:
  - patches are lowered onto `Vocal wet` only while their take plays, and muted patches are left out;
  - a take with replace patches is split at the right times;
  - the split-without-effect test of section 1 passes.
- One live check on a real song before handing over, rendered on the server, with the owner listening.

## Left to the builder

- Exact effect settings, crossfade lengths and the ranking weights, tuned by ear.
- Whether to use SwiftF0 or RMVPE for hard tune.
- The list window's styling, using `@teamsuzie/ui` primitives (AGENTS.md).
