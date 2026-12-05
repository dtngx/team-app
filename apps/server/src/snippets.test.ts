import type { PageTreeDto, SnippetDto } from '@team-app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap } from './bootstrap.js';
import { PUBLIC_URL, registerWithTwoFactor, setupTestApp, type TestApp } from './test/helpers.js';

let t: TestApp;
let kevin = '';
let anna = '';
let bob = '';
let W = '';

const get = (url: string, cookie: string) =>
  t.app.inject({ method: 'GET', url, headers: { cookie } });
const send = (method: 'POST' | 'PATCH', url: string, cookie: string, payload?: object) =>
  t.app.inject({ method, url, headers: { cookie, origin: PUBLIC_URL }, payload });

beforeAll(async () => {
  t = await setupTestApp({ DATA_DIR: `/tmp/team-app-test-snippets-${process.pid}` });
  const link = (await bootstrap(t.db, t.env))!;
  kevin = (await registerWithTwoFactor(t, link, 'Kevin')).cookie;
  const list = (await get('/api/workspaces', kevin)).json() as { id: string; name: string }[];
  W = list.find((w) => w.name === 'KEKS ARCHITEKTEN')!.id;
  const inv = await send('POST', `/api/workspaces/${W}/members`, kevin, {
    email: 'anna@keks.test',
    role: 'member',
  });
  anna = (await registerWithTwoFactor(t, (inv.json() as { link: string }).link, 'Anna')).cookie;
  const other = list.find((w) => w.name === 'studio T')!.id;
  const inv2 = await send('POST', `/api/workspaces/${other}/members`, kevin, {
    email: 'bob@studio-t.test',
    role: 'member',
  });
  bob = (await registerWithTwoFactor(t, (inv2.json() as { link: string }).link, 'Bob')).cookie;
});
afterAll(async () => {
  await t.close();
});

describe('Snippets', () => {
  it('privat anlegen, teilen, Inhalt als JSON und Text', async () => {
    const content = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Rückfrage' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Bitte ' },
            { type: 'text', text: 'bis Freitag', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' senden.' },
          ],
        },
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: false },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Pläne' }] }],
            },
          ],
        },
      ],
    };
    const res = await send('POST', '/api/snippets', kevin, {
      workspaceId: W,
      title: 'Rückfrage Bauherr',
      content,
    });
    expect(res.statusCode).toBe(201);
    const { id } = res.json() as { id: string };

    // Privat: nur Kevin
    let mine = (await get('/api/snippets', kevin)).json() as SnippetDto[];
    expect(mine.map((s) => s.title)).toEqual(['Rückfrage Bauherr']);
    expect(mine[0]!.shared).toBe(false);
    expect(mine[0]!.text).toContain('Bitte bis Freitag senden.');
    expect((await get('/api/snippets', anna)).json()).toEqual([]);
    expect((await get(`/api/snippets/${id}/content`, anna)).statusCode).toBe(404);

    const body = (await get(`/api/snippets/${id}/content`, kevin)).json() as {
      json: typeof content;
    };
    expect(body.json).toEqual(content);

    // Nicht im Seitenbaum
    const tree = (await get(`/api/workspaces/${W}/pages`, kevin)).json() as PageTreeDto;
    expect(JSON.stringify(tree)).not.toContain(id);

    // Teilen: Anna sieht und darf bearbeiten, Bob (anderer Workspace) nicht
    expect(
      (await send('PATCH', `/api/snippets/${id}/share`, anna, { shared: true })).statusCode,
    ).toBe(404);
    expect(
      (await send('PATCH', `/api/snippets/${id}/share`, kevin, { shared: true })).statusCode,
    ).toBe(200);
    const hers = (await get('/api/snippets', anna)).json() as SnippetDto[];
    expect(hers).toHaveLength(1);
    expect(hers[0]!.shared).toBe(true);
    expect(hers[0]!.canEdit).toBe(true);
    expect((await get('/api/snippets', bob)).json()).toEqual([]);

    // Aus Text, keine Unterseiten
    const plain = await send('POST', '/api/snippets', anna, {
      workspaceId: W,
      title: 'Gruß',
      text: 'Viele Grüße\nAnna',
    });
    expect(plain.statusCode).toBe(201);
    const pid = (plain.json() as { id: string }).id;
    const c2 = (await get(`/api/snippets/${pid}/content`, anna)).json() as { text: string };
    expect(c2.text).toBe('Viele Grüße\nAnna');
    const sub = await send('POST', '/api/pages', anna, { workspaceId: W, parentId: pid });
    expect(sub.statusCode).toBe(400);
    expect(
      (await send('POST', '/api/snippets', bob, { workspaceId: W, title: 'x' })).statusCode,
    ).toBe(404);
  });
});
