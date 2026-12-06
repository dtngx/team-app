import type { MeDto } from '@team-app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap } from './bootstrap.js';
import { PUBLIC_URL, registerWithTwoFactor, setupTestApp, type TestApp } from './test/helpers.js';

let t: TestApp;
const ws: Record<string, string> = {};
const users = { kevin: '', anna: '', bob: '' };

const get = (url: string, cookie: string) =>
  t.app.inject({ method: 'GET', url, headers: { cookie } });
const send = (method: 'PATCH' | 'POST', url: string, cookie: string, payload?: object) =>
  t.app.inject({ method, url, headers: { cookie, origin: PUBLIC_URL }, payload });
const me = async (cookie: string) => (await get('/api/me', cookie)).json() as MeDto;

beforeAll(async () => {
  t = await setupTestApp({ DATA_DIR: `/tmp/team-app-test-colors-${process.pid}` });
  const link = (await bootstrap(t.db, t.env))!;
  users.kevin = (await registerWithTwoFactor(t, link, 'Kevin')).cookie;
  const list = (await get('/api/workspaces', users.kevin)).json() as { id: string; name: string }[];
  for (const w of list) ws[w.name] = w.id;
  const invite = async (wsName: string, email: string, name: string) => {
    const res = await send('POST', `/api/workspaces/${ws[wsName]}/members`, users.kevin, {
      email,
      role: 'member',
    });
    return (await registerWithTwoFactor(t, (res.json() as { link: string }).link, name)).cookie;
  };
  users.anna = await invite('KEKS ARCHITEKTEN', 'anna@keks.test', 'Anna');
  users.bob = await invite('Invention Architekten', 'bob@invention.test', 'Bob');
});
afterAll(async () => {
  await t.close();
});

describe('Personenfarbe', () => {
  it('ist zuerst automatisch und lässt sich selbst wählen', async () => {
    expect((await me(users.anna)).user.color).toBeNull();
    const res = await send('PATCH', '/api/me', users.anna, { color: '#2F7468' });
    expect(res.statusCode, res.body).toBe(200);
    expect((await me(users.anna)).user.color).toBe('#2f7468');
  });

  it('zu helle Farben werden lesbar gemacht, ungültige abgelehnt', async () => {
    const res = await send('PATCH', '/api/me', users.bob, { color: '#ffff00' });
    expect(res.statusCode).toBe(200);
    const c = (res.json() as { color: string }).color;
    expect(c).toMatch(/^#[0-9a-f]{6}$/);
    expect(c).not.toBe('#ffff00');
    expect((await send('PATCH', '/api/me', users.bob, { color: 'rot' })).statusCode).toBe(400);
  });

  it('Farben sehen nur Personen aus gemeinsamen Workspaces', async () => {
    const annaId = (await me(users.anna)).user.id;
    const bobId = (await me(users.bob)).user.id;
    let forKevin = (await get('/api/me/colors', users.kevin)).json() as Record<string, string>;
    expect(forKevin[annaId]).toBe('#2f7468');
    expect(forKevin[bobId]).toBeUndefined();
    // Bob kommt ins Büro E2 (mit Kevin, ohne Anna).
    await send('POST', `/api/workspaces/${ws['Büro E2']}/members`, users.kevin, {
      email: 'bob@invention.test',
      role: 'member',
    });
    forKevin = (await get('/api/me/colors', users.kevin)).json() as Record<string, string>;
    expect(forKevin[bobId]).toBeDefined();
    const forAnna = (await get('/api/me/colors', users.anna)).json() as Record<string, string>;
    expect(forAnna[annaId]).toBe('#2f7468');
    expect(forAnna[bobId]).toBeUndefined();
  });

  it('null setzt auf automatisch zurück', async () => {
    await send('PATCH', '/api/me', users.anna, { color: null });
    expect((await me(users.anna)).user.color).toBeNull();
  });
});

describe('Leitfarbe des Workspaces', () => {
  it('Admins setzen sie, Mitglieder nicht', async () => {
    const id = ws['KEKS ARCHITEKTEN']!;
    expect(
      (await send('PATCH', `/api/workspaces/${id}`, users.anna, { accent: '#21806f' })).statusCode,
    ).toBe(403);
    const res = await send('PATCH', `/api/workspaces/${id}`, users.kevin, { accent: '#21806F' });
    expect(res.statusCode, res.body).toBe(200);
    const mine = (await me(users.anna)).workspaces.find((w) => w.id === id);
    expect(mine?.accent).toBe('#21806f');
    expect(mine?.name).toBe('KEKS ARCHITEKTEN');
  });

  it('null stellt den Standard wieder her', async () => {
    const id = ws['KEKS ARCHITEKTEN']!;
    await send('PATCH', `/api/workspaces/${id}`, users.kevin, { accent: null });
    expect((await me(users.kevin)).workspaces.find((w) => w.id === id)?.accent).toBeNull();
  });
});
