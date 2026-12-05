import type { CommentDto, NotificationDto, RefOptionDto } from '@team-app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap } from './bootstrap.js';
import { PUBLIC_URL, registerWithTwoFactor, setupTestApp, type TestApp } from './test/helpers.js';

let t: TestApp;
const ws: Record<string, string> = {};
const users = { kevin: '', anna: '', bob: '' };

const get = (url: string, cookie: string) =>
  t.app.inject({ method: 'GET', url, headers: { cookie } });
const send = (
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  cookie: string,
  payload?: object,
) => t.app.inject({ method, url, headers: { cookie, origin: PUBLIC_URL }, payload });
const ok = async (p: ReturnType<typeof send>, status = 200) => {
  const res = await p;
  expect(res.statusCode, res.body).toBe(status);
  return res.json() as { id: string };
};
beforeAll(async () => {
  t = await setupTestApp({ DATA_DIR: `/tmp/team-app-test-comments-${process.pid}` });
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

const meId = async (cookie: string) =>
  ((await get('/api/me', cookie)).json() as { user: { id: string } }).user.id;

describe('Kommentare und Erwähnungen', () => {
  it('kommentiert, erwähnt und benachrichtigt nur Berechtigte', async () => {
    const W = ws['KEKS ARCHITEKTEN'];
    const p = await ok(
      send('POST', '/api/pages', users.kevin, { workspaceId: W, title: 'Bauantrag' }),
      201,
    );
    const anna = await meId(users.anna);
    const bob = await meId(users.bob);

    const people = (
      await get(`/api/pages/${p.id}/mentionable`, users.kevin)
    ).json() as RefOptionDto[];
    expect(people.map((x) => x.name).sort()).toEqual(['Anna', 'Kevin']);

    // Bob (anderes Büro) wird erwähnt, darf aber nicht lesen: keine Benachrichtigung
    await ok(
      send('POST', `/api/pages/${p.id}/comments`, users.kevin, {
        body: `@[${anna}] bitte prüfen, @[${bob}] zur Info`,
      }),
      201,
    );
    const list = (await get(`/api/pages/${p.id}/comments`, users.anna)).json() as CommentDto[];
    expect(list).toHaveLength(1);
    expect(list[0]!.mentions[anna]!.name).toBe('Anna');
    expect(list[0]!.canEdit).toBe(false);

    const inbox = (await get('/api/notifications', users.anna)).json() as NotificationDto[];
    expect(inbox).toHaveLength(1);
    expect(inbox[0]!.excerpt).toBe('@Anna bitte prüfen, @Bob zur Info');
    expect(inbox[0]!.read).toBe(false);
    expect(((await get('/api/notifications', users.bob)).json() as unknown[]).length).toBe(0);
    expect((await get(`/api/pages/${p.id}/comments`, users.bob)).statusCode).toBe(404);

    await ok(send('POST', '/api/notifications/read', users.anna, {}));
    expect(
      ((await get('/api/notifications', users.anna)).json() as NotificationDto[])[0]!.read,
    ).toBe(true);

    // Nur eigene Kommentare bearbeiten; Antwort von Anna
    const c = list[0]!.id;
    expect((await send('PATCH', `/api/comments/${c}`, users.anna, { body: 'x' })).statusCode).toBe(
      403,
    );
    await ok(
      send('POST', `/api/pages/${p.id}/comments`, users.anna, {
        body: `Erledigt @[${await meId(users.kevin)}]`,
      }),
      201,
    );
    expect(((await get('/api/notifications', users.kevin)).json() as unknown[]).length).toBe(1);

    // Lesen reicht nicht zum Kommentieren
    await ok(
      send('PUT', `/api/pages/${p.id}/access`, users.kevin, {
        restricted: true,
        grants: [{ subjectType: 'user', subjectId: anna, level: 'read' }],
      }),
    );
    expect(
      (await send('POST', `/api/pages/${p.id}/comments`, users.anna, { body: 'Hallo' })).statusCode,
    ).toBe(403);
    // Seitenverwalter darf fremde Kommentare löschen
    await ok(send('DELETE', `/api/comments/${c}`, users.kevin));
  });
});
