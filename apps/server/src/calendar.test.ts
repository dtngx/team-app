import type { CalendarDto } from '@team-app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap } from './bootstrap.js';
import { PUBLIC_URL, registerWithTwoFactor, setupTestApp, type TestApp } from './test/helpers.js';

let t: TestApp;
const ws: Record<string, string> = {};
const users = { kevin: '', anna: '', bob: '' };
const ids = { kevin: '', anna: '', bob: '' };

const get = (url: string, cookie: string) =>
  t.app.inject({ method: 'GET', url, headers: { cookie } });
const send = (method: 'POST' | 'PUT' | 'DELETE', url: string, cookie: string, payload?: object) =>
  t.app.inject({ method, url, headers: { cookie, origin: PUBLIC_URL }, payload });
const status = async (p: ReturnType<typeof send>) => (await p).statusCode;
const created = async (p: ReturnType<typeof send>) => {
  const res = await p;
  expect(res.statusCode, res.body).toBe(201);
  return (res.json() as { id: string }).id;
};
const meId = async (cookie: string) =>
  ((await get('/api/me', cookie)).json() as { user: { id: string } }).user.id;
const calendar = async (wsId: string, cookie: string, from = '2026-12-01', to = '2026-12-31') =>
  (
    await get(`/api/workspaces/${wsId}/calendar?from=${from}&to=${to}`, cookie)
  ).json() as CalendarDto;

beforeAll(async () => {
  t = await setupTestApp({ DATA_DIR: `/tmp/team-app-test-calendar-${process.pid}` });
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
  for (const email of ['anna@keks.test', 'bob@invention.test']) {
    await send('POST', `/api/workspaces/${ws['Büro E2']}/members`, users.kevin, {
      email,
      role: 'member',
    });
  }
  ids.kevin = await meId(users.kevin);
  ids.anna = await meId(users.anna);
  ids.bob = await meId(users.bob);
});
afterAll(async () => {
  await t.close();
});

describe('Kalender', () => {
  it('Termine: alle sehen, eigene bearbeiten, Admins alle', async () => {
    const W = ws['KEKS ARCHITEKTEN']!;
    const event = {
      title: 'Baubesprechung',
      start: '2026-12-08T09:00:00+01:00',
      end: '2026-12-08T10:30:00+01:00',
      location: 'Baustelle',
      attendees: [ids.kevin, ids.anna],
    };
    const id = await created(send('POST', `/api/workspaces/${W}/events`, users.anna, event));

    const forKevin = await calendar(W, users.kevin);
    expect(forKevin.events).toHaveLength(1);
    expect(forKevin.events[0]!.attendees.map((a) => a.name).sort()).toEqual(['Anna', 'Kevin']);
    expect(forKevin.events[0]!.canEdit).toBe(true); // Admin

    // Bob ist kein Mitglied von KEKS.
    expect(
      (await get(`/api/workspaces/${W}/calendar?from=2026-12-01&to=2026-12-31`, users.bob))
        .statusCode,
    ).toBe(404);
    expect(await status(send('DELETE', `/api/events/${id}`, users.bob))).toBe(404);
    // Teilnehmende nur aus dem Workspace.
    expect(
      await status(
        send('POST', `/api/workspaces/${W}/events`, users.anna, { ...event, attendees: [ids.bob] }),
      ),
    ).toBe(400);
    // Ende vor Beginn.
    expect(
      await status(
        send('POST', `/api/workspaces/${W}/events`, users.anna, { ...event, end: event.start }),
      ),
    ).toBe(400);

    // Kevins Termin darf Anna nicht ändern.
    const own = await created(send('POST', `/api/workspaces/${W}/events`, users.kevin, event));
    expect((await calendar(W, users.anna)).events.find((e) => e.id === own)!.canEdit).toBe(false);
    expect(await status(send('PUT', `/api/events/${own}`, users.anna, event))).toBe(403);
    expect(
      await status(send('PUT', `/api/events/${id}`, users.anna, { ...event, title: 'Neu' })),
    ).toBe(200);
    expect(await status(send('DELETE', `/api/events/${id}`, users.kevin))).toBe(200);

    // Außerhalb des Zeitraums.
    expect((await calendar(W, users.kevin, '2027-01-01', '2027-01-31')).events).toHaveLength(0);
  });

  it('Abwesenheiten: andere Parteien sehen nur „abwesend“ (D6)', async () => {
    const E2 = ws['Büro E2']!;
    const K = ws['KEKS ARCHITEKTEN']!;
    const I = ws['Invention Architekten']!;
    await created(
      send('POST', `/api/workspaces/${K}/absences`, users.anna, {
        kind: 'urlaub',
        from: '2026-12-21',
        to: '2026-12-31',
        note: 'Skiurlaub',
      }),
    );
    await created(
      send('POST', `/api/workspaces/${I}/absences`, users.bob, {
        kind: 'krank',
        from: '2026-12-07',
        to: '2026-12-08',
      }),
    );

    // Kevin im Büro E2: Anna mit Art (KEKS), Bob nur abwesend.
    const k = await calendar(E2, users.kevin);
    expect(k.absences.find((a) => a.userId === ids.anna)!.kind).toBe('urlaub');
    const bob = k.absences.find((a) => a.userId === ids.bob)!;
    expect(bob.kind).toBeNull();
    expect(bob.note).toBe('');

    // Bob sieht Anna nur als abwesend.
    const b = await calendar(E2, users.bob);
    const anna = b.absences.find((a) => a.userId === ids.anna)!;
    expect(anna.kind).toBeNull();
    expect(anna.canEdit).toBe(false);

    // Anna darf keine Abwesenheit für Kevin eintragen, Kevin als Admin für Anna schon.
    const other = { userId: ids.kevin, kind: 'sonstiges', from: '2026-12-01', to: '2026-12-01' };
    expect(await status(send('POST', `/api/workspaces/${K}/absences`, users.anna, other))).toBe(
      403,
    );
    const forAnna = await created(
      send('POST', `/api/workspaces/${K}/absences`, users.kevin, { ...other, userId: ids.anna }),
    );
    // Nicht-Mitglied
    expect(
      await status(
        send('POST', `/api/workspaces/${K}/absences`, users.kevin, { ...other, userId: ids.bob }),
      ),
    ).toBe(400);
    // Bob kann Annas Abwesenheit nicht löschen.
    expect(await status(send('DELETE', `/api/absences/${forAnna}`, users.bob))).toBe(404);
    expect(await status(send('DELETE', `/api/absences/${forAnna}`, users.anna))).toBe(200);
    // Nicht im Zeitraum.
    expect((await calendar(E2, users.kevin, '2027-02-01', '2027-02-28')).absences).toHaveLength(0);
  });
});

