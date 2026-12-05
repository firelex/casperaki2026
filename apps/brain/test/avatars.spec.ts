// Avatars through the brain (src/routes/avatars.ts): the part packs listed and their files served (never outside a
// pack), the user's avatars saved with a checked recipe, voice and portrait, edited, seen only by their owner, and
// deleted; 503 naming the setting when avatars are not set up.

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { AvatarPacks, PACK_TITLES } from '../src/avatars/avatarPacks.js';
import { UserAvatars } from '../src/avatars/userAvatars.js';
import type { ChatMessage, ChatModel } from '../src/llm/chatModel.js';
import { openSongsStore } from '../src/store.js';
import { fakeVocalLevel } from './fakeVocalLevel.js';

const BUILT_IN = join(__dirname, '../../models/services/vocals/voices');
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const portrait = `data:image/png;base64,${PNG_1PX}`;

let dir: string;
let url: string;
let stop: () => Promise<void>;

/** A small pack in Character Studio's manifest format: body and eyes required, hair with tints, skin textures. */
function writePack(root: string) {
  const p = join(root, 'drophunter');
  mkdirSync(join(p, 'body'), { recursive: true });
  writeFileSync(join(p, 'body', 'base.vrm'), 'vrm');
  writeFileSync(join(p, 'icon.png'), 'png');
  writeFileSync(join(p, 'Half Jacket-icon0.png'), 'spaced');
  writeFileSync(join(root, 'secret.txt'), 'outside the pack');
  writeFileSync(
    join(p, 'manifest.json'),
    JSON.stringify({
      thumbnail: './character-assets/drophunter/icon.png',
      requiredTraits: ['body', 'eyes'],
      traits: [
        { trait: 'body', collection: [{ id: '0', name: 'Body', directory: 'body/base.vrm', textureCollection: 'skin color' }] },
        { trait: 'eyes', collection: [{ id: 'regular', name: 'Eyes', directory: 'eyes/regular.vrm' }] },
        { trait: 'head', collection: [{ id: 'buns', name: 'Buns', directory: 'head/buns.vrm', colorCollection: 'Basic Colors' }] },
      ],
      textureCollections: [{ trait: 'skin color', collection: [{ id: 'tan', name: 'Tan', directory: ['skin/tan.png'] }] }],
      colorCollections: [{ trait: 'Basic Colors', collection: [{ id: 'lime', name: 'Lime', value: ['#E6FF75'] }] }],
    }),
  );
}

const recipe = { pack: 'drophunter', parts: { body: '0', eyes: 'regular', head: 'buns' }, textures: { body: 'tan' }, colors: { head: '#E6FF75' } };

async function boot(env: Record<string, string>, chat?: ChatModel) {
  const app = createApp(loadConfig({ BRAIN_SINGERS_DIR: BUILT_IN, ...env } as NodeJS.ProcessEnv), { store: openSongsStore({ path: ':memory:' }), vocalLevel: fakeVocalLevel(), ...(chat ? { lyricModel: chat } : {}) });
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stop = () => new Promise<void>((resolve) => server.close(() => resolve()));
}

