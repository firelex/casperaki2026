# The casting director: every show different

Date: 2026-12-05. Status: draft for the owner's approval. Follows
`2026-12-05-realtime-casting-design.md` (the live player) and changes the casting's script, timeline and scene.

## Why

The owner: "Always the same judges, but different banter, more vs. less, before, after — keep it fresh. Also the
narrator says something different each time, and the candidate doesn't always pace in the same way, the room may be
looked at from different sections." Today only the words vary (the LLM writes them fresh); the show's shape is fixed
in code: three talk scenes (backstage, meeting, verdicts) with fixed turn ranges, one narrator brief, one backstage
routine (sofa 40% of the time, stand, pace, walk to the door) and one camera recipe per part.

## Decided by the owner

- **The LLM directs** (approach B): before the lines are written, a director step plans the show in a fixed
  vocabulary. Rejected: a random draw from menus (A), menus plus a memory only (C).
- **Always the same four judges** (Ice, Nicky, Love, Bob) with their profiles and voices.
- **No show events yet** (a judge stopping the song, a golden buzzer, a judge on stage): a library of them comes later.

## My calls (the owner may correct them)

- The owner still picks the outcome (four yeses, three to one, not this time); the director decides how it unfolds.
- The director sees short summaries of the owner's last 5 show plans and is told not to repeat their shape, the
  narrator's angle, the backstage routine or the camera styles.
- The plan is stored with the script; the live show and the MP4 play the same plan.
- The last plans the director sees are the owner's (the signed-in user's) last 5 finished casting scripts, from their
  stored results; no new table.
- The sound keeps today's rules relative to the song and the lines: the applause as the song fades, the talk bed under
  all the talk after the song (discussion, verdicts, closing), the final applause from the last line (the closing's
  when there is one), the fanfare overlapping the first line after the stage door.
- Stored timelines from before the director (five segments, a plain `talk`) are read into the new list shape by the
  brain (`talk` becomes the `meeting` moment, `verdicts` stays) before the engine sees them; the engine's schema
  accepts only the new shape.
- A plan outside the vocabulary or the limits fails the script, quoting the answer (as the writer does today);
  nothing is repaired.

## Goals

- Variety in: which talk moments a show has, their order and length; the narrator's angle; the candidate's backstage
  behaviour; where the camera looks from in every part.
- One plan drives everything: the writer, the timeline, the scene, the shots.
- The running order becomes data, so the later library of events, and stage 3's stock openings, plug in as new
  vocabulary instead of new code paths.

## Non-goals

- Show events (later library); new sets; other judges; new animations beyond the clips we have (new backstage beats
  that need new Mixamo clips are added to the vocabulary when the owner downloads them).

## Anti-goals

- Odd shows: a plan that is long-winded (talk dwarfing the song), contradicts the outcome, or puts a judge's vote
  before the performance.
- Repair magic: a bad plan is an error, never quietly fixed.

## The plan

