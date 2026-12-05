// Add a singer in the web app: the form's checks, the upload request, the Singers page's cards (own singers with
// their voice reference choice, test line and Delete; built-in ones without test line), and Add a singer tasks in the Tasks list.

import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import { addSingerProblem, extensionOf, referenceText, singerSample, singersApi, speakingDescriptionProblem, type AddSingerForm, type SingerInfo } from '../src/api/singers';
import { TASK_LABELS, type BackgroundTask } from '../src/api/tasks';
import { taskPage } from '../src/layout/TasksMenu';
import { AddSingerPanel, SingerCard, shownSingers, singerTasksFinished, speakingTaskState } from '../src/pages/SingersPage';
import { mergeOp } from '../src/state/tasks';

const file = (name: string, type = 'audio/wav') => new File([new Uint8Array([1, 2, 3])], name, { type });
const form = (over: Partial<AddSingerForm> = {}): AddSingerForm => ({
  file: file('take.WAV'),
  voice: 'female',
  rightToUse: true,
  fullSong: false,
  reference: 'best',
  ...over,
});

const html = (node: ReactNode) => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, node));

describe('the Add a singer form', () => {
  it('says what is missing, the consent box last', () => {
    expect(addSingerProblem(form())).toBeUndefined();
    expect(addSingerProblem(form({ file: undefined }))).toBe('Choose a recording.');
    expect(addSingerProblem(form({ file: file('recording') }))).toMatch(/ends in its type/u);
    // Owner 2026-11-28: only female or male is asked; the brain names the singer ("Female singer 3").
    expect(addSingerProblem(form({ voice: undefined }))).toBe('Choose a female or a male voice.');
    expect(addSingerProblem(form({ reference: undefined }))).toBe('Choose how the voice reference is picked.');
    expect(addSingerProblem(form({ rightToUse: false }))).toBe('Tick "I have the right to use this voice".');
    expect(extensionOf('take.WAV')).toBe('wav');
  });

  it('preselects "The best stretch" and offers "The beginning", and has both boxes', () => {
    const out = html(createElement(AddSingerPanel));
    const radios = [...out.matchAll(/<input type="radio"[^>]*name="reference"[^>]*\/><span>([^<]*)/gu)].map((m) => [m[1]!.trim(), m[0].includes('checked=""')]);
    expect(radios).toEqual([['The best stretch', true], ['The beginning', false]]);
    expect(out).toMatch(/This is a full song: separate the vocals first/u);
    expect(out).toMatch(/I have the right to use this voice/u);
    expect(out).toMatch(/up to 5 minutes/u);
    // no name or description asked: female or male, neither preselected
    expect(out).not.toMatch(/>Name<|>Description</u);
    const voices = [...out.matchAll(/<input type="radio" name="voice"[^>]*\/><span>([^<]*)/gu)].map((m) => [m[1]!.trim(), m[0].includes('checked=""')]);
    expect(voices).toEqual([['Female', false], ['Male', false]]);
  });

  it('sends the recording as the body and the choices in the query; a refusal comes back as its message', async () => {
    const task = { id: 't1', kind: 'addSinger', songId: null, title: 'My voice', state: 'running', startedAt: 'x' };
    const fetchOk = vi.fn(async () => new Response(JSON.stringify({ task }), { status: 201 }));
    const f = form({ fullSong: true, reference: 'beginning' });
    expect(await singersApi.add(f, fetchOk as unknown as typeof fetch)).toEqual({ task });
    const [url, init] = fetchOk.mock.calls[0] as unknown as [string, RequestInit];
    const q = new URL(url, 'http://x').searchParams;
    expect(Object.fromEntries(q)).toEqual({ voice: 'female', rightToUse: '1', fullSong: '1', reference: 'beginning', extension: 'wav' });
    expect(init.method).toBe('POST');
    expect(init.body).toBe(f.file);

    const long = vi.fn(async () => new Response(JSON.stringify({ error: 'recording_too_long', message: "The recording is 6 min long: a singer's recording can be at most 5 min." }), { status: 400 }));
    await expect(singersApi.add(form(), long as unknown as typeof fetch)).rejects.toThrow("The recording is 6 min long: a singer's recording can be at most 5 min.");
    await expect(singersApi.add(form({ rightToUse: false }), fetchOk as unknown as typeof fetch)).rejects.toThrow(/right to use/u);
    expect(fetchOk).toHaveBeenCalledTimes(1);
  });
});

