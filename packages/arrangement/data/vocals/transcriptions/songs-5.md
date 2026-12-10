# Round 5: everything we will ever need

The owner may not be able to come back to Sheet Music Direct later, so this round takes everything the melody
generator, the song forms and later features could use, for the genres we already have (no new genres). The aim is at
least 30 songs per genre, with enough bridges and pre-choruses wherever the genre has them. It has seven parts, most important first. Work through them in
order. The README's rules all still apply (screenshots only, never anything from behind the page, never sheet images
in the repo); the additions to the file format are at the end of this file.

For every song in this round, transcribe **all four section types the song has: Verse, Pre-chorus, Chorus and
Bridge**, 8 bars each as the README says, and set `"noBridge": true` (or `"noPreChorus": true`) after checking the
whole form when the song has none. Also write the song's **form** (part 1 below) for every song.

If a song is not on the site, or its edition is unusable, add it to `missing.md` and pick another song by the same
artist or of the same kind instead; say which one in `missing.md`.

## Part 1: the form of every song (also the songs already done)

For **every song in every genre folder** (the songs of rounds 1 to 4 too), add a `"form"` to its file: the sung song
from start to end as the score has it, one entry per section, with its length in bars and how it is marked.
Follow repeats, first and second endings, D.S. and Coda as a singer would. This is quick: it needs the score's overview
only, not note reading. It tells us how real songs in each genre are put together (how long an intro is, whether the
pre-chorus comes back every time, how many choruses close the song, whether the last chorus is repeated or moves up a
key).

```json
"form": [
  { "type": "Intro", "bars": 4 },
  { "type": "Verse", "bars": 16 },
  { "type": "Pre-chorus", "bars": 8 },
  { "type": "Chorus", "bars": 8 },
  { "type": "Instrumental", "bars": 4 },
  { "type": "Verse", "bars": 8, "notes": "second verse half as long" },
  { "type": "Chorus", "bars": 8 },
  { "type": "Bridge", "bars": 8 },
  { "type": "Chorus", "bars": 8, "key": "D", "notes": "last chorus a whole step up" },
  { "type": "Outro", "bars": 4 }
]
```

Types: `Intro`, `Verse`, `Pre-chorus`, `Chorus`, `Post-chorus`, `Bridge`, `Instrumental`, `Rap`, `Outro`, `Other`.
Add `"key"` to a section that is in a new key, `"timeSignature"` to one in a new metre, and `"notes"` for anything
unusual.

## Part 2: Schlager (we have only 5 transcribed Schlager songs and no Schlager bridge)

Aim for 25 songs. Prefer songs with a bridge (a part that is neither verse nor chorus, often after the second chorus)
and transcribe it. Luftballon's bridge is still open from round 4.

| Song | Artist |
|---|---|
| Atemlos durch die Nacht | Helene Fischer |
| Herzbeben | Helene Fischer |
| Achterbahn | Helene Fischer |
| Fehlerfrei | Helene Fischer |
| Du hast mich tausendmal belogen | Andrea Berg |
| Die Gefühle haben Schweigepflicht | Andrea Berg |
| Wahnsinn | Wolfgang Petry |
| Verdammt, ich lieb' dich | Matthias Reim |
| Joana | Roland Kaiser |
| Santa Maria | Roland Kaiser |
| Ein Stern (der deinen Namen trägt) | DJ Ötzi & Nik P. |
| Hulapalu | Andreas Gabalier |
| I sing a Liad für di | Andreas Gabalier |
| Ich liebe das Leben | Vicky Leandros |
| Theo, wir fahr'n nach Lodz | Vicky Leandros |
| Marmor, Stein und Eisen bricht | Drafi Deutscher |
| Ein Bett im Kornfeld | Jürgen Drews |
| Schöne Maid | Tony Marshall |
| Er gehört zu mir | Marianne Rosenberg |
| Ein bisschen Frieden | Nicole |
| Rote Lippen soll man küssen | Cliff Richard |
| Tausendmal du | Münchener Freiheit |
| 1000 und 1 Nacht (Zoom!) | Klaus Lage |
| Merci, Chérie | Udo Jürgens |
| Siebzehn Jahr, blondes Haar | Udo Jürgens |

## Part 2b: Latin (24 songs; every other established genre has 27 or more)

Aim for 32, all four section types each.

