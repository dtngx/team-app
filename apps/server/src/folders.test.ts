import type { FavoriteDto, PageTreeDto, RecentPageDto } from '@team-app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap } from './bootstrap.js';
import { PUBLIC_URL, registerWithTwoFactor, setupTestApp, type TestApp } from './test/helpers.js';

let t: TestApp;
const ws: Record<string, string> = {};
const users = { kevin: '', anna: '' };

const get = (url: string, cookie: string) =>
  t.app.inject({ method: 'GET', url, headers: { cookie } });
const send = (
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  url: string,
  cookie: string,
  payload?: object,
) => t.app.inject({ method, url, headers: { cookie, origin: PUBLIC_URL }, payload });
const create = async (cookie: string, body: object) => {
  const res = await send('POST', '/api/pages', cookie, body);
  expect(res.statusCode).toBe(201);
  return res.json() as { id: string; kind: string; level: string; private: boolean };
};
const tree = async (cookie: string) =>
  (await get(`/api/workspaces/${ws.keks}/pages`, cookie)).json() as PageTreeDto;
const favorites = async (cookie: string) =>
  (await get('/api/favorites', cookie)).json() as FavoriteDto[];

beforeAll(async () => {
  t = await setupTestApp({ DATA_DIR: `/tmp/team-app-test-${process.pid}` });
  const link = (await bootstrap(t.db, t.env))!;
  users.kevin = (await registerWithTwoFactor(t, link, 'Kevin')).cookie;
  const list = (await get('/api/workspaces', users.kevin)).json() as { id: string; name: string }[];
  ws.keks = list.find((w) => w.name === 'KEKS ARCHITEKTEN')!.id;
  const res = await send('POST', `/api/workspaces/${ws.keks}/members`, users.kevin, {
    email: 'anna@keks.test',
    role: 'member',
  });
  users.anna = (
    await registerWithTwoFactor(t, (res.json() as { link: string }).link, 'Anna')
  ).cookie;
});
afterAll(async () => {
  await t.close();
});

describe('Ordner', () => {
  let folder = '';
  let sub = '';
  let doc = '';

  it('legt Ordner und Unterordner an, auch in „Meine Seiten“', async () => {
    const f = await create(users.kevin, { workspaceId: ws.keks, kind: 'folder', title: 'Büro' });
    expect(f.kind).toBe('folder');
    folder = f.id;
    sub = (
      await create(users.kevin, {
        workspaceId: ws.keks,
        parentId: folder,
        kind: 'folder',
        title: 'Vorlagen',
      })
    ).id;
    const db = await create(users.kevin, {
      workspaceId: ws.keks,
      parentId: sub,
      kind: 'database',
      title: 'Liste',
    });
    const mine = await create(users.kevin, {
      workspaceId: ws.keks,
      private: true,
      kind: 'folder',
      title: 'Privat',
    });
    expect(mine.private).toBe(true);
    const pages = (await tree(users.kevin)).pages;
    expect(pages.find((p) => p.id === sub)?.parentId).toBe(folder);
    expect(pages.find((p) => p.id === db.id)?.parentId).toBe(sub);
    // Anna sieht den Workspace-Ordner, aber nicht Kevins persönlichen.
    const anna = (await tree(users.anna)).pages;
    expect(anna.some((p) => p.id === folder)).toBe(true);
    expect(anna.some((p) => p.id === mine.id)).toBe(false);
  });

  it('verschiebt Seiten in Ordner und benennt Ordner um', async () => {
    doc = (await create(users.anna, { workspaceId: ws.keks, title: 'Telefonliste' })).id;
    const moved = await send('POST', `/api/pages/${doc}/move`, users.anna, {
      parentId: sub,
      position: 1,
    });
    expect(moved.statusCode).toBe(200);
    expect((await tree(users.anna)).pages.find((p) => p.id === doc)?.parentId).toBe(sub);
    expect(
      (await send('PATCH', `/api/pages/${folder}`, users.anna, { title: 'Büroalltag' })).statusCode,
    ).toBe(200);
    // Ordner erscheinen nicht unter „Zuletzt bearbeitet“.
    const recent = (
      await get(`/api/workspaces/${ws.keks}/recent`, users.kevin)
    ).json() as RecentPageDto[];
    expect(recent.some((r) => r.id === folder)).toBe(false);
  });

  it('eingeschränkter Ordner verbirgt seinen Inhalt; fremde Seiten nur mit Vollzugriff verschieben', async () => {
    const other = (await create(users.kevin, { workspaceId: ws.keks, title: 'Kevins Seite' })).id;
    // Anna hat an Kevins Seite nur „Bearbeiten“: kein Verschieben.
    expect(
      (await send('POST', `/api/pages/${other}/move`, users.anna, { parentId: sub, position: 2 }))
        .statusCode,
    ).toBe(403);
    await send('PUT', `/api/pages/${folder}/access`, users.kevin, { restricted: true, grants: [] });
    const anna = (await tree(users.anna)).pages;
    expect(anna.some((p) => p.id === folder || p.id === sub)).toBe(false);
    // Annas eigene Seite darin bleibt für sie sichtbar (Ersteller = Vollzugriff).
    expect(anna.some((p) => p.id === doc)).toBe(true);
    await send('PUT', `/api/pages/${folder}/access`, users.kevin, {
      restricted: false,
      grants: [],
    });
  });
});

