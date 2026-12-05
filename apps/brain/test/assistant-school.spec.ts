// The production school's tutor route with a scripted fake model: validation, the prompt it is given,
// its five read-only tools, and that nothing the pupil writes is logged.

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalStringifySong, type Song } from '@casperaki/song-schema';

import type { AssistantLlm, ChatMessage, ModelTurn } from '../src/assistant/llm.js';
import { READABLE_LANES, schoolSystemPrompt, withoutDecibels, withReadableLaneNames } from '../src/assistant/schoolRoute.js';
import { SCHOOL_TOOLS } from '../src/assistant/tools.js';
import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { openSongsStore, type SongsStore } from '../src/store.js';
import { settled } from './settled.js';

class FakeLlm implements AssistantLlm {
  round = 0;
  seen: { messages: ChatMessage[]; tools: readonly unknown[] }[] = [];
  constructor(private readonly script: (round: number) => ModelTurn) {}
  async turn(messages: readonly ChatMessage[], tools: readonly unknown[], onText: (t: string) => void): Promise<ModelTurn> {
    this.seen.push({ messages: [...messages], tools });
    const turn = this.script(this.round++);
    if (turn.content) onText(turn.content);
    return turn;
  }
}
const call = (id: string, name: string, args: unknown) => ({ id, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } });
const post = (url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function events(res: Response): Promise<Record<string, unknown>[]> {
  return (await res.text()).split('\n\n').filter((b) => b.startsWith('data: ')).map((b) => JSON.parse(b.slice(6)) as Record<string, unknown>);
}

const SETTINGS = ['Drums: as it started.', 'Bass: quieter than it started.'];
const MESSAGE = 'zebra-umbrella-question about my bass';
const CONTROLS = ['Bass fader', 'Drums fader'];
const lesson = { title: 'Balance the bass', theory: ['The bass carries the low notes.'], task: 'Make the bass sit under the kick.' };

let root: string | undefined;
let stop: (() => Promise<void>) | undefined;
afterEach(async () => {
  await stop?.();
  stop = undefined;
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
  vi.restoreAllMocks();
});

async function boot(llm: AssistantLlm | undefined): Promise<{ url: string; song: Song }> {
  root = mkdtempSync(join(tmpdir(), 'assistant-school-'));
  mkdirSync(join(root, 'school-songs'));
  const store: SongsStore = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig({} as NodeJS.ProcessEnv), { store, schoolsDataDir: root, ...(llm ? { assistantLlm: llm } : {}) });
  const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stop = () => new Promise<void>((r) => server.close(() => { store.close(); r(); }));
  const res = await post(`${url}/api/songs/generate`, { genre: 'brightPop', key: 'C', bpm: 120, seed: 'school-1' });
  expect(res.status).toBe(201);
  const { song } = await settled<{ id: string; song: Song }>(url, app);
  writeFileSync(join(root, 'school-songs', 'fixture.json'), canonicalStringifySong(song, 2));
  return { url, song };
}
const body = (over: Record<string, unknown> = {}) => ({ message: MESSAGE, history: [], lesson, songId: 'fixture', settings: SETTINGS, controls: CONTROLS, checkResult: 'not checked yet', ...over });

