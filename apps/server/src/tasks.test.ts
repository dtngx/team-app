import { currentWeek, type DatabaseDto } from '@team-app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap } from './bootstrap.js';
import { upgradeModules } from './lib/modules.js';
import { rollOverTasks } from './lib/tasks.js';
import { PUBLIC_URL, registerWithTwoFactor, setupTestApp, type TestApp } from './test/helpers.js';

let t: TestApp;
const ws: Record<string, string> = {};
let kevin = '';

const get = (url: string) => t.app.inject({ method: 'GET', url, headers: { cookie: kevin } });
const send = (method: 'POST' | 'PATCH', url: string, payload?: object) =>
  t.app.inject({ method, url, headers: { cookie: kevin, origin: PUBLIC_URL }, payload });
const load = async (id: string) => (await get(`/api/databases/${id}`)).json() as DatabaseDto;
const fieldId = (d: DatabaseDto, key: string) => d.fields.find((f) => f.key === key)!.id;
const cellOf = (d: DatabaseDto, rowId: string, key: string) =>
  d.rows.find((r) => r.id === rowId)!.cells[fieldId(d, key)];

beforeAll(async () => {
  t = await setupTestApp({ DATA_DIR: `/tmp/team-app-test-tasks-${process.pid}` });
  const link = (await bootstrap(t.db, t.env))!;
  kevin = (await registerWithTwoFactor(t, link, 'Kevin')).cookie;
  const list = (await get('/api/workspaces')).json() as { id: string; name: string }[];
  for (const w of list) ws[w.name] = w.id;
});
afterAll(async () => {
  await t.close();
});

