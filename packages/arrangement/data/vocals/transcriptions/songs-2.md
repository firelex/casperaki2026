# Songs to transcribe, round 2

Same rules as README.md (8-bar sections, careful reading, only what the viewer shows on screen, one commit per song).
Work through part A first, then part B genre by genre. Do not stop to ask; log anything you cannot do in `missing.md`.

## Part A: bridges and pre-choruses of the songs already done

None of the songs transcribed in round 1 has a bridge, and the melody generator needs bridges for every genre. For
every song already in the genre folders: if the song has a **Bridge** (a section with new music that comes once, usually
after the second chorus; some sheets call it "middle 8"), add it as a new entry in that song's `sections` list, 8 bars
from its first bar as before. If the song has a **Pre-chorus** (the build-up between verse and chorus) and its file has
none yet, add that too. Do not change the sections already in the file. A song with no bridge: write
`"noBridge": true` at the top level of its file so we know it was checked. Commit each song file as you change it:
`git commit -m "data(transcriptions): <title>, bridge"`.

## Part B: new songs

For each new song, transcribe its first **Verse**, **Pre-chorus** (if it has one), first **Chorus** and **Bridge** (if it
has one). File names and folders as in README.md. If a title is ambiguous, take the best-known recording by the artist
named.

### ballad

- All of me (John Legend)
- Hello (Adele)
- Easy on me (Adele)
- Skyfall (Adele)
- Make you feel my love (Adele)
- Because of you (Kelly Clarkson)
- Say something (A Great Big World)
- Stay with me (Sam Smith)
- Someone you loved (Lewis Capaldi)
- A thousand years (Christina Perri)
- Fix you (Coldplay)
- I will always love you (Whitney Houston)
- My heart will go on (Celine Dion)
- Un-break my heart (Toni Braxton)
- I don't want to miss a thing (Aerosmith)
- Total eclipse of the heart (Bonnie Tyler)
- Lose you to love me (Selena Gomez)
- Drivers license (Olivia Rodrigo)

### dance

- Lean on (Major Lazer)
- This is what you came for (Calvin Harris)
- Summer (Calvin Harris)
- Feel so close (Calvin Harris)
- We found love (Rihanna)
- Hey brother (Avicii)
- Don't let me down (The Chainsmokers)
- Closer (The Chainsmokers)
- Faded (Alan Walker)
- Cheap thrills (Sia)
- Get lucky (Daft Punk)
- Rather be (Clean Bandit)
- I gotta feeling (Black Eyed Peas)
- Lush life (Zara Larsson)
- Dynamite (Taio Cruz)
- Starships (Nicki Minaj)

### latin

- Despacito (Luis Fonsi)
- Mi gente (J Balvin)
- Danza kuduro (Don Omar)
- Bailamos (Enrique Iglesias)
- Smooth (Santana)
- Maria Maria (Santana)
- Suavemente (Elvis Crespo)
- She bangs (Ricky Martin)
- Whenever, wherever (Shakira)
- Chantaje (Shakira)
- Havana (Camila Cabello)
- Señorita (Shawn Mendes and Camila Cabello)
- Échame la culpa (Luis Fonsi)
- Vivir mi vida (Marc Anthony)
- Taki taki (DJ Snake)
- Bamboleo (Gipsy Kings)

### organicVibes

- Perfect (Ed Sheeran)
- Castle on the hill (Ed Sheeran)
- Galway girl (Ed Sheeran)
- The A team (Ed Sheeran)
- Lego house (Ed Sheeran)
- Let her go (Passenger)
- Riptide (Vance Joy)
- Ho hey (The Lumineers)
- I'm yours (Jason Mraz)
- Budapest (George Ezra)
- Shotgun (George Ezra)
- Hold back the river (James Bay)
- Better together (Jack Johnson)
- Count on me (Bruno Mars)
- Banana pancakes (Jack Johnson)
- Home (Edward Sharpe and the Magnetic Zeros)

### rock

- Complicated (Avril Lavigne)
- Girlfriend (Avril Lavigne)
- Misery business (Paramore)
- Mr. Brightside (The Killers)
- Teenage dirtbag (Wheatus)
- The middle (Jimmy Eat World)
- Breakaway (Kelly Clarkson)
- Who knew (P!nk)
- Raise your glass (P!nk)
- Use somebody (Kings of Leon)
- Basket case (Green Day)
- Wake me up when September ends (Green Day)
- Unwritten (Natasha Bedingfield)
- Bring me to life (Evanescence)
- Mr. Know it all (Kelly Clarkson)
- Hey there Delilah (Plain White T's)

### urban

- Crazy in love (Beyoncé)
- Single ladies (Beyoncé)
- Irreplaceable (Beyoncé)
- Umbrella (Rihanna)
- Rude boy (Rihanna)
- Uptown funk (Mark Ronson and Bruno Mars)
- Locked out of heaven (Bruno Mars)
- Treasure (Bruno Mars)
- Leave the door open (Silk Sonic)
- No scrubs (TLC)
- Yeah! (Usher)
- Love on top (Beyoncé)
- Blinding lights (The Weeknd)
- Starboy (The Weeknd)
- We belong together (Mariah Carey)
- Doo wop (That thing) (Lauryn Hill)

### brightPop (new folder `brightPop`)

- Roar (Katy Perry)
- Teenage dream (Katy Perry)
- Party in the U.S.A. (Miley Cyrus)
- Domino (Jessie J)
- Price tag (Jessie J)
- Call me maybe (Carly Rae Jepsen)
- Shake it off (Taylor Swift)
- Blank space (Taylor Swift)
- Dark horse (Katy Perry)
- Wide awake (Katy Perry)
- Part of me (Katy Perry)
- Die young (Kesha)
- We R who we R (Kesha)
- Love you like a love song (Selena Gomez)
- Good as hell (Lizzo)
