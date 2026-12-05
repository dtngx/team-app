import type { CommentDto, PageVersionDto, SearchHitDto } from '@team-app/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap } from './bootstrap.js';
import { page } from './db/schema.js';
import { createCollab, type CollabContext } from './lib/collab.js';
import { PUBLIC_URL, registerWithTwoFactor, setupTestApp, type TestApp } from './test/helpers.js';

let t: TestApp;
let kevin = '';
let kevinId = '';
let bob = '';
let W = '';

const get = (url: string, cookie: string) =>
  t.app.inject({ method: 'GET', url, headers: { cookie } });
const send = (method: 'POST' | 'PUT', url: string, cookie: string, payload?: object) =>
  t.app.inject({ method, url, headers: { cookie, origin: PUBLIC_URL }, payload });
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

beforeAll(async () => {
  t = await setupTestApp({ DATA_DIR: `/tmp/team-app-test-canvas-${process.pid}` });
  const link = (await bootstrap(t.db, t.env))!;
  kevin = (await registerWithTwoFactor(t, link, 'Kevin')).cookie;
  kevinId = ((await get('/api/me', kevin)).json() as { user: { id: string } }).user.id;
  const list = (await get('/api/workspaces', kevin)).json() as { id: string; name: string }[];
  W = list.find((w) => w.name === 'KEKS ARCHITEKTEN')!.id;
  const inv = await send(
    'POST',
    `/api/workspaces/${list.find((w) => w.name === 'studio T')!.id}/members`,
    kevin,
    {
      email: 'bob@studio-t.test',
      role: 'member',
    },
  );
  bob = (await registerWithTwoFactor(t, (inv.json() as { link: string }).link, 'Bob')).cookie;
});
afterAll(async () => {
  await t.close();
});

