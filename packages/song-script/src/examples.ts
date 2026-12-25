// The four built-in example scripts of the Script panel (docs/lua-scripting-proposal.md, section 4.3: 1, 2, 3 and
// 4a). They name sections and tracks the generated songs have ("chorus1", "verse1", "Bass", "Drums"); in a song
// without them they stop with a message that lists what the song has.

export interface ExampleScript {
  readonly id: string;
  readonly title: string;
  readonly code: string;
}

export const EXAMPLE_SCRIPTS: readonly ExampleScript[] = [
  {
    id: 'bass-up',
    title: 'Move the bass up in the chorus',
    code: `-- Play the bass of the chorus two semitones higher.
local bass = song.track("Bass")
for _, n in ipairs(bass.notes("chorus1")) do
  n.pitch = n.pitch + 2
end
play("chorus1")
`,
  },
  {
    id: 'rock-beat',
    title: 'A simple rock drum beat',
    code: `-- Kick on 1 and 3, snare on 2 and 4, hi-hat on every half beat.
local drums = song.track("Drums")
local verse = song.section("verse1")
drums.clear(verse.name)
for bar = 1, verse.bars do
  drums.hit(verse.name, "kick", bar, 1)
  drums.hit(verse.name, "kick", bar, 3)
  drums.hit(verse.name, "snare", bar, 2)
  drums.hit(verse.name, "snare", bar, 4)
  -- up to the "and" of the last beat (in a bar of 4 beats: 1, 1.5, 2, ... 4.5)
  for beat = 1, song.beats_per_bar + 0.5, 0.5 do
    drums.hit(verse.name, "hihat", bar, beat)
  end
end
loop(verse.name)
`,
  },
  {
    id: 'human-bass',
    title: 'Make the bass sound more human',
    code: `-- Give every bass note a slightly different loudness, a little louder on beat 1.
local bass = song.track("Bass")
for _, section in ipairs(song.sections()) do
  for _, n in ipairs(bass.notes(section.name)) do
    local base = 88
    if n.beat == 1 then base = 104 end
    n.velocity = base + random(-10, 10)
  end
end
`,
  },
  {
    id: 'bass-follows-chords',
    title: 'A bass line that follows the chords',
    code: `-- In every bar, play the chord's lowest note on each beat, one octave down.
local bass = song.track("Bass")
local s = song.section("verse1")
bass.clear(s.name)
for bar, chords in ipairs(s.chords()) do
  local root = chord_notes(chords[1])[1] - 12
  for beat = 1, song.beats_per_bar do
    bass.add_note(s.name, { pitch = root, bar = bar, beat = beat, length = 1 })
  end
end
`,
  },
];
