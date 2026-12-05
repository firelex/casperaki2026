# Production lesson page: layout redesign

Date: 2026-12-05. Status: approved by the owner ("Yes", to the sketch below).

## Intent

The Music Production lesson page (apps/web/src/pages/ProductionLessonPage.tsx) reads as one long list. The owner wants
it "visually more sophisticated", with clear parts: this is the lesson, this is the test. Pupils are school-age
beginners.

## The design (as approved)

```
│ ‹ Volume 1    LESSON 10 · Too much of one thing        ‹ Prev  Next ›│
│               ● Learn ─── ● Listen ─── ○ Your turn ─── ○ Done         │
├──────────────────────────────────────────────┬───────────────────────┤
│ 1  LEARN   key idea large, then the theory   │  YOUR TUTOR (chat)    │
│ 2  LISTEN  each example an A/B pair          │                       │
│ 3  YOUR TURN — the test: a small mixing desk │                       │
│    upright faders, Mute/Solo under each,     │                       │
│    name below; Check the main button; the    │                       │
│    result as a banner (green / amber hint)   │                       │
```

- Three clearly marked parts, numbered 1 Learn, 2 Listen, 3 Your turn, each with its own look; a small progress line
  at the top: Learn and Listen count as done once seen or played, Your turn once Check passes ("Done").
- Learn opens with the lesson's key idea set large (the lesson's "teaches" line), then the theory paragraphs.
- Listen: each example a pair of A/B buttons, the playing side lit.
- Your turn: a small mixing desk. Upright faders (the same ±24 travel from the step's start, no numbers shown), Mute
  and Solo under each fader, the part's name below, like channel strips. Steps as tabs when a lesson has several.
  Play/Stop, Reset, the listening-volume slider where a step has it. Check is the main button; its answer is a banner:
  green with "Well done!", amber with the hint.
- The tutor beside the lesson on wide screens, titled "Your tutor"; below on phones.
- Same colours and fonts as the rest of Casperaki (Tailwind tokens: bg-panel, border-line, text-accent, the red
  accent); more structure, not a new theme. The "Preparing the lesson…" overlay stays.

## Constraints

- Behaviour does not change: lesson data, checks, LessonAudio, usePracticeMix, the tutor, the overlay.
- Accessibility: upright faders are still `input type=range` (with `aria-orientation="vertical"` / writing-mode), with
  the same aria labels; keyboard works; buttons at least 44 px.
- Phone (390 px wide): parts stack; the desk's channel strips scroll sideways if they do not fit.
- Keep the regions' accessible names used by tests and checks ("Theory", "Listen", "Practice", "Tutor").
