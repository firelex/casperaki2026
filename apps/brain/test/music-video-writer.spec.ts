// The music video writer (docs/superpowers/plans/2026-11-29-music-video-shot-list.md, Task 7): DeepSeek writes the
// story (a treatment for every section), then the shots of each chorus, from the closed lists of what the engine can
// film; nothing is repaired. Against a scripted fake language model.

import { applyLyricsFirst, freshGenerateParams, generatorParams, lyricsFirstParts, orchestrate, vocalMelodyShown, writeMelody } from '@casperaki/arrangement';
import { SHOT_VOCABULARY } from '@casperaki/video';
import { describe, expect, it } from 'vitest';

import type { ChatMessage, ChatModel } from '../src/llm/chatModel.js';
import { musicVideoFacts, type MusicVideoFacts } from '../src/musicVideo/facts.js';
import { leadNoteStarts } from '../src/musicVideo/input.js';
import { MusicVideoWriterError, writeShotList } from '../src/musicVideo/writer.js';

const song = orchestrate({ genre: 'brightPop', key: 'C', bpm: 120, seed: 'music-video-1' });
const facts = musicVideoFacts(song, 'Casper Pop');
const choruses = facts.sections.filter((s) => /^chorus/u.test(s.name));

const treatment = (f: MusicVideoFacts) => ({
  contact: 'Sam',
  sections: f.sections.map((s) => ({ name: s.name, time: /^chorus/u.test(s.name) ? 'now' : 'memory', setting: 'a neon night space', happens: 'she dances and checks her phone' })),
});
/** A good answer for a chorus: one shot a bar, the singer singing, the dancers dancing (no phone in a chorus). */
const goodShots = (bars: number) => ({
  shots: Array.from({ length: bars }, (_, i) => ({
    from: { bar: i, beat: 0 },
    to: { bar: i + 1, beat: 0 },
    set: 'neonChorus',
    cast: [
      { who: 'singer', mark: 'front', action: 'sing' },
      { who: 'dancer1', mark: 'left', action: 'dance' },
      { who: 'dancer2', mark: 'right', action: 'dance' },
    ],
    camera: i === 0 ? { framing: 'closeFace', on: 'singer', move: 'pushIn' } : 'auto',
    ...(i === bars - 1 ? { effects: ['strobe'] } : {}),
  })),
});

function fakeModel(over: { treatment?: unknown; shots?: (section: string) => unknown; raw?: string } = {}) {
  const calls: ChatMessage[][] = [];
  const chat: ChatModel = {
    complete: async (messages) => {
      calls.push([...messages]);
      if (over.raw) return over.raw;
      const system = messages[0]!.content;
      if (system.includes('treatment')) return JSON.stringify(over.treatment ?? treatment(facts));
      const name = /THE SECTION: ([A-Za-z0-9]+)/u.exec(messages[1]!.content)![1]!;
      const bars = facts.sections.find((s) => s.name === name)!.bars;
      return JSON.stringify(over.shots?.(name) ?? goodShots(bars));
    },
  };
  return { chat, calls };
}
const write = (chat: ChatModel) => writeShotList(chat, facts, { filmSections: (s) => /^chorus/u.test(s.name), performanceSections: (s) => /^chorus/u.test(s.name), dancers: 2 });

describe('the facts', () => {
  it('lists every section with its bars and its sung lines at bar and beat (from the section start)', () => {
    expect(facts.sections.length).toBe(song.songStructure.length);
    expect(choruses.length).toBeGreaterThan(0);
    const c = choruses[0]!;
    expect(c.toBar - c.fromBar).toBe(c.bars);
    for (const l of c.lines) {
      expect(l.bar).toBeGreaterThanOrEqual(0);
      expect(l.bar).toBeLessThan(c.bars);
      expect(l.beat).toBeGreaterThanOrEqual(0);
      expect(l.beat).toBeLessThan(4);
    }
  });
});

