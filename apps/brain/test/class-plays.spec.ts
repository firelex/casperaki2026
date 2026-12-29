// MAKE's class plays: a class writes one play together. Every permission rule (who may read, write, take, manage,
// comment and see history), the version check that keeps both texts when two writers save at once, the lock, archived
// and deleted classes, the helper's view of the whole play, and the settings it needs. Casperaki 64's accounts server
// is a fake here (its own answers are tested in casperaki64's apps/schools/tests/class-plays.test.ts).

import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AssistantLlm, ChatMessage, ModelTurn } from '../src/assistant/llm.js';
import { createApp } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import type { Accounts, SchoolClass, SchoolPerson } from '../src/make/classPlays/accounts.js';
import { characterNames } from '../src/make/classPlays/prompt.js';
import { ClassPlays } from '../src/make/classPlays/service.js';
import { ClassPlayStore, keptLine, openClassPlaysDb } from '../src/make/classPlays/store.js';
import { openSongsStore } from '../src/store.js';

class FakeLlm implements AssistantLlm {
  seen: ChatMessage[][] = [];
  async turn(messages: readonly ChatMessage[], _tools: readonly unknown[], onText: (t: string) => void): Promise<ModelTurn> {
    this.seen.push([...messages]);
    onText('What does Gran want?');
    return { content: 'What does Gran want?', toolCalls: [] };
  }
}

/** Two schools: Hillside (Ann teaches the Robins: Amy, Ben, Cal; Dee teaches the Owls: Eve) and Valley (Val teaches
 *  the Larks: Liz). */
function fakeSchools() {
  const classes: Record<string, SchoolClass> = {
    robins: { id: 'robins', name: 'Year 6 Robins', schoolId: 'hillside', teacher: 't.ann', archived: false, pupils: [{ login: 'p.amy-fox-01', name: 'Amy' }, { login: 'p.ben-owl-02', name: 'Ben' }, { login: 'p.cal-elk-03', name: 'Cal' }] },
    owls: { id: 'owls', name: 'Year 5 Owls', schoolId: 'hillside', teacher: 't.dee', archived: false, pupils: [{ login: 'p.eve-ant-04', name: 'Eve' }] },
    larks: { id: 'larks', name: 'Larks', schoolId: 'valley', teacher: 't.val', archived: false, pupils: [{ login: 'p.liz-bee-05', name: 'Liz' }] },
  };
  const teachers: Record<string, { name: string; schoolId: string }> = { 't.ann': { name: 'Ann Teacher', schoolId: 'hillside' }, 't.dee': { name: 'Dee Teacher', schoolId: 'hillside' }, 't.val': { name: 'Val Teacher', schoolId: 'valley' } };
  const asked: string[] = [];
  const accounts: Accounts = {
    async personOf(login) {
      asked.push(login);
      if (teachers[login]) {
        const t = teachers[login];
        return { kind: 'teacher', login, name: t.name, schoolId: t.schoolId, classes: Object.values(classes).filter((c) => c.teacher === login).map((c) => ({ id: c.id, name: c.name, archived: c.archived })) } satisfies SchoolPerson;
      }
      for (const c of Object.values(classes)) {
        const p = c.pupils.find((x) => x.login === login);
        if (p) return { kind: 'pupil', login, name: p.name, schoolId: c.schoolId, classes: [{ id: c.id, name: c.name, archived: c.archived }] } satisfies SchoolPerson;
      }
      return null;
    },
    async classOf(id) {
      return classes[id] ?? null;
    },
  };
  return { classes, accounts, asked };
}

/** The MAKE bridge's settings (auth/c64Bridge.ts): class plays need its accounts server. */
const BRIDGE = { BRAIN_C64_ACCOUNTS_URL: 'http://127.0.0.1:9', BRAIN_C64_BRIDGE_KEY: 'k'.repeat(40), BRAIN_C64_CLIENT_IP: 'socket', BRAIN_C64_URL: 'http://localhost:6464/c64' };