The director answers with JSON, checked against a schema in `@casperaki/video` (the brain's writer and the engine
share it, like the music-video shot list's vocabulary):

```
{
  "narrator": { "angle": "<one of NARRATOR_ANGLES>", "opening": "<a few words on how the narrator opens>" },
  "backstage": [ { "beat": "<one of BACKSTAGE_BEATS>", "share": <0..1> }, ... ],      // shares sum to 1
  "moments": [ { "kind": "<one of MOMENTS>", "length": "short|medium|long", "speakers": ["ice", ...], "purpose": "..." }, ... ],
  "cameras": { "backstage": "...", "door": "...", "<each moment kind in the plan>": "...", "performance": "..." }
}
```

**Moments** (the talk; the performance sits between them), with who may speak and their turn ranges by length
(short / medium / long):

| Moment | When | Speakers | Turns |
|---|---|---|---|
| `judgesChat` | after backstage, before the stage door: the camera is at the desk, the candidate still backstage (off screen) | 2 to 4 judges | 2-3 / 3-4 / 4-6 |
| `meeting` | the fanfare ends, the candidate meets the judges (today's banter) | exactly one judge and the candidate | 2-3 / 3-4 / 4-6 |
| `question` | after the meeting | one judge and the candidate | 2 / 2-3 / 3-4 |
| `discussion` | after the song, before the votes; no votes | 2 to 4 judges | 2-3 / 3-4 / 4-6 |
| `verdicts` | always; today's rules kept: every judge votes, Ice opens the round and votes last, the candidate thanks the judges last | all four judges and the candidate | 6-7 / 8-9 / 10-11 |
| `closing` | after the verdicts: a last word | judges, the candidate, the narrator | 1-2 / 2-3 / 3-4 |

The writer uses exactly the plan's speakers for each moment. Order: backstage, `judgesChat`, the stage door,
`meeting`, `question`, performance, `discussion`, `verdicts`, `closing` (each optional moment present or not).
Limits: `meeting` and `verdicts` always present; the planned words of all talk, the narrator's backstage included
(lengths' word targets: short 30, medium 50, long 80; backstage 60-120), between 150 and 320 (today's show plans about
240): checked from the plan alone, before anything is written.

**Narrator angles** (backstage): `backstory`, `nerves`, `theSong`, `theJudges`, `stakes`, `firstTime`, `comeback`.

**Backstage beats** (from the clips we have: sitting-idle, standing-idle-nervous, walk, plus the dance clips):
`sofa` (sits on the sofa), `pace` (walks the room), `standNervous` (stands, fidgeting), `warmUp` (a few dance
moves to warm up), `atDoor` (waits by the door). The last beat is always the walk to the door (not planned).

**Camera styles**, chosen per part: the backstage, the stage door, each talk moment on its own, the performance
(each a recipe in `shots.ts`, filming the same people from different places):
- backstage: `roomWide`, `closeAndSide`, `throughDoorway`, `highCorner`;
- the stage door: `followBehind`, `faceOn`;
- talk: `deskWide` (today's), `overShoulder` (behind the candidate onto the judges), `fromAudience` (from the rows),
  `sideOn` (from the stage's side);
- performance: `stageFront` (today's), `audienceView`, `judgesView`, `wingsView`.

## What changes

1. **Schema** (`@casperaki/video` `src/schema/castingPlan.ts`): the vocabulary lists, `CastingPlanSchema`, and the
   limits above; a pure `checkCastingPlan(plan, outcome)` returning the reasons a plan breaks a limit.
2. **Sound** (`mix.ts`): the beds and applause placed from the segment list by the rules above.
3. **Director** (brain `src/casting/director.ts`): one LLM call before the writer: the cast profiles, the song facts,
   the outcome, the vocabulary explained in plain English, the last 5 plans' summaries; checked with the schema and
   `checkCastingPlan`; stored in the script task's result (`plan`).
4. **Writer** (`writer.ts`): the scenes come from the plan (backstage with its narrator angle, then each moment) instead
   of the fixed three; each moment's turns from its length and speakers; votes only in `verdicts`.
5. **Timeline** (`timeline.ts` and `CastingTimelineSchema`): segments are a list in the plan's order (backstage, door,
   the before-song moments, performance, the after-song moments) instead of exactly five kinds; each talk segment
   names its moment.
6. **Scene** (`CastingVideo.tsx`, `route.ts`, `people.ts`): the backstage route from the plan's beats and shares; the
   judges' actions per moment (`judgesChat`: turned to each other; `discussion`: leaning in, no thumbs); the candidate
   on stage through every talk moment.
7. **Shots** (`shots.ts`): one recipe per camera style; the plan's choice per part.
8. **Live player**: no change beyond the timeline being a list (the warm-up uses the segments it is given).
9. **Old scripts**: a casting written before the director has no plan; it plays with a fixed default plan equal to
   today's show (meeting medium, verdicts, the sofa-then-pace routine, today's cameras), stated as that default, not
   a fallback for errors.

## Testing

- The schema and `checkCastingPlan`: each limit refused with its reason.
- The director with a fake LLM: a good plan stored; a bad one fails quoting it; the last plans reach the prompt.
- The writer: scenes follow the plan's moments and lengths.
- The timeline: segment order and kinds from a plan; votes only in verdicts.
- Shots and route: each style and beat produces shots and legs inside their segments (pure functions, as today).
- One live check per camera style in the browser (screenshots) before the owner sees it.

## Left to the builder

- The exact prompt wording (plain English, as the owner's rule says).
- The camera positions inside each style.
- How a `warmUp` beat picks its dance clip.