describe('the writer', () => {
  it('asks for the treatment with every section and line, then the shots of each chorus with the closed lists', async () => {
    const { chat, calls } = fakeModel();
    const out = await write(chat);
    expect(calls).toHaveLength(1 + choruses.length);
    const story = calls[0]!.map((m) => m.content).join('\n');
    for (const s of facts.sections) expect(story).toContain(s.name);
    for (const l of choruses[0]!.lines) expect(story).toContain(l.text);
    const shotPrompt = calls[1]!.map((m) => m.content).join('\n');
    for (const item of SHOT_VOCABULARY.moves) expect(shotPrompt).toContain(item.description);
    // A chorus is all dancing and singing (owner 2026-11-29: "in the chorus we focus on the dancing"): no phone, no
    // close-up onto the phone, no chat events.
    const offered = (id: string, group: readonly { id: string; description: string }[]) => shotPrompt.includes(group.find((x) => x.id === id)!.description);
    for (const id of ['sing', 'dance']) expect(offered(id, SHOT_VOCABULARY.actions)).toBe(true);
    for (const id of ['phone', 'singPhone']) expect(offered(id, SHOT_VOCABULARY.actions)).toBe(false);
    for (const id of ['closeFace', 'faceFront', 'medium', 'wide']) expect(offered(id, SHOT_VOCABULARY.framings)).toBe(true);
    // Nor the shot from behind past someone's head (owner 2026-11-29: "remove the shot from back from the chorus").
    for (const id of ['closeHands', 'overShoulder']) expect(offered(id, SHOT_VOCABULARY.framings)).toBe(false);
    expect(shotPrompt).not.toContain('The phone screen');
    // DeepSeek twice ended a shot on "beat 4" (2026-11-29): the prompt says how a bar's end is written.
    expect(shotPrompt).toContain('There is no beat 4');
    expect(shotPrompt).toContain('dancer1');
    expect(shotPrompt).toContain('dancer2');
    expect(shotPrompt).not.toContain('dancer3');
    // Every backup dancer gets shots of their own (owner 2026-11-29: "show the other background dancer as well").
    expect(shotPrompt).toContain('every backup dancer gets several close or medium shots of their own');
    expect(out.treatment.sections).toHaveLength(facts.sections.length);
    // The shots tile each chorus, in song bars.
    const first = out.shotList.shots[0]!;
    expect(first.from).toEqual({ bar: choruses[0]!.fromBar, beat: 0 });
    expect(out.shotList.shots).toHaveLength(choruses.reduce((n, c) => n + c.bars, 0));
    expect(out.shotList.phone).toEqual({ contact: 'Sam', events: [] });
  });
  it('fails, quoting the answer, on a cut off the grid (Review Focus 2)', async () => {
    const bad = goodShots(choruses[0]!.bars);
    bad.shots[1]!.from = { bar: 1, beat: 1.37 };
    bad.shots[0]!.to = { bar: 1, beat: 1.37 };
    const { chat } = fakeModel({ shots: () => bad });
    await expect(write(chat)).rejects.toThrow(MusicVideoWriterError);
    await expect(write(fakeModel({ shots: () => bad }).chat)).rejects.toThrow(/1\.37/);
  });
  it('fails on the phone in a chorus, naming it', async () => {
    const bad = goodShots(choruses[0]!.bars);
    bad.shots[2]!.cast[0]!.action = 'singPhone';
    await expect(write(fakeModel({ shots: () => bad }).chat)).rejects.toThrow(/singPhone/);
  });
  it('fails on a shot from behind in a chorus', async () => {
    const bad = goodShots(choruses[0]!.bars);
    (bad.shots[1] as { camera: unknown }).camera = { framing: 'overShoulder', on: 'singer', move: 'still' };
    await expect(write(fakeModel({ shots: () => bad }).chat)).rejects.toThrow(/overShoulder/);
  });
  it('fails on another set in a chorus, naming it', async () => {
    const bad = goodShots(choruses[0]!.bars);
    (bad.shots[0] as { set: string }).set = 'stage';
    await expect(write(fakeModel({ shots: () => bad }).chat)).rejects.toThrow(/stage/);
  });
  it('fails on a set the engine does not have, quoting it', async () => {
    const bad = goodShots(choruses[0]!.bars);
    (bad.shots[0] as { set: string }).set = 'club2';
    await expect(write(fakeModel({ shots: () => bad }).chat)).rejects.toThrow(/club2/);
  });
  it('fails on an answer that is not JSON, quoting its start', async () => {
    await expect(write(fakeModel({ raw: 'Sure! Here is the video: ...' }).chat)).rejects.toThrow(/not JSON.*Sure! Here is/);
  });
  it('fails when the treatment leaves out a section', async () => {
    const t = treatment(facts);
    t.sections.pop();
    await expect(write(fakeModel({ treatment: t }).chat)).rejects.toThrow(/treatment.*section/);
  });
});

