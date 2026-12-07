# Judges: sharper personalities, and comments on the music (2026-12-07)

## Intent
The owner watched the three example castings (Cassie / Casper Pop, Marbox / Hold Me Now, Deejay One / Nobody Knows):
1. Ice is less funny and dry than he was.
2. The judges mostly comment on the lyrics, because the title and lyrics are most of what they know about the song.
   They should talk about the music too.

## Why it happens today
- DeepSeek (the assistant model) writes every casting script in one call (stageWriter.ts). It sees five lines per judge
  drawn from a bank of 500 (judge-lines.json, written today by scripts/write-judge-lines.ts) as the voice to aim for.
  The bank's script asked every judge for straight praise too, so Ice's examples are earnest ("The lyrics actually say
  something. Rare, that.").
- The facts the writer gets (facts.ts) are title, genre, tempo, key, an instrument list, section names and lyrics.
  Nothing says how the music behaves.

## Decided with the owner
- **Four clear personalities** (the profiles in cast.ts and the line bank follow them; voices stay as approved):
  - Ice: dry. Quiet, deadpan, devastating; praise is grudging or backhanded; never gushes.
  - Bob: supportive and empathetic. Warm, sees the person behind the song, encourages, finds the good.
  - Nicky: a Black powerwoman and rapper (in the manner of the big female rap stars, no real name or likeness):
    fierce, confident, quick-fire bars and swagger, talks hooks, beats and star power.
  - Love: sugarpop. Bubbly, sweet, gushing, all sparkle and feelings, but she knows a great pop chorus.
- **The line bank is rewritten by DeepSeek with a brief per personality; Claude reviews and edits it** (cuts flat lines,
  fixes off-character ones).
- **Each judge gets a focus per casting, rotated:** one talks about the title and lyrics, one about what the listening
  model heard (Music Flamingo), one about the arrangement and production (anything original), one about whatever they
  like. The rotation changes from casting to casting.
- **Facts about the music from the song file** (exact, free): how the chorus differs from the verse (parts added,
  how much fuller), when the hook first comes and how often it returns, unusual moves (key change, drop, stop before the
  chorus, breakdown, build), which sounds carry the song, the melody's range and how much it repeats.
- **Music Flamingo** (NVIDIA's music-understanding audio-language model) listens to the casting's performance audio and
  writes notes (and its view of commercial potential); hosted on the head Spark (spark-fa14), which has room beside the
  H3 text encoder.

## Constraints
- Music Flamingo's weights are under the NVIDIA OneWay Noncommercial licence (research, non-commercial). Casperaki is for
  the education sector and may be sold: fine for now, flagged to the owner before it ships in a paid product.
- No fallbacks: a casting whose listening notes cannot be had fails with a clear error (the service down is an error),
  unless the owner decides otherwise.
- The judges never claim facts the writer was not given.

## Approaches considered
- Hit-prediction models (a score from audio features or chart metadata): rejected as the main source; the open ones are
  weak and a bare score gives the judges little to say. Music Flamingo's own view of commercial potential covers it.
- Giving the judges only the song-file facts: cheap and exact, but nobody "listened"; chosen together with Music Flamingo.

## Order of work
1. Ice's lines (then the other three) rewritten to the new personalities; profiles updated.
2. Song-file music facts and the rotating focus in the stage writer.
3. Music Flamingo on the Spark as a service; its notes into the facts.

## Left to the builder
Exact profile wording within the personalities above; which song-file facts make the cut; the prompt to Music
Flamingo; how the rotation is drawn (random per casting, every focus used once).