const own: SingerInfo = {
  id: 'u-0123456789ab',
  name: 'My voice',
  description: 'Warm and low.',
  source: 'Made from an uploaded recording.',
  previewUrl: '/api/singers/u-0123456789ab/preview',
  own: true,
  testLineUrl: '/api/singers/u-0123456789ab/test-line',
  reference: { choice: 'best', startSeconds: 2.94, endSeconds: 11.94, recordingStartSeconds: 5.22, recordingEndSeconds: 14.22, seconds: 9.12 },
  transcription: 'la',
  speaking: null,
};

describe('the Singers page', () => {
  it("shows an own singer's voice reference with how it was chosen, its test line and Delete", () => {
    const out = html(createElement(SingerCard, { singer: own, open: true }));
    expect(out).toMatch(/The best stretch: 9.1 s, from 5.2 s to 14.2 s of the recording/u);
    expect(out).toMatch(/sung as &quot;la la la&quot;/u);
    expect(out).toMatch(/src="\/api\/singers\/u-0123456789ab\/test-line"/u);
    expect(out).toMatch(/>Delete</u);
    expect(out).toMatch(/yours/u);
    expect(referenceText({ ...own.reference!, choice: 'beginning' })).toMatch(/^The beginning:/u);
  });

  it('shows a built-in singer without test line, with Delete (for this user only)', () => {
    const out = html(createElement(SingerCard, { singer: { id: 'yue2_female_dry2', name: 'Singer 1', description: 'd', source: 's', previewUrl: '/p', own: false, speaking: null } }));
    expect(out).not.toMatch(/Test line|>yours</u);
    expect(out).toMatch(/>Delete</u);
  });
});

