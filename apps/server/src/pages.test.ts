import type {
  PageAccessDto,
  PageDto,
  PageTreeDto,
  PageVersionDetailDto,
  PageVersionDto,
  SearchHitDto,
  TrashItemDto,
} from '@team-app/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { bootstrap } from './bootstrap.js';
import { page } from './db/schema.js';
import { createCollab, type CollabContext } from './lib/collab.js';
import { purgeTrash } from './lib/trash.js';
import { PUBLIC_URL, registerWithTwoFactor, setupTestApp, type TestApp } from './test/helpers.js';

let t: TestApp;
const ws: Record<string, string> = {};
const users = { kevin: '', anna: '', bob: '' };
const ids = { kevin: '', anna: '', bob: '' };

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
  return res.json() as { id: string; level: string; private: boolean };
};
const tree = async (cookie: string, wsId: string) =>
  (await get(`/api/workspaces/${wsId}/pages`, cookie)).json() as PageTreeDto;

beforeAll(async () => {
  t = await setupTestApp({ DATA_DIR: `/tmp/team-app-test-${process.pid}` });
  const link = (await bootstrap(t.db, t.env))!;
  users.kevin = (await registerWithTwoFactor(t, link, 'Kevin')).cookie;
  ids.kevin = ((await get('/api/me', users.kevin)).json() as { user: { id: string } }).user.id;
  const list = (await get('/api/workspaces', users.kevin)).json() as { id: string; name: string }[];
  for (const w of list) ws[w.name] = w.id;

  const invite = async (wsName: string, email: string, name: string) => {
    const res = await send('POST', `/api/workspaces/${ws[wsName]}/members`, users.kevin, {
      email,
      role: 'member',
    });
    const reg = await registerWithTwoFactor(t, (res.json() as { link: string }).link, name);
    const me = (await get('/api/me', reg.cookie)).json() as { user: { id: string } };
    return { cookie: reg.cookie, id: me.user.id };
  };
  const anna = await invite('KEKS ARCHITEKTEN', 'anna@keks.test', 'Anna');
  const bob = await invite('Invention Architekten', 'bob@invention.test', 'Bob');
  users.anna = anna.cookie;
  users.bob = bob.cookie;
  ids.anna = anna.id;
  ids.bob = bob.id;
});
afterAll(async () => {
  await t.close();
});

