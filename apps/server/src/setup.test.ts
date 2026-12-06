import type { ConfigDto, MeDto, SetupDto } from '@team-app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureSetupCode } from './lib/setup.js';
import { cookieFrom, PUBLIC_URL, setupTestApp, totpFromUri, type TestApp } from './test/helpers.js';

let t: TestApp;
let code = '';
let cookie = '';

const get = (url: string, c = cookie) =>
  t.app.inject({ method: 'GET', url, headers: { cookie: c } });
const send = (method: 'POST' | 'PATCH' | 'PUT', url: string, payload?: object, c = cookie) =>
  t.app.inject({ method, url, headers: { cookie: c, origin: PUBLIC_URL }, payload });

beforeAll(async () => {
  t = await setupTestApp({ BOOTSTRAP_ADMIN_EMAIL: undefined, SEED_WORKSPACES: '' });
});
afterAll(async () => {
  await t.close();
});

describe('Einrichtungsassistent', () => {
  it('erzeugt beim ersten Start einen stabilen Einrichtungscode', async () => {
    code = (await ensureSetupCode(t.db))!;
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(await ensureSetupCode(t.db)).toBe(code);
    const config = (await get('/api/config')).json() as ConfigDto;
    expect(config).toMatchObject({ setupNeeded: true, instanceName: 'Team-App' });
  });

  it('lehnt falsche Codes ab', async () => {
    const res = await send('POST', '/api/setup/check', { code: 'AAAA-BBBB-CCCC' });
    expect(res.statusCode).toBe(403);
    const ok = await send('POST', '/api/setup/check', { code: code.toLowerCase() });
    expect(ok.statusCode).toBe(200);
  });

  it('legt die erste Admin-Person mit Passwort an', async () => {
    const res = await send('POST', '/api/setup/admin', {
      code,
      instanceName: 'KEKS Team',
      name: 'Kevin',
      email: 'Kevin@Keks.test',
      password: 'ein-sicheres-passwort',
    });
    expect(res.statusCode).toBe(200);
    cookie = cookieFrom(res);
    const me = (await get('/api/me')).json() as MeDto;
    expect(me).toMatchObject({
      instanceRole: 'admin',
      needsTwoFactorSetup: true,
      setupPending: true,
      needsOnboarding: true,
    });
    const config = (await get('/api/config')).json() as ConfigDto;
    expect(config).toMatchObject({ setupNeeded: false, instanceName: 'KEKS Team' });
  });

  it('nimmt den Code danach nicht mehr an', async () => {
    const res = await send('POST', '/api/setup/admin', {
      code,
      instanceName: 'X',
      name: 'Fremd',
      email: 'fremd@example.test',
      password: 'ein-sicheres-passwort',
    });
    expect(res.statusCode).toBe(403);
    expect(await ensureSetupCode(t.db)).toBeNull();
  });

  it('verlangt 2FA vor den weiteren Schritten', async () => {
    expect((await get('/api/admin/setup')).statusCode).toBe(403);
    const enable = await send('POST', '/api/auth/two-factor/enable', {
      password: 'ein-sicheres-passwort',
    });
    cookie = cookieFrom(enable, cookie);
    const { totpURI } = enable.json() as { totpURI: string };
    const verify = await send('POST', '/api/auth/two-factor/verify-totp', {
      code: totpFromUri(totpURI),
    });
    expect(verify.statusCode).toBe(200);
    cookie = cookieFrom(verify, cookie);
    const setup = (await get('/api/admin/setup')).json() as SetupDto;
    expect(setup).toMatchObject({ instanceName: 'KEKS Team', completed: false, workspaces: [] });
  });

  it('legt Workspaces an und tritt bei', async () => {
    const res = await send('PUT', '/api/admin/setup/workspaces', {
      items: [
        { name: 'KEKS ARCHITEKTEN', kind: 'partei', join: 'admin' },
        { name: 'Invention Architekten', kind: 'partei', join: null },
        { name: 'studio T', kind: 'partei', join: null },
        { name: 'Büro E2', kind: 'gemeinsam', join: 'admin' },
      ],
    });
    expect(res.statusCode).toBe(200);
    const setup = (await get('/api/admin/setup')).json() as SetupDto;
    expect(setup.workspaces.map((w) => [w.name, w.role])).toEqual([
      ['Invention Architekten', null],
      ['KEKS ARCHITEKTEN', 'admin'],
      ['studio T', null],
      ['Büro E2', 'admin'],
    ]);

    // Erneut speichern: umbenennen statt doppelt anlegen.
    const items = setup.workspaces.map((w) => ({
      id: w.id,
      name: w.name === 'studio T' ? 'Studio T' : w.name,
      kind: w.kind,
      join: w.role,
    }));
    expect((await send('PUT', '/api/admin/setup/workspaces', { items })).statusCode).toBe(200);
    const again = (await get('/api/admin/setup')).json() as SetupDto;
    expect(again.workspaces).toHaveLength(4);
    expect(again.workspaces.map((w) => w.name)).toContain('Studio T');

    const dup = await send('PUT', '/api/admin/setup/workspaces', {
      items: [...items, { name: 'büro e2', kind: 'gemeinsam', join: null }],
    });
    expect(dup.statusCode).toBe(400);
  });

  it('lädt eine Vertretung als Instanz-Admin ein', async () => {
    const setup = (await get('/api/admin/setup')).json() as SetupDto;
    const keks = setup.workspaces.find((w) => w.name === 'KEKS ARCHITEKTEN')!;
    const res = await send('POST', '/api/admin/setup/deputy', {
      email: 'anna@keks.test',
      workspaceIds: [keks.id],
    });
    expect(res.statusCode).toBe(200);
    const { link } = res.json() as { link: string };
    const token = link.split('/einladung/')[1]!;
    const reg = await send(
      'POST',
      `/api/invitations/${token}/register`,
      { name: 'Anna', password: 'ein-sicheres-passwort' },
      '',
    );
    expect(reg.statusCode).toBe(200);
    const anna = (await get('/api/me', cookieFrom(reg))).json() as MeDto;
    expect(anna.instanceRole).toBe('admin');
    expect(anna.workspaces.map((w) => [w.name, w.role])).toEqual([['KEKS ARCHITEKTEN', 'admin']]);
    expect(anna.setupPending).toBe(true);

    const self = await send('POST', '/api/admin/setup/deputy', { email: 'kevin@keks.test' });
    expect(self.statusCode).toBe(400);
  });

  it('schließt die Einrichtung ab', async () => {
    expect((await send('POST', '/api/admin/setup/complete')).statusCode).toBe(200);
    const me = (await get('/api/me')).json() as MeDto;
    expect(me).toMatchObject({ setupPending: false, needsOnboarding: false });
    const setup = (await get('/api/admin/setup')).json() as SetupDto;
    expect(setup.completed).toBe(true);
    expect(setup.deputies.map((d) => [d.email, d.pending])).toEqual([['anna@keks.test', false]]);
  });
});

describe('Einrichtung mit Microsoft', () => {
  let m: TestApp;
  afterAll(async () => m && (await m.close()));

  it('legt eine Einladung für das Microsoft-Konto an', async () => {
    m = await setupTestApp({
      BOOTSTRAP_ADMIN_EMAIL: undefined,
      SEED_WORKSPACES: '',
      MICROSOFT_CLIENT_ID: 'id',
      MICROSOFT_CLIENT_SECRET: 'secret',
    });
    const c = (await ensureSetupCode(m.db))!;
    const res = await m.app.inject({
      method: 'POST',
      url: '/api/setup/admin',
      headers: { origin: PUBLIC_URL },
      payload: { code: c, instanceName: 'KEKS', name: 'Kevin', email: 'kevin@keks.test' },
    });
    expect(res.json()).toEqual({ ok: true, microsoft: true });
    // Der Code bleibt gültig, bis das Konto über Microsoft entstanden ist.
    expect(await ensureSetupCode(m.db)).toBe(c);
  });
});
