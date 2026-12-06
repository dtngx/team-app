import type { CalendarDto, OutlookMeDto, OutlookWorkspaceDto } from '@team-app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap } from './bootstrap.js';
import { createFakeGraph } from './test/fakeGraph.js';
import { PUBLIC_URL, registerWithTwoFactor, setupTestApp, type TestApp } from './test/helpers.js';

let t: TestApp;
const graph = createFakeGraph();
const ws: Record<string, string> = {};
const users = { kevin: '', anna: '', bob: '' };
const ids = { kevin: '', anna: '', bob: '' };
const KEKS_TENANT = '11111111-aaaa-4bbb-8ccc-000000000001';

const get = (url: string, cookie: string) =>
  t.app.inject({ method: 'GET', url, headers: { cookie } });
const send = (
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  cookie: string,
  payload?: object,
) => t.app.inject({ method, url, headers: { cookie, origin: PUBLIC_URL }, payload });
const meId = async (cookie: string) =>
  ((await get('/api/me', cookie)).json() as { user: { id: string } }).user.id;
const calendar = async (wsId: string, cookie = users.kevin) =>
  (
    await get(`/api/workspaces/${wsId}/calendar?from=2026-12-01&to=2026-12-31`, cookie)
  ).json() as CalendarDto;
const flush = () => t.app.outlook.flush();
const syncAll = async () => {
  await t.app.outlook.syncAll();
  await flush();
};

beforeAll(async () => {
  t = await setupTestApp(
    {
      DATA_DIR: `/tmp/team-app-test-outlook-${process.pid}`,
      MICROSOFT_CLIENT_ID: 'client-id',
      MICROSOFT_CLIENT_SECRET: 'client-secret',
    },
    { graphFetch: graph.fetch },
  );
  const link = (await bootstrap(t.db, t.env))!;
  users.kevin = (await registerWithTwoFactor(t, link, 'Kevin')).cookie;
  await send('POST', '/api/admin/setup/complete', users.kevin);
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
  for (const email of ['anna@keks.test', 'bob@invention.test']) {
    await send('POST', `/api/workspaces/${ws['Büro E2']}/members`, users.kevin, {
      email,
      role: 'member',
    });
  }
  ids.kevin = await meId(users.kevin);
  ids.anna = await meId(users.anna);
  ids.bob = await meId(users.bob);
  graph.mailbox('kevin@keks.test', KEKS_TENANT);
  graph.mailbox('anna@keks.test', KEKS_TENANT);
});
afterAll(async () => {
  await t.close();
});