describe('POST /api/assistant/school-chat', () => {
  it('answers 503 assistant_not_configured without a model', async () => {
    const { url } = await boot(undefined);
    const res = await post(`${url}/api/assistant/school-chat`, body());
    expect(res.status).toBe(503);
    const out = (await res.json()) as { error: string; code: string };
    expect(out.error).toBe('The tutor is not available right now.');
    expect(out.code).toBe('assistant_not_configured');
  });

  it('answers 400 on a bad body and 404 on an unknown song', async () => {
    const { url } = await boot(new FakeLlm(() => ({ content: 'x', toolCalls: [] })));
    expect((await post(`${url}/api/assistant/school-chat`, body({ message: '' }))).status).toBe(400);
    expect((await post(`${url}/api/assistant/school-chat`, body({ extra: 1 }))).status).toBe(400);
    expect((await post(`${url}/api/assistant/school-chat`, body({ history: Array.from({ length: 401 }, () => ({ role: 'user', content: 'a' })) }))).status).toBe(400);
    const missing = await post(`${url}/api/assistant/school-chat`, body({ songId: 'nope' }));
    expect(missing.status).toBe(404);
    expect((await post(`${url}/api/assistant/school-chat`, body({ controls: undefined }))).status).toBe(400);
  });

  it('answers a plain sentence in error and a machine code in code', async () => {
    const { url } = await boot(new FakeLlm(() => ({ content: 'x', toolCalls: [] })));
    const tooLong = await post(`${url}/api/assistant/school-chat`, body({ message: 'a'.repeat(2001) }));
    expect(tooLong.status).toBe(400);
    expect(await tooLong.json()).toMatchObject({ error: 'That message is too long: please make it shorter.', code: 'invalid_body' });
    const other = await post(`${url}/api/assistant/school-chat`, body({ extra: 1 }));
    expect(((await other.json()) as { error: string }).error).toBe('The tutor could not read that request. Please try again.');
  });

  it('gives the model the lesson, the task and the settings in words, with no digit in them, and only the five tools', async () => {
    const llm = new FakeLlm(() => ({ content: 'Listen to the low notes.', toolCalls: [] }));
    const { url } = await boot(llm);
    const res = await post(`${url}/api/assistant/school-chat`, body());
    expect(res.status).toBe(200);
    expect((await events(res)).at(-1)).toEqual({ type: 'done' });
    const system = llm.seen[0]!.messages[0]!.content!;
    expect(system).toContain(lesson.title);
    expect(system).toContain(lesson.theory[0]!);
    expect(system).toContain(lesson.task);
    for (const w of SETTINGS) expect(system).toContain(w);
    expect(SETTINGS.join(' ')).not.toMatch(/\d/u);
    expect(system).toMatch(/never give a number/iu);
    expect(system).toContain('The result of the pupil\'s last check of this step: not checked yet.');
    expect(system).toMatch(/cannot hear the song/iu);
    expect(system).toMatch(/never say which part of the song is wrong/iu);
    expect(system).toContain('- Bass fader');
    expect(system).toContain('- Drums fader');
    expect(system).toMatch(/If the last check passed, say well done/iu);
    expect(llm.seen[0]!.messages.at(-1)).toEqual({ role: 'user', content: MESSAGE });
    const names = (llm.seen[0]!.tools as { function: { name: string } }[]).map((t) => t.function.name);
    expect(names).toEqual([...SCHOOL_TOOLS]);
  });

  it('runs the five tools on the lesson song and none returns a dB figure', async () => {
    let section = '';
    const llm = new FakeLlm((round) =>
      round === 0
        ? {
            content: '',
            toolCalls: [
              call('1', 'get_song', {}),
              call('2', 'read_guide', { topics: ['levels', 'space-effects', 'vocals'] }),
              call('3', 'explain_chords', {}),
              call('4', 'explain_melody', {}),
              call('5', 'explain_section', { section }),
              call('6', 'set_track_mix', { track: 'Drums', volumeDb: 3 }),
            ],
          }
        : { content: 'ok', toolCalls: [] },
    );
    const again = await boot(llm);
    section = again.song.songStructure[0]!.name;
    const res = await post(`${again.url}/api/assistant/school-chat`, body());
    const ev = await events(res);
    const results = ev.filter((e) => e.type === 'tool_result');
    expect(results.map((e) => e.name)).toEqual([...SCHOOL_TOOLS]);
    for (const r of results) expect(JSON.stringify(r)).not.toMatch(/dB/u);
    expect(ev.filter((e) => e.type === 'tool_error').map((e) => e.name)).toEqual(['set_track_mix']);
    expect(ev.at(-1)).toEqual({ type: 'done' });
  });

  it('logs nothing that contains the pupil\'s message, and stores nothing', async () => {
    const llm = new FakeLlm((round) => (round === 0 ? { content: '', toolCalls: [call('1', 'get_song', {})] } : { content: 'ok', toolCalls: [] }));
    const { url } = await boot(llm);
    const spies = (['log', 'error', 'warn', 'info'] as const).map((m) => vi.spyOn(console, m));
    await (await post(`${url}/api/assistant/school-chat`, body())).text();
    for (const s of spies) for (const c of s.mock.calls) expect(JSON.stringify(c)).not.toContain('zebra-umbrella');
  });

  it('on a model failure logs without the pupil\'s message and tells the page', async () => {
    const llm: AssistantLlm = { turn: async () => { throw new Error(`model down while answering ${MESSAGE}`); } };
    const { url } = await boot(llm);
    const spies = (['log', 'error', 'warn', 'info'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const ev = await events(await post(`${url}/api/assistant/school-chat`, body()));
    expect(ev.at(-1)?.type).toBe('error');
    for (const s of spies) for (const c of s.mock.calls) expect(JSON.stringify(c)).not.toContain('zebra-umbrella');
  });

  it('tells the model the three kinds of check result and rejects any other', async () => {
    const llm = new FakeLlm(() => ({ content: 'ok', toolCalls: [] }));
    const { url } = await boot(llm);
    for (const r of ['the last check passed', 'the last check did not pass yet']) {
      await (await post(`${url}/api/assistant/school-chat`, body({ checkResult: r }))).text();
      expect(llm.seen.at(-1)!.messages[0]!.content).toContain(`last check of this step: ${r}.`);
    }
    expect((await post(`${url}/api/assistant/school-chat`, body({ checkResult: 'Synths too loud' }))).status).toBe(400);
    expect((await post(`${url}/api/assistant/school-chat`, body({ checkResult: undefined }))).status).toBe(400);
  });

  it('accepts the exact body ChatThread posts (message, chatId null, history, then the panel\'s extra fields)', async () => {
    const llm = new FakeLlm(() => ({ content: 'ok', toolCalls: [] }));
    const { url } = await boot(llm);
    // The shape TutorPanel's extraBody has: lesson { title, theory, task }, songId, settings.
    const chatThreadBody = {
      message: MESSAGE,
      chatId: null,
      history: [{ role: 'user', content: 'hello' }, { role: 'assistant', content: 'hi' }],
      lesson,
      songId: 'fixture',
      settings: SETTINGS,
      controls: CONTROLS,
      checkResult: 'the last check passed',
    };
    const res = await post(`${url}/api/assistant/school-chat`, chatThreadBody);
    expect(res.status).toBe(200);
    expect((await events(res)).at(-1)).toEqual({ type: 'done' });
  });

  it('accepts a long chat but gives the model only the latest 40 earlier messages', async () => {
    const llm = new FakeLlm(() => ({ content: 'ok', toolCalls: [] }));
    const { url } = await boot(llm);
    const history = Array.from({ length: 100 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));
    const res = await post(`${url}/api/assistant/school-chat`, body({ chatId: null, history }));
    expect(res.status).toBe(200);
    await res.text();
    const sent = llm.seen[0]!.messages;
    expect(sent).toHaveLength(1 + 40 + 1);
    expect(sent[1]!.content).toBe('m60');
    expect(sent.at(-2)!.content).toBe('m99');
  });

  it('answers an error naming the song when its file is broken', async () => {
    const { url } = await boot(new FakeLlm(() => ({ content: 'x', toolCalls: [] })));
    writeFileSync(join(root!, 'school-songs', 'broken.json'), '{ not json');
    const res = await post(`${url}/api/assistant/school-chat`, body({ songId: 'broken' }));
    expect(res.status).toBe(500);
    const out = (await res.json()) as { error: string; id: string; message: string };
    expect(out.error).toBe('This lesson\'s song could not be read.');
    expect((out as { code?: string }).code).toBe('lesson_song_unreadable');
    expect(out.id).toBe('broken');
    expect(out.message).not.toContain('zebra-umbrella');
  });
});

describe('the tutor\'s controls', () => {
  const prompt = (controls: string[]) => schoolSystemPrompt({ message: 'm', history: [], lesson, songId: 'x', settings: SETTINGS, controls, checkResult: 'not checked yet' }, 'SUMMARY');
  it('lists only faders for a fader-only step and tells no one to use Solo or Mute', () => {
    const p = prompt(['Pad fader', 'Bass fader']);
    expect(p).toContain('- Pad fader');
    expect(p).toContain('- Bass fader');
    expect(p).not.toMatch(/- \w[\w ]* (solo|mute)\b/u);
    expect(p).toMatch(/only the controls listed/iu);
    expect(p).toMatch(/moving one fader a little/iu);
    expect(p).not.toMatch(/ask them to .*hear one part alone with Solo/iu);
  });
  it('lists Solo and Mute when the step offers them', () => {
    const p = prompt(['Bass mute', 'Bass solo']);
    expect(p).toContain('- Bass mute');
    expect(p).toContain('- Bass solo');
  });
});

describe('withReadableLaneNames', () => {
  it('maps lane names as the web partName does', () => {
    expect(READABLE_LANES).toEqual({ PopStrings: 'Strings', PluckedSynths: 'Plucked synths' });
    expect(withReadableLaneNames('- PopStrings: x; PluckedSynths plays; Bass')).toBe('- Strings: x; Plucked synths plays; Bass');
  });
});

describe('withoutDecibels', () => {
  it('drops sentences with dB, spaced or not, and keeps the rest', () => {
    const out = withoutDecibels('Keep the voice clear. Try 6dB lower. Or 2 dB higher. Listen again.\nThe pad is 3 dB under.');
    expect(out).toBe('Keep the voice clear. Listen again.\n');
    expect(withoutDecibels('The dBase is fine.')).toBe('The dBase is fine.');
  });
});