describe('the Casper Pop shot list DeepSeek wrote (2026-11-29, the first real one)', () => {
  it('parses and tiles each of its choruses', async () => {
    const { readFileSync } = await import('node:fs');
    const { ShotListSchema, checkShotList } = await import('@casperaki/video');
    const written = JSON.parse(readFileSync(new URL('./fixtures/shot-lists/casper-pop.json', import.meta.url), 'utf8')) as { shotList: unknown };
    const list = ShotListSchema.parse(written.shotList);
    // Casper Pop's choruses: bars 28-36, 60-68 and 76-84.
    for (const [fromBar, toBar] of [[28, 36], [60, 68], [76, 84]] as const) {
      const shots = list.shots.filter((s) => s.from.bar >= fromBar && s.to.bar <= toBar);
      expect(() => checkShotList({ shots }, { beatsPerBar: 4, span: { fromBar, toBar }, boundRoles: ['singer', 'dancer1', 'dancer2'] })).not.toThrow();
    }
  });
});

describe('the rap (owner 2026-11-29: "let\'s focus on the rap next"): performed on the stage by a rapper', () => {
  const verse = facts.sections.find((s) => !/^chorus/u.test(s.name) && s.bars > 0)!;
  const rapFacts: MusicVideoFacts = { ...facts, sections: facts.sections.map((s) => (s === verse ? { ...s, rapped: true, rapLines: ['Saw you first, my heart skipped', 'You dropped keys, I froze'] } : s)) };
  const filmed = (s: { name: string; rapped?: boolean }) => /^chorus/u.test(s.name) || s.rapped === true;
  // The rap: the rapper alone on the night street (owner 2026-11-29: "a street scene, dark, no background dancers").
  const rapShots = (bars: number, others: { who: string; mark: string; action: string }[] = [], set = 'nightStreet') => ({
    shots: Array.from({ length: bars }, (_, i) => ({
      from: { bar: i, beat: 0 },
      to: { bar: i + 1, beat: 0 },
      set,
      cast: [{ who: 'rapper', mark: 'front', action: 'rap' }, ...others],
      camera: 'auto',
    })),
  });
  function model(shots: (name: string, bars: number) => unknown) {
    const calls: ChatMessage[][] = [];
    const chat: ChatModel = {
      complete: async (messages) => {
        calls.push([...messages]);
        if (messages[0]!.content.includes('treatment')) return JSON.stringify(treatment(rapFacts));
        const name = /THE SECTION: ([A-Za-z0-9]+)/u.exec(messages[1]!.content)![1]!;
        return JSON.stringify(shots(name, rapFacts.sections.find((s) => s.name === name)!.bars));
      },
    };
    return { chat, calls };
  }
  const writeRap = (chat: ChatModel) => writeShotList(chat, rapFacts, { filmSections: filmed, performanceSections: filmed, dancers: 2 });
  it('films the rapped section too, offering the rapper and rapping there (and only there)', async () => {
    const { chat, calls } = model((name, bars) => (name === verse.name ? rapShots(bars) : goodShots(bars)));
    const out = await writeRap(chat);
    expect(calls).toHaveLength(1 + choruses.length + 1);
    const rapPrompt = calls.find((c) => c[1]!.content.includes(`THE SECTION: ${verse.name} `))!.map((m) => m.content).join('\n');
    const rapAction = SHOT_VOCABULARY.actions.find((a) => a.id === 'rap')!.description;
    expect(rapPrompt).toContain(SHOT_VOCABULARY.roles.find((r) => r.id === 'rapper')!.description);
    expect(rapPrompt).toContain(rapAction);
    expect(rapPrompt).toContain('This section is rapped');
    // Only the night street, the rapper alone.
    expect(rapPrompt).toContain(SHOT_VOCABULARY.sets.find((x) => x.id === 'nightStreet')!.description);
    expect(rapPrompt).not.toContain(SHOT_VOCABULARY.sets.find((x) => x.id === 'neonChorus')!.description);
    // The rap's editorial ideas (owner 2026-11-29): the backup dancers dancing slowly behind him, slow-motion moments
    // where he dances instead of rapping, black-and-white glitches.
    expect(rapPrompt).toContain(SHOT_VOCABULARY.actions.find((a) => a.id === 'slowDance')!.description);
    for (const id of ['monoGlitch', 'crashZoom']) expect(rapPrompt).toContain(SHOT_VOCABULARY.effects.find((e) => e.id === id)!.description);
    expect(rapPrompt).toContain('right beside him (marks besideLeft and besideRight, nowhere else)');
    expect(rapPrompt).toContain('Stay close on the faces');
    // The craziness (owner 2026-11-29: "more craziness and fast cuts").
    expect(rapPrompt).toContain('a new shot on nearly every beat');
    expect(rapPrompt).toContain('crash zooms often');
    // The choruses: only the neon set (the others are not lit for the film's bloom: the concert stage burned out white).
    const chorusSets = calls.find((c) => c[1]!.content.includes(`THE SECTION: ${choruses[0]!.name} `))!.map((m) => m.content).join('\n');
    expect(chorusSets).toContain(SHOT_VOCABULARY.sets.find((x) => x.id === 'neonChorus')!.description);
    expect(chorusSets).not.toContain(SHOT_VOCABULARY.sets.find((x) => x.id === 'nightStreet')!.description);
    const chorusPrompt = calls.find((c) => c[1]!.content.includes(`THE SECTION: ${choruses[0]!.name} `))!.map((m) => m.content).join('\n');
    expect(chorusPrompt).not.toContain(rapAction);
    // Slow motion and the black-and-white glitch are the rap's (DeepSeek put slow motion on a sung chorus shot).
    for (const id of ['slowMotion', 'monoGlitch', 'crashZoom', 'shake']) expect(chorusPrompt).not.toContain(SHOT_VOCABULARY.effects.find((e) => e.id === id)!.description);
    expect(out.shotList.shots.some((s) => s.cast.some((c) => c.who === 'rapper' && c.action === 'rap'))).toBe(true);
  });
  it('takes the backup dancers dancing sultry right beside him (owner 2026-11-29: "like they\'re really next to him")', async () => {
    const { chat } = model((name, bars) => (name === verse.name ? rapShots(bars, [{ who: 'dancer1', mark: 'besideLeft', action: 'slowDance' }, { who: 'dancer2', mark: 'besideRight', action: 'slowDance' }]) : goodShots(bars)));
    await expect(writeRap(chat)).resolves.toBeTruthy();
  });



  it('fails on the singer in the rapped section, a dancer not dancing slowly at the back, or another set', async () => {
    const { chat } = model((name, bars) => (name === verse.name ? rapShots(bars, [{ who: 'singer', mark: 'left', action: 'dance' }]) : goodShots(bars)));
    await expect(writeRap(chat)).rejects.toThrow(/rapped.*singer/);
    const front = model((name, bars) => (name === verse.name ? rapShots(bars, [{ who: 'dancer1', mark: 'besideLeft', action: 'dance' }]) : goodShots(bars)));
    await expect(writeRap(front.chat)).rejects.toThrow(/rapped.*dancer1/);
    const far = model((name, bars) => (name === verse.name ? rapShots(bars, [{ who: 'dancer1', mark: 'left', action: 'slowDance' }]) : goodShots(bars)));
    await expect(writeRap(far.chat)).rejects.toThrow(/rapped.*dancer1.*left/);
    const neon = model((name, bars) => (name === verse.name ? rapShots(bars, [], 'neonChorus') : goodShots(bars)));
    await expect(writeRap(neon.chat)).rejects.toThrow(/neonChorus/);
  });

  it('fails on a rap with more than four glitches, or more than three wide or high shots (owner 2026-11-29: "too much color glitch", "stay closer to the faces")', async () => {
    const glitchy = model((name, bars) => {
      if (name !== verse.name) return goodShots(bars);
      // One-beat shots, five of them glitched.
      const shots = Array.from({ length: bars * 4 }, (_, i) => ({
        from: { bar: Math.floor(i / 4), beat: i % 4 },
        to: { bar: Math.floor((i + 1) / 4), beat: (i + 1) % 4 },
        set: 'nightStreet',
        cast: [{ who: 'rapper', mark: 'front', action: 'rap' }],
        camera: 'auto',
        ...(i < 5 ? { effects: [i % 2 === 0 ? 'monoGlitch' : 'shake'] } : {}),
      }));
      return { shots };
    });
    await expect(writeRap(glitchy.chat)).rejects.toThrow(/glitch/);
    const wide = model((name, bars) => {
      if (name !== verse.name) return goodShots(bars);
      const r = rapShots(bars) as { shots: { camera: unknown }[] };
      for (const i of [0, 1, 2, 3]) r.shots[i]!.camera = { framing: i % 2 === 0 ? 'wide' : 'high', on: 'rapper', move: 'still' };
      return r;
    });
    await expect(writeRap(wide.chat)).rejects.toThrow(/wide or high/);
  });


  it('leaves slow motion to the cinematographer (where the rap pauses), refusing it in an answer (owner 2026-11-29: "the slow mo doesn\'t fit")', async () => {
    const { chat, calls } = model((name, bars) => {
      if (name !== verse.name) return goodShots(bars);
      const r = rapShots(bars) as { shots: { effects?: string[] }[] };
      r.shots[1]!.effects = ['slowMotion'];
      return r;
    });
    await expect(writeRap(chat)).rejects.toThrow(/slow motion/);
    const prompts = calls.map((c) => c[0]!.content).join('\n');
    expect(prompts).not.toContain(SHOT_VOCABULARY.effects.find((e) => e.id === 'slowMotion')!.description);
  });
  it('fails on rapping outside the rapped section', async () => {
    const { chat } = model((_name, bars) => rapShots(bars));
    await expect(writeRap(chat)).rejects.toThrow(/rap/);
  });
});

