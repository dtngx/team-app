import type { PageDto, TrashItemDto } from '@team-app/shared';
import { eq } from 'drizzle-orm';
import * as Y from 'yjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap } from './bootstrap.js';
import { page } from './db/schema.js';
import { DRAFT_TTL_MS, sweepDrafts } from './lib/drafts.js';
import { jsonToYdoc } from './lib/ydoc.js';
import { PUBLIC_URL, registerWithTwoFactor, setupTestApp, type TestApp } from './test/helpers.js';

let t: TestApp;
let ws = '';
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
  const res = await send('POST', '/api/pages', cookie, { workspaceId: ws, ...body });
  expect(res.statusCode).toBe(201);
  return (res.json() as { id: string }).id;
};
const discard = async (id: string, cookie = users.kevin) => {
  const res = await send('POST', `/api/pages/${id}/discard`, cookie);
  expect(res.statusCode).toBe(200);
  return (res.json() as { discarded: boolean }).discarded;
};
const exists = async (id: string) =>
  (await t.db.select({ id: page.id }).from(page).where(eq(page.id, id))).length > 0;
const setContent = (id: string, content: unknown[]) =>
  t.db
    .update(page)
    .set({ ydoc: Y.encodeStateAsUpdate(jsonToYdoc({ type: 'doc', content } as never)) })
    .where(eq(page.id, id));