describe('Seiten', () => {
  let root = '';
  let child = '';

  it('legt Seiten an; Mitglieder sehen sie, andere Workspaces nicht', async () => {
    root = (await create(users.kevin, { workspaceId: ws['KEKS ARCHITEKTEN'], title: 'Handbuch' }))
      .id;
    child = (
      await create(users.kevin, {
        workspaceId: ws['KEKS ARCHITEKTEN'],
        parentId: root,
        title: 'Urlaub',
      })
    ).id;

    const annaTree = await tree(users.anna, ws['KEKS ARCHITEKTEN']!);
    expect(annaTree.pages.map((p) => `${p.title}:${p.level}`).sort()).toEqual([
      'Handbuch:edit',
      'Urlaub:edit',
    ]);
    expect((await get(`/api/pages/${root}`, users.bob)).statusCode).toBe(404);
    expect(
      (await get(`/api/workspaces/${ws['KEKS ARCHITEKTEN']}/pages`, users.bob)).statusCode,
    ).toBe(404);

    const detail = (await get(`/api/pages/${child}`, users.anna)).json() as PageDto;
    expect(detail.crumbs.map((c) => c.title)).toEqual(['Handbuch']);
    expect(detail.createdBy).toBe('Kevin');
  });

  it('ändert Titel und verhindert Schleifen beim Verschieben', async () => {
    expect(
      (await send('PATCH', `/api/pages/${root}`, users.anna, { title: 'Büro-Handbuch' }))
        .statusCode,
    ).toBe(200);
    const loop = await send('POST', `/api/pages/${root}/move`, users.kevin, {
      parentId: child,
      position: 1,
    });
    expect(loop.statusCode).toBe(400);
    // Mitglieder dürfen fremde Seiten nicht umhängen (nur Vollzugriff).
    const move = await send('POST', `/api/pages/${child}/move`, users.anna, {
      parentId: null,
      position: 5,
    });
    expect(move.statusCode).toBe(403);
  });

  it('zeigt persönliche Seiten nur der Besitzerin', async () => {
    const mine = await create(users.anna, {
      workspaceId: ws['KEKS ARCHITEKTEN'],
      private: true,
      title: 'Notizen',
    });
    expect(mine.private).toBe(true);
    expect((await get(`/api/pages/${mine.id}`, users.kevin)).statusCode).toBe(404);
    const kevinTree = await tree(users.kevin, ws['KEKS ARCHITEKTEN']!);
    expect(kevinTree.pages.some((p) => p.id === mine.id)).toBe(false);
  });

  it('schränkt Seiten ein; Unterseiten erben das', async () => {
    const res = await send('PUT', `/api/pages/${root}/access`, users.kevin, {
      restricted: true,
      grants: [],
    });
    expect(res.statusCode).toBe(200);
    expect((await get(`/api/pages/${root}`, users.anna)).statusCode).toBe(404);
    expect((await get(`/api/pages/${child}`, users.anna)).statusCode).toBe(404);
    expect((await get(`/api/pages/${child}`, users.kevin)).statusCode).toBe(200);

    // Anna gezielt Leserecht geben
    await send('PUT', `/api/pages/${root}/access`, users.kevin, {
      restricted: true,
      grants: [{ subjectType: 'user', subjectId: ids.anna, level: 'read' }],
    });
    const detail = (await get(`/api/pages/${child}`, users.anna)).json() as PageDto;
    expect(detail.level).toBe('read');
    expect(
      (await send('PATCH', `/api/pages/${child}`, users.anna, { title: 'x' })).statusCode,
    ).toBe(403);
  });

  it('teilt Seiten mit anderen Workspaces', async () => {
    await send('PUT', `/api/pages/${root}/access`, users.kevin, {
      restricted: false,
      grants: [{ subjectType: 'workspace', subjectId: ws['Invention Architekten'], level: 'read' }],
    });
    const bobTree = await tree(users.bob, ws['Invention Architekten']!);
    expect(bobTree.shared.map((p) => `${p.title}:${p.workspaceName}`).sort()).toEqual([
      'Büro-Handbuch:KEKS ARCHITEKTEN',
      'Urlaub:KEKS ARCHITEKTEN',
    ]);
    expect((await get(`/api/pages/${child}`, users.bob)).statusCode).toBe(200);
    expect((await send('PATCH', `/api/pages/${child}`, users.bob, { title: 'x' })).statusCode).toBe(
      403,
    );

    const access = (await get(`/api/pages/${child}/access`, users.kevin)).json() as PageAccessDto;
    expect(access.grants).toEqual([
      expect.objectContaining({
        name: 'Invention Architekten',
        inheritedFrom: expect.objectContaining({ id: root }),
      }),
    ]);
  });

  it('erlaubt Freigaben nur an Personen aus gemeinsamen Workspaces', async () => {
    const own = await create(users.anna, {
      workspaceId: ws['KEKS ARCHITEKTEN'],
      title: 'Annas Seite',
    });
    expect(own.level).toBe('full');
    const res = await send('PUT', `/api/pages/${own.id}/access`, users.anna, {
      restricted: false,
      grants: [{ subjectType: 'user', subjectId: ids.bob, level: 'edit' }],
    });
    expect(res.statusCode).toBe(400);
  });

  it('legt Seiten in den Papierkorb und stellt sie wieder her', async () => {
    expect((await send('DELETE', `/api/pages/${root}`, users.anna)).statusCode).toBe(403);
    expect((await send('DELETE', `/api/pages/${root}`, users.kevin)).statusCode).toBe(200);
    expect((await get(`/api/pages/${child}`, users.kevin)).statusCode).toBe(404);
    const trash = (
      await get(`/api/workspaces/${ws['KEKS ARCHITEKTEN']}/trash`, users.kevin)
    ).json() as TrashItemDto[];
    expect(trash.map((i) => i.title)).toEqual(['Büro-Handbuch']);

    expect((await send('POST', `/api/pages/${root}/restore`, users.kevin)).statusCode).toBe(200);
    expect((await get(`/api/pages/${child}`, users.kevin)).statusCode).toBe(200);
  });

  it('löscht nach 30 Tagen endgültig', async () => {
    const tmp = await create(users.kevin, { workspaceId: ws['KEKS ARCHITEKTEN'], title: 'Alt' });
    await send('DELETE', `/api/pages/${tmp.id}`, users.kevin);
    expect(await purgeTrash(t.db, t.env.DATA_DIR, new Date(Date.now() + 29 * 86_400_000))).toBe(0);
    expect(await purgeTrash(t.db, t.env.DATA_DIR, new Date(Date.now() + 31 * 86_400_000))).toBe(1);
    const rows = await t.db.select().from(page).where(eq(page.id, tmp.id));
    expect(rows).toHaveLength(0);
  });

  it('lädt Bilder hoch; nur wer die Seite sieht, sieht das Bild', async () => {
    const boundary = '----teamapp';
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="plan.png"\r\nContent-Type: image/png\r\n\r\n`,
      ),
      png,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const up = await t.app.inject({
      method: 'POST',
      url: `/api/pages/${child}/files`,
      headers: {
        cookie: users.kevin,
        origin: PUBLIC_URL,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: body,
    });
    expect(up.statusCode).toBe(201);
    const { url } = up.json() as { url: string };
    const ok = await get(url, users.anna);
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['content-type']).toBe('image/png');
    expect(ok.rawPayload.equals(png)).toBe(true);
    // Bob hat Leserecht über die Freigabe; nach Entzug nicht mehr.
    expect((await get(url, users.bob)).statusCode).toBe(200);
    await send('PUT', `/api/pages/${root}/access`, users.kevin, { restricted: false, grants: [] });
    expect((await get(url, users.bob)).statusCode).toBe(404);
  });

  it('speichert Inhalte, legt Versionen an und findet sie in der Suche', async () => {
    const collab = createCollab(t.db, () => {});
    const conn = await collab.openDirectConnection(child, {
      user: { id: ids.kevin } as CollabContext['user'],
    });
    await conn.transact((doc) => {
      const frag = doc.getXmlFragment('default');
      const p = new Y.XmlElement('paragraph');
      const text = new Y.XmlText();
      text.insert(0, 'Urlaubsanträge bitte bis Februar einreichen.');
      p.insert(0, [text]);
      frag.insert(0, [p]);
    });
    await conn.disconnect();
    // Speichern abwarten
    for (let i = 0; i < 50; i++) {
      const [row] = await t.db
        .select({ text: page.contentText })
        .from(page)
        .where(eq(page.id, child));
      if (row?.text) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const hits = (await get('/api/search?q=urlaubsantr', users.anna)).json() as SearchHitDto[];
    expect(hits.map((h) => h.id)).toContain(child);
    expect((await get('/api/search?q=urlaubsantr', users.bob)).json()).toEqual([]);

    const doc = new Y.Doc();
    const [row] = await t.db.select({ ydoc: page.ydoc }).from(page).where(eq(page.id, child));
    Y.applyUpdate(doc, row!.ydoc!);
    expect(doc.getXmlFragment('default').toString()).toContain('Februar');

    const versions = (
      await get(`/api/pages/${child}/versions`, users.anna)
    ).json() as PageVersionDto[];
    expect(versions).toHaveLength(1);
    expect(versions[0]!.authors).toEqual(['Kevin']);
    const v = (
      await get(`/api/pages/${child}/versions/${versions[0]!.id}`, users.anna)
    ).json() as PageVersionDetailDto;
    expect(JSON.stringify(v.content)).toContain('Februar');

    // Vor dem Wiederherstellen: aktueller Stand gleich letzter Version, keine doppelte.
    const same = await send('POST', `/api/pages/${child}/versions`, users.kevin, {
      versionId: versions[0]!.id,
    });
    expect(same.json()).toEqual({ ok: true, created: false });
    // Dann wird die letzte Version als Stand vor der Wiederherstellung gekennzeichnet.
    const marked = (
      await get(`/api/pages/${child}/versions`, users.anna)
    ).json() as PageVersionDto[];
    expect(marked[0]!.restoredFrom).toBe(versions[0]!.createdAt);
    expect(
      (await send('POST', `/api/pages/${child}/versions`, users.kevin, { versionId: 'gibtsnicht' }))
        .statusCode,
    ).toBe(404);
    // Nach einer Änderung wird der aktuelle Stand als Version gesichert.
    const conn2 = await collab.openDirectConnection(child, {
      user: { id: ids.kevin } as CollabContext['user'],
    });
    await conn2.transact((doc) => {
      const p = new Y.XmlElement('paragraph');
      const text = new Y.XmlText();
      text.insert(0, 'Neuer Absatz');
      p.insert(0, [text]);
      doc.getXmlFragment('default').push([p]);
    });
    // Live-Stand der geöffneten Seite, auch wenn noch nicht gespeichert.
    expect(await collab.snapshot(child, ids.kevin, new Date(versions[0]!.createdAt))).toBe(true);
    expect(await collab.snapshot(child, ids.kevin)).toBe(false);
    await conn2.disconnect();
    const after = (
      await get(`/api/pages/${child}/versions`, users.anna)
    ).json() as PageVersionDto[];
    expect(after.length).toBeGreaterThanOrEqual(2);
    const newest = (
      await get(`/api/pages/${child}/versions/${after[0]!.id}`, users.anna)
    ).json() as PageVersionDetailDto;
    expect(JSON.stringify(newest.content)).toContain('Neuer Absatz');
    expect(newest.restoredFrom).toBe(versions[0]!.createdAt);
    // Ohne Zugriff nicht.
    expect((await send('POST', `/api/pages/${child}/versions`, users.bob)).statusCode).toBe(404);
  });
});