describe('the memory scenes (2026-11-29 design: verses are memories, acted, intercut with her singing)', () => {
  const memory = facts.sections.find((s) => !/^chorus/u.test(s.name) && s.bars > 0)!;
  const all = () => true;
  const memShots = (bars: number, over: Partial<{ who: string; mark: string; action: string; set: string }> = {}) => ({
    shots: Array.from({ length: bars }, (_, i) => ({
      from: { bar: i, beat: 0 },
      to: { bar: i + 1, beat: 0 },
      set: over.set ?? 'cornerStore',
      cast: [
        { who: 'singer', mark: 'front', action: i === 0 ? 'sing' : 'laugh' },
        { who: over.who ?? 'loveInterest', mark: over.mark ?? 'besideRight', action: over.action ?? 'pickUp' },
      ],
      camera: 'auto',
    })),
  });
  function model(shots: (name: string, bars: number) => unknown) {
    const calls: ChatMessage[][] = [];
    const chat: ChatModel = {
      complete: async (messages) => {
        calls.push([...messages]);
        if (messages[0]!.content.includes('treatment')) return JSON.stringify(treatment(facts));
        const name = /THE SECTION: ([A-Za-z0-9]+)/u.exec(messages[1]!.content)![1]!;
        const s = facts.sections.find((x) => x.name === name)!;
        return JSON.stringify(/^chorus/u.test(name) ? goodShots(s.bars) : shots(name, s.bars));
      },
    };
    return { chat, calls };
  }
  const writeAll = (chat: ChatModel) => writeShotList(chat, facts, { filmSections: all, performanceSections: (s) => /^chorus/u.test(s.name) || s.rapped === true, dancers: 2 });
  it('acts a memory with the singer and the love interest, intercut with her singing, the shots marked as a memory', async () => {
    const { chat, calls } = model((_n, bars) => memShots(bars));
    const out = await writeAll(chat);
    const prompt = calls.find((c) => c[1]!.content.includes(`THE SECTION: ${memory.name} `))!.map((m) => m.content).join('\n');
    for (const id of ['walk', 'pickUp', 'laugh', 'openDoor', 'sitTalk', 'lie']) expect(prompt).toContain(SHOT_VOCABULARY.actions.find((a) => a.id === id)!.description);
    expect(prompt).toContain(SHOT_VOCABULARY.roles.find((r) => r.id === 'loveInterest')!.description);
    expect(prompt).toContain('This section is a memory');
    expect(prompt).toContain(SHOT_VOCABULARY.sets.find((x) => x.id === 'cornerStore')!.description);
    expect(prompt).not.toContain(SHOT_VOCABULARY.sets.find((x) => x.id === 'neonChorus')!.description);
    expect(prompt).not.toContain('dancer1');
    expect(out.loveInterest).toBe(true);
    const mem = out.shotList.shots.filter((s) => s.from.bar >= memory.fromBar && s.to.bar <= memory.toBar);
    expect(mem.length).toBe(memory.bars);
    for (const s of mem) expect(s.look).toBe('memory');
  });
  it('fails on a dancer in a memory, sitting where there is no seat, or lying outside the bedroom', async () => {
    await expect(writeAll(model((_n, bars) => memShots(bars, { who: 'dancer1' })).chat)).rejects.toThrow(/memory.*dancer1/);
    await expect(writeAll(model((_n, bars) => memShots(bars, { action: 'sit' })).chat)).rejects.toThrow(/sit.*living room/);
    await expect(writeAll(model((_n, bars) => memShots(bars, { action: 'lie', mark: 'besideRight', set: 'bedroom' })).chat)).rejects.toThrow(/lie.*front/);
  });
});