describe('Outlook-Abgleich', () => {
  it('verbinden: nur Admins, nur Büro-Workspace, mit gültiger Zustimmung', async () => {
    const W = ws['KEKS ARCHITEKTEN']!;
    expect(
      (await send('POST', `/api/workspaces/${W}/outlook/connect`, users.anna)).statusCode,
    ).toBe(403);
    expect(
      (await send('POST', `/api/workspaces/${ws['Büro E2']}/outlook/connect`, users.kevin))
        .statusCode,
    ).toBe(400);

    const res = await send('POST', `/api/workspaces/${W}/outlook/connect`, users.kevin);
    const consent = new URL((res.json() as { url: string }).url);
    expect(consent.pathname).toBe('/organizations/v2.0/adminconsent');
    expect(consent.searchParams.get('redirect_uri')).toBe(`${PUBLIC_URL}/api/outlook/callback`);
    const state = consent.searchParams.get('state')!;

    const callback = (cookie: string, q: string) =>
      get(`/api/outlook/callback?${q}&state=${encodeURIComponent(state)}`, cookie);

    // Fremde Person mit dem Link: abgewiesen.
    expect(
      (await callback(users.anna, `tenant=${KEKS_TENANT}&admin_consent=True`)).headers.location,
    ).toBe('/?outlook=fehler');
    // Abgelehnt bei Microsoft.
    expect((await callback(users.kevin, 'error=access_denied')).headers.location).toBe(
      `/w/${W}/einstellungen?outlook=abgelehnt`,
    );
    // Zustimmung fehlt in Wahrheit (Token wird verweigert).
    expect(
      (await callback(users.kevin, `tenant=${KEKS_TENANT}&admin_consent=True`)).headers.location,
    ).toBe(`/w/${W}/einstellungen?outlook=fehler`);

    graph.consent(KEKS_TENANT);
    expect(
      (await callback(users.kevin, `tenant=${KEKS_TENANT}&admin_consent=True`)).headers.location,
    ).toBe(`/w/${W}/einstellungen?outlook=verbunden`);

    const status = (
      await get(`/api/workspaces/${W}/outlook`, users.kevin)
    ).json() as OutlookWorkspaceDto;
    expect(status.connection?.tenantId).toBe(KEKS_TENANT);
    expect(status.people.map((p) => [p.name, p.status])).toEqual([
      ['Anna', 'ok'],
      ['Kevin', 'ok'],
    ]);
    const bob = (await get('/api/me/outlook', users.bob)).json() as OutlookMeDto;
    expect(bob).toEqual({ enabled: true, mailbox: null });
  });

  it('Outlook → App: neue Termine, privat nur als „Privat“', async () => {
    const W = ws['KEKS ARCHITEKTEN']!;
    graph.put('kevin@keks.test', {
      id: 'k1',
      subject: 'Bauherrengespräch',
      start: { dateTime: '2026-12-09T08:00:00.0000000', timeZone: 'UTC' },
      end: { dateTime: '2026-12-09T09:00:00.0000000', timeZone: 'UTC' },
      location: { displayName: 'Büro' },
      body: { contentType: 'text', content: 'Unterlagen mitbringen\r\n' },
    });
    graph.put('kevin@keks.test', {
      id: 'k2',
      subject: 'Arzt',
      sensitivity: 'private',
      start: { dateTime: '2026-12-10T07:00:00.0000000', timeZone: 'UTC' },
      end: { dateTime: '2026-12-10T08:00:00.0000000', timeZone: 'UTC' },
      location: { displayName: 'Praxis' },
    });
    graph.put('kevin@keks.test', {
      id: 'k3',
      subject: 'Messe',
      isAllDay: true,
      start: { dateTime: '2026-12-14T00:00:00.0000000', timeZone: 'UTC' },
      end: { dateTime: '2026-12-16T00:00:00.0000000', timeZone: 'UTC' },
    });
    await syncAll();

    const cal = await calendar(W, users.anna);
    const byTitle = new Map(cal.events.map((e) => [e.title, e]));
    const talk = byTitle.get('Bauherrengespräch')!;
    expect(talk).toMatchObject({
      start: '2026-12-09T08:00:00.000Z',
      location: 'Büro',
      note: 'Unterlagen mitbringen',
      outlook: true,
      readOnly: false,
      createdBy: { id: ids.kevin, name: 'Kevin' },
    });
    const priv = byTitle.get('Privat')!;
    expect(priv).toMatchObject({ location: '', note: '', readOnly: true, canEdit: false });
    expect(
      (
        await send('PUT', `/api/events/${priv.id}`, users.kevin, {
          title: 'x',
          start: priv.start,
          end: priv.end,
        })
      ).statusCode,
    ).toBe(403);
    // Ganztägig: Mitternacht in Berlin.
    expect(byTitle.get('Messe')).toMatchObject({
      allDay: true,
      start: '2026-12-13T23:00:00.000Z',
      end: '2026-12-15T23:00:00.000Z',
    });

    // Zweiter Lauf ohne Änderung: nichts doppelt.
    await syncAll();
    expect((await calendar(W)).events).toHaveLength(3);
  });

  it('App → Outlook: Kopien bei Ersteller und Teilnehmenden, ohne Doppel beim Rückweg', async () => {
    const E2 = ws['Büro E2']!;
    const res = await send('POST', `/api/workspaces/${E2}/events`, users.anna, {
      title: 'Jour fixe',
      start: '2026-12-11T10:00:00+01:00',
      end: '2026-12-11T11:00:00+01:00',
      location: 'Besprechung groß',
      attendees: [ids.kevin, ids.bob],
    });
    const id = (res.json() as { id: string }).id;
    await flush();
    const annaCopy = graph.events('anna@keks.test').find((e) => e.subject === 'Jour fixe')!;
    const kevinCopy = graph.events('kevin@keks.test').find((e) => e.subject === 'Jour fixe')!;
    expect(annaCopy.start).toEqual({ dateTime: '2026-12-11T09:00:00.0000000', timeZone: 'UTC' });
    expect(kevinCopy.location).toEqual({ displayName: 'Besprechung groß' });

    await syncAll();
    expect((await calendar(E2)).events.filter((e) => e.title === 'Jour fixe')).toHaveLength(1);
    expect((await calendar(ws['KEKS ARCHITEKTEN']!)).events).toHaveLength(3);
    expect((await calendar(E2)).events[0]!.outlook).toBe(true);

    // Ändern und Kevin austragen.
    await send('PUT', `/api/events/${id}`, users.anna, {
      title: 'Jour fixe Büro E2',
      start: '2026-12-11T10:00:00+01:00',
      end: '2026-12-11T11:30:00+01:00',
      attendees: [ids.bob],
    });
    await flush();
    expect(graph.events('anna@keks.test').find((e) => e.id === annaCopy.id)).toMatchObject({
      subject: 'Jour fixe Büro E2',
      end: { dateTime: '2026-12-11T10:30:00.0000000', timeZone: 'UTC' },
    });
    expect(graph.events('kevin@keks.test').find((e) => e.id === kevinCopy.id)).toBeUndefined();

    // In Outlook verschoben (Ersteller): App übernimmt.
    graph.put('anna@keks.test', {
      id: annaCopy.id,
      start: { dateTime: '2026-12-11T12:00:00.0000000', timeZone: 'UTC' },
      end: { dateTime: '2026-12-11T13:00:00.0000000', timeZone: 'UTC' },
    });
    await syncAll();
    const moved = (await calendar(E2)).events.find((e) => e.id === id)!;
    expect(moved.start).toBe('2026-12-11T12:00:00.000Z');

    // In Outlook gelöscht (Ersteller): auch in der App weg.
    graph.remove('anna@keks.test', annaCopy.id);
    await syncAll();
    expect((await calendar(E2)).events.find((e) => e.id === id)).toBeUndefined();
  });

  it('Löschen in der App löscht die Kopien in Outlook', async () => {
    const W = ws['KEKS ARCHITEKTEN']!;
    const res = await send('POST', `/api/workspaces/${W}/events`, users.kevin, {
      title: 'Wettbewerb Abgabe',
      start: '2026-12-17T14:00:00+01:00',
      end: '2026-12-17T15:00:00+01:00',
      attendees: [ids.anna],
    });
    const id = (res.json() as { id: string }).id;
    await flush();
    expect(graph.events('anna@keks.test').some((e) => e.subject === 'Wettbewerb Abgabe')).toBe(
      true,
    );
    expect((await send('DELETE', `/api/events/${id}`, users.kevin)).statusCode).toBe(200);
    await flush();
    expect(graph.events('anna@keks.test').some((e) => e.subject === 'Wettbewerb Abgabe')).toBe(
      false,
    );
    expect(graph.events('kevin@keks.test').some((e) => e.subject === 'Wettbewerb Abgabe')).toBe(
      false,
    );
  });

  it('Einladung aus Outlook: ein Termin, Teilnehmende ergänzt', async () => {
    const W = ws['KEKS ARCHITEKTEN']!;
    const slot = {
      subject: 'Statiker',
      iCalUId: 'meeting-statiker',
      start: { dateTime: '2026-12-18T09:00:00.0000000', timeZone: 'UTC' },
      end: { dateTime: '2026-12-18T10:00:00.0000000', timeZone: 'UTC' },
    };
    graph.put('kevin@keks.test', { id: 'm-kevin', ...slot });
    graph.put('anna@keks.test', { id: 'm-anna', ...slot, isOrganizer: false });
    await syncAll();
    const found = (await calendar(W)).events.filter((e) => e.title === 'Statiker');
    expect(found).toHaveLength(1);
    expect(found[0]!.attendees.map((a) => a.name)).toEqual(['Anna']);
  });

  it('Pausieren: eigenes Postfach wird nicht abgeglichen', async () => {
    const me = (
      await send('PATCH', '/api/me/outlook', users.anna, { paused: true })
    ).json() as OutlookMeDto;
    expect(me.mailbox).toMatchObject({ address: 'anna@keks.test', paused: true });
    graph.put('anna@keks.test', {
      subject: 'Nur in Outlook',
      start: { dateTime: '2026-12-21T09:00:00.0000000', timeZone: 'UTC' },
      end: { dateTime: '2026-12-21T10:00:00.0000000', timeZone: 'UTC' },
    });
    await syncAll();
    expect(
      (await calendar(ws['KEKS ARCHITEKTEN']!)).events.some((e) => e.title === 'Nur in Outlook'),
    ).toBe(false);
    await send('PATCH', '/api/me/outlook', users.anna, { paused: false });
    await flush();
    expect(
      (await calendar(ws['KEKS ARCHITEKTEN']!)).events.some((e) => e.title === 'Nur in Outlook'),
    ).toBe(true);
  });

  it('Trennen: Termine bleiben, kein Abgleich mehr', async () => {
    const W = ws['KEKS ARCHITEKTEN']!;
    expect((await send('DELETE', `/api/workspaces/${W}/outlook`, users.anna)).statusCode).toBe(403);
    expect((await send('DELETE', `/api/workspaces/${W}/outlook`, users.kevin)).statusCode).toBe(
      200,
    );
    const status = (
      await get(`/api/workspaces/${W}/outlook`, users.kevin)
    ).json() as OutlookWorkspaceDto;
    expect(status.connection).toBeNull();
    const before = graph.calls.length;
    await send('POST', `/api/workspaces/${W}/events`, users.kevin, {
      title: 'Nach dem Trennen',
      start: '2026-12-22T10:00:00+01:00',
      end: '2026-12-22T11:00:00+01:00',
    });
    await syncAll();
    expect(graph.calls.length).toBe(before);
    expect((await calendar(W)).events.find((e) => e.title === 'Bauherrengespräch')?.outlook).toBe(
      false,
    );
  });
});