describe('Canvas', () => {
  it('ist eine Seitenart ohne Unterseiten', async () => {
    const res = await send('POST', '/api/pages', kevin, {
      workspaceId: W,
      kind: 'canvas',
      title: 'Entwurf',
    });
    expect(res.statusCode).toBe(201);
    const { id, kind } = res.json() as { id: string; kind: string };
    expect(kind).toBe('canvas');
    const sub = await send('POST', '/api/pages', kevin, { workspaceId: W, parentId: id });
    expect(sub.statusCode).toBe(400);
    const other = await send('POST', '/api/pages', kevin, { workspaceId: W, title: 'Notizen' });
    const move = await send(
      'POST',
      `/api/pages/${(other.json() as { id: string }).id}/move`,
      kevin,
      {
        parentId: id,
        position: 0,
      },
    );
    expect(move.statusCode).toBe(400);
  });

  it('speichert Texte für die Suche, ohne Versionen', async () => {
    const { id } = (
      await send('POST', '/api/pages', kevin, { workspaceId: W, kind: 'canvas', title: 'Skizze' })
    ).json() as { id: string };
    const collab = createCollab(t.db, () => {});
    const conn = await collab.openDirectConnection(id, {
      user: { id: kevinId } as CollabContext['user'],
    });
    await conn.transact((doc) => {
      const els = doc.getMap('elements');
      els.set('a', { id: 'a', type: 'text', text: 'Unterzug prüfen', version: 1 });
      els.set('b', { id: 'b', type: 'text', text: 'Gelöscht', version: 2, isDeleted: true });
      els.set('c', { id: 'c', type: 'rectangle', version: 1 });
    });
    await conn.disconnect();
    for (let i = 0; i < 50; i++) {
      const [row] = await t.db.select({ text: page.contentText }).from(page).where(eq(page.id, id));
      if (row?.text) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const [row] = await t.db.select({ text: page.contentText }).from(page).where(eq(page.id, id));
    expect(row?.text).toBe('Unterzug prüfen');
    const hits = (await get('/api/search?q=unterzug', kevin)).json() as SearchHitDto[];
    expect(hits.map((h) => h.id)).toContain(id);
    const versions = (await get(`/api/pages/${id}/versions`, kevin)).json() as PageVersionDto[];
    expect(versions).toHaveLength(0);
  });

  it('Vorschaubild: nur PNG, nur mit Recht', async () => {
    const { id } = (
      await send('POST', '/api/pages', kevin, { workspaceId: W, kind: 'canvas' })
    ).json() as { id: string };
    const put = (body: Buffer, type = 'image/png', cookie = kevin) =>
      t.app.inject({
        method: 'PUT',
        url: `/api/pages/${id}/preview`,
        headers: { cookie, origin: PUBLIC_URL, 'content-type': type },
        payload: body,
      });
    expect((await get(`/api/pages/${id}/preview`, kevin)).statusCode).toBe(404);
    expect((await put(Buffer.from('<svg/>'))).statusCode).toBe(400);
    expect((await put(PNG, 'image/png', bob)).statusCode).toBe(404);
    expect((await put(PNG)).statusCode).toBe(200);
    const res = await get(`/api/pages/${id}/preview`, kevin);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.rawPayload.equals(PNG)).toBe(true);
    expect((await get(`/api/pages/${id}/preview`, bob)).statusCode).toBe(404);

    // Normale Seite: keine Vorschau
    const { id: plain } = (await send('POST', '/api/pages', kevin, { workspaceId: W })).json() as {
      id: string;
    };
    const res2 = await t.app.inject({
      method: 'PUT',
      url: `/api/pages/${plain}/preview`,
      headers: { cookie: kevin, origin: PUBLIC_URL, 'content-type': 'image/png' },
      payload: PNG,
    });
    expect(res2.statusCode).toBe(400);
  });

  it('Kommentare an Stellen im Canvas, mit Antworten', async () => {
    const { id } = (
      await send('POST', '/api/pages', kevin, { workspaceId: W, kind: 'canvas', title: 'Pins' })
    ).json() as { id: string };
    const anchor = { x: 10, y: 20, w: 300, h: 120, elements: ['a', 'b'] };
    const root = await send('POST', `/api/pages/${id}/comments`, kevin, {
      body: `Bitte prüfen @[${kevinId}]`,
      anchor,
    });
    expect(root.statusCode).toBe(201);
    const rootId = (root.json() as { id: string }).id;
    const reply = await send('POST', `/api/pages/${id}/comments`, kevin, {
      body: 'Erledigt',
      parentId: rootId,
    });
    expect(reply.statusCode).toBe(201);
    // Antwort auf eine Antwort und Ort an einer Antwort sind nicht erlaubt.
    const nested = await send('POST', `/api/pages/${id}/comments`, kevin, {
      body: 'x',
      parentId: (reply.json() as { id: string }).id,
    });
    expect(nested.statusCode).toBe(400);
    expect(
      (
        await send('POST', `/api/pages/${id}/comments`, kevin, {
          body: 'x',
          parentId: rootId,
          anchor,
        })
      ).statusCode,
    ).toBe(400);
    const list = (await get(`/api/pages/${id}/comments`, kevin)).json() as CommentDto[];
    expect(list).toHaveLength(2);
    expect(list[0]!.anchor).toEqual(anchor);
    expect(list[1]!.parentId).toBe(rootId);

    // Normale Seiten haben keine Orte.
    const { id: plain } = (await send('POST', '/api/pages', kevin, { workspaceId: W })).json() as {
      id: string;
    };
    expect(
      (await send('POST', `/api/pages/${plain}/comments`, kevin, { body: 'x', anchor })).statusCode,
    ).toBe(400);

    // Faden löschen entfernt die Antworten.
    await t.app.inject({
      method: 'DELETE',
      url: `/api/comments/${rootId}`,
      headers: { cookie: kevin, origin: PUBLIC_URL },
    });
    expect((await get(`/api/pages/${id}/comments`, kevin)).json()).toEqual([]);
  });
});
