import type { BookingDto, ResourceDto } from '@team-app/shared';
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

beforeAll(async () => {
  t = await setupTestApp({ DATA_DIR: `/tmp/team-app-test-rooms-${process.pid}` });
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

const resources = async (cookie: string) =>
  (await get('/api/resources', cookie)).json() as ResourceDto[];
const bookings = async (cookie: string) =>
  (await get('/api/bookings?from=2026-12-01&to=2026-12-31', cookie)).json() as BookingDto[];
const slot = (h1: number, h2: number, extra: object = {}) => ({
  start: `2026-12-08T${String(h1).padStart(2, '0')}:00:00+01:00`,
  end: `2026-12-08T${String(h2).padStart(2, '0')}:00:00+01:00`,
  ...extra,
});

describe('Räume und Geräte', () => {
  it('legt Vorgaben im Büro E2 an und prüft Konflikte', async () => {
    const list = await resources(users.anna);
    expect(list.map((r) => r.name)).toEqual([
      'Besprechungsraum groß',
      'Besprechungsraum klein',
      'Plotter',
      '3D-Drucker',
    ]);
    expect(list.every((r) => r.workspaceName === 'Büro E2' && !r.canManage)).toBe(true);
    // Nicht doppelt angelegt
    expect(await resources(users.kevin)).toHaveLength(4);
    const room = list[0]!.id;

    const a = await created(
      send(
        'POST',
        `/api/resources/${room}/bookings`,
        users.anna,
        slot(9, 11, { purpose: 'Bauherr' }),
      ),
    );
    // Überschneidung von Bob (andere Partei)
    const clash = await send('POST', `/api/resources/${room}/bookings`, users.bob, slot(10, 12));
    expect(clash.statusCode).toBe(409);
    expect((clash.json() as { message: string }).message).toContain('Anna');
    // direkt danach geht
    await created(send('POST', `/api/resources/${room}/bookings`, users.bob, slot(11, 12)));
    // anderer Raum zur gleichen Zeit geht
    await created(send('POST', `/api/resources/${list[1]!.id}/bookings`, users.bob, slot(9, 11)));

    const seen = await bookings(users.bob);
    expect(seen).toHaveLength(3);
    const annas = seen.find((b) => b.id === a)!;
    expect(annas.party?.name).toBe('KEKS ARCHITEKTEN');
    expect(annas.canEdit).toBe(false);
    expect(seen.find((b) => b.user.name === 'Bob')!.party?.name).toBe('Invention Architekten');

    // Bob darf Annas Buchung nicht ändern, Kevin (Admin Büro E2) schon.
    expect(await status(send('DELETE', `/api/bookings/${a}`, users.bob))).toBe(403);
    // Verschieben in Bobs Zeit: Konflikt; eigene Buchung zählt nicht.
    expect(await status(send('PUT', `/api/bookings/${a}`, users.anna, slot(10, 12)))).toBe(409);
    expect(await status(send('PUT', `/api/bookings/${a}`, users.anna, slot(8, 10)))).toBe(200);
    // Fremdes Büro als Partei nicht erlaubt
    expect(
      await status(
        send(
          'POST',
          `/api/resources/${room}/bookings`,
          users.anna,
          slot(14, 15, { partyId: ws['Invention Architekten'] }),
        ),
      ),
    ).toBe(400);
    expect(await status(send('DELETE', `/api/bookings/${a}`, users.kevin))).toBe(200);
  });

  it('Ressourcen pflegen nur Admins; benutzte werden deaktiviert', async () => {
    const E2 = ws['Büro E2']!;
    expect(
      await status(
        send('POST', `/api/workspaces/${E2}/resources`, users.anna, {
          name: 'Beamer',
          kind: 'geraet',
        }),
      ),
    ).toBe(403);
    const id = await created(
      send('POST', `/api/workspaces/${E2}/resources`, users.kevin, {
        name: 'Beamer',
        kind: 'geraet',
      }),
    );
    expect((await resources(users.anna)).some((r) => r.name === 'Beamer')).toBe(true);
    await created(send('POST', `/api/resources/${id}/bookings`, users.anna, slot(15, 16)));
    const res = await send('DELETE', `/api/resources/${id}`, users.kevin);
    expect(res.json()).toEqual({ deactivated: true });
    expect(
      await status(send('POST', `/api/resources/${id}/bookings`, users.anna, slot(17, 18))),
    ).toBe(400);
    // Ressourcen fremder Workspaces sind unsichtbar
    const keks = await created(
      send('POST', `/api/workspaces/${ws['KEKS ARCHITEKTEN']}/resources`, users.kevin, {
        name: 'Modellbau',
        kind: 'geraet',
      }),
    );
    expect((await resources(users.bob)).some((r) => r.id === keks)).toBe(false);
    expect(
      await status(send('POST', `/api/resources/${keks}/bookings`, users.bob, slot(9, 10))),
    ).toBe(404);
  });
});
