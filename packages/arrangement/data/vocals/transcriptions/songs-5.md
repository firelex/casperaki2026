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

## Public-domain Christmas additions

Additional songs for the Christmas genre. Forms follow the printed stanzas and refrains in the [Open Hymnal 2026.11 edition](https://openhymnal.org/OpenHymnal2026.11.abc). Each file records the soprano melody in the score’s meter and identifies its source by the ABC tune index. Non-4/4 songs live in `christmas/non-4-4/`, outside the current 4/4 exporter.

| Song | Meter | Open Hymnal tune index |
|---|---|---|
| Angels We Have Heard on High | 4/4 | 57 |
| Away in a Manger | 3/4 | 58 |
| God Rest Ye Merry, Gentlemen | 4/4 | 63 |
| Hark! The Herald Angels Sing | 4/4 | 64 |
| It Came Upon a Midnight Clear | 6/8 | 67 |
| Joy to the World | 2/4 | 68 |
| O Come, All Ye Faithful | 4/4 | 73 |
| O Little Town of Bethlehem | 4/4 | 76 |
| The First Noel | 3/4 | 80 |
| What Child Is This? | 6/8 | 84 |

## Traditional songs from public scores

Additional children’s songs and carols. The transcription files identify the source edition for each tune. The score’s meter is preserved. Scores outside 4/4 are filed with the existing non-4/4 transcriptions.

| Song | Genre | Meter |
|---|---|---|
| London Bridge Is Falling Down | children | 4/4 |
| Here We Go Round the Mulberry Bush | children | 6/8 |
| The Farmer in the Dell | children | 6/8 |
| Frère Jacques | children | 4/4 |
| Three Blind Mice | children | 6/8 |
| She’ll Be Coming Round the Mountain | children | 2/4 |
| Michael, Row the Boat Ashore | children | 4/4 |
| Angels from the Realms of Glory | christmas | 4/4 |
| I Heard the Bells on Christmas Day | christmas | 4/4 |
| In the Bleak Midwinter | christmas | 4/4 |

## Traditional country and Western additions

Additional country repertoire from public ABC scores, with notation kept in each edition’s meter. The form represents the printed stanza sequence where given and a single score traversal otherwise. Lead melody, printed chord symbols and aligned syllables are included where available.

| Song | Meter |
|---|---|
| Streets of Laredo | 3/4 |
| Home on the Range | 3/4 |
| Red River Valley | 4/4 |
| Goodbye, Old Paint | 3/4 |
| The Yellow Rose of Texas | 2/4 |
| Wildwood Flower | 2/4 |
| Down in the Valley | 3/4 |
| On Top of Old Smokey | 3/4 |
| Tom Dooley | 4/4 |
| Will the Circle Be Unbroken | 4/4 |
| Oh! Susanna | 2/4 |
| Bury Me Not on the Lone Prairie | 4/4 |
| Billy Boy | 2/4 |
| I’ve Been Working on the Railroad | 6/8 |
| Wabash Cannonball | 4/4 |

## Big Band standards from ABC lead sheets

Vocal-standard melodies and chord symbols from the Ian Hayden jazz charts. Forms describe the written lead-sheet arrangements. Moon River retains its 3/4 meter. Playback tempos are editorial.

| Song | Meter | Lead-sheet bars |
|---|---|---|
| Moon River | 3/4 | 38 |
| Autumn Leaves | 4/4 | 32 |
| Bye Bye Blackbird | 4/4 | 32 |
| Don't Get Around Much Anymore | 4/4 | 33 |
| Embraceable You | 4/4 | 32 |
| Georgia on My Mind | 4/4 | 32 |
| Honeysuckle Rose | 4/4 | 32 |
| I've Got the World on a String | 4/4 | 32 |
| Just Friends | 4/4 | 64 |
| Lullaby of Birdland | 4/4 | 32 |
| My Melancholy Baby | 4/4 | 32 |
| La Vie en Rose | 4/4 | 20 |
| The Days of Wine and Roses | 4/4 | 32 |
| Undecided | 4/4 | 24 |
| Stella by Starlight | 4/4 | 32 |

## Latin vocal standards and musical-theatre refrains

Eight Latin standards and seven show tunes from OpenBook lead sheets. These choices supplement the title lists above. The samples cover the first appearance of each vocal section type present in the chart. The forms and tempos are edition-specific. Cielito Lindo retains 3/4. Bésame Mucho and Amapola retain 2/2 with quarter-note timing for export.

| Genre | Song | Meter | Lead-sheet bars | Source |
|---|---|---|---|---|
| Latin | Bésame Mucho | 2/2 | 80 | [OpenBook](https://github.com/veltzer/book-openbook/blob/master/src/openbook/besame_mucho.ly.tera) |
| Latin | Cielito Lindo | 3/4 | 32 | [OpenBook](https://github.com/veltzer/book-openbook/blob/master/src/openbook/cielito_lindo.ly.tera) |
| Latin | Guantanamera | 4/4 | 28 | [OpenBook](https://github.com/veltzer/book-openbook/blob/master/src/openbook/guantanamera.ly.tera) |
| Latin | La Paloma | 4/4 | 52 | [OpenBook](https://github.com/veltzer/book-openbook/blob/master/src/openbook/la_paloma.ly.tera) |
| Latin | Sabor a Mí | 4/4 | 33 | [OpenBook](https://github.com/veltzer/book-openbook/blob/master/src/openbook/sabor_a_mi.ly.tera) |
| Latin | Amapola | 2/2 | 32 | [OpenBook](https://github.com/veltzer/book-openbook/blob/master/src/openbook/amapola.ly.tera) |
| Latin | Perfidia | 4/4 | 33 | [OpenBook](https://github.com/veltzer/book-openbook/blob/master/src/openbook/perfidia.ly.tera) |
| Latin | Solamente una Vez | 4/4 | 70 | [OpenBook](https://github.com/veltzer/book-openbook/blob/master/src/openbook/solamente_una_vez.ly.tera) |
| Musical | Anything Goes | 4/4 | 32 | [OpenBook](https://github.com/veltzer/book-openbook/blob/master/src/openbook/anything_goes.ly.tera) |
| Musical | But Not for Me | 4/4 | 32 | [OpenBook](https://github.com/veltzer/book-openbook/blob/master/src/openbook/but_not_for_me.ly.tera) |
| Musical | Can't Help Lovin' Dat Man | 4/4 | 33 | [OpenBook](https://github.com/veltzer/book-openbook/blob/master/src/openbook/cant_help_lovin_dat_man.ly.tera) |
| Musical | I Got Rhythm | 4/4 | 38 | [OpenBook](https://github.com/veltzer/book-openbook/blob/master/src/openbook/i_got_rhythm.ly.tera) |
| Musical | Night and Day | 4/4 | 48 | [OpenBook](https://github.com/veltzer/book-openbook/blob/master/src/openbook/night_and_day.ly.tera) |
| Musical | On the Street Where You Live | 4/4 | 64 | [OpenBook](https://github.com/veltzer/book-openbook/blob/master/src/openbook/on_the_street_where_you_live.ly.tera) |
| Musical | Tea for Two | 4/4 | 32 | [OpenBook](https://github.com/veltzer/book-openbook/blob/master/src/openbook/tea_for_two.ly.tera) |

## Further Musical, Bright Pop and Schlager scores

Seven OpenBook show-tune charts, three Bright Pop forms and one Schlager song. Bright Pop combines the licensed score’s form and bridge with the existing precedent bank for the opening verse, pre-chorus and chorus. Merci Chérie retains its native 6/8 meter.

| Genre | Song | Meter | Lead-sheet bars | Source |
|---|---|---|---|---|
| musical | Someone to Watch Over Me | 4/4 | 32 | [Edition](https://github.com/veltzer/book-openbook/blob/master/src/openbook/someone_to_watch_over_me.ly.tera) |
| musical | You Do Something to Me | 2/2 | 63 | [Edition](https://github.com/veltzer/book-openbook/blob/master/src/openbook/you_do_something_to_me.ly.tera) |
| musical | Look for the Silver Lining | 2/2 | 32 | [Edition](https://github.com/veltzer/book-openbook/blob/master/src/openbook/look_for_the_silver_lining.ly.tera) |
| musical | My Heart Stood Still | 4/4 | 65 | [Edition](https://github.com/veltzer/book-openbook/blob/master/src/openbook/my_heart_stood_still.ly.tera) |
| musical | Some Enchanted Evening | 4/4 | 60 | [Edition](https://github.com/veltzer/book-openbook/blob/master/src/openbook/some_enchanted_evening.ly.tera) |
| musical | Over the Rainbow | 4/4 | 32 | [Edition](https://github.com/veltzer/book-openbook/blob/master/src/openbook/somewhere_over_the_rainbow.ly.tera) |
| musical | So in Love | 4/4 | 148 | [Edition](https://github.com/veltzer/book-openbook/blob/master/src/openbook/so_in_love.ly.tera) |
| schlager | Merci Chérie | 6/8 | 80 | [Edition](https://www.sheetmusicdirect.com/se/ID_No/125409/Product.aspx) |
| brightPop | Firework | 4/4 | 116 | [Edition](https://www.sheetmusicdirect.com/se/ID_No/77332/Product.aspx) |
| brightPop | Birthday | 4/4 | 110 | [Edition](https://www.sheetmusicdirect.com/se/ID_No/153005/Product.aspx) |
| brightPop | …Baby One More Time | 4/4 | 81 | [Edition](https://www.sheetmusicdirect.com/se/ID_No/31325/Product.aspx) |

## Additional Schlager vocal scores

Forms and opening vocal phrases transcribed from the cited Sheet Music Direct editions.

| Song | Artist | Bars through the written repeats | Score |
|---|---|---|---|
| Siebzehn Jahr, blondes Haar | Udo Jürgens | 78 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125363/Product.aspx) |
| Liebe ohne Leiden | Udo Jürgens & Jenny Jürgens | 98 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125366/Product.aspx) |
| Vielen Dank für die Blumen | Udo Jürgens | 82 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125362/Product.aspx) |
| Die Sonne und du | Udo Jürgens | 169 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125358/Product.aspx) |
| Ein ehrenwertes Haus | Udo Jürgens | 100 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125376/Product.aspx) |
| Jetzt oder nie | Udo Jürgens | 104 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125408/Product.aspx) |
| Das ist dein Tag | Udo Jürgens | 77 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125347/Product.aspx) |
| Ich würd’ es wieder tun | Udo Jürgens | 79 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125359/Product.aspx) |
| Lieb Vaterland | Udo Jürgens | 90 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125361/Product.aspx) |
| Heute beginnt der Rest deines Lebens | Udo Jürgens | 120 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125386/Product.aspx) |
| Es lebe das Laster | Udo Jürgens | 111 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125364/Product.aspx) |
| Ich weiß, was ich will | Udo Jürgens | 105 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125384/Product.aspx) |
| Ich bin dafür | Udo Jürgens | 111 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125365/Product.aspx) |
| Gaby wartet im Park | Udo Jürgens | 103 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125401/Product.aspx) |
| Der Teufel hat den Schnaps gemacht | Udo Jürgens | 44 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125377/Product.aspx) |
| Schenk mir noch eine Stunde | Udo Jürgens | 138 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125357/Product.aspx) |
| Zeig mir den Platz an der Sonne | Udo Jürgens | 74 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125387/Product.aspx) |
| Gestern – Heute – Morgen | Udo Jürgens | 88 | [Sheet Music Direct](https://www.sheetmusicdirect.com/se/ID_No/125385/Product.aspx) |
