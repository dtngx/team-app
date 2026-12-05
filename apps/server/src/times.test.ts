import type { ActivityDto, TimeEntryDto, TimeProjectDto, TimeSummaryDto } from '@team-app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap } from './bootstrap.js';
import { PUBLIC_URL, registerWithTwoFactor, setupTestApp, type TestApp } from './test/helpers.js';

let t: TestApp;
const ws: Record<string, string> = {};
const users = { kevin: '', anna: '', bob: '' };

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
beforeAll(async () => {
  t = await setupTestApp({ DATA_DIR: `/tmp/team-app-test-times-${process.pid}` });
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
});
afterAll(async () => {
  await t.close();
});

afterAll(async () => {
  await t.close();
});

const meId = async (cookie: string) =>
  ((await get('/api/me', cookie)).json() as { user: { id: string } }).user.id;

describe('Zeiten', () => {
  it('erfasst Projektzeiten mit Rechten nach D4 und wertet aus', async () => {
    const W = ws['KEKS ARCHITEKTEN'];
    const I = ws['Invention Architekten'];
    const mod = (await get(`/api/workspaces/${W}/modules/projekte`, users.kevin)).json() as {
      id: string;
    };
    const haus = await ok(
      send('POST', `/api/databases/${mod.id}/rows`, users.kevin, { title: 'Haus am See' }),
      201,
    );

    // Standard-Tätigkeiten beim ersten Aufruf
    const acts = (await get(`/api/workspaces/${W}/activities`, users.anna)).json() as ActivityDto[];
    expect(acts.map((a) => a.name)).toContain('Entwurf');
    const entwurf = acts.find((a) => a.name === 'Entwurf')!;
    expect(
      (await send('POST', `/api/workspaces/${W}/activities`, users.anna, { name: 'X' })).statusCode,
    ).toBe(403);
    await ok(
      send('POST', `/api/workspaces/${W}/activities`, users.kevin, { name: 'Wettbewerb' }),
      201,
    );

    const projects = (
      await get(`/api/workspaces/${W}/times/projects`, users.anna)
    ).json() as TimeProjectDto[];
    expect(projects.map((p) => p.title)).toEqual(['Haus am See']);

    const e1 = await ok(
      send('POST', `/api/workspaces/${W}/times`, users.anna, {
        projectId: haus.id,
        activityId: entwurf.id,
        day: '2026-12-01',
        minutes: 90,
      }),
      201,
    );
    await ok(
      send('POST', `/api/workspaces/${W}/times`, users.kevin, {
        projectId: haus.id,
        day: '2026-12-02',
        minutes: 120,
      }),
      201,
    );
    // Bob: kein Mitglied, Projekt unbekannt
    expect(
      (
        await send('POST', `/api/workspaces/${W}/times`, users.bob, {
          projectId: haus.id,
          day: '2026-12-02',
          minutes: 60,
        })
      ).statusCode,
    ).toBe(404);

    const q = 'from=2026-11-30&to=2026-12-06';
    const mine = (
      await get(`/api/workspaces/${W}/times?${q}`, users.anna)
    ).json() as TimeEntryDto[];
    expect(mine.map((e) => e.minutes)).toEqual([90]);
    const kevin = await meId(users.kevin);
    expect(
      (await get(`/api/workspaces/${W}/times?${q}&user=${kevin}`, users.anna)).statusCode,
    ).toBe(403);
    const anna = await meId(users.anna);
    const asAdmin = (
      await get(`/api/workspaces/${W}/times?${q}&user=${anna}`, users.kevin)
    ).json() as TimeEntryDto[];
    expect(asAdmin).toHaveLength(1);

    // Fremde Einträge ändern: nur Admin
    expect(
      (await send('PATCH', `/api/times/${e1.id}`, users.bob, { minutes: 30 })).statusCode,
    ).toBe(404);
    await ok(send('PATCH', `/api/times/${e1.id}`, users.kevin, { minutes: 105 }));

    const sumMember = (
      await get(`/api/workspaces/${W}/times/summary?${q}`, users.anna)
    ).json() as TimeSummaryDto;
    expect(sumMember.total).toBe(225);
    expect(sumMember.projects[0]!.byUser).toBeUndefined();
    const sumAdmin = (
      await get(`/api/workspaces/${W}/times/summary?${q}`, users.kevin)
    ).json() as TimeSummaryDto;
    expect(sumAdmin.projects[0]!.byUser![anna]).toBe(105);
    expect(sumAdmin.users![anna]).toBe('Anna');

    // Geteiltes Projekt: Bob erfasst in seinem Büro, KEKS sieht nur die Summe
    await ok(
      send('PUT', `/api/pages/${haus.id}/access`, users.kevin, {
        restricted: false,
        grants: [{ subjectType: 'workspace', subjectId: I, level: 'read' }],
      }),
    );
    const bobProjects = (
      await get(`/api/workspaces/${I}/times/projects`, users.bob)
    ).json() as TimeProjectDto[];
    expect(bobProjects).toEqual([
      expect.objectContaining({ title: 'Haus am See', workspaceName: 'KEKS ARCHITEKTEN' }),
    ]);
    await ok(
      send('POST', `/api/workspaces/${I}/times`, users.bob, {
        projectId: haus.id,
        day: '2026-12-03',
        minutes: 60,
      }),
      201,
    );
    const after = (
      await get(`/api/workspaces/${W}/times/summary?${q}`, users.kevin)
    ).json() as TimeSummaryDto;
    expect(after.total).toBe(285);
    expect(after.projects[0]!.byActivity.extern).toBe(60);
    expect(after.users![await meId(users.bob)]).toBeUndefined();

    // Tätigkeit mit Zeiten wird deaktiviert statt gelöscht
    const del = (await ok(
      send('DELETE', `/api/activities/${entwurf.id}`, users.kevin),
    )) as unknown as {
      deactivated: boolean;
    };
    expect(del.deactivated).toBe(true);
  });
});