| Song | Artist |
|---|---|
| Dákiti | Bad Bunny & Jhay Cortez |
| Tusa | Karol G & Nicki Minaj |
| Gasolina | Daddy Yankee |
| La Bicicleta | Carlos Vives & Shakira |
| Chantaje | Shakira feat. Maluma |
| Danza Kuduro | Don Omar feat. Lucenzo |
| Taki Taki | DJ Snake feat. Selena Gomez, Ozuna & Cardi B |
| Bailamos | Enrique Iglesias |
| La Bamba | Ritchie Valens |
| Corazón Espinado | Santana feat. Maná |

## Part 3: songs in 3/4, 6/8, 12/8 and with 2/4 bars (we have none)

Every song so far is in 4/4 or 2/2, and earlier rounds turned away songs in other metres. Take them now: waltzes and
songs in 6/8 and 12/8 belong to Christmas, children's songs, country, musicals and ballads. Write the metre in
`timeSignature` (`"3/4"`, `"6/8"`, `"12/8"`, `"2/4"`) and count beats as the score counts them: in 3/4 a bar has 3
beats (0, 1, 2) and in 2/4 two; in 6/8 and 12/8 count **eighth notes** as the beat (a 6/8 bar has 6 beats, 0 to 5; a
12/8 bar 12), and lengths in the same unit (in 6/8 a quarter is 2, a dotted quarter 3). A single bar in another metre
inside a song (a 2/4 bar in a 4/4 chorus) gets `"timeSignature"` on that bar and counts as one of the 8 bars.
If an edition turns out to be in 4/4 after all, transcribe it anyway as usual.

First the songs `missing.md` turned away for their metre (only the sections still missing):

| Genre | Song | Sections still missing |
|---|---|---|
| musical | Into the Unknown | all |
| musical | She Used to Be Mine | all |
| musical | Never Enough | Chorus |
| musical | On My Own | Chorus |
| children | Do-Re-Mi | all |
| children | If You're Happy and You Know It | all |
| children | The Ants Go Marching | all |
| children | Twinkle, Twinkle, Little Star | all |
| christmas | Step Into Christmas | Verse |
| country | Beautiful Crazy | all |

Then:

| Genre | Song | Artist or show |
|---|---|---|
| christmas | Silent Night | Traditional |
| christmas | O Christmas Tree | Traditional |
| christmas | The Christmas Waltz | Frank Sinatra |
| christmas | It's the Most Wonderful Time of the Year | Andy Williams |
| christmas | Do You Hear What I Hear? | Bing Crosby |
| christmas | Happy Xmas (War Is Over) | John Lennon |
| children | Happy Birthday to You | Traditional |
| children | Row, Row, Row Your Boat | Traditional |
| children | Hickory Dickory Dock | Traditional |
| children | Pop Goes the Weasel | Traditional |
| children | My Bonnie Lies Over the Ocean | Traditional |
| country | Tennessee Waltz | Patti Page |
| country | Could I Have This Dance | Anne Murray |
| country | Tennessee Whiskey | Chris Stapleton |
| country | Waltz Across Texas | Ernest Tubb |
| musical | My Favorite Things | The Sound of Music |
| musical | Edelweiss | The Sound of Music |
| musical | A Million Dreams | The Greatest Showman |
| musical | Memory | Cats |
| ballad | Hallelujah | Leonard Cohen / Jeff Buckley |
| ballad | Kiss from a Rose | Seal |
| ballad | Iris | Goo Goo Dolls |
| ballad | Everybody Hurts | R.E.M. |
| rock | We Are the Champions | Queen |
| rock | Nothing Else Matters | Metallica |
| bigBand | Moon River | Andy Williams |

## Part 4: more songs for the five new genres (each has 16 to 18)

Aim for 30 each. **A transposed edition is fine** (the converter moves every song to C): take the songs `missing.md`
turned away only for their key (Jingle Bell Rock, Last Christmas, Wonderful Christmastime, 9 to 5, Chicken Fried, Mack
the Knife, Hit the Road Jack), say in `notes` that the edition is transposed, and write the key the edition is in.
Hit the Road Jack: only if a vocal edition shows the melody on its own staff. Fast Car: the Tracy Chapman edition is
fine. Then:

