import type {
  ContactCardDto,
  DatabaseDto,
  ProjectCardDto,
  ProjectOptionDto,
} from '@team-app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap } from './bootstrap.js';
import { isPublicAddress, parseMeta } from './lib/link-preview.js';
import { PUBLIC_URL, registerWithTwoFactor, setupTestApp, type TestApp } from './test/helpers.js';

let t: TestApp;
const ws: Record<string, string> = {};
const users = { kevin: '', bob: '' };

const get = (url: string, cookie: string, headers: Record<string, string> = {}) =>
  t.app.inject({ method: 'GET', url, headers: { cookie, ...headers } });
const send = (method: 'POST' | 'PATCH', url: string, cookie: string, payload?: object) =>
  t.app.inject({ method, url, headers: { cookie, origin: PUBLIC_URL }, payload });

beforeAll(async () => {
  t = await setupTestApp({ DATA_DIR: `/tmp/team-app-test-blocks-${process.pid}` });
  const link = (await bootstrap(t.db, t.env))!;
  users.kevin = (await registerWithTwoFactor(t, link, 'Kevin')).cookie;
  const list = (await get('/api/workspaces', users.kevin)).json() as { id: string; name: string }[];
  for (const w of list) ws[w.name] = w.id;
  const res = await send(
    'POST',
    `/api/workspaces/${ws['Invention Architekten']}/members`,
    users.kevin,
    {
      email: 'bob@invention.test',
      role: 'member',
    },
  );
  users.bob = (await registerWithTwoFactor(t, (res.json() as { link: string }).link, 'Bob')).cookie;
});
afterAll(async () => {
  await t.close();
});

describe('Link-Vorschau', () => {
  it('liest Open-Graph-Daten und Titel', () => {
    const html = `<html><head><title>Fallback &amp; Titel</title>
      <meta property="og:title" content="Holzbau im Bestand" />
      <meta name="description" content="Beschreibung &uuml;ber Holz">
      <meta property='og:image' content='/bilder/vorschau.jpg'>
      <meta property="og:site_name" content="Baunetz"></head></html>`;
    const m = parseMeta(html, new URL('https://www.example.org/artikel/1'));
    expect(m.title).toBe('Holzbau im Bestand');
    expect(m.description).toBe('Beschreibung über Holz');
    expect(m.image).toBe('https://www.example.org/bilder/vorschau.jpg');
    expect(m.siteName).toBe('Baunetz');
    expect(parseMeta('<title>Nur &quot;Titel&quot;</title>', new URL('https://a.de')).title).toBe(
      'Nur "Titel"',
    );
  });

  it('erkennt interne Adressen', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '192.168.1.20',
      '172.20.0.1',
      '169.254.169.254',
      '::1',
      'fd00::1',
      '::ffff:10.0.0.1',
    ]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    for (const ip of ['93.184.216.34', '2606:4700::1111'])
      expect(isPublicAddress(ip), ip).toBe(true);
  });

  it('lehnt interne Ziele und fremde Protokolle ab', async () => {
    for (const url of [
      'http://127.0.0.1/',
      'http://localhost:3000/api/me',
      'http://192.168.1.10/',
      'http://[::1]/',
      'file:///etc/passwd',
      'http://nas.local/',
      'http://example.org:22/',
    ]) {
      const res = await get(`/api/link-preview?url=${encodeURIComponent(url)}`, users.kevin);
      expect(res.statusCode, url).toBe(400);
    }
  });

  it('nur für angemeldete Personen', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/link-preview?url=example.org' });
    expect(res.statusCode).toBe(401);
  });
});

