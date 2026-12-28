---
title: Keyboards and electronic instruments
summary: the organ, the synthesiser, the sampler, the drum machine, and how a computer makes sound
---
Think of the last time you heard music from a phone or a tablet. There was no string, no drum skin and no column of air inside it, only a tiny loudspeaker. Yet out came voices, guitars and drums. How does a machine with no instrument inside it make the sound of one? This chapter starts with a very old instrument and ends inside a computer.

## A keyboard is a way of choosing notes

A **keyboard** is the row of black and white keys you know from the piano. It is not really an instrument by itself: it is a clever way of choosing which note to play. In chapter 2 you saw that each piano key starts a hammer that hits a string. Other instruments use the same keyboard to start something else entirely.

## The organ

The **pipe organ** is a keyboard joined to a huge wind instrument. In chapter 3 you learned that the air inside a tube can vibrate, and that a longer tube plays a lower note. An organ has hundreds or thousands of pipes, at least one for every note, and a big bellows or a fan that blows air into them. Pressing a key opens a valve and lets air into that note's pipe, and it sounds for as long as you hold the key down.

That is the big difference from a piano. A piano note fades away after the hammer strikes. An organ note goes on at full strength until you let go. Organs also have rows of knobs called **stops**. Each stop switches on a different set of pipes with a different sound, some soft like a flute, some buzzy like a trumpet. And the organist plays the lowest notes with their feet, on a keyboard of big wooden pedals.

Here is the kind of slow, held music an organ is famous for. The top staff has **chords**, groups of notes played at the same time, for the hands, and the bottom staff has the low notes the feet might play. Listen for the chords joining smoothly, one into the next, and imagine every note holding on at full strength.

```abc
X:1
M:4/4
L:1/1
Q:1/4=70
%%score {1 | 2}
V:1 clef=treble
V:2 clef=bass
K:C
V:1
[EGc] | [FAc] | [DGB] | [EGc] |]
V:2
C,, | F,, | G,, | C,, |]
```

## The synthesiser

A **synthesiser**, or synth, makes sound with electricity instead of strings or pipes. Inside it is an **oscillator**: a circuit that makes an electric signal wobble backwards and forwards. Send that wobble to a loudspeaker and the speaker cone moves in and out with it, pushing the air, and you hear a note. A faster wobble makes a higher note, exactly as in chapter 1.

The synth player then shapes the sound. A **filter** takes away some of the high, bright part of the sound, making it softer and darker. Turning a filter knob while a note plays gives that "wow" sound you hear in a lot of dance music. An **envelope** decides how each note starts and ends: suddenly or slowly, fading quickly like a plucked string or holding on like an organ.

Here is something you may not have guessed. The sound you have been hearing in this book is a small synthesiser. For each note, the computer makes a few smooth wobbles mixed together, sends them through a filter, and fades them out with an envelope. That is why it sounds a little like a piano but not quite. This example lets you switch on a filter that cuts away the high part of the sound. Switch it on and off while the tune plays, and listen for the notes turning dull and muffled, then bright again, like a synth player turning the filter knob.

```listen effect=treble-cut
X:1
M:4/4
L:1/8
Q:1/4=110
K:Am
A,2 E2 A2 E2 | G2 E2 D2 E2 | A,2 E2 A2 c2 | B2 G2 E4 |]
```

## The sampler and the drum machine

A **sampler** works the other way round. Instead of building a sound from wobbles, it plays back a **sample**: a short recording of a real sound. Record one note of a real piano or trumpet, and the sampler can play it back at any pitch from a keyboard. A good sampler holds many recordings of each instrument, loud and soft, high and low. The instruments in Casperaki Studio work like this: they play recordings of real instruments, which is why they sound so much more real than the voice in this book.

A **drum machine** plays drum sounds in a pattern on its own, from a grid of steps. You switch steps on and off, and the machine plays the pattern round and round, perfectly in time. Some famous drum machines from around 1980 built their drum sounds with oscillators, and their booming kicks and snappy claps are still used in pop and hip hop today. The drum grids in this book work exactly like one. Here is a drum machine pattern with a hand clap. Listen for how perfectly even it is, with no human wobble at all.

```beat
tempo: 112
steps: 4
kick: x . . . | . . . . | x . x . | . . . .
clap: . . . . | x . . . | . . . . | x . . .
hat:  . . x . | . . x . | . . x . | . . x x
```

## How a computer makes sound

A computer stores sound as a long list of numbers. Each number says where the loudspeaker cone should be at one tiny moment. Play 44,100 of those numbers every second, and the cone moves smoothly enough to make any sound at all: a voice, an orchestra, or a sound no real instrument has ever made.

> **Did you know?** The world's biggest pipe organs have more than 30,000 pipes. The longest are taller than a house, and the shortest are smaller than a pencil.

# Things to try

- At a piano or keyboard, play a chord and hold it. Listen to it fade. Now imagine it staying at full strength, like an organ.
- In Casperaki Studio, play the same tune on two different instruments. Listen for what changes and what stays the same.
- In the drum school or Casperaki Studio, build a drum machine pattern with a clap on beats 2 and 4.
- Say "wow" slowly. Your mouth is opening like a filter, letting more of the bright part of your voice through.