// Metre (task 14 of docs/superpowers/plans/2026-12-19-three-four-six-eight): the writer is told the jig's bars of three
// beats and its metre; lines are placed at bar and beat of those bars.
describe('the music video facts of a jig', () => {
  const WORDS = ['sing it out tonight', 'under city lights', 'hold me till the end', 'here we go again'];
  const generated = orchestrate(freshGenerateParams({ genre: 'ballad', key: 'C', bpm: 120, seed: 'video-jig', timeSignature: '6/8', allowAnyMetre: true }));
  const melodied = vocalMelodyShown(generated) ? generated : writeMelody(generated);
  const jig = applyLyricsFirst(melodied, Object.fromEntries(lyricsFirstParts(generatorParams(melodied)).map((p) => [p.part, Array.from({ length: p.lines }, (_, i) => WORDS[i % WORDS.length]!)])));

  it('three beats a bar and 6/8; sections as long as their bars of three quarter notes; lines inside their bars', () => {
    const f = musicVideoFacts(jig, 'Jig');
    expect(f.beatsPerBar).toBe(3);
    expect(f.timeSignature).toBe('6/8');
    for (const s of f.sections) {
      expect(s.seconds).toBe(Math.round(s.bars * 1.5 * 10) / 10);
      for (const l of s.lines) {
        expect(l.beat).toBeLessThan(3);
        expect(l.bar).toBeLessThan(s.bars);
      }
    }
    expect(f.sections.some((s) => s.lines.length > 0)).toBe(true);
  });

  it("the lead's note starts are the notes' places in bars of three beats", () => {
    const starts = leadNoteStarts(jig);
    let bar = 0;
    const expected: number[] = [];
    for (const seg of jig.songStructure) {
      (jig.arrangement[seg.name]?.overrides?.['Vocal']?.bars ?? []).forEach((b, i) => {
        for (const [beat, evs] of Object.entries(b.notes ?? {})) if ((evs ?? []).some((e) => (e as { type?: string }).type === 'vocalNote')) expected.push(Math.round(((bar + i) * 3 + Number.parseFloat(beat)) * 0.5 * 1000) / 1000);
      });
      bar += seg.bars.length;
    }
    expect(starts).toEqual([...new Set(expected)].sort((x, y) => x - y));
    expect(starts.length).toBeGreaterThan(0);
  });
});