describe('Kontakt-Block', () => {
  let contact = '';
  let wiki = '';
  it('bietet Kontakte mit Firma und Funktion an', async () => {
    const W = ws['KEKS ARCHITEKTEN']!;
    const k = (await get(`/api/workspaces/${W}/modules/kontakte`, users.kevin)).json() as {
      id: string;
    };
    const d = (await get(`/api/databases/${k.id}`, users.kevin)).json() as DatabaseDto;
    const f = (name: string) => d.fields.find((x) => x.name === name)!.id;
    const row = await send('POST', `/api/databases/${k.id}/rows`, users.kevin, {
      title: 'Jana Hartmann',
      values: {
        [f('Firma')]: 'Ing.-Büro Hartmann',
        [f('Funktion')]: 'Tragwerksplanung',
        [f('E-Mail')]: 'jana@hartmann.test',
      },
    });
    expect(row.statusCode, row.body).toBe(201);
    contact = (row.json() as { id: string }).id;
    wiki = (
      (
        await send('POST', '/api/pages', users.kevin, { workspaceId: W, title: 'Notizen' })
      ).json() as {
        id: string;
      }
    ).id;

    const opts = (
      await get(`/api/pages/${wiki}/contact-options?q=hart`, users.kevin)
    ).json() as ContactCardDto[];
    expect(opts.map((o) => o.name)).toEqual(['Jana Hartmann']);
    expect(opts[0]).toMatchObject({ firma: 'Ing.-Büro Hartmann', funktion: 'Tragwerksplanung' });

    const card = (await get(`/api/contacts/${contact}`, users.kevin)).json() as ContactCardDto;
    expect(card).toMatchObject({ name: 'Jana Hartmann', email: 'jana@hartmann.test' });
  });

  it('Kontaktbild: nur Bilder dieses Eintrags, auf der Karte als URL', async () => {
    const card0 = (await get(`/api/contacts/${contact}`, users.kevin)).json() as ContactCardDto;
    expect(card0.image).toBeNull();
    const dbId = card0.databaseId!;
    const d = (await get(`/api/databases/${dbId}`, users.kevin)).json() as DatabaseDto;
    const bild = d.fields.find((x) => x.name === 'Bild')!;
    expect(bild.type).toBe('image');
    const boundary = '----teamapp';
    const upload = (pageId: string, mime: string) =>
      t.app.inject({
        method: 'POST',
        url: `/api/pages/${pageId}/files`,
        headers: {
          cookie: users.kevin,
          origin: PUBLIC_URL,
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload: Buffer.concat([
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="foto"\r\nContent-Type: ${mime}\r\n\r\n`,
          ),
          Buffer.from('bild'),
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]),
      });
    const set = (fileId: string) =>
      send('PATCH', `/api/databases/${dbId}/rows/${contact}`, users.kevin, {
        values: { [bild.id]: fileId },
      });
    // Datei einer anderen Seite oder kein Bild: abgelehnt
    const other = (await upload(wiki, 'image/png')).json() as { id: string };
    expect((await set(other.id)).statusCode).toBe(400);
    const pdf = (await upload(contact, 'application/pdf')).json() as { id: string };
    expect((await set(pdf.id)).statusCode).toBe(400);
    const img = (await upload(contact, 'image/jpeg')).json() as { id: string; url: string };
    expect((await set(img.id)).statusCode).toBe(200);
    const card = (await get(`/api/contacts/${contact}`, users.kevin)).json() as ContactCardDto;
    expect(card.image).toBe(img.url);
  });

  it('zeigt fremden Workspaces nichts', async () => {
    expect((await get(`/api/contacts/${contact}`, users.bob)).statusCode).toBe(404);
    // Normale Seiten sind keine Kontakte.
    expect((await get(`/api/contacts/${wiki}`, users.kevin)).statusCode).toBe(404);
  });
});

describe('Projekt-Block', () => {
  it('Projekte haben ein festes Feld Hauptbild', async () => {
    const W = ws['KEKS ARCHITEKTEN']!;
    const p = (await get(`/api/workspaces/${W}/modules/projekte`, users.kevin)).json() as {
      id: string;
    };
    const d = (await get(`/api/databases/${p.id}`, users.kevin)).json() as DatabaseDto;
    const f = d.fields.find((x) => x.key === 'hauptbild');
    expect(f).toMatchObject({ name: 'Hauptbild', type: 'image', locked: true });
  });

  it('bietet Projekte an und zeigt Hauptbild, Status und Felder', async () => {
    const W = ws['KEKS ARCHITEKTEN']!;
    const p = (await get(`/api/workspaces/${W}/modules/projekte`, users.kevin)).json() as {
      id: string;
    };
    const d = (await get(`/api/databases/${p.id}`, users.kevin)).json() as DatabaseDto;
    const f = (key: string) => d.fields.find((x) => x.key === key)!.id;
    const row = await send('POST', `/api/databases/${p.id}/rows`, users.kevin, {
      title: 'Wohnhaus am Hang',
      values: { [f('nummer')]: '2604', [f('status')]: 'laufend', [f('ort')]: 'Freiburg' },
    });
    expect(row.statusCode, row.body).toBe(201);
    const id = (row.json() as { id: string }).id;
    const wiki = (
      (
        await send('POST', '/api/pages', users.kevin, { workspaceId: W, title: 'Projektnotiz' })
      ).json() as { id: string }
    ).id;

    const opts = (
      await get(`/api/pages/${wiki}/project-options?q=hang`, users.kevin)
    ).json() as ProjectOptionDto[];
    expect(opts).toEqual([
      expect.objectContaining({ id, name: 'Wohnhaus am Hang', nummer: '2604', image: null }),
    ]);

    const boundary = '----teamapp';
    const up = await t.app.inject({
      method: 'POST',
      url: `/api/pages/${id}/files`,
      headers: {
        cookie: users.kevin,
        origin: PUBLIC_URL,
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="ansicht"\r\nContent-Type: image/jpeg\r\n\r\n`,
        ),
        Buffer.from('bild'),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
    const img = up.json() as { id: string; url: string };
    const set = await send('PATCH', `/api/databases/${p.id}/rows/${id}`, users.kevin, {
      values: { [f('hauptbild')]: img.id },
    });
    expect(set.statusCode, set.body).toBe(200);

    const card = (await get(`/api/projects/${id}`, users.kevin)).json() as ProjectCardDto;
    expect(card).toMatchObject({ name: 'Wohnhaus am Hang', nummer: '2604', image: img.url });
    expect(card.databaseId).toBe(p.id);
    expect(card.fields.map((x) => x.key)).toEqual([
      'status',
      'leitung',
      'bauherr',
      'ort',
      'beginn',
      'ende',
    ]);
    expect(card.cells[f('status')]).toEqual({ t: 'select', v: ['laufend'] });
    expect(card.cells[f('ort')]).toMatchObject({ t: 'text', v: 'Freiburg' });

    // Fremde Workspaces sehen nichts, normale Seiten sind keine Projekte.
    expect((await get(`/api/projects/${id}`, users.bob)).statusCode).toBe(404);
    expect((await get(`/api/projects/${wiki}`, users.kevin)).statusCode).toBe(404);
  });
});

describe('Video-Dateien', () => {
  it('nimmt Videos an und liefert Teilbereiche', async () => {
    const W = ws['KEKS ARCHITEKTEN']!;
    const p = (
      (await send('POST', '/api/pages', users.kevin, { workspaceId: W, title: 'Film' })).json() as {
        id: string;
      }
    ).id;
    const boundary = '----teamapp';
    const video = Buffer.alloc(30 * 1024 * 1024, 7); // größer als die 25-MB-Grenze für andere Dateien
    const body = (mime: string, data: Buffer) =>
      Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="rundgang"\r\nContent-Type: ${mime}\r\n\r\n`,
        ),
        data,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
    const upload = (mime: string, data: Buffer) =>
      t.app.inject({
        method: 'POST',
        url: `/api/pages/${p}/files`,
        headers: {
          cookie: users.kevin,
          origin: PUBLIC_URL,
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload: body(mime, data),
      });
    const big = await upload('application/pdf', video);
    expect(big.statusCode).toBe(413);
    const up = await upload('video/mp4', video);
    expect(up.statusCode, up.body).toBe(201);
    const { url, size } = up.json() as { url: string; size: number };
    expect(size).toBe(video.length);
    const full = await get(url, users.kevin);
    expect(full.headers['content-type']).toBe('video/mp4');
    expect(full.headers['accept-ranges']).toBe('bytes');
    const part = await get(url, users.kevin, { range: 'bytes=100-199' });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 100-199/${video.length}`);
    expect(part.rawPayload.length).toBe(100);
    expect((await get(url, users.kevin, { range: `bytes=${video.length + 5}-` })).statusCode).toBe(
      416,
    );
  });
});
