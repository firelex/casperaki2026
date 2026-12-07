// apps/brain/test/auth/demoAuthGateway.test.ts — BRAIN_DEMO_LOGIN=gateway: the demo sign-in only for visitors
// the gateway names as signed in (X-Gateway-Login; the gateway strips any copy a visitor sends), so the site can be
// public while the demo account stays with the gateway's logins.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../../src/bootstrap.ts';
import { loadConfig } from '../../src/config.ts';

let server: Server;
let baseUrl: string;
const GATEWAY = { 'x-gateway-login': 'mathias' };

beforeAll(async () => {
  const config = loadConfig({ BRAIN_SONGS_DB_PATH: ':memory:', SESSION_SECRET: 'test-secret', BRAIN_DEMO_LOGIN: 'gateway', WEB_ORIGIN: 'http://localhost:5173' } as NodeJS.ProcessEnv);
  const app = createApp(config, { store: undefined });
  await new Promise<void>((r) => { server = app.listen(0, () => r()); });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const login = (headers: Record<string, string> = {}) =>
  fetch(`${baseUrl}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ email: 'demo@example.com', password: 'demo123' }) });

describe('demo sign-in for gateway logins only', () => {
  it('tells the sign-in page whether to offer the demo account', async () => {
    expect(await (await fetch(`${baseUrl}/api/auth/demo`)).json()).toEqual({ available: false });
    expect(await (await fetch(`${baseUrl}/api/auth/demo`, { headers: GATEWAY })).json()).toEqual({ available: true });
  });

  it('refuses the demo credentials from a visitor the gateway does not name', async () => {
    expect((await login()).status).toBe(403);
  });

  it('a gateway login signs in, and the session holds only while the gateway names the visitor', async () => {
    const res = await login(GATEWAY);
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
    expect((await fetch(`${baseUrl}/api/auth/me`, { headers: { cookie, ...GATEWAY } })).status).toBe(200);
    expect((await fetch(`${baseUrl}/api/auth/me`, { headers: { cookie } })).status).toBe(401);
  });
});