describe('Aufgaben nach Kalenderwochen', () => {
  let tasksId = '';

  it('hat Kalenderwoche, Erledigt am, Ursprünglich geplant und eine Wochenansicht', async () => {
    tasksId = (
      (await get(`/api/workspaces/${ws['KEKS ARCHITEKTEN']}/modules/aufgaben`)).json() as {
        id: string;
      }
    ).id;
    const d = await load(tasksId);
    const kw = d.fields.find((f) => f.key === 'kw')!;
    expect(kw).toMatchObject({ name: 'Kalenderwoche', type: 'week', locked: true });
    const done = d.fields.find((f) => f.key === 'erledigtAm')!;
    const planned = d.fields.find((f) => f.key === 'geplantKw')!;
    expect(done.type).toBe('date');
    expect(planned.type).toBe('week');
    // Automatische Felder sind überall ausgeblendet
    for (const v of d.views) {
      expect(v.config.hidden).toEqual(expect.arrayContaining([done.id, planned.id]));
    }
    const view = d.views.find((v) => v.name === 'Nach Kalenderwoche')!;
    expect(view.config.groupBy).toBe(kw.id);
  });

  it('merkt Erledigt-Zeitpunkt und erste Woche', async () => {
    const d = await load(tasksId);
    const kw = fieldId(d, 'kw');
    const status = fieldId(d, 'status');
    const res = await send('POST', `/api/databases/${tasksId}/rows`, {
      title: 'Baugesuch fertigstellen',
      values: { [kw]: '2026-W50', [status]: 'offen' },
    });
    expect(res.statusCode, res.body).toBe(201);
    const { id } = res.json() as { id: string };
    let after = await load(tasksId);
    expect(cellOf(after, id, 'kw')).toEqual({ t: 'week', v: '2026-W50' });
    expect(cellOf(after, id, 'geplantKw')).toEqual({ t: 'week', v: '2026-W50' });
    expect(cellOf(after, id, 'erledigtAm')).toEqual({ t: 'empty' });

    // Verschieben ändert die ursprüngliche Woche nicht
    await send('PATCH', `/api/databases/${tasksId}/rows/${id}`, { values: { [kw]: '2026-W51' } });
    after = await load(tasksId);
    expect(cellOf(after, id, 'geplantKw')).toEqual({ t: 'week', v: '2026-W50' });

    await send('PATCH', `/api/databases/${tasksId}/rows/${id}`, {
      values: { [status]: 'erledigt' },
    });
    after = await load(tasksId);
    const doneAt = cellOf(after, id, 'erledigtAm');
    expect(doneAt?.t).toBe('date');
    expect(doneAt?.t === 'date' && doneAt.v).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

    // Wieder geöffnet: Zeitpunkt wird geleert
    await send('PATCH', `/api/databases/${tasksId}/rows/${id}`, { values: { [status]: 'arbeit' } });
    after = await load(tasksId);
    expect(cellOf(after, id, 'erledigtAm')).toEqual({ t: 'empty' });
  });

  it('lehnt ungültige Kalenderwochen ab', async () => {
    const d = await load(tasksId);
    const res = await send('POST', `/api/databases/${tasksId}/rows`, {
      title: 'Falsch',
      values: { [fieldId(d, 'kw')]: '2025-W53' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('schiebt nicht erledigte Aufgaben in die aktuelle Woche', async () => {
    const d = await load(tasksId);
    const kw = fieldId(d, 'kw');
    const status = fieldId(d, 'status');
    const make = async (title: string, values: Record<string, unknown>) =>
      (
        (await send('POST', `/api/databases/${tasksId}/rows`, { title, values })).json() as {
          id: string;
        }
      ).id;
    const open = await make('Offen aus KW 48', { [kw]: '2026-W48', [status]: 'arbeit' });
    const done = await make('Erledigt in KW 48', { [kw]: '2026-W48', [status]: 'erledigt' });
    const later = await make('Für KW 52', { [kw]: '2026-W52' });
    const none = await make('Ohne Woche', {});

    const now = new Date('2026-12-09T10:00:00Z'); // Mittwoch, KW 50
    expect(currentWeek(now)).toBe('2026-W50');
    const changed = await rollOverTasks(t.db, now);
    expect(changed.find((c) => c.databaseId === tasksId)?.rows).toBeGreaterThanOrEqual(1);

    const after = await load(tasksId);
    expect(cellOf(after, open, 'kw')).toEqual({ t: 'week', v: '2026-W50' });
    expect(cellOf(after, open, 'geplantKw')).toEqual({ t: 'week', v: '2026-W48' });
    expect(cellOf(after, done, 'kw')).toEqual({ t: 'week', v: '2026-W48' });
    expect(cellOf(after, later, 'kw')).toEqual({ t: 'week', v: '2026-W52' });
    expect(cellOf(after, none, 'kw')).toEqual({ t: 'empty' });

    // Zweiter Lauf in derselben Woche ändert nichts
    const again = await rollOverTasks(t.db, now);
    expect(again.find((c) => c.databaseId === tasksId)).toBeUndefined();
  });

  it('ergänzt bestehende Aufgaben-Module beim Start', async () => {
    const e2 = (
      (await get(`/api/workspaces/${ws['Büro E2']}/modules/aufgaben`)).json() as { id: string }
    ).id;
    // Stand vor dieser Änderung nachbilden
    await t.sql`delete from db_view where database_id = ${e2} and name = 'Nach Kalenderwoche'`;
    await t.sql`delete from db_field where database_id = ${e2} and key in ('kw', 'erledigtAm', 'geplantKw')`;
    let d = await load(e2);
    expect(d.fields.some((f) => f.key === 'kw')).toBe(false);

    await upgradeModules(t.db);
    d = await load(e2);
    const kw = d.fields.find((f) => f.key === 'kw')!;
    const zust = d.fields.find((f) => f.key === 'zustaendig')!;
    const faellig = d.fields.find((f) => f.key === 'faellig')!;
    expect(kw.position).toBeGreaterThan(zust.position);
    expect(kw.position).toBeLessThan(faellig.position);
    const hiddenIds = [fieldId(d, 'erledigtAm'), fieldId(d, 'geplantKw')];
    for (const v of d.views) expect(v.config.hidden).toEqual(expect.arrayContaining(hiddenIds));
    expect(d.views.filter((v) => v.name === 'Nach Kalenderwoche')).toHaveLength(1);
    expect(d.views.find((v) => v.name === 'Nach Kalenderwoche')!.config.groupBy).toBe(kw.id);
  });
});