beforeAll(async () => {
  t = await setupTestApp({ DATA_DIR: `/tmp/team-app-test-${process.pid}` });
  const link = (await bootstrap(t.db, t.env))!;
  users.kevin = (await registerWithTwoFactor(t, link, 'Kevin')).cookie;
  const list = (await get('/api/workspaces', users.kevin)).json() as { id: string; name: string }[];
  ws = list.find((w) => w.name === 'KEKS ARCHITEKTEN')!.id;
  const res = await send('POST', `/api/workspaces/${ws}/members`, users.kevin, {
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

describe('Seiten-Entwürfe', () => {
  it('verwirft eine neue, unbearbeitete Seite endgültig (nicht im Papierkorb)', async () => {
    const id = await create(users.kevin, { draft: true });
    const dto = (await get(`/api/pages/${id}`, users.kevin)).json() as PageDto;
    expect(dto.draft).toBe(true);
    expect(await discard(id)).toBe(true);
    expect(await exists(id)).toBe(false);
    const trash = (await get(`/api/workspaces/${ws}/trash`, users.kevin)).json() as TrashItemDto[];
    expect(trash.some((x) => x.id === id)).toBe(false);
  });

  it('leere Absätze zählen nicht als Inhalt', async () => {
    const id = await create(users.kevin, { draft: true });
    await setContent(id, [{ type: 'paragraph' }]);
    expect(await discard(id)).toBe(true);
  });

  it('behält Seiten mit Titel, Symbol, Text, Bild oder Kommentar', async () => {
    const titled = await create(users.kevin, { draft: true });
    await send('PATCH', `/api/pages/${titled}`, users.kevin, { title: 'Notizen' });
    const iconed = await create(users.kevin, { draft: true });
    await send('PATCH', `/api/pages/${iconed}`, users.kevin, { icon: 'star' });
    // Titel wieder geleert: trotzdem bearbeitet
    const cleared = await create(users.kevin, { draft: true });
    await send('PATCH', `/api/pages/${cleared}`, users.kevin, { title: 'x' });
    await send('PATCH', `/api/pages/${cleared}`, users.kevin, { title: '' });
    const text = await create(users.kevin, { draft: true });
    await setContent(text, [{ type: 'paragraph', content: [{ type: 'text', text: 'Hallo' }] }]);
    const image = await create(users.kevin, { draft: true });
    await setContent(image, [{ type: 'image', attrs: { src: '/x.png' } }]);
    const commented = await create(users.kevin, { draft: true });
    await send('POST', `/api/pages/${commented}/comments`, users.kevin, { body: 'Bitte prüfen' });
    for (const id of [titled, iconed, cleared, text, image, commented]) {
      expect(await discard(id)).toBe(false);
      expect(await exists(id)).toBe(true);
    }
  });

  it('behält Seiten mit Unterseiten', async () => {
    const id = await create(users.kevin, { draft: true });
    await create(users.kevin, { parentId: id, title: 'Kind' });
    expect(await discard(id)).toBe(false);
  });

  it('verwirft nur eigene Entwürfe, keine normal angelegten Seiten', async () => {
    const normal = await create(users.kevin, {});
    expect(await discard(normal)).toBe(false);
    const kevins = await create(users.kevin, { draft: true });
    const dto = (await get(`/api/pages/${kevins}`, users.anna)).json() as PageDto;
    expect(dto.draft).toBe(false);
    expect(await discard(kevins, users.anna)).toBe(false);
    expect(await exists(kevins)).toBe(true);
  });

  it('Ordner und Canvas: leer verworfen, mit Inhalt behalten', async () => {
    const folder = await create(users.kevin, { kind: 'folder', draft: true });
    expect(await discard(folder)).toBe(true);
    const canvas = await create(users.kevin, { kind: 'canvas', draft: true });
    expect(await discard(canvas)).toBe(true);
    const drawn = await create(users.kevin, { kind: 'canvas', draft: true });
    const doc = new Y.Doc();
    doc.getMap('elements').set('a', { id: 'a', type: 'rectangle' });
    await t.db
      .update(page)
      .set({ ydoc: Y.encodeStateAsUpdate(doc) })
      .where(eq(page.id, drawn));
    expect(await discard(drawn)).toBe(false);
  });
});

describe('Eintrags-Entwürfe', () => {
  let dbId = '';
  let textField = '';
  beforeAll(async () => {
    dbId = await create(users.kevin, { kind: 'database', title: 'Projekte' });
    const res = await send('POST', `/api/databases/${dbId}/fields`, users.kevin, {
      name: 'Notiz',
      type: 'text',
    });
    textField = (res.json() as { id: string }).id;
  });
  const row = async (body: object = {}) => {
    const res = await send('POST', `/api/databases/${dbId}/rows`, users.kevin, {
      draft: true,
      ...body,
    });
    expect(res.statusCode).toBe(201);
    return (res.json() as { id: string }).id;
  };

  it('verwirft einen unbearbeiteten Eintrag, auch mit Vorbelegung der Gruppe', async () => {
    const id = await row({ values: { [textField]: 'Gruppe' } });
    expect(await discard(id)).toBe(true);
    expect(await exists(id)).toBe(false);
  });

  it('behält Einträge, deren Felder oder Titel bearbeitet wurden', async () => {
    const valued = await row();
    await send('PATCH', `/api/databases/${dbId}/rows/${valued}`, users.kevin, {
      values: { [textField]: 'Wichtig' },
    });
    const titled = await row();
    await send('PATCH', `/api/databases/${dbId}/rows/${titled}`, users.kevin, { title: 'Haus A' });
    expect(await discard(valued)).toBe(false);
    expect(await discard(titled)).toBe(false);
  });

  it('Einträge ohne Entwurf-Kennzeichen bleiben', async () => {
    const id = await row({ draft: false });
    expect(await discard(id)).toBe(false);
  });
});

describe('Aufräumen liegen gebliebener Entwürfe', () => {
  it('löscht alte, leere Entwürfe; bearbeitete bleiben und gelten als behalten', async () => {
    const old = await create(users.kevin, { draft: true });
    const fresh = await create(users.kevin, { draft: true });
    const oldText = await create(users.kevin, { draft: true });
    await setContent(oldText, [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }]);
    const past = new Date(Date.now() - DRAFT_TTL_MS - 60_000);
    for (const id of [old, oldText]) {
      await t.db.update(page).set({ createdAt: past }).where(eq(page.id, id));
    }
    const gone = await sweepDrafts(t.db);
    expect(gone.map((g) => g.id)).toContain(old);
    expect(await exists(old)).toBe(false);
    expect(await exists(fresh)).toBe(true);
    expect(await exists(oldText)).toBe(true);
    const [kept] = await t.db.select({ draft: page.draft }).from(page).where(eq(page.id, oldText));
    expect(kept!.draft).toBe(false);
  });
});