| Genre | Songs |
|---|---|
| children | Itsy Bitsy Spider; Rain, Rain, Go Away; London Bridge Is Falling Down; Five Little Monkeys; The Hokey Cokey; Do You Want to Build a Snowman? (Frozen); We Don't Talk About Bruno (Encanto); You're Welcome (Moana); Be Our Guest (Beauty and the Beast); Supercalifragilisticexpialidocious (Mary Poppins); Remember Me (Coco); Let's Go Fly a Kite (Mary Poppins) |
| christmas | Sleigh Ride; White Christmas; Winter Wonderland; Here Comes Santa Claus; Santa Baby; Blue Christmas; Christmas (Baby Please Come Home); Merry Xmas Everybody (Slade); Christmas Lights (Coldplay); Little Saint Nick (The Beach Boys) |
| country | The Gambler; Something in the Orange; Last Night (Morgan Wallen); Ring of Fire; Achy Breaky Heart; Redneck Woman; Hey, Good Lookin'; Folsom Prison Blues; Strawberry Wine; Chattahoochee; Fancy Like (Walker Hayes) |
| musical | The Wizard and I (Wicked); Don't Cry for Me Argentina (Evita); My Shot (Hamilton); Burn (Hamilton); You Will Be Found (Dear Evan Hansen); Shallow (A Star Is Born); City of Stars (La La Land); Tomorrow (Annie); Circle of Life (The Lion King); Colors of the Wind (Pocahontas); Go the Distance (Hercules); Dancing Queen (Mamma Mia!) |
| bigBand | Moondance; It Had to Be You; Witchcraft; Come Rain or Come Shine; Ain't Misbehavin'; (Get Your Kicks on) Route 66; Orange Colored Sky; Straighten Up and Fly Right; Quando, Quando, Quando (Michael Bublé); Save the Last Dance for Me (Michael Bublé); Me and Mrs. Jones (Michael Bublé) |

## Part 5: the rap verses

Where a score prints the rhythm of a rapped verse (notes with lyrics, often on one pitch or with x note heads), take
its first 8 bars as `"type": "Rap"`: rhythm and syllables as printed; pitch as printed, or `"pitch": null` for x note
heads. These teach the rap feature real flows. Start with the songs whose verse was skipped as rap: TiK ToK, Timber,
Right Round; then any song already in the folders with a rapped part (for example the Snoop Dogg verse of California
Gurls). Then: Love the Way You Lie (Eminem/Rihanna), Empire State of Mind (Jay-Z/Alicia Keys), Airplanes
(B.o.B), Super Bass (Nicki Minaj), Old Town Road (Lil Nas X), Despacito (the Daddy Yankee verse), Gangsta's Paradise
(Coolio), Lose Yourself (Eminem), Can't Hold Us (Macklemore), Thrift Shop (Macklemore).

## Part 6: the five songs from the rhythm-only lists that are not transcribed yet

| Genre | Song | Artist |
|---|---|---|
| dance | One More Time | Daft Punk |
| latin | A Puro Dolor | Son by Four |
| latin | Reggaetón Lento | CNCO |
| latin | Sin Pijama | Becky G & Natti Natasha |
| organicVibes | South of the Border | Ed Sheeran feat. Camila Cabello & Cardi B |

## Part 7: what else the scores show (for every song in this round, and in earlier ones where you reopen a score for its form)

- **A second appearance that changes.** When the second verse or the last chorus sings a different melody from the
  first (not only other words), transcribe that appearance too, as `"appearance": 2` (or 3). This shows how real
  songs vary a tune when it comes back.
- **Harmony and backing lines.** When the score prints a second vocal line (harmony, a backing "oh-oh", a
  call-and-answer part), transcribe its 8 bars in the same section as `"part": "harmony"` (the lead melody has no
  `part`). Small cue-size notes count.
- **Instrumental hooks.** When the score prints a riff or hook as a single melodic line (an intro riff, a horn line in
  big band and Latin songs, a synth hook in dance songs, a fiddle or steel lick in country), transcribe up to 8 bars of
  it as `"type": "Instrumental"` with `"syllable": null` on each note, and say which instrument plays it if the score
  names one. These teach the brass and lead-instrument writers.
- **Runs and melismas.** Where a syllable is sung over several notes, write every note (the later ones with
  `"syllable": "-"`), as the README says; do not simplify a run to one note.
- **Ad libs** in the last chorus: transcribe them only if they are printed as their own line; mark them
  `"part": "adlib"`.

## Additions to the file format

- `"form"`: as in part 1.
- `"timeSignature"`: also `"3/4"`, `"6/8"`, `"12/8"`; beats as in part 3.
- `"noPreChorus": true`, like `"noBridge"`.
- Section `"type"`: also `"Rap"` and `"Instrumental"`; section `"part"`: `"harmony"` or `"adlib"` (missing means the
  lead melody).
- A note's `"syllable"` may be `null` (an instrument), its `"pitch"` may be `null` (an x note head in a rap).