let stop: (() => Promise<void>) | undefined;
afterEach(async () => {
  await stop?.();
  stop = undefined;
  vi.restoreAllMocks();
});

async function boot(env: Record<string, string> = {}, llm: AssistantLlm = new FakeLlm()) {
  const schools = fakeSchools();
  const store = openSongsStore({ path: ':memory:' });
  const app = createApp(loadConfig({ BRAIN_GATEWAY_LOGIN: '1', ...BRIDGE, BRAIN_CLASS_PLAYS_DB: ':memory:', ...env } as NodeJS.ProcessEnv), { store, c64Accounts: schools.accounts, assistantLlm: llm });
  const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  stop = () => new Promise<void>((r) => server.close(() => { store.close(); r(); }));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/make/class-plays`;
  /** A request as `login` (the gateway's header), from `school` when given. */
  const as = (login: string, school?: string) => async (method: string, path = '', body?: unknown) => {
    const headers: Record<string, string> = { 'x-gateway-login': login, ...(school ? { 'x-casperaki-school': school } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) };
    const r = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
  };
  return { ...schools, as, ann: as('t.ann', 'hillside'), amy: as('p.amy-fox-01', 'hillside'), ben: as('p.ben-owl-02', 'hillside'), cal: as('p.cal-elk-03', 'hillside') };
}

/** Ann's play for the Robins: scene 1 Amy's, scene 2 Amy's and Ben's, scene 3 open. */
async function annsPlay(t: Awaited<ReturnType<typeof boot>>) {
  const r = await t.ann('POST', '', { classId: 'robins', title: 'The Lighthouse', scenes: [{ title: 'The storm', writers: ['p.amy-fox-01'] }, { title: 'The rescue', writers: ['p.amy-fox-01', 'p.ben-owl-02'] }, { title: 'Home again', writers: [] }] });
  expect(r.status).toBe(200);
  return r.body as { id: string; scenes: { id: string; version: number }[] };
}

describe('class plays: who sees them', () => {
  it('lists a pupil’s class’s plays and a teacher’s classes and plays; nobody else’s', async () => {
    const t = await boot();
    const play = await annsPlay(t);
    const amy = (await t.amy('GET')).body;
    expect(amy.me).toEqual({ kind: 'pupil', login: 'p.amy-fox-01', name: 'Amy' });
    expect(amy.classes).toEqual([]);
    expect(amy.plays).toEqual([expect.objectContaining({ id: play.id, title: 'The Lighthouse', className: 'Year 6 Robins', scenes: 3, mine: 2, open: 1, locked: false })]);
    expect((await t.cal('GET')).body.plays[0].mine).toBe(0);
    const ann = (await t.ann('GET')).body;
    expect(ann.classes).toEqual([{ id: 'robins', name: 'Year 6 Robins', archived: false, pupils: t.classes.robins.pupils }]);
    expect(ann.plays).toHaveLength(1);
    // Another class of the same school, and another school, see nothing.
    expect((await t.as('p.eve-ant-04', 'hillside')('GET')).body.plays).toEqual([]);
    expect((await t.as('t.dee', 'hillside')('GET')).body.plays).toEqual([]);
    expect((await t.as('p.liz-bee-05', 'valley')('GET')).body.plays).toEqual([]);
  });

  it('turns away logins that are not a school’s pupils or teachers, and a school that does not match', async () => {
    const t = await boot();
    const play = await annsPlay(t);
    for (const login of ['mathias', 'c.tidal-fox-42', 'f.someparent']) {
      expect((await t.as(login)('GET')).status).toBe(403);
      expect((await t.as(login)('GET', `/${play.id}`)).status).toBe(403);
    }
    expect((await t.as('p.nobody-00')('GET')).status).toBe(403);
    // The gateway named another school than the pupil's.
    expect((await t.as('p.amy-fox-01', 'valley')('GET')).status).toBe(403);
    expect((await t.as('p.amy-fox-01', 'valley')('GET', `/${play.id}`)).status).toBe(404);
    // Without a school header the accounts server's answer stands.
    expect((await t.as('p.amy-fox-01')('GET', `/${play.id}`)).status).toBe(200);
  });

  it('shows the whole play to its class and its teacher, and to nobody else', async () => {
    const t = await boot();
    const play = await annsPlay(t);
    const got = (await t.cal('GET', `/${play.id}`)).body;
    expect(got.scenes.map((s: { title: string }) => s.title)).toEqual(['The storm', 'The rescue', 'Home again']);
    expect(got.scenes[1].writers).toEqual([{ login: 'p.amy-fox-01', name: 'Amy' }, { login: 'p.ben-owl-02', name: 'Ben' }]);
    expect(got.scenes.map((s: { canEdit: boolean; canClaim: boolean }) => [s.canEdit, s.canClaim])).toEqual([[false, false], [false, false], [false, true]]);
    expect(got.pupils).toEqual([]);
    expect((await t.amy('GET', `/${play.id}`)).body.scenes.map((s: { canEdit: boolean }) => s.canEdit)).toEqual([true, true, false]);
    const ann = (await t.ann('GET', `/${play.id}`)).body;
    expect(ann.role).toBe('teacher');
    expect(ann.pupils).toHaveLength(3);
    expect(ann.scenes.every((s: { canEdit: boolean }) => !s.canEdit)).toBe(true);
    for (const other of [t.as('p.eve-ant-04', 'hillside'), t.as('t.dee', 'hillside'), t.as('p.liz-bee-05', 'valley'), t.as('t.val', 'valley')]) {
      expect((await other('GET', `/${play.id}`)).status).toBe(404);
      expect((await other('PUT', `/${play.id}/scenes/${play.scenes[0].id}/text`, { text: 'x', baseVersion: 0 })).status).toBe(404);
    }
    expect((await t.amy('GET', '/no-such-play')).status).toBe(404);
  });

  it('closes the play to pupils who left the class, and to all pupils of an archived class (not to the teacher)', async () => {
    const t = await boot();
    const play = await annsPlay(t);
    t.classes.robins = { ...t.classes.robins, pupils: t.classes.robins.pupils.filter((p) => p.name !== 'Ben') };
    expect((await t.ben('GET', `/${play.id}`)).status).toBe(404);
    expect((await t.amy('GET', `/${play.id}`)).body.scenes[1].writers[1]).toEqual({ login: 'p.ben-owl-02', name: 'someone who has left the class' });
    t.classes.robins = { ...t.classes.robins, archived: true };
    expect((await t.amy('GET', `/${play.id}`)).status).toBe(403);
    expect((await t.amy('GET')).body.plays).toEqual([]);
    expect((await t.ann('GET', `/${play.id}`)).status).toBe(200);
    expect((await t.ann('POST', '', { classId: 'robins', title: 'Another', scenes: [] })).status).toBe(409);
  });
});

describe('class plays: the teacher’s', () => {
  it('only the class’s teacher starts a play, with writers from the class', async () => {
    const t = await boot();
    expect((await t.amy('POST', '', { classId: 'robins', title: 'Mine', scenes: [] })).status).toBe(403);
    expect((await t.as('t.dee', 'hillside')('POST', '', { classId: 'robins', title: 'Not mine', scenes: [] })).status).toBe(404);
    const wrong = await t.ann('POST', '', { classId: 'robins', title: 'Mixed', scenes: [{ title: 'One', writers: ['p.eve-ant-04'] }] });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toMatch(/not a pupil of Year 6 Robins/u);
    expect((await t.ann('POST', '', { classId: 'robins', title: '  ', scenes: [] })).status).toBe(400);
  });

  it('renames, assigns, moves, adds and deletes scenes, locks and deletes the play; pupils may do none of it', async () => {
    const t = await boot();
    const play = await annsPlay(t);
    const [s1, s2, s3] = play.scenes.map((s) => s.id);
    for (const [method, path, body] of [
      ['PATCH', `/${play.id}`, { locked: true }], ['DELETE', `/${play.id}`, undefined], ['POST', `/${play.id}/scenes`, { title: 'Extra', writers: [] }],
      ['PATCH', `/${play.id}/scenes/${s1}`, { writers: ['p.amy-fox-01'] }], ['DELETE', `/${play.id}/scenes/${s1}`, undefined],
      ['GET', `/${play.id}/scenes/${s1}/history`, undefined], ['POST', `/${play.id}/scenes/${s1}/comments`, { text: 'Nice' }],
    ] as const) expect([method, path, (await t.amy(method, path, body)).status]).toEqual([method, path, 403]);

    let p = (await t.ann('PATCH', `/${play.id}/scenes/${s3}`, { title: 'Home at last', writers: ['p.cal-elk-03'], position: 0 })).body;
    expect(p.scenes.map((s: { title: string }) => s.title)).toEqual(['Home at last', 'The storm', 'The rescue']);
    expect(p.scenes[0].writers).toEqual([{ login: 'p.cal-elk-03', name: 'Cal' }]);
    expect((await t.ann('PATCH', `/${play.id}/scenes/${s3}`, { writers: ['p.liz-bee-05'] })).status).toBe(400);
    p = (await t.ann('POST', `/${play.id}/scenes`, { title: 'Epilogue', writers: [] })).body;
    expect(p.scenes).toHaveLength(4);
    p = (await t.ann('DELETE', `/${play.id}/scenes/${s2}`)).body;
    expect(p.scenes.map((s: { title: string }) => s.title)).toEqual(['Home at last', 'The storm', 'Epilogue']);
    p = (await t.ann('PATCH', `/${play.id}`, { title: 'The Lighthouse Keeper', locked: true })).body;
    expect([p.title, p.locked]).toEqual(['The Lighthouse Keeper', true]);
    expect((await t.ann('DELETE', `/${play.id}`)).status).toBe(204);
    expect((await t.ann('GET', `/${play.id}`)).status).toBe(404);
  });

  it('comments are seen by the teacher and that scene’s writers only', async () => {
    const t = await boot();
    const play = await annsPlay(t);
    const [s1, s2] = play.scenes.map((s) => s.id);
    const after = (await t.ann('POST', `/${play.id}/scenes/${s2}/comments`, { text: 'Lovely rescue! Who saves the cat?' })).body;
    expect(after.scenes[1].comments).toEqual([expect.objectContaining({ name: 'Ann Teacher', text: 'Lovely rescue! Who saves the cat?' })]);
    expect((await t.ben('GET', `/${play.id}`)).body.scenes[1].comments).toHaveLength(1);
    expect((await t.amy('GET', `/${play.id}`)).body.scenes[1].comments).toHaveLength(1);
    const cal = (await t.cal('GET', `/${play.id}`)).body;
    expect(cal.scenes.map((s: { comments: unknown }) => s.comments)).toEqual([null, null, null]);
    expect(JSON.stringify(cal)).not.toContain('Lovely rescue');
    // Ben writes scene 2, not scene 1: he does not see scene 1's comment.
    await t.ann('POST', `/${play.id}/scenes/${s1}/comments`, { text: 'Storm needs thunder' });
    expect(JSON.stringify((await t.ben('GET', `/${play.id}`)).body)).not.toContain('Storm needs thunder');
    const cid = after.scenes[1].comments[0].id;
    expect((await t.ben('DELETE', `/${play.id}/comments/${cid}`)).status).toBe(403);
    expect((await t.ann('DELETE', `/${play.id}/comments/${cid}`)).body.scenes[1].comments).toEqual([]);
  });
});

describe('class plays: writing', () => {
  it('a pupil writes only their own scenes; the teacher writes nobody’s lines', async () => {
    const t = await boot();
    const play = await annsPlay(t);
    const [s1, s2, s3] = play.scenes.map((s) => s.id);
    const saved = await t.amy('PUT', `/${play.id}/scenes/${s1}/text`, { text: 'INT. LIGHTHOUSE - NIGHT\n\nRain hammers the glass.', baseVersion: 0 });
    expect(saved.body).toMatchObject({ version: 1, updatedBy: 'Amy', conflict: null });
    expect((await t.ben('PUT', `/${play.id}/scenes/${s1}/text`, { text: 'mine now', baseVersion: 1 })).status).toBe(403);
    expect((await t.cal('PUT', `/${play.id}/scenes/${s2}/text`, { text: 'mine now', baseVersion: 0 })).status).toBe(403);
    expect((await t.ann('PUT', `/${play.id}/scenes/${s1}/text`, { text: 'teacher’s', baseVersion: 1 })).status).toBe(403);
    expect((await t.cal('PUT', `/${play.id}/scenes/${s3}/text`, { text: 'open but not taken', baseVersion: 0 })).status).toBe(403);
    expect((await t.cal('GET', `/${play.id}`)).body.scenes[0].text).toBe('INT. LIGHTHOUSE - NIGHT\n\nRain hammers the glass.');
    expect((await t.amy('PUT', `/${play.id}/scenes/${s1}/text`, { text: 'x'.repeat(60_001), baseVersion: 1 })).status).toBe(400);
  });

  it('a pupil takes an open scene; then it is theirs, and nobody else can take it', async () => {
    const t = await boot();
    const play = await annsPlay(t);
    const s3 = play.scenes[2].id;
    expect((await t.ann('POST', `/${play.id}/scenes/${s3}/claim`)).status).toBe(403);
    expect((await t.amy('POST', `/${play.id}/scenes/${play.scenes[0].id}/claim`)).status).toBe(409);
    const got = (await t.cal('POST', `/${play.id}/scenes/${s3}/claim`)).body;
    expect(got.scenes[2]).toMatchObject({ canEdit: true, canClaim: false, writers: [{ login: 'p.cal-elk-03', name: 'Cal' }] });
    expect((await t.ben('POST', `/${play.id}/scenes/${s3}/claim`)).status).toBe(409);
    expect((await t.cal('PUT', `/${play.id}/scenes/${s3}/text`, { text: 'EXT. HARBOUR - DAY', baseVersion: 0 })).status).toBe(200);
  });

  it('two writers saving at once keep both versions, and are told so', async () => {
    const t = await boot();
    const play = await annsPlay(t);
    const s2 = play.scenes[1].id;
    expect((await t.amy('PUT', `/${play.id}/scenes/${s2}/text`, { text: 'AMY’S LINES', baseVersion: 0 })).body.version).toBe(1);
    // Ben's page still had version 0.
    const ben = (await t.ben('PUT', `/${play.id}/scenes/${s2}/text`, { text: 'BEN’S LINES', baseVersion: 0 })).body;
    expect(ben.conflict).toEqual({ with: 'Amy' });
    expect(ben.version).toBe(2);
    expect(ben.text).toBe(`AMY’S LINES\n\n${keptLine('Ben', 'Amy')}\n\nBEN’S LINES`);
    expect(ben.text.endsWith('BEN’S LINES')).toBe(true);
    // Amy's next save over the old version is kept beside, not over, again.
    const amy = (await t.amy('PUT', `/${play.id}/scenes/${s2}/text`, { text: 'AMY’S LINES, LONGER', baseVersion: 1 })).body;
    expect(amy.conflict).toEqual({ with: 'Ben' });
    expect(amy.text).toContain('BEN’S LINES');
    expect(amy.text).toContain('AMY’S LINES, LONGER');
    // The same text again over an old version changes nothing.
    const same = (await t.amy('PUT', `/${play.id}/scenes/${s2}/text`, { text: amy.text, baseVersion: 0 })).body;
    expect([same.version, same.conflict]).toEqual([amy.version, null]);
  });

  it('shows who else has the scene open, and its version now', async () => {
    const t = await boot();
    const play = await annsPlay(t);
    const s2 = play.scenes[1].id;
    expect((await t.amy('POST', `/${play.id}/scenes/${s2}/here`)).body).toMatchObject({ version: 0, here: [] });
    expect((await t.ben('POST', `/${play.id}/scenes/${s2}/here`)).body.here).toEqual(['Amy']);
    expect((await t.amy('POST', `/${play.id}/scenes/${s2}/here`)).body.here).toEqual(['Ben']);
    expect((await t.cal('POST', `/${play.id}/scenes/${s2}/here`)).status).toBe(403);
    expect((await t.cal('GET', `/${play.id}`)).body.scenes[1].here.sort()).toEqual(['Amy', 'Ben']);
  });

  it('a locked play cannot be changed by anyone until the teacher unlocks it', async () => {
    const t = await boot();
    const play = await annsPlay(t);
    await t.ann('PATCH', `/${play.id}`, { locked: true });
    const r = await t.amy('PUT', `/${play.id}/scenes/${play.scenes[0].id}/text`, { text: 'late lines', baseVersion: 0 });
    expect(r.status).toBe(423);
    expect(r.body.error).toMatch(/locked/u);
    expect((await t.cal('POST', `/${play.id}/scenes/${play.scenes[2].id}/claim`)).status).toBe(423);
    expect((await t.amy('GET', `/${play.id}`)).body.scenes.every((s: { canEdit: boolean }) => !s.canEdit)).toBe(true);
    await t.ann('PATCH', `/${play.id}`, { locked: false });
    expect((await t.amy('PUT', `/${play.id}/scenes/${play.scenes[0].id}/text`, { text: 'late lines', baseVersion: 0 })).status).toBe(200);
  });

  it('keeps each scene’s history for the teacher: who changed what, when (a writer’s run of saves is one change)', async () => {
    const t = await boot();
    const play = await annsPlay(t);
    const s2 = play.scenes[1].id;
    await t.amy('PUT', `/${play.id}/scenes/${s2}/text`, { text: 'One', baseVersion: 0 });
    await t.amy('PUT', `/${play.id}/scenes/${s2}/text`, { text: 'One two', baseVersion: 1 });
    await t.ben('PUT', `/${play.id}/scenes/${s2}/text`, { text: 'One two three', baseVersion: 2 });
    await t.ann('PATCH', `/${play.id}/scenes/${s2}`, { writers: ['p.ben-owl-02'] });
    const h = (await t.ann('GET', `/${play.id}/scenes/${s2}/history`)).body.changes;
    expect(h.map((c: { name: string; kind: string; words: number | null }) => [c.name, c.kind, c.words])).toEqual([['Ann Teacher', 'writers', null], ['Ben', 'text', 3], ['Amy', 'text', 2], ['Ann Teacher', 'added', null]]);
    expect(h[2].text).toBe('One two');
    expect(typeof h[0].at).toBe('number');
  });
});

describe('class plays: the helper', () => {
  it('sees the whole play, the asker’s scene marked, and never the children’s names', async () => {
    const llm = new FakeLlm();
    const t = await boot({}, llm);
    const play = await annsPlay(t);
    await t.amy('PUT', `/${play.id}/scenes/${play.scenes[0].id}/text`, { text: 'INT. LIGHTHOUSE - NIGHT\n\nGRAN\nWhere is the cat?', baseVersion: 0 });
    const r = await t.ben('POST', `/${play.id}/helper`, { message: 'What happened before my scene?', history: [], chatId: null, sceneId: play.scenes[1].id });
    expect(r.status).toBe(200);
    expect(r.body).toContain('What does Gran want?');
    const prompt = llm.seen[0][0].content as string;
    expect(prompt).toContain('Where is the cat?');
    expect(prompt).toContain('Scene 2 of 3: The rescue (THE SCENE THIS CHILD IS WRITING)');
    expect(prompt).toContain('Characters so far: GRAN');
    expect(prompt).toContain('Never write the child’s text for them');
    for (const name of ['Amy', 'Ben', 'Cal']) expect(prompt).not.toContain(name);
    expect(llm.seen[0].at(-1)).toEqual({ role: 'user', content: 'What happened before my scene?' });
  });

  it('helps only the class, and a pupil only with a scene they write', async () => {
    const t = await boot();
    const play = await annsPlay(t);
    const ask = { message: 'Help', history: [], chatId: null };
    expect((await t.cal('POST', `/${play.id}/helper`, { ...ask, sceneId: play.scenes[1].id })).status).toBe(403);
    expect((await t.cal('POST', `/${play.id}/helper`, { ...ask, sceneId: null })).status).toBe(200);
    expect((await t.ann('POST', `/${play.id}/helper`, { ...ask, sceneId: play.scenes[1].id })).status).toBe(200);
    expect((await t.as('p.eve-ant-04', 'hillside')('POST', `/${play.id}/helper`, { ...ask, sceneId: null })).status).toBe(404);
  });

  it('finds the characters’ names in Fountain text', () => {
    expect(characterNames(['INT. KITCHEN - DAY\n\nGRAN\nHello.\n\nMILO (V.O.)\nMiaow.', 'CUT TO:\n\nEXT. SEA - NIGHT\n\n@McGregor\nAhoy.\n\nGRAN\nAgain.'])).toEqual(['GRAN', 'MILO']);
  });
});

describe('class plays: settings and data', () => {
  it('answers 503 naming the setting when it is not set, and refuses to start a Casperaki 64 brain without it', async () => {
    const store = openSongsStore({ path: ':memory:' });
    const app = createApp(loadConfig({ BRAIN_GATEWAY_LOGIN: '1' } as NodeJS.ProcessEnv), { store });
    const server = await new Promise<ReturnType<typeof app.listen>>((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    stop = () => new Promise<void>((r) => server.close(() => { store.close(); r(); }));
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/make/class-plays`, { headers: { 'x-gateway-login': 'p.amy-fox-01' } });
    expect(r.status).toBe(503);
    expect((await r.json()).message).toMatch(/BRAIN_CLASS_PLAYS_DB/u);
    const models = join(mkdtempSync(join(tmpdir(), 'helpers-')), 'config.json');
    writeFileSync(models, JSON.stringify({ models: { casper: { url: 'http://model.test/v1', model: 'casper' } } }));
    const c64 = { BRAIN_PARENT_URL: 'http://127.0.0.1:6470', BRAIN_HELPER_MODELS: models };
    expect(() => createApp(loadConfig({ ...c64, ...BRIDGE } as NodeJS.ProcessEnv), { store: openSongsStore({ path: ':memory:' }) })).toThrow(/BRAIN_CLASS_PLAYS_DB is not set/u);
    expect(() => createApp(loadConfig({ BRAIN_CLASS_PLAYS_DB: ':memory:' } as NodeJS.ProcessEnv), { store: openSongsStore({ path: ':memory:' }) })).toThrow(/needs the MAKE bridge/u);
  });

  it('migrates its own database once, and deletes the plays of a deleted class', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'class-plays-')), 'plays.sqlite');
    const db = openClassPlaysDb(file);
    expect(db.pragma('user_version', { simple: true })).toBe(2);
    db.close();
    const again = openClassPlaysDb(file);
    expect(again.pragma('user_version', { simple: true })).toBe(2);
    const schools = fakeSchools();
    const plays = new ClassPlays(new ClassPlayStore(again), schools.accounts);
    await plays.create({ login: 't.ann', school: null }, { classId: 'robins', title: 'Kept', scenes: [] });
    await plays.create({ login: 't.dee', school: null }, { classId: 'owls', title: 'Gone', scenes: [{ title: 'One', writers: ['p.eve-ant-04'] }] });
    delete schools.classes.owls;
    expect(await plays.sweepDeletedClasses()).toBe(1);
    expect((again.prepare('SELECT title FROM class_plays').all() as { title: string }[]).map((r) => r.title)).toEqual(['Kept']);
    expect(again.prepare('SELECT count(*) AS n FROM class_play_scenes').get()).toEqual({ n: 0 });
    again.close();
  });
});
