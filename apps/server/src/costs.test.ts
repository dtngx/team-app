import { splitCents, type CostItemDto, type CostSetupDto } from '@team-app/shared';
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
  t = await setupTestApp({ DATA_DIR: `/tmp/team-app-test-costs-${process.pid}` });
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

describe('Kosten', () => {
  it('teilt Beträge exakt auf', () => {
    expect(splitCents(100, { a: 33.34, b: 33.33, c: 33.33 })).toEqual({ a: 34, b: 33, c: 33 });
    expect(splitCents(10001, { a: 50, b: 50 })).toEqual({ a: 5001, b: 5000 });
    expect(splitCents(999, { a: 100, b: 0 })).toEqual({ a: 999 });
  });

  it('erfassen alle Büro-E2-Mitglieder, Schlüssel nur Admins (D5)', async () => {
    const E2 = ws['Büro E2']!;
    const K = ws['KEKS ARCHITEKTEN']!;
    const I = ws['Invention Architekten']!;
    const T = ws['studio T']!;
    // nur im gemeinsamen Workspace
    expect((await get(`/api/workspaces/${K}/costs/setup`, users.kevin)).statusCode).toBe(400);
    const setup = (
      await get(`/api/workspaces/${E2}/costs/setup`, users.anna)
    ).json() as CostSetupDto;
    expect(setup.isAdmin).toBe(false);
    expect(setup.parties.map((p) => p.name).sort()).toEqual([
      'Invention Architekten',
      'KEKS ARCHITEKTEN',
      'studio T',
    ]);
    const miete = setup.categories.find((c) => c.name === 'Miete')!;
    expect(Object.values(miete.shares).reduce((a, b) => a + b, 0)).toBeCloseTo(100);

    // Schlüssel ändern nur Admins
    const key = { shares: { [K]: 50, [I]: 30, [T]: 20 } };
    expect(await status(send('PUT', `/api/cost-categories/${miete.id}`, users.anna, key))).toBe(
      404,
    );
    const patch = (cookie: string, body: object) =>
      t.app.inject({
        method: 'PATCH',
        url: `/api/cost-categories/${miete.id}`,
        headers: { cookie, origin: PUBLIC_URL },
        payload: body,
      });
    expect((await patch(users.anna, key)).statusCode).toBe(403);
    expect((await patch(users.kevin, { shares: { [K]: 50, [I]: 30 } })).statusCode).toBe(400);
    expect((await patch(users.kevin, key)).statusCode).toBe(200);

    // Anna erfasst Miete, bezahlt von KEKS
    const item = {
      day: '2026-12-01',
      amount: 300000,
      categoryId: miete.id,
      paidBy: K,
      note: 'Miete Dezember',
    };
    const id = await created(send('POST', `/api/workspaces/${E2}/costs`, users.anna, item));
    // abweichender Schlüssel nur Admins
    expect(
      await status(
        send('POST', `/api/workspaces/${E2}/costs`, users.anna, { ...item, shares: { [K]: 100 } }),
      ),
    ).toBe(403);
    await created(
      send('POST', `/api/workspaces/${E2}/costs`, users.kevin, {
        ...item,
        amount: 4999,
        paidBy: I,
        note: 'Kaffee',
        categoryId: setup.categories.find((c) => c.name === 'Küche und Getränke')!.id,
        shares: { [I]: 100 },
      }),
    );

    const list = (
      await get(`/api/workspaces/${E2}/costs?from=2026-12-01&to=2026-12-31`, users.bob)
    ).json() as CostItemDto[];
    expect(list).toHaveLength(2);
    const rent = list.find((x) => x.id === id)!;
    expect(rent.split).toEqual({ [K]: 150000, [I]: 90000, [T]: 60000 });
    expect(rent.canEdit).toBe(false);
    expect(list.find((x) => x.note === 'Kaffee')!.custom).toBe(true);

    // Bob darf Annas Posten nicht löschen, Anna schon
    expect(await status(send('DELETE', `/api/costs/${id}`, users.bob))).toBe(403);
    expect(
      await status(send('PUT', `/api/costs/${id}`, users.anna, { ...item, amount: 310000 })),
    ).toBe(200);
    expect(await status(send('DELETE', `/api/costs/${id}`, users.anna))).toBe(200);
  });
});
