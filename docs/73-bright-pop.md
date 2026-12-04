# 73 — Bright Pop: its own instrument picker, grooves and a bass that fits

Owner, 2026-12-02: "look at the brightPop genre ... review the instrument picker and pattern generator as we did for
EDM and make sure they make sense, are flexible and complete and the instruments talk to each other. You can also
allow Casperaki pop and bubblegum pop generations as part of this but bright pop will be wider/more generic."

Bright Pop keeps its genre; its own recipe (`BASE_GENRE_RECIPES.brightPop`) applies to fresh songs (`baseRecipe` in the
generator params, as EDM's). Songs made before keep the legacy rules.

## What the legacy rules did (40 songs measured)

- The bass and the kick met badly in 54% of sections (bass notes on some kicks, beside others).
- The roster's "piano" branch added three lead synths and no piano: the commonest chorus was three leads over a pad;
  other songs had two keyboards, two pads or two guitars at once.
- The chorus was the whole roster; other sections a random handful.

## The new rules

- **Roster** (`selection/index.ts rollPopRoster`): drums, bass, one pad (bright or soft); a harmony instrument, a guitar
  (clean electric or acoustic, 40%), a piano (acoustic or electric, 35%) or both (25%); a pluck (60%), a lead (bright
  or soft, 65%), pop strings (20%). Never two of a kind; no brass.
- **Parts by role** (`selection/pop-parts.ts`): verse drums, bass, one harmony instrument, sometimes the pluck or the
  pad; pre-chorus adds the pad and the second harmony instrument; chorus the fullest (the hook lead, the strings), at
  most five melodic parts and always bigger than the verse; bridge stripped (drums half the time); intro, break, outro
  light; the last chorus one more part; every track plays somewhere.
- **Grooves** (`drumStyleChoices`, one family per song): Bright Pop's library grooves (3 in 5), the Casperaki Pop
  grooves (trap verses, pop elsewhere, stripped bridge) or the Bubblegum grooves (four on the floor, chorus hats, a
  fill-led drop).
- **Bass** (`bassFit: 'pop'`, `patterns/bass-fit.ts`): Bright Pop's library lines (SimpleBass at each busyness, the
  Bright Pop bank, the pattern-lab sets) and offbeat, kick-locked and held lines, kept only when they sit with the
  kick: locked with at least half the kicks or clear of them, never a 32nd beside one. A section without drums takes a
  held line. 400 songs: no errors, 2 of 3561 sections off (the legacy drum overrides move a kick after the bass is
  chosen in the library grooves).
- **Rhythm part**: the pluck (or the piano without one) plays its library patterns, now and then offbeat, 8th or
  3+3+2 stabs.

## Breaks keep a low end (later 2026-12-02)

Owner, on a Bright Pop song's break under its risers: "there's nice FX but a thin base sound". The picker gave a break
one part, the pad or one harmony instrument: in that song the bright pad alone, -43 dB under the FX, nothing below
200 Hz. Bright Pop's breaks (`fullBreaks`) now play the pad and the bass (on held notes, the recipe's break bass line),
in half the songs a harmony instrument too: that break now -18 dB with the bass under it. Organic Vibes keeps its breaks.

## From Casperaki Pop's "Hold Me Now 2" (owner 2026-12-04)

Chorus string accents in 20% of new songs (`lessons.chorusStringAccents`, arrangement-polish/string-accents.ts) and the
mix new songs start with: the electric guitar driven (Huge, then a gain stage back to about its old level) and the
strings 3 dB down with a reverb bloom. See docs/69, "Lessons from Hold Me Now 2".
