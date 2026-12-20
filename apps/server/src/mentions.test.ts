import type { BacklinkDto, DatabaseDto, MentionOptionDto, NotificationDto } from '@team-app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap } from './bootstrap.js';
import { docMentionKeys, syncMentions } from './lib/mentions.js';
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
const ok = async (p: ReturnType<typeof send>, status = 200) => {
  const res = await p;
  expect(res.statusCode, res.body).toBe(status);
  return res.json() as { id: string };
};
const meId = async (cookie: string) =>
  ((await get('/api/me', cookie)).json() as { user: { id: string } }).user.id;

beforeAll(async () => {
  t = await setupTestApp({ DATA_DIR: `/tmp/team-app-test-mentions-${process.pid}` });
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
  for (const k of ['kevin', 'anna', 'bob'] as const) ids[k] = await meId(users[k]);
});
afterAll(async () => {
  await t.close();
});

describe('@Erwähnungen überall', () => {
  let W = '';
  let wiki = '';
  let projekte = '';
  let row = '';
  const fields: Record<string, string> = {};

  it('bietet Personen mit Leserecht und lesbare Seiten zur Auswahl', async () => {
    W = ws['KEKS ARCHITEKTEN']!;
    wiki = (
      await ok(
        send('POST', '/api/pages', users.kevin, { workspaceId: W, title: 'Bürohandbuch' }),
        201,
      )
    ).id;
    projekte = (
      await ok(
        send('POST', '/api/pages', users.kevin, {
          workspaceId: W,
          title: 'Projekte',
          kind: 'database',
        }),
        201,
      )
    ).id;
    row = (
      await ok(
        send('POST', `/api/databases/${projekte}/rows`, users.kevin, { title: 'Haus am See' }),
        201,
      )
    ).id;

    const all = (
      await get(`/api/pages/${row}/mention-options?q=`, users.kevin)
    ).json() as MentionOptionDto[];
    expect(
      all
        .filter((o) => o.kind === 'person')
        .map((o) => o.name)
        .sort(),
    ).toEqual(['Anna', 'Kevin']);
    const hits = (
      await get(`/api/pages/${row}/mention-options?q=buro`, users.kevin)
    ).json() as MentionOptionDto[];
    expect(hits.map((o) => o.key)).toEqual([`p:${wiki}`]);
    // Bob sieht die Seite nicht und darf keine Auswahl laden.
    expect((await get(`/api/pages/${row}/mention-options`, users.bob)).statusCode).toBe(404);
  });

  it('Felder Zeitraum und Erwähnung, @ in Textzellen mit Benachrichtigung', async () => {
    const add = async (name: string, type: string) =>
      (fields[name] = (
        await ok(
          send('POST', `/api/databases/${projekte}/fields`, users.kevin, { name, type }),
          201,
        )
      ).id);
    await add('Notiz', 'text');
    await add('Bezug', 'mention');
    await add('Bauzeit', 'dateRange');

    await ok(
      send('PATCH', `/api/databases/${projekte}/rows/${row}`, users.kevin, {
        values: {
          [fields.Notiz!]: `@[${ids.anna}] bitte mit @[p:${wiki}] abgleichen`,
          [fields.Bezug!]: [ids.anna, `p:${wiki}`, 'p:gibtsnicht'],
          [fields.Bauzeit!]: '2027-06-30/2027-03-01',
        },
      }),
    );
    const bad = await send('PATCH', `/api/databases/${projekte}/rows/${row}`, users.kevin, {
      values: { [fields.Bauzeit!]: '2027-13' },
    });
    expect(bad.statusCode).toBe(400);

    const d = (await get(`/api/databases/${projekte}`, users.anna)).json() as DatabaseDto;
    const cells = d.rows[0]!.cells;
    expect(cells[fields.Bauzeit!]).toEqual({ t: 'date', v: '2027-03-01', end: '2027-06-30' });
    const note = cells[fields.Notiz!];
    expect(note?.t === 'text' && note.m?.[`p:${wiki}`]?.name).toBe('Bürohandbuch');
    const ref = cells[fields.Bezug!];
    expect(ref?.t === 'mentions' && ref.v.map((r) => r.name)).toEqual(['Anna', 'Bürohandbuch']);

    // Anna wurde zweimal (Text und Feld) erwähnt
    const inbox = (await get('/api/notifications', users.anna)).json() as NotificationDto[];
    expect(inbox.map((n) => n.source)).toEqual(['cell', 'cell']);
    expect(inbox.map((n) => n.excerpt)).toContain(
      'Notiz: @Anna bitte mit @Bürohandbuch abgleichen',
    );
    // Gleicher Text noch einmal: keine neue Benachrichtigung
    await ok(
      send('PATCH', `/api/databases/${projekte}/rows/${row}`, users.kevin, {
        values: { [fields.Notiz!]: `@[${ids.anna}] bitte mit @[p:${wiki}] abgleichen!` },
      }),
    );
    expect(((await get('/api/notifications', users.anna)).json() as unknown[]).length).toBe(2);
  });

  it('zeigt „Erwähnt in“ und erkennt Erwähnungen im Seiteninhalt', async () => {
    const back = (await get(`/api/pages/${wiki}/backlinks`, users.anna)).json() as BacklinkDto[];
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ id: row, database: 'Projekte', via: 'Notiz, Bezug' });

    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'mention', attrs: { id: ids.anna, kind: 'person', label: 'Anna' } },
            { type: 'text', text: ' siehe ' },
            { type: 'pageLink', attrs: { id: row, title: '' } },
          ],
        },
      ],
    };
    const keys = docMentionKeys(doc);
    expect(keys).toEqual([ids.anna, `p:${row}`]);
    await syncMentions(t.db, wiki, 'doc', keys, ids.kevin);
    const inbox = (await get('/api/notifications', users.anna)).json() as NotificationDto[];
    expect(inbox[0]!.source).toBe('page');
    expect(inbox[0]!.page.id).toBe(wiki);
    const toRow = (await get(`/api/pages/${row}/backlinks`, users.kevin)).json() as BacklinkDto[];
    expect(toRow.map((b) => [b.title, b.via])).toEqual([['Bürohandbuch', null]]);

    // Entfernt: Verweis weg
    await syncMentions(t.db, wiki, 'doc', [], ids.kevin);
    expect(
      ((await get(`/api/pages/${row}/backlinks`, users.kevin)).json() as unknown[]).length,
    ).toBe(0);
    // Bob darf die Seite nicht lesen: keine Benachrichtigung
    await syncMentions(t.db, wiki, 'doc', [ids.bob], ids.kevin);
    expect(((await get('/api/notifications', users.bob)).json() as unknown[]).length).toBe(0);
  });

  it('Kommentare können Seiten erwähnen', async () => {
    await ok(
      send('POST', `/api/pages/${row}/comments`, users.kevin, {
        body: `Siehe @[p:${wiki}] und @[${ids.anna}]`,
      }),
      201,
    );
    const list = (await get(`/api/pages/${row}/comments`, users.anna)).json() as {
      mentions: Record<string, { name: string; kind: string }>;
    }[];
    expect(list[0]!.mentions[`p:${wiki}`]).toMatchObject({ name: 'Bürohandbuch', kind: 'page' });
    const inbox = (await get('/api/notifications', users.anna)).json() as NotificationDto[];
    expect(inbox[0]).toMatchObject({ source: 'comment', excerpt: 'Siehe @Bürohandbuch und @Anna' });
  });

  it('legt eine Zeitleiste mit Zeitraumfeld an', async () => {
    const v = await ok(
      send('POST', `/api/databases/${projekte}/views`, users.kevin, {
        name: 'Zeitleiste',
        type: 'timeline',
        config: { dateField: fields.Bauzeit, scale: 'monat' },
      }),
      201,
    );
    const d = (await get(`/api/databases/${projekte}`, users.kevin)).json() as DatabaseDto;
    const view = d.views.find((x) => x.id === v.id)!;
    expect(view.config).toMatchObject({
      dateField: fields.Bauzeit,
      endField: null,
      scale: 'monat',
    });
    // Alte Ansichten bekommen Standardwerte
    expect(d.views[0]!.config.scale).toBe('woche');
    await ok(send('DELETE', `/api/databases/${projekte}/fields/${fields.Bauzeit}`, users.kevin));
    const after = (await get(`/api/databases/${projekte}`, users.kevin)).json() as DatabaseDto;
    expect(after.views.find((x) => x.id === v.id)!.config.dateField).toBeNull();
  });
});

