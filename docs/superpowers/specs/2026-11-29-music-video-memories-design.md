# Music video: the memory scenes and the whole song (design, agreed 2026-11-29)

The Casper Pop music video's choruses (neon set, dancing, fast cuts) and rap (rainy night street, Kade rapping, two
sultry dancers beside him) are done and liked (owner: "rap 8 was the best", round 11 = rap 8's list on the current
engine). This design covers the rest of the song, to be built overnight, generically (shot lists from DeepSeek, the
engine's closed vocabulary), Casper Pop as the first song.

## What the owner decided

- **Verses are memories, choruses are now** (from the start). DeepSeek's treatment for Casper Pop already follows the
  lyrics: verse 1 corner store at dusk (keys dropped, the same cold door), pre-chorus a dark quiet street (fingers find
  each other), verse 3 Casper's couch at 2 a.m. (headphones, a heart drawn on her palm), verse 4 his bedroom next
  morning (his sweater, his mom knocks), bridge a rooftop at dusk, intro and outro a spotlight.
- **Intercut**: the memory sections are mostly the acted story, cut with a few shots of Cassie singing to camera in the
  same place (on key lines). She stays the star.
- **Casper is played by Jun** (avatar a-a30451d7e368, neurohacker pack, male). The render request names him (a new
  role, "loveInterest").
- **Overnight scope: the whole song** — verse 1 first, then the other memory scenes, the bridge, intro and outro, and a
  full-song render at the end.

## My calls (the owner can overrule)

- **New sets**: a corner store at dusk (shop window and glass door, pavement, a lamp coming on, dusk sky; shares parts
  with the night street, dry), a living room at night (couch, lamp, window), a bedroom in the morning (bed, window
  light); the pre-chorus uses the night street without rain; the bridge uses the existing rooftop scene if it reads
  well under the film effects, else a new rooftop; intro and outro a spotlight on the neon set, dark.
- **Acting**: a new kind of action, an acting clip played from the shot's start (the casting video's action-clip system,
  clips from ~/casperaki-data/mixamo-acting): walk in place, greet, pick up (the keys), laugh, reach/open a door, talk,
  sit, sit-talk, lie/sleep, hold hands (two people), and the singer's "sing" for the intercut performance shots.
- **The memory look**: warm, slightly faded colours, soft glow, a vignette, light film grain; slower, gentler cuts
  (every two beats to a bar), no glitches, no strobes. Past and present read differently at a glance.
- **Coverage like a story scene**: two-shots, over-the-shoulder (allowed in memories), close-ups on hands (keys, door
  handle, the heart on her palm) and faces.

## Standing rules carried over

Fail loud, no fallbacks; LLM prompts in plain English; DeepSeek writes, the engine checks, nothing is repaired; the
owner's rulings from the chorus and rap rounds stay (no phone in choruses, no shot from behind in choruses, rap on the
night street with the dancers right beside the rapper, glitches rare, slow motion only where the rap pauses or as rap 8
had it). Commit and push from datigator; deploy via deploy.sh (re-run once if it collides with another session's
deploy); never leave changes staged.
