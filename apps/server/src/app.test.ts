import type { MeDto } from '@team-app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap } from './bootstrap.js';
import {
  cookieFrom,
  PUBLIC_URL,
  registerWithTwoFactor,
  setupTestApp,
  totpFromUri,
  type TestApp,
} from './test/helpers.js';

let t: TestApp;
let adminCookie = '';
let adminTotp = '';
const ws: Record<string, string> = {};

const get = (url: string, cookie: string) =>
  t.app.inject({ method: 'GET', url, headers: { cookie } });
const send = (method: 'POST' | 'PATCH' | 'DELETE', url: string, cookie: string, payload?: object) =>
  t.app.inject({ method, url, headers: { cookie, origin: PUBLIC_URL }, payload });

beforeAll(async () => {
  t = await setupTestApp();
});
afterAll(async () => {
  await t.close();
});

describe('Ersteinrichtung', () => {
  it('legt die Workspaces an und lädt die erste Admin-Person ein', async () => {
    const link = await bootstrap(t.db, t.env);
    expect(link).toMatch(/\/einladung\//);

    const token = link!.split('/einladung/')[1];
    const info = await t.app.inject({ method: 'GET', url: `/api/invitations/${token}` });
    expect(info.statusCode).toBe(200);
    expect(info.json()).toMatchObject({
      email: 'kevin@keks.test',
      workspaces: expect.arrayContaining(['KEKS ARCHITEKTEN', 'Büro E2']),
    });

    // Ein zweiter Start erzeugt keine neuen Workspaces und dieselbe Einladung.
    expect(await bootstrap(t.db, t.env)).toBe(link);

    const token2 = link!.split('/einladung/')[1]!;
    const reg = await t.app.inject({
      method: 'POST',
      url: `/api/invitations/${token2}/register`,
      headers: { origin: PUBLIC_URL },
      payload: { name: 'Kevin', password: 'ein-sicheres-passwort' },
    });
    expect(reg.statusCode).toBe(200);
    const cookie = cookieFrom(reg);

    // Ohne 2FA: nur /api/me, alles andere gesperrt.
    const me = (await get('/api/me', cookie)).json() as MeDto;
    expect(me.instanceRole).toBe('admin');
    expect(me.needsTwoFactorSetup).toBe(true);
    expect(me.workspaces.map((w) => w.name).sort()).toEqual(['Büro E2', 'KEKS ARCHITEKTEN']);
    const blocked = await get('/api/workspaces', cookie);
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().code).toBe('two_factor_required');

    // 2FA einrichten
    const enable = await send('POST', '/api/auth/two-factor/enable', cookie, {
      password: 'ein-sicheres-passwort',
    });
    expect(enable.statusCode).toBe(200);
    adminTotp = (enable.json() as { totpURI: string }).totpURI;
    const verify = await send(
      'POST',
      '/api/auth/two-factor/verify-totp',
      cookieFrom(enable, cookie),
      {
        code: totpFromUri(adminTotp),
      },
    );
    expect(verify.statusCode).toBe(200);
    adminCookie = cookieFrom(verify, cookieFrom(enable, cookie));

    const list = await get('/api/workspaces', adminCookie);
    expect(list.statusCode).toBe(200);
    const rows = list.json() as { id: string; name: string; role: string | null }[];
    expect(rows).toHaveLength(4);
    for (const r of rows) ws[r.name] = r.id;
  });

  it('nutzt eine Einladung nur einmal', async () => {
    const link = await bootstrap(t.db, t.env);
    expect(link).toBeNull();
  });
});

describe('Anmeldung', () => {
  it('sperrt die öffentliche Registrierung', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { origin: PUBLIC_URL },
      payload: { email: 'fremd@example.test', password: 'ein-sicheres-passwort', name: 'X' },
    });
    expect(res.statusCode).toBe(404);
  });

  it('lehnt ungültige Einladungslinks ab', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/invitations/falsch/register',
      payload: { name: 'X', password: 'ein-sicheres-passwort' },
    });
    expect(res.statusCode).toBe(404);
  });

  it('verlangt nach dem Passwort den 2FA-Code', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: PUBLIC_URL },
      payload: { email: 'kevin@keks.test', password: 'ein-sicheres-passwort' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ twoFactorRedirect: true });
    const verify = await t.app.inject({
      method: 'POST',
      url: '/api/auth/two-factor/verify-totp',
      headers: { origin: PUBLIC_URL, cookie: cookieFrom(res) },
      payload: { code: totpFromUri(adminTotp) },
    });
    expect(verify.statusCode).toBe(200);
    const me = await get('/api/me', cookieFrom(verify, cookieFrom(res)));
    expect(me.statusCode).toBe(200);
  });

  it('antwortet ohne Anmeldung mit 401', async () => {
    expect((await get('/api/me', '')).statusCode).toBe(401);
  });
});

