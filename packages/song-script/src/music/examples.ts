// The example music programs of the Script panel's "Music program" mode (docs/music-code-studio.md). They are
// written in the language of casperaki64's docs/music-code.md, section 2, for the studio's instruments, and each one
// makes a song ("Make song"). Disco Deck is the games console's dj set (casperaki64 apps/code/games/djset) written
// for the studio: real drums and instruments instead of the chip, and an arrangement instead of the desk's buttons.

export interface MusicExample {
  readonly id: string;
  readonly title: string;
  readonly code: string;
}

export const MUSIC_EXAMPLES: readonly MusicExample[] = [
  {
    id: 'disco-deck',
    title: 'Disco Deck (a dj set)',
    code: `-- disco deck, made for the studio: the games console's dj set, played on Casperaki's own
-- instruments. each loop is one layer of the track: the beat, the bass, the chords and the tune.
-- arrange (at the bottom) brings them in one after another, the way a dj builds a track.

music.use("studio")  -- play on the studio's instruments
tempo(124)           -- beats a minute
seed(7)              -- the random choices (the ? mark) come out the same every time

-- the beat: a dance drum kit. just a kick drum at first, then busier, and every 8th bar
-- ends with a drum fill.
loop("beat", function()
  if cycle() < 4 then
    hit_string("kick . kick .")
  elseif last_of(8) then
    hit_string("kick [. hat] clap [clap clap] kick [tom1 tom2] [tom3 tom3] [clap*4]")
  else
    hit_string("kick [. hat] clap [. hat] kick [. hat] clap [. hat?]")
  end
end, { sound = "studio.kit.Dance" })

-- the bass. _ holds a note on, < > takes turns, one each bar.
loop("bass", "a2 _ a2 . <c3 e3> . a2 [a2 g2]", { sound = "bass" })

-- the chords, held for the whole bar on a soft pad.
loop("chords", "<a3,c4,e4 f3,a3,c4 c4,e4,g4 g3,b3,d4>", { sound = "pad", volume = 0.7 })

-- the tune. numbers are steps of the scale: 0 is a4, 2 is c5, 7 is a5.
loop("tune", "0 . 2 4 . 7 <4 9> .", { sound = "pluck", scale = "a4 minor", volume = 0.8 })

-- the song: which loops play in each part, and for how many bars.
arrange {
  { "intro",  4, { "beat" } },
  { "verse",  4, { "beat", "bass" } },
  { "chorus", 8, { "beat", "bass", "chords" } },
  { "drop",   8, { "beat", "bass", "chords", "tune" } },
  { "outro",  4, { "bass", "chords", "tune" }, fade_out = 4 },
}
`,
  },
  {
    id: 'first-beat',
    title: 'A first beat',
    code: `-- three loops, one bar each, all in time. without arrange, the song is as many bars long
-- as the Bars box says.
music.use("studio")
tempo(110)

loop("drums", "kick . snare . kick kick snare .")
loop("hats",  "hat*8", { volume = 0.5 })
loop("bass",  "c2 . c2 eb2 . g1 . bb1", { sound = "bass" })
`,
  },
  {
    id: 'chords-and-tune',
    title: 'Chords and a tune',
    code: `-- chords from chord(), a piano that plays them one note after another (arp), and a tune
-- that picks its notes from a scale. the tune waits 8 bars before it comes in.
music.use("studio")
tempo(96)

local c, a, f, g = chord("c4", "major"), chord("a3", "minor"), chord("f3", "major"), chord("g3", "major")

loop("pad", function()
  local chords = { c, a, f, g }
  play(chords[cycle() % 4 + 1], { length = 4 })
  wait(4)
end, { sound = "pad", volume = 0.6 })

loop("piano", function()
  local chords = { c, a, f, g }
  play(up(chords[cycle() % 4 + 1], 12))
  wait(4)
end, { sound = "keys", arp = "updown", arp_speed = 4, volume = 0.5 })

loop("tune", "0 2 4 . <5 7> 4 2 .", { sound = "lead", scale = "c5 major", from_bar = 9 })
loop("drums", "kick . [. kick] . snare . kick .", { sound = "studio.kit.Ballad" })

arrange {
  { "verse", 8, { "pad", "piano", "drums" } },
  { "chorus", 8, { "pad", "piano", "tune", "drums" } },
}
`,
  },
  {
    id: 'dice-hats',
    title: 'Dice that remember',
    code: `-- random hats and a random bass, the same every time with the same seed. change seed(42) to
-- seed(43) and press Make song again: a new song, which seed(43) always makes again.
music.use("studio")
tempo(128)
seed(42)

loop("kick", "kick*4", { sound = "studio.kit.Techno" })
loop("clap", ". clap . clap")
loop("hats", function()
  for i = 1, 16 do
    if chance(0.7) then hit("hat") end
    wait(0.25)
  end
end)
loop("bass", function()
  for i = 1, 8 do
    play(pick({ "a1", "a1", "c2", "e2", "g2" }), { length = 0.25 })
    wait(0.5)
  end
end, { sound = "bass" })

arrange {
  { "intro", 4, { "kick", "hats" } },
  { "verse", 8, { "kick", "clap", "hats", "bass" } },
}
`,
  },
];
