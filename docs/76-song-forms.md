# 76 — Song forms: genre-typical, varied, of a length that suits the genre

Owner, 2026-12-02: "Sometimes we get really short songs like a 1:30 mins. Can you look at this across genres and make
sure we get genre-typical, but varied structures out of the structure generator?"

## What the legacy generator did (60 songs per genre across its tempos)

Every genre but schlager drew from one pool of five pop forms, counted in bars, so a song's length followed its tempo:
Bright Pop, Casperaki Pop and Rock 1:36-4:23 (16 of 60 under 2:30), Latin and Organic down to 1:53, Urban up to 6:53,
Ballad up to 6:28. Bubblegum has one form (the reference song's), Techno three of which only one reached five minutes.

## Now (fresh songs, `genreForms` in the generator params; songs made before keep the legacy pick)

`packages/arrangement/src/structure/genre-forms.ts`: per genre a length window and a set of genre-typical forms; a
song draws its form, intro and outro among the combinations whose length at its tempo falls in the window (the closest
when none does). Recipe genres with form choices (Dance, Techno, Dance Extended) draw among those that fit their window.

| Genre | Window | Forms | Measured (60 songs) |
|---|---|---|---|
| Bright Pop, Casperaki Pop | 2:50-3:50 | pop: verse-pre-chorus-chorus, double final chorus, chorus first, doubled verses, post-chorus breaks | 2:50-3:48, 28 variants |
| Latin | 2:50-3:50 | pop + chorus-first forms | 2:50-3:50, 35 |
| Organic | 3:00-4:10 | pop forms up to 10 sections + doubled verses | 3:01-4:03, 30 |
| Ballad | 3:20-4:40 | few, slow sections | 3:22-4:36, 9 |
| Rock | 3:00-4:20 | with a solo bridge (16 bars) | 3:00-3:47, 12 |
| Urban | 2:50-4:10 | 16-bar verses between choruses | 2:50-4:09, 23 |
| Schlager | 3:00-4:10 | doubled and repeated choruses | 3:00-3:26, 23 |
| Dance (EDM) | 2:45-4:00 | the club forms + a longer radio form | 2:46-3:35, 3 |
| Techno | 5:00-7:00 | + three longer club forms | 5:02-6:21, 4 |
| Dance Extended | 5:00-7:50 | its own | 5:07-7:47, 3 |

Sections are 4 to 16 bars (the melody banks have no longer patterns); a sung section type keeps one length within a
form. Bubblegum keeps its one form (the reference song's).