describe('Workspaces und Rollen', () => {
  let anna = '';
  let annaId = '';

  it('lädt eine neue Person per Link ein; sie sieht nur ihren Workspace', async () => {
    const invite = await send('POST', `/api/workspaces/${ws['Büro E2']}/members`, adminCookie, {
      email: 'Anna@Invention.test',
      role: 'member',
    });
    expect(invite.statusCode).toBe(200);
    const { link } = invite.json() as { kind: string; link: string };
    expect(link).toContain(`${PUBLIC_URL}/einladung/`);

    const pending = await get(`/api/workspaces/${ws['Büro E2']}/invitations`, adminCookie);
    expect(pending.json()).toEqual([
      expect.objectContaining({ email: 'anna@invention.test', role: 'member' }),
    ]);

    anna = (await registerWithTwoFactor(t, link, 'Anna')).cookie;
    const me = (await get('/api/me', anna)).json() as MeDto;
    annaId = me.user.id;
    expect(me.instanceRole).toBe('user');
    expect(me.workspaces.map((w) => w.name)).toEqual(['Büro E2']);

    const list = (await get('/api/workspaces', anna)).json() as { name: string }[];
    expect(list.map((w) => w.name)).toEqual(['Büro E2']);
  });

  it('verbirgt fremde Workspaces und verbietet Mitgliedern die Verwaltung', async () => {
    expect((await get(`/api/workspaces/${ws['KEKS ARCHITEKTEN']}/members`, anna)).statusCode).toBe(
      404,
    );
    const invite = await send('POST', `/api/workspaces/${ws['Büro E2']}/members`, anna, {
      email: 'x@example.test',
      role: 'member',
    });
    expect(invite.statusCode).toBe(403);
    expect((await get('/api/admin/users', anna)).statusCode).toBe(403);
    const create = await send('POST', '/api/workspaces', anna, { name: 'Neu', kind: 'partei' });
    expect(create.statusCode).toBe(403);
  });

  it('fügt bestehende Konten direkt als Mitglied hinzu', async () => {
    const res = await send(
      'POST',
      `/api/workspaces/${ws['Invention Architekten']}/members`,
      adminCookie,
      {
        email: 'anna@invention.test',
        role: 'admin',
      },
    );
    expect(res.json()).toEqual({ kind: 'member' });
    const me = (await get('/api/me', anna)).json() as MeDto;
    expect(me.workspaces.map((w) => `${w.name}:${w.role}`).sort()).toEqual([
      'Büro E2:member',
      'Invention Architekten:admin',
    ]);
  });

  it('lässt den letzten Admin eines Workspaces nicht entfernen', async () => {
    const demote = await send(
      'PATCH',
      `/api/workspaces/${ws['Invention Architekten']}/members/${annaId}`,
      anna,
      { role: 'member' },
    );
    expect(demote.statusCode).toBe(409);
    const leave = await send(
      'DELETE',
      `/api/workspaces/${ws['Invention Architekten']}/members/${annaId}`,
      anna,
    );
    expect(leave.statusCode).toBe(409);
  });

  it('erlaubt Instanz-Admins neue Workspaces', async () => {
    const res = await send('POST', '/api/workspaces', adminCookie, {
      name: 'Test GbR',
      kind: 'partei',
    });
    expect(res.statusCode).toBe(201);
    const bad = await send('POST', '/api/workspaces', adminCookie, { name: '', kind: 'partei' });
    expect(bad.statusCode).toBe(400);
  });

  it('meldet gesperrte Personen ab', async () => {
    const res = await send('PATCH', `/api/admin/users/${annaId}`, adminCookie, { disabled: true });
    expect(res.statusCode).toBe(200);
    expect((await get('/api/me', anna)).statusCode).toBe(401);
  });

  it('protokolliert Einladungen und Rollenänderungen', async () => {
    const log = (await get('/api/admin/audit', adminCookie)).json() as { action: string }[];
    const actions = log.map((l) => l.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'eingeladen',
        'einladung_angenommen',
        'mitglied_hinzugefuegt',
        'person_geaendert',
      ]),
    );
  });
});