const send = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${url}${path}`, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: (await res.json().catch(() => undefined)) as Record<string, any> };
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'avatars-'));
  mkdirSync(join(dir, 'packs'));
  writePack(join(dir, 'packs'));
});

afterEach(async () => {
  await stop?.();
  rmSync(dir, { recursive: true, force: true });
});

// BRAIN_SINGERS_DATA_DIR also turns on Add a singer, which needs the vocals service and task files settings (not used here).
const singersEnv = () => ({ BRAIN_SINGERS_DATA_DIR: join(dir, 'singers'), VOCALS_SERVICE_URL: 'http://127.0.0.1:9', BRAIN_TASK_FILES_DIR: join(dir, 'files'), BRAIN_VOCAL_TAKES_DIR: join(dir, 'takes') });
const env = () => ({ BRAIN_AVATAR_PACKS_DIR: join(dir, 'packs'), ...singersEnv() });

describe('avatars', () => {
  it('lists the packs and serves their files, never one outside a pack', async () => {
    await boot(env());
    const packs = (await send('GET', '/api/avatar-packs')).body.packs as Array<Record<string, any>>;
    expect(packs).toHaveLength(1);
    expect(packs[0]).toMatchObject({ name: 'drophunter', title: 'Female', thumbnailUrl: '/api/avatar-packs/drophunter/icon.png' });
    expect(packs[0]!.manifest.requiredTraits).toEqual(['body', 'eyes']);
    const file = await fetch(`${url}/api/avatar-packs/drophunter/body/base.vrm`);
    expect(file.status).toBe(200);
    expect(await file.text()).toBe('vrm');
    expect(await (await fetch(`${url}/api/avatar-packs/drophunter/Half%20Jacket-icon0.png`)).text()).toBe('spaced');
    expect((await fetch(`${url}/api/avatar-packs/drophunter/%2E%2E/secret.txt`)).status).toBe(404);
    expect((await fetch(`${url}/api/avatar-packs/drophunter/missing.vrm`)).status).toBe(404);
    expect((await fetch(`${url}/api/avatar-packs/nopack/icon.png`)).status).toBe(404);
  });

  it('saves, edits and deletes an avatar with a voice and portrait, seen only by its owner', async () => {
    await boot(env());
    const made = await send('POST', '/api/avatars', { name: 'Kai', recipe, singerId: 'yue2_female_dry2', portrait });
    expect(made.status).toBe(201);
    const a = made.body.avatar;
    expect(a).toMatchObject({ name: 'Kai', recipe, singerId: 'yue2_female_dry2' });
    expect(a.id).toMatch(/^a-[0-9a-f]{12}$/u);
    const png = await fetch(`${url}${a.portraitUrl}`);
    expect(png.status).toBe(200);
    expect(png.headers.get('content-type')).toBe('image/png');

    const edited = await send('PUT', `/api/avatars/${a.id}`, { name: 'Kai 2', recipe: { ...recipe, colors: {} }, singerId: null, portrait });
    expect(edited.status).toBe(200);
    expect(edited.body.avatar).toMatchObject({ id: a.id, name: 'Kai 2', singerId: null, createdAt: a.createdAt });
    expect(((await send('GET', '/api/avatars')).body.avatars as unknown[]).length).toBe(1);
    expect(new UserAvatars(join(dir, 'singers')).list('someone-else')).toEqual([]);

    expect((await send('DELETE', `/api/avatars/${a.id}`)).status).toBe(200);
    expect((await send('GET', '/api/avatars')).body.avatars).toEqual([]);
    expect((await fetch(`${url}${a.portraitUrl}`)).status).toBe(404);
    expect((await send('DELETE', `/api/avatars/${a.id}`)).status).toBe(404);
  });

  it('refuses a recipe the pack cannot build, an unknown singer, a bad portrait and an unknown avatar, saying why', async () => {
    await boot(env());
    const bad = async (body: Record<string, unknown>, error: string, message: RegExp) => {
      const r = await send('POST', '/api/avatars', { name: 'X', recipe, singerId: null, portrait, ...body });
      expect(r.status).toBe(400);
      expect(r.body).toMatchObject({ error });
      expect(r.body.message).toMatch(message);
    };
    await bad({ recipe: { ...recipe, parts: { body: '0', eyes: 'regular', head: 'mohawk' } } }, 'invalid_recipe', /"head" has no part "mohawk"/u);
    await bad({ recipe: { ...recipe, parts: { body: '0' } } }, 'invalid_recipe', /needs a part in "eyes"/u);
    await bad({ recipe: { ...recipe, colors: { head: '#000000' } } }, 'invalid_recipe', /#000000 is not one of "Basic Colors"/u);
    await bad({ recipe: { ...recipe, pack: 'nopack' } }, 'invalid_recipe', /no avatar pack "nopack"/u);
    await bad({ singerId: 'nobody' }, 'unknown_singer', /There is no singer "nobody"/u);
    await bad({ portrait: 'data:image/png;base64,aGVsbG8=' }, 'invalid_portrait', /not a PNG/u);
    await bad({ name: '  ' }, 'invalid_body', /give the avatar a name/u);
    expect((await send('PUT', '/api/avatars/a-000000000000', { name: 'X', recipe, singerId: null, portrait })).status).toBe(404);
  });

  it('answers 503 naming the setting when avatars are not set up', async () => {
    await boot(singersEnv());
    const r = await send('GET', '/api/avatars');
    expect(r.status).toBe(503);
    expect(r.body.message).toMatch(/BRAIN_AVATAR_PACKS_DIR/u);
  });
});

describe('pack titles', () => {
  it('shows the packs as Female and Male, never by their folder names', () => {
    expect(PACK_TITLES).toEqual({ drophunter: 'Female', neurohacker: 'Male' });
    const root = join(dir, 'packs');
    mkdirSync(join(root, 'neurohacker'));
    writeFileSync(join(root, 'neurohacker', 'icon.png'), 'png');
    writeFileSync(join(root, 'neurohacker', 'manifest.json'), JSON.stringify({ thumbnail: './character-assets/neurohacker/icon.png', traits: [{ trait: 'body', collection: [{ id: '0', name: 'Body', directory: 'b.vrm' }] }] }));
    expect(new AvatarPacks(root).list().map((p) => p.title)).toEqual(['Female', 'Male']);
  });

  it('refuses at load a pack folder that has no title, naming it', () => {
    const root = join(dir, 'packs');
    mkdirSync(join(root, 'newpack'));
    writeFileSync(join(root, 'newpack', 'manifest.json'), JSON.stringify({ thumbnail: './character-assets/newpack/icon.png', traits: [{ trait: 'body', collection: [{ id: '0', name: 'Body', directory: 'b.vrm' }] }] }));
    expect(() => new AvatarPacks(root)).toThrow(/avatar pack "newpack": it has no title/u);
  });
});

describe('the designer’s pack files', () => {
  it('sends a large image shrunk to 1024 pixels, made once and kept in the casting files’ cache', async () => {
    const big = join(dir, 'packs', 'drophunter', 'skin', 'big.png');
    mkdirSync(join(big, '..'), { recursive: true });
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=2048x2048:rate=1,noise=alls=30:allf=t', '-frames:v', '1', big]);
    await boot(env());
    const size = async () => {
      const res = await fetch(`${url}/api/avatar-packs/drophunter/skin/big.png`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/png');
      const out = join(dir, `got-${Date.now()}.png`);
      writeFileSync(out, Buffer.from(await res.arrayBuffer()));
      return execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', out]).toString().trim();
    };
    expect(await size()).toBe('1024,1024');
    const cache = join(dir, 'files', 'live', 'optimized');
    expect(readdirSync(cache).filter((f) => f.endsWith('.png'))).toHaveLength(1);
    expect(await size()).toBe('1024,1024');
    expect(readdirSync(cache).filter((f) => f.endsWith('.png'))).toHaveLength(1);
  });
});

/** A chat model answering with `answer`, keeping what it was asked. */
function fakeChat(answer: string): ChatModel & { asked: ChatMessage[][] } {
  const asked: ChatMessage[][] = [];
  return {
    asked,
    async complete(messages) {
      asked.push([...messages]);
      return answer;
    },
  };
}

describe('backstories', () => {
  it('keeps a singer’s backstory, trimmed; a blank one is none, and an edit without one removes it', async () => {
    await boot(env());
    const made = await send('POST', '/api/avatars', { name: 'Kai', recipe, singerId: null, portrait, backstory: '  Grew up by the sea.  ' });
    expect(made.status).toBe(201);
    expect(made.body.avatar.backstory).toBe('Grew up by the sea.');
    expect((await send('GET', '/api/avatars')).body.avatars[0].backstory).toBe('Grew up by the sea.');
    const blank = await send('PUT', `/api/avatars/${made.body.avatar.id}`, { name: 'Kai', recipe, singerId: null, portrait, backstory: '   ' });
    expect(blank.body.avatar).not.toHaveProperty('backstory');
    const without = await send('PUT', `/api/avatars/${made.body.avatar.id}`, { name: 'Kai', recipe, singerId: null, portrait });
    expect(without.status).toBe(200);
    expect(without.body.avatar).not.toHaveProperty('backstory');
  });

  it('refuses a backstory over 1200 characters or not text, saying why', async () => {
    await boot(env());
    const long = await send('POST', '/api/avatars', { name: 'Kai', recipe, singerId: null, portrait, backstory: 'x'.repeat(1201) });
    expect(long.status).toBe(400);
    expect(long.body.message).toMatch(/backstory: the backstory is at most 1200 characters/u);
    expect((await send('POST', '/api/avatars', { name: 'Kai', recipe, singerId: null, portrait, backstory: 5 })).status).toBe(400);
    expect((await send('POST', '/api/avatars', { name: 'Kai', recipe, singerId: null, portrait, backstory: 'x'.repeat(1200) })).status).toBe(201);
  });

  it('reads avatars stored before backstories', () => {
    const avatars = new UserAvatars(join(dir, 'singers'));
    const a = avatars.save('me', { style: 'anime', name: 'Old', recipe, singerId: null }, Buffer.from(PNG_1PX, 'base64'), 't');
    expect(avatars.get('me', a.id)).not.toHaveProperty('backstory');
  });

  it('drafts one from the singer’s name, voice and look, with the plain-English rules', async () => {
    const chat = fakeChat(JSON.stringify({ backstory: ' Kai grew up singing to the tide. ' }));
    await boot(env(), chat);
    const r = await send('POST', '/api/avatars/backstory/draft', { name: 'Kai', singerId: 'yue2_female_dry2', style: 'anime', recipe });
    expect(r.status).toBe(200);
    expect(r.body.backstory).toBe('Kai grew up singing to the tide.');
    const [system, user] = chat.asked[0]!;
    expect(system!.content).toMatch(/3 to 5 sentences/u);
    expect(system!.content).toMatch(/fictional virtual pop star/u);
    expect(system!.content).toMatch(/Never name, describe or imitate a real person/u);
    expect(user!.content).toContain('"Kai"');
    expect(user!.content).toContain('Female pop voice, clear and dry');
    expect(user!.content).toContain('"Female" set of parts');
    expect(user!.content).toMatch(/head: Buns, colour "Lime"/u);
    // The base body (the same for everyone) and the voice's name (a label, possibly a person's name) are left out;
    // the part names are catalogue labels the model must not repeat (a draft said "a fitness body").
    expect(user!.content).not.toMatch(/body:/u);
    expect(user!.content).not.toMatch(/voice is called/u);
    expect(user!.content).toMatch(/names of parts in a catalogue/u);
  });

  it('polishes the user’s text, keeping the facts and the voice', async () => {
    const chat = fakeChat(JSON.stringify({ backstory: 'Kai grew up by the sea.' }));
    await boot(env(), chat);
    const r = await send('POST', '/api/avatars/backstory/polish', { name: 'Kai', text: 'kai grow up by teh sea' });
    expect(r.status).toBe(200);
    expect(r.body.backstory).toBe('Kai grew up by the sea.');
    const [system, user] = chat.asked[0]!;
    expect(system!.content).toMatch(/Keep every fact/u);
    expect(system!.content).toMatch(/Keep the tone and voice/u);
    expect(user!.content).toContain('"Kai"');
    expect(user!.content).toContain('kai grow up by teh sea');
  });

  it('fails with the reason when the model answers empty, too long or not as asked', async () => {
    for (const [answer, message] of [
      [JSON.stringify({ backstory: '  ' }), /empty backstory/u],
      [JSON.stringify({ backstory: 'x'.repeat(1201) }), /1201 characters long, more than the 1200/u],
      ['Once upon a time', /not the JSON asked for/u],
    ] as const) {
      await boot(env(), fakeChat(answer));
      const r = await send('POST', '/api/avatars/backstory/polish', { name: 'Kai', text: 'Kai sings.' });
      expect(r.status).toBe(502);
      expect(r.body.message).toMatch(message);
      await stop();
    }
    stop = async () => undefined;
  });

  it('refuses a draft without a name or with an unknown voice, and a polish with nothing to polish', async () => {
    await boot(env(), fakeChat('{}'));
    const noName = await send('POST', '/api/avatars/backstory/draft', { name: ' ', singerId: null, style: 'anime', recipe });
    expect(noName.status).toBe(400);
    expect(noName.body.message).toMatch(/give the singer a name first/u);
    expect((await send('POST', '/api/avatars/backstory/draft', { name: 'Kai', singerId: 'nobody', style: 'anime', recipe })).body.error).toBe('unknown_singer');
    const empty = await send('POST', '/api/avatars/backstory/polish', { name: 'Kai', text: '' });
    expect(empty.status).toBe(400);
    expect(empty.body.message).toMatch(/write a backstory to polish first/u);
  });

  it('answers 503 naming ASSISTANT_LLM_URL when there is no language model', async () => {
    await boot(env());
    const r = await send('POST', '/api/avatars/backstory/polish', { name: 'Kai', text: 'Kai sings.' });
    expect(r.status).toBe(503);
    expect(r.body.message).toMatch(/ASSISTANT_LLM_URL/u);
  });
});