describe('Favoriten', () => {
  it('heftet an, sortiert und löst je Person', async () => {
    const a = (await create(users.kevin, { workspaceId: ws.keks, title: 'A' })).id;
    const b = (await create(users.kevin, { workspaceId: ws.keks, title: 'B' })).id;
    expect((await send('PUT', `/api/favorites/${a}`, users.kevin, {})).statusCode).toBe(200);
    expect((await send('PUT', `/api/favorites/${b}`, users.kevin, {})).statusCode).toBe(200);
    // erneutes Anheften ändert die Reihenfolge nicht
    await send('PUT', `/api/favorites/${a}`, users.kevin, {});
    expect((await favorites(users.kevin)).map((f) => f.title)).toEqual(['A', 'B']);
    await send('PUT', `/api/favorites/${b}`, users.kevin, { position: 0 });
    const list = await favorites(users.kevin);
    expect(list.map((f) => f.title)).toEqual(['B', 'A']);
    expect(list[0]!.workspaceName).toBe('KEKS ARCHITEKTEN');
    // Favoriten sind persönlich
    expect(await favorites(users.anna)).toEqual([]);
    await send('DELETE', `/api/favorites/${a}`, users.kevin);
    expect((await favorites(users.kevin)).map((f) => f.title)).toEqual(['B']);
  });

  it('zeigt nur Seiten mit Leserecht und keine im Papierkorb', async () => {
    const p = (await create(users.kevin, { workspaceId: ws.keks, title: 'Intern' })).id;
    const q = (await create(users.kevin, { workspaceId: ws.keks, title: 'Weg' })).id;
    await send('PUT', `/api/favorites/${p}`, users.anna, {});
    await send('PUT', `/api/favorites/${q}`, users.anna, {});
    expect((await favorites(users.anna)).length).toBe(2);
    await send('PUT', `/api/pages/${p}/access`, users.kevin, { restricted: true, grants: [] });
    await send('DELETE', `/api/pages/${q}`, users.kevin);
    expect(await favorites(users.anna)).toEqual([]);
    // Ohne Leserecht kann man nicht anheften.
    expect((await send('PUT', `/api/favorites/${p}`, users.anna, {})).statusCode).toBe(404);
    // Wieder sichtbar: der Favorit ist noch da.
    await send('PUT', `/api/pages/${p}/access`, users.kevin, { restricted: false, grants: [] });
    expect((await favorites(users.anna)).map((f) => f.title)).toEqual(['Intern']);
  });
});