describe('Selbst-Erwähnungen und Aufgaben aus Erwähnungen', () => {
  let W = '';
  let board = '';

  it('benachrichtigt auch, wer sich selbst erwähnt (Canvas, Seite, Zelle)', async () => {
    W = ws['KEKS ARCHITEKTEN']!;
    board = (
      await ok(
        send('POST', '/api/pages', users.anna, {
          workspaceId: W,
          title: 'Skizzen',
          kind: 'canvas',
        }),
        201,
      )
    ).id;
    const before = ((await get('/api/notifications', users.anna)).json() as unknown[]).length;
    await ok(
      send('POST', `/api/pages/${board}/comments`, users.anna, {
        body: `@[${ids.anna}] Fassade nochmal prüfen`,
        anchor: { x: 10, y: 20 },
      }),
      201,
    );
    await syncMentions(t.db, board, 'doc', [ids.anna], ids.anna);
    const inbox = (await get('/api/notifications', users.anna)).json() as NotificationDto[];
    expect(inbox.length).toBe(before + 2);
    expect(inbox[0]!.actor?.id).toBe(ids.anna);
    expect(
      inbox
        .map((n) => n.source)
        .slice(0, 2)
        .sort(),
    ).toEqual(['comment', 'page']);
  });

  it('legt aus einer Erwähnung eine Aufgabe mit Zuständig, Fällig und Quelle an', async () => {
    const res = await ok(
      send('POST', `/api/workspaces/${W}/tasks`, users.anna, {
        title: 'Fassade nochmal prüfen',
        assigneeId: ids.kevin,
        due: '2027-01-15',
        sourceId: board,
      }),
      201,
    );
    const task = res as unknown as { id: string; databaseId: string };
    const d = (await get(`/api/databases/${task.databaseId}`, users.anna)).json() as DatabaseDto;
    expect(d.module).toBe('aufgaben');
    const key = (k: string) => d.fields.find((f) => f.key === k)!.id;
    const row = d.rows.find((r) => r.id === task.id)!;
    expect(row.title).toBe('Fassade nochmal prüfen');
    expect(row.cells[key('status')]).toEqual({ t: 'select', v: ['offen'] });
    expect(row.cells[key('zustaendig')]).toMatchObject({ t: 'refs', v: [{ id: ids.kevin }] });
    expect(row.cells[key('faellig')]).toMatchObject({ t: 'date', v: '2027-01-15' });
    const src = row.cells[key('quelle')];
    expect(src?.t === 'mentions' && src.v.map((r) => r.name)).toEqual(['Skizzen']);
    // Quelle zeigt die Aufgabe unter „Erwähnt in“
    const back = (await get(`/api/pages/${board}/backlinks`, users.anna)).json() as BacklinkDto[];
    expect(back.map((b) => b.id)).toContain(task.id);
  });

  it('prüft Workspace, Zuständige und Quelle', async () => {
    // Bob ist nicht im Workspace
    expect(
      (await send('POST', `/api/workspaces/${W}/tasks`, users.bob, { title: 'x' })).statusCode,
    ).toBe(404);
    // Bob hat keinen Zugriff auf die Aufgaben von KEKS
    expect(
      (
        await send('POST', `/api/workspaces/${W}/tasks`, users.anna, {
          title: 'x',
          assigneeId: ids.bob,
        })
      ).statusCode,
    ).toBe(400);
    // Quelle, die Anna nicht lesen darf
    const other = (
      await ok(
        send('POST', '/api/pages', users.bob, {
          workspaceId: ws['Invention Architekten'],
          title: 'Intern',
        }),
        201,
      )
    ).id;
    expect(
      (
        await send('POST', `/api/workspaces/${W}/tasks`, users.anna, {
          title: 'x',
          sourceId: other,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await send('POST', `/api/workspaces/${W}/tasks`, users.anna, { title: '  ' })).statusCode,
    ).toBe(400);
  });

  it('legt Aufgaben mit mehreren Zuständigen, Priorität, Projekt-KW und Beschreibung an', async () => {
    const res = (await ok(
      send('POST', `/api/workspaces/${W}/tasks`, users.anna, {
        title: 'Detailplanung Treppe',
        description: 'Erste Zeile\nZweite Zeile',
        assigneeIds: [ids.kevin, ids.anna],
        prio: 'hoch',
        status: 'arbeit',
        due: '2027-02-03',
      }),
      201,
    )) as unknown as { id: string; databaseId: string };
    const d = (await get(`/api/databases/${res.databaseId}`, users.anna)).json() as DatabaseDto;
    const key = (k: string) => d.fields.find((f) => f.key === k)!.id;
    const row = d.rows.find((r) => r.id === res.id)!;
    expect(row.cells[key('zustaendig')]).toMatchObject({
      t: 'refs',
      v: expect.arrayContaining([
        expect.objectContaining({ id: ids.kevin }),
        expect.objectContaining({ id: ids.anna }),
      ]),
    });
    expect(row.cells[key('prioritaet')]).toEqual({ t: 'select', v: ['hoch'] });
    expect(row.cells[key('status')]).toEqual({ t: 'select', v: ['arbeit'] });
    // KW folgt der Fälligkeit
    expect(row.cells[key('kw')]).toEqual({ t: 'week', v: '2027-W05' });

    // Kevin bekommt die Zuweisung in den Eingang, Anna (selbst eingetragen) nicht.
    const inbox = (await get('/api/notifications', users.kevin)).json() as NotificationDto[];
    expect(inbox[0]).toMatchObject({ kind: 'task', page: { id: res.id }, actor: { id: ids.anna } });
    const annaInbox = (await get('/api/notifications', users.anna)).json() as NotificationDto[];
    expect(annaInbox.some((n) => n.kind === 'task' && n.page.id === res.id)).toBe(false);

    // Stand abfragen und über den Haken erledigen
    const state = (
      await send('POST', '/api/tasks/state', users.kevin, { ids: [res.id, board] })
    ).json() as { id: string; done: boolean; people: unknown[]; prio: string }[];
    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({ id: res.id, done: false, prio: 'hoch' });
    expect(state[0]!.people).toHaveLength(2);
    await ok(send('POST', `/api/tasks/${res.id}/done`, users.kevin, { done: true }));
    const after = (
      await send('POST', '/api/tasks/state', users.kevin, { ids: [res.id] })
    ).json() as {
      done: boolean;
    }[];
    expect(after[0]!.done).toBe(true);
    // Bob darf die Aufgabe weder sehen noch erledigen
    expect(
      ((await send('POST', '/api/tasks/state', users.bob, { ids: [res.id] })).json() as unknown[])
        .length,
    ).toBe(0);
    expect(
      (await send('POST', `/api/tasks/${res.id}/done`, users.bob, { done: false })).statusCode,
    ).toBe(404);
  });

  it('benachrichtigt bei späterer Zuweisung über das Feld Zuständig', async () => {
    const res = (await ok(
      send('POST', `/api/workspaces/${W}/tasks`, users.kevin, { title: 'Bemusterung' }),
      201,
    )) as unknown as { id: string; databaseId: string };
    const d = (await get(`/api/databases/${res.databaseId}`, users.kevin)).json() as DatabaseDto;
    const who = d.fields.find((f) => f.key === 'zustaendig')!.id;
    await ok(
      send('PATCH', `/api/databases/${res.databaseId}/rows/${res.id}`, users.kevin, {
        values: { [who]: [ids.anna] },
      }),
    );
    const inbox = (await get('/api/notifications', users.anna)).json() as NotificationDto[];
    expect(inbox[0]).toMatchObject({ kind: 'task', page: { id: res.id } });
  });
});