describe('a navigable Singers page (owner 2026-11-28: "allow rename of singers", "a bit more navigable if there are more singers")', () => {
  const s = (id: string, name: string, own: boolean, description = 'd'): SingerInfo => ({ id, name, description, source: 's', previewUrl: '/p', own, speaking: null });
  const all = [s('b', 'Zara', false), s('u-1', 'anna', true, 'Warm and husky'), s('c', 'Milo', false, 'bright tenor')];

  it('lists the singers by name, finds them by name or description, and shows yours or the built-in ones only', () => {
    expect(shownSingers(all, '', 'all').map((x) => x.name)).toEqual(['anna', 'Milo', 'Zara']);
    expect(shownSingers(all, 'HUSK', 'all').map((x) => x.name)).toEqual(['anna']);
    expect(shownSingers(all, 'tenor', 'all').map((x) => x.name)).toEqual(['Milo']);
    expect(shownSingers(all, '', 'yours').map((x) => x.name)).toEqual(['anna']);
    expect(shownSingers(all, '', 'builtIn').map((x) => x.name)).toEqual(['Milo', 'Zara']);
  });

  // Owner 2026-11-28: "we should show the test line as the main vocal widget, and the reference track under details".
  it('a card offers Rename next to Delete, plays its test line, and keeps its voice reference and speaking voice under Details until opened', () => {
    const closed = html(createElement(SingerCard, { singer: own }));
    expect(closed).toMatch(/>Rename</u);
    expect(closed).toMatch(/Details</u);
    expect(closed).toMatch(/src="\/api\/singers\/u-0123456789ab\/test-line"/u);
    expect(closed).not.toMatch(/\/preview"|Voice reference|Speaking voice/u);
    const opened = html(createElement(SingerCard, { singer: own, open: true }));
    expect(opened).toMatch(/src="\/api\/singers\/u-0123456789ab\/preview"/u);
    expect(opened).toMatch(/Voice reference/u);
    expect(opened).toMatch(/Speaking voice/u);
  });

  it('a built-in singer, which has no test line, plays its voice reference on the card', () => {
    const out = html(createElement(SingerCard, { singer: { id: 'yue2_female_dry2', name: 'Singer 1', description: 'd', source: 's', previewUrl: '/p', own: false, speaking: null } }));
    expect(out).toMatch(/src="\/p"/u);
  });

  it('an own singer\'s card offers Edit description; a built-in singer\'s does not', () => {
    expect(html(createElement(SingerCard, { singer: own }))).toMatch(/>Edit description</u);
    expect(html(createElement(SingerCard, { singer: { id: 'yue2_female_dry2', name: 'Singer 1', description: 'd', source: 's', previewUrl: '/p', own: false, speaking: null } }))).not.toMatch(/Edit description/u);
  });

  it('edits the description through the brain', async () => {
    const put = vi.fn().mockResolvedValue({ id: 'u-1', description: 'Husky.' });
    const { defaultBrainClient } = await import('../src/api/client');
    const spy = vi.spyOn(defaultBrainClient, 'put').mockImplementation(put);
    await singersApi.describe('u-1', '  Husky.  ');
    expect(put).toHaveBeenCalledWith('/api/singers/u-1/description', { description: 'Husky.' });
    spy.mockRestore();
  });

  it('renames through the brain', async () => {
    const put = vi.fn().mockResolvedValue({ id: 'u-1', name: 'Velvet' });
    const { defaultBrainClient } = await import('../src/api/client');
    const spy = vi.spyOn(defaultBrainClient, 'put').mockImplementation(put);
    await singersApi.rename('u-1', 'Velvet');
    expect(put).toHaveBeenCalledWith('/api/singers/u-1/name', { name: 'Velvet' });
    spy.mockRestore();
  });
});

describe('Add a singer tasks', () => {
  const t: BackgroundTask = { id: 't', kind: 'addSinger', songId: null, title: 'My voice', state: 'running', startedAt: 'x' };
  it('open the Singers page from the Tasks list, and have no result to put into a song', () => {
    expect(TASK_LABELS.addSinger).toBe('Add a singer');
    expect(taskPage(t)).toBe('/singers');
    expect(taskPage({ ...t, kind: 'sing', songId: 'abc' })).toBe('/editor/abc/timeline');
    expect(taskPage({ ...t, kind: 'avatarBuild', songId: null })).toBe('/talent/singers');
    expect(() => mergeOp('addSinger', {}, {} as never)).toThrow(/no result/u);
  });
});

describe('speaking voices on the Singers page', () => {
  const speaking: NonNullable<SingerInfo['speaking']> = {
    description: 'A young woman with a bright, fairly high speaking voice.',
    madeBy: 'matched',
    seed: 11,
    sampleUrl: '/api/singers/u-0123456789ab/speaking-sample?v=1',
    candidates: [
      { seed: 7, score: 0.5, url: '/api/singers/u-0123456789ab/speaking-candidates/7?v=1' },
      { seed: 11, score: 0.9, url: '/api/singers/u-0123456789ab/speaking-candidates/11?v=1' },
    ],
  };

  it('plays the speaking voice with its description, and offers the other candidates and describing it yourself', () => {
    const out = html(createElement(SingerCard, { singer: { ...own, speaking }, open: true }));
    expect(out).toMatch(/Speaking voice/u);
    expect(out).toMatch(/bright, fairly high speaking voice/u);
    expect(out).toMatch(/src="\/api\/singers\/u-0123456789ab\/speaking-sample\?v=1"/u);
    expect(out).toMatch(/Try another voice/u);
    expect(out).toMatch(/Describe it yourself/u);
  });

  it('offers to make one when the singer has none', () => {
    const out = html(createElement(SingerCard, { singer: { ...own, speaking: null }, open: true }));
    expect(out).toMatch(/Make a speaking voice/u);
    expect(out).not.toMatch(/speaking-sample/u);
  });

  it('will not send a blank description', () => {
    expect(speakingDescriptionProblem('   ')).toBe('Describe the voice.');
    expect(speakingDescriptionProblem('x'.repeat(301))).toMatch(/300 characters/u);
    expect(speakingDescriptionProblem('A man in his forties, deep and calm.')).toBeUndefined();
  });

  it('speaking-voice tasks open the Singers page and have no result to put into a song', () => {
    const t: BackgroundTask = { id: 't', kind: 'speakingVoice', songId: null, title: 'Karla: speaking voice', state: 'running', startedAt: 'x' };
    expect(TASK_LABELS.speakingVoice).toBe('Speaking voice');
    expect(taskPage(t)).toBe('/singers');
    expect(() => mergeOp('speakingVoice', {}, {} as never)).toThrow(/no result/u);
    expect(typeof singersApi.makeSpeakingVoice).toBe('function');
    expect(typeof singersApi.chooseSpeakingVoice).toBe('function');
  });
});

describe('a singer whose speaking voice is being made', () => {
  const task = (over: Partial<BackgroundTask>): BackgroundTask => ({ id: 't', kind: 'speakingVoice', songId: null, title: 'x', state: 'running', startedAt: 'x', singerId: 'u-1', ...over });
  it('counts Add a singer making the new singer\'s voice, and only its own failed speaking tasks', () => {
    expect(speakingTaskState([task({ kind: 'addSinger' })], 'u-1').making).toBe(true);
    expect(speakingTaskState([task({})], 'u-1').making).toBe(true);
    expect(speakingTaskState([task({ singerId: 'u-2' })], 'u-1').making).toBe(false);
    expect(speakingTaskState([task({ kind: 'addSinger', state: 'failed' })], 'u-1').failed).toBeUndefined();
    expect(speakingTaskState([task({ state: 'failed', message: 'no' })], 'u-1').failed?.message).toBe('no');
  });
});

// Owner 2026-11-28: "when a voice is fully in it doesn't appear right away, you need to refresh the page".
describe('the singers list reloads when a singer task finishes', () => {
  const task = (over: Partial<BackgroundTask>): BackgroundTask => ({ id: 't', kind: 'addSinger', songId: null, title: 'x', state: 'running', startedAt: 'x', singerId: 'u-1', ...over });
  it('changes when an Add a singer or speaking voice task finishes, also for a singer already listed', () => {
    const running = singerTasksFinished([task({})]);
    expect(singerTasksFinished([task({ state: 'done' })])).not.toBe(running);
    expect(singerTasksFinished([task({ kind: 'speakingVoice', id: 's', state: 'done' })])).not.toBe(running);
  });
  it('does not change for other tasks or tasks still running', () => {
    expect(singerTasksFinished([task({}), task({ id: 'o', kind: 'sing', state: 'done' })])).toBe(singerTasksFinished([]));
  });
});

// Owner 2026-11-28: "when we say Sing, let us show the sung lines not the precedent track for the singers in the modal".
describe('the Sing window plays what each singer sounds like singing', () => {
  it('the test line, or a built-in singer\'s voice reference (it has no test line)', () => {
    expect(singerSample(own)).toEqual({ url: own.testLineUrl, what: 'test line' });
    const builtIn = { id: 'b', name: 'Singer 1', description: 'd', source: 's', previewUrl: '/p', own: false, speaking: null };
    expect(singerSample(builtIn)).toEqual({ url: '/p', what: 'voice reference' });
  });
});