describe('Kalender-Abo', () => {
  it('liefert eigene Termine und Abwesenheiten per geheimem Link', async () => {
    const W = ws['KEKS ARCHITEKTEN']!;
    await created(
      send('POST', `/api/workspaces/${W}/events`, users.kevin, {
        title: 'Abo, Test; mit Sonderzeichen',
        start: '2026-12-15T09:00:00+01:00',
        end: '2026-12-15T10:00:00+01:00',
        attendees: [ids.anna],
      }),
    );
    await created(
      send('POST', `/api/workspaces/${W}/events`, users.kevin, {
        title: 'Nicht für Anna',
        start: '2026-12-16T09:00:00+01:00',
        end: '2026-12-16T10:00:00+01:00',
      }),
    );
    expect(
      ((await get('/api/calendar-feed', users.anna)).json() as { active: boolean }).active,
    ).toBe(false);
    const { url } = (await send('POST', '/api/calendar-feed', users.anna)).json() as {
      url: string;
    };
    const path = new URL(url).pathname;
    const res = await t.app.inject({ method: 'GET', url: path });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/calendar');
    expect(res.body).toContain('SUMMARY:Abo\\, Test\; mit Sonderzeichen');
    expect(res.body).toContain('DTSTART:20261215T080000Z');
    expect(res.body).not.toContain('Nicht für Anna');
    expect(res.body).toContain('SUMMARY:Urlaub');
    expect(res.body).toContain('DTSTART;VALUE=DATE:20261221');
    expect(res.body).toContain('DTEND;VALUE=DATE:20270101');
    // Neuer Link macht den alten ungültig.
    await send('POST', '/api/calendar-feed', users.anna);
    expect((await t.app.inject({ method: 'GET', url: path })).statusCode).toBe(404);
    expect(
      (await t.app.inject({ method: 'GET', url: '/api/ical/xxxxxxxxxxxxxxxxxxxxxxxx.ics' }))
        .statusCode,
    ).toBe(404);
  });
});
