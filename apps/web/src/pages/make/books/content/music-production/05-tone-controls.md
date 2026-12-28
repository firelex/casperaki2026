---
title: EQ, the tone controls
summary: turning bass and treble up or down, and cutting what a part does not need
---
Have you ever heard music through a wall? When the neighbours play a song, you hear the thud of the bass but none of the bright, crisp sounds. Or think of a tiny phone speaker: you hear the voice and the hi-hats, but the bass has almost vanished. In both cases the same song sounds completely different, because some of its frequencies are missing.

In chapter 2 you learned that every sound has a frequency, low (bass) or high (treble). Most real sounds are not just one frequency, though. A guitar note, a voice or a snare drum is a mix of many frequencies at once, some low, some middle and some high. How much of each there is gives a sound its **tone**, its character. Producers can change that mix of frequencies. The tool they use is called the **EQ**.

## What EQ means

EQ is short for **equaliser**. It is a set of tone controls, a bit like the bass and treble knobs on some speakers, but more detailed. With EQ you can turn up or turn down one range of frequencies in a sound and leave the rest alone. Turning a range up is called a **boost**. Turning it down is called a **cut**.

Producers often think of three rough ranges:

- **Lows:** the deep, heavy part of a sound. The thump of a kick drum, the boom of a bass.
- **Mids:** the middle. Most of the body of voices, guitars and pianos lives here.
- **Highs:** the bright, airy part. The sizzle of cymbals, the crisp "s" and "t" sounds in words.

## Cutting the bass from parts that don't need it

Here is one of the most useful tricks in mixing. Lots of instruments make a little low rumble that you hardly notice on its own: a guitar, a piano played high up, a voice. But when ten tracks all add their bit of rumble, the bottom of the mix gets muddy and crowded, and the real bass and kick can't be heard clearly.

So producers cut the lows from every track that doesn't need them. This is called a **bass cut**. You may also hear it called a high-pass filter, because it lets the high frequencies pass through and stops the low ones. It is another way of making room, like the ones in chapter 3.

In this example a tune plays on top and a bass line plays underneath. When you switch the bass cut on, listen for the bass line almost disappearing while the tune stays. Our bass cut is strong, so the tune goes a little thinner too. In a real mix you would cut the bass only from the tune, and leave the bass line alone.

```listen effect=bass-cut
X:1
M:4/4
L:1/8
Q:1/4=96
%%score 1 2
K:G
V:1
d2 B2 G2 B2 | c2 e2 d4 | B2 A2 G2 A2 | B6 z2 |]
V:2 clef=bass
G,,2 G,2 G,,2 G,2 | C,2 C2 G,,2 G,2 | E,,2 E,2 D,,2 D,2 | G,,2 G,2 G,,4 |]
```

Now the same bass cut on a drum pattern. Listen for the kick drum losing its deep thump and almost disappearing, while the snare and hi-hat hardly change. That tells you where each drum lives: the kick in the lows, the hi-hat in the highs.

```listen effect=bass-cut source=beat
tempo: 96
kick:  x . . . | . . . . | x . x . | . . . .
snare: . . . . | x . . . | . . . . | x . . .
hat:   x . x . | x . x . | x . x . | x . x .
```

## Cutting the treble

Cutting the highs does something different. A sound with no treble sounds soft, dull and muffled, like music in another room or under water. That is useful in two ways.

First, it can make a harsh or spiky sound gentler. Second, it can make a sound seem further away. Think about why. When sound travels a long way, or through a wall, the high frequencies fade first. Your brain has learned this, so a sound with less treble seems distant. Producers use a **treble cut** (also called a low-pass filter) to push a part into the background, so the important parts can stand in front.

In this example, switch the treble cut on and off. Listen for the tune going muffled and stepping backwards, as if a door had closed, and then coming bright and close again.

```listen effect=treble-cut
X:1
M:6/8
L:1/8
Q:1/4=120
K:C
G2 E c2 G | A2 F d3 | e2 c d2 B | c3 z3 |]
```

And on drums. Listen for the hi-hat almost vanishing when the treble cut is on, while the kick keeps thumping. It is the opposite of the bass cut.

```listen effect=treble-cut source=beat
tempo: 96
kick:  x . . . | . . . . | x . x . | . . . .
snare: . . . . | x . . . | . . . . | x . . .
hat:   x . x . | x . x . | x . x . | x . x .
```

> A good rule from producers: cut before you boost. Taking away what you don't need usually sounds cleaner than adding more of what you do.

# Things to try

- Listen to the same song on headphones and then on a phone speaker. Which frequencies does the phone lose?
- Cup your hands over your ears while music plays. You have just made your own treble cut.
- Say "sss" and then "ooo". The "sss" is full of high frequencies and the "ooo" is much lower. Try whispering a sentence: whispers are mostly treble.
