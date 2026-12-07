import type { DatabaseDto, RefOptionDto, TrashItemDto } from '@team-app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrap } from './bootstrap.js';
import { upgradeModules } from './lib/modules.js';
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
const load = async (id: string, cookie = users.kevin) => {
  const res = await get(`/api/databases/${id}`, cookie);
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as DatabaseDto;
};
const field = (d: DatabaseDto, name: string) => d.fields.find((f) => f.name === name)!;
const row = (d: DatabaseDto, title: string) => d.rows.find((r) => r.title === title)!;
const cell = (d: DatabaseDto, title: string, fieldName: string) =>
  row(d, title).cells[field(d, fieldName).id];

beforeAll(async () => {
  t = await setupTestApp({ DATA_DIR: `/tmp/team-app-test-db-${process.pid}` });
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

describe('Datenbanken', () => {
  let projekte = '';
  let stunden = '';

  it('legt eine Datenbank mit Namensfeld und Tabelle an; Einträge nicht im Baum', async () => {
    projekte = (
      await ok(
        send('POST', '/api/pages', users.kevin, {
          workspaceId: ws['KEKS ARCHITEKTEN'],
          title: 'Projekte',
          kind: 'database',
        }),
        201,
      )
    ).id;
    const d = await load(projekte);
    expect(d.fields.map((f) => f.type)).toEqual(['title']);
    expect(d.views.map((v) => v.type)).toEqual(['table']);

    await ok(
      send('POST', `/api/databases/${projekte}/rows`, users.anna, { title: 'Haus am See' }),
      201,
    );
    const tree = (
      await get(`/api/workspaces/${ws['KEKS ARCHITEKTEN']}/pages`, users.kevin)
    ).json() as {
      pages: { title: string }[];
    };
    expect(tree.pages.map((p) => p.title)).toEqual(['Projekte']);
    // Unterseiten in Datenbanken gibt es nicht.
    const res = await send('POST', '/api/pages', users.kevin, {
      workspaceId: ws['KEKS ARCHITEKTEN'],
      parentId: projekte,
    });
    expect(res.statusCode).toBe(400);
  });

  it('prüft und speichert Werte je Feldtyp', async () => {
    const add = (name: string, type: string, options: object = {}) =>
      ok(
        send('POST', `/api/databases/${projekte}/fields`, users.kevin, { name, type, options }),
        201,
      );
    await add('Honorar', 'number', { format: 'euro' });
    await add('Start', 'date');
    await add('Phase', 'select', {
      choices: [
        { id: 'lp1', name: 'LP 1', color: 'grau' },
        { id: 'lp5', name: 'LP 5', color: 'blau' },
      ],
    });
    await add('Fertig', 'checkbox');
    const dup = await send('POST', `/api/databases/${projekte}/fields`, users.kevin, {
      name: 'honorar',
      type: 'text',
    });
    expect(dup.statusCode).toBe(400);

    let d = await load(projekte);
    const r = row(d, 'Haus am See');
    await ok(
      send('PATCH', `/api/databases/${projekte}/rows/${r.id}`, users.anna, {
        values: {
          [field(d, 'Honorar').id]: '12.500,50',
          [field(d, 'Start').id]: '2026-03-01',
          [field(d, 'Phase').id]: 'lp5',
          [field(d, 'Fertig').id]: true,
        },
      }),
    );
    d = await load(projekte);
    expect(cell(d, 'Haus am See', 'Honorar')).toEqual({ t: 'number', v: 12500.5 });
    expect(cell(d, 'Haus am See', 'Start')).toEqual({ t: 'date', v: '2026-03-01' });
    expect(cell(d, 'Haus am See', 'Phase')).toEqual({ t: 'select', v: ['lp5'] });
    expect(cell(d, 'Haus am See', 'Fertig')).toEqual({ t: 'bool', v: true });

    const bad = await send('PATCH', `/api/databases/${projekte}/rows/${r.id}`, users.anna, {
      values: { [field(d, 'Phase').id]: 'lp9' },
    });
    expect(bad.statusCode).toBe(400);
    const computed = await send('PATCH', `/api/databases/${projekte}/rows/${r.id}`, users.anna, {
      values: { [field(d, 'Name').id]: 'x' },
    });
    expect(computed.statusCode).toBe(400);

    // Leeren
    await ok(
      send('PATCH', `/api/databases/${projekte}/rows/${r.id}`, users.anna, {
        values: { [field(d, 'Fertig').id]: false },
      }),
    );
    d = await load(projekte);
    expect(cell(d, 'Haus am See', 'Fertig')).toEqual({ t: 'bool', v: false });
  });

  it('rechnet Formeln und zieht Feldnamen beim Umbenennen nach', async () => {
    await ok(
      send('POST', `/api/databases/${projekte}/fields`, users.kevin, {
        name: 'Brutto',
        type: 'formula',
        options: { expr: 'RUNDEN([Honorar] * 1,19; 2)' },
      }),
      201,
    );
    let d = await load(projekte);
    expect(cell(d, 'Haus am See', 'Brutto')).toEqual({ t: 'number', v: 14875.6 });

    const broken = await send('POST', `/api/databases/${projekte}/fields`, users.kevin, {
      name: 'Kaputt',
      type: 'formula',
      options: { expr: 'WENN([Honorar] >' },
    });
    expect(broken.statusCode).toBe(400);

    await ok(
      send('PATCH', `/api/databases/${projekte}/fields/${field(d, 'Honorar').id}`, users.kevin, {
        name: 'Honorar netto',
      }),
    );
    d = await load(projekte);
    expect(field(d, 'Brutto').options.expr).toBe('RUNDEN([Honorar netto] * 1,19; 2)');
    expect(cell(d, 'Haus am See', 'Brutto')).toEqual({ t: 'number', v: 14875.6 });
  });

  it('verknüpft Datenbanken beidseitig und rechnet Rollups', async () => {
    stunden = (
      await ok(
        send('POST', '/api/pages', users.kevin, {
          workspaceId: ws['KEKS ARCHITEKTEN'],
          title: 'Stunden',
          kind: 'database',
        }),
        201,
      )
    ).id;
    await ok(
      send('POST', `/api/databases/${stunden}/fields`, users.kevin, {
        name: 'Dauer',
        type: 'number',
        options: { format: 'stunden' },
      }),
      201,
    );
    await ok(
      send('POST', `/api/databases/${stunden}/fields`, users.kevin, {
        name: 'Projekt',
        type: 'relation',
        options: { databaseId: projekte },
      }),
      201,
    );
    let s = await load(stunden);
    let p = await load(projekte);
    // Gegenfeld heißt wie die Datenbank
    const reverse = field(p, 'Stunden');
    expect(reverse.type).toBe('relation');
    expect(reverse.options.reverseFieldId).toBe(field(s, 'Projekt').id);

    const haus = row(p, 'Haus am See').id;
    for (const [title, dauer] of [
      ['Entwurf', 4],
      ['Termin', 2.5],
    ] as const) {
      await ok(
        send('POST', `/api/databases/${stunden}/rows`, users.anna, {
          title,
          values: { [field(s, 'Dauer').id]: dauer, [field(s, 'Projekt').id]: [haus] },
        }),
        201,
      );
    }
    p = await load(projekte);
    const refs = cell(p, 'Haus am See', 'Stunden');
    expect(refs?.t === 'refs' && refs.v.map((r) => r.name).sort()).toEqual(['Entwurf', 'Termin']);

    await ok(
      send('POST', `/api/databases/${projekte}/fields`, users.kevin, {
        name: 'Summe Stunden',
        type: 'rollup',
        options: { relationFieldId: reverse.id, targetFieldId: field(s, 'Dauer').id, fn: 'summe' },
      }),
      201,
    );
    await ok(
      send('POST', `/api/databases/${projekte}/fields`, users.kevin, {
        name: 'Einträge',
        type: 'rollup',
        options: { relationFieldId: reverse.id, fn: 'anzahl' },
      }),
      201,
    );
    p = await load(projekte);
    expect(cell(p, 'Haus am See', 'Summe Stunden')).toEqual({ t: 'number', v: 6.5 });
    expect(cell(p, 'Haus am See', 'Einträge')).toEqual({ t: 'number', v: 2 });
    expect(p.databases[stunden]?.title).toBe('Stunden');

    // Verknüpfung von der anderen Seite lösen
    s = await load(stunden);
    await ok(
      send('PATCH', `/api/databases/${stunden}/rows/${row(s, 'Termin').id}`, users.anna, {
        values: { [field(s, 'Projekt').id]: [] },
      }),
    );
    p = await load(projekte);
    expect(cell(p, 'Haus am See', 'Summe Stunden')).toEqual({ t: 'number', v: 4 });

    // Gelöschte Einträge zählen nicht mehr
    await ok(send('DELETE', `/api/databases/${stunden}/rows/${row(s, 'Entwurf').id}`, users.anna));
    p = await load(projekte);
    expect(cell(p, 'Haus am See', 'Einträge')).toEqual({ t: 'number', v: 0 });

    // Auswahl für Relationen
    const titles = (
      await get(`/api/databases/${stunden}/titles`, users.kevin)
    ).json() as RefOptionDto[];
    expect(titles.map((x) => x.name)).toEqual(['Termin']);
    const dbs = (
      await get(`/api/workspaces/${ws['KEKS ARCHITEKTEN']}/databases`, users.kevin)
    ).json() as RefOptionDto[];
    expect(dbs.map((x) => x.name).sort()).toEqual(['Projekte', 'Stunden']);
  });

  it('Mitglieder löschen Einträge und holen sie aus dem Papierkorb', async () => {
    const s = await load(stunden);
    const trash = (
      await get(`/api/workspaces/${ws['KEKS ARCHITEKTEN']}/trash`, users.anna)
    ).json() as TrashItemDto[];
    expect(trash.map((x) => x.title)).toContain('Entwurf');
    const entwurf = trash.find((x) => x.title === 'Entwurf')!;
    await ok(send('POST', `/api/pages/${entwurf.id}/restore`, users.anna));
    const after = await load(stunden);
    expect(after.rows.length).toBe(s.rows.length + 1);
    // Datenbank selbst löschen braucht Vollzugriff
    const res = await send('DELETE', `/api/pages/${stunden}`, users.anna);
    expect(res.statusCode).toBe(403);
  });

  it('entfernt Relationen samt Gegenfeld und räumt Werte auf', async () => {
    const p = await load(projekte);
    await ok(
      send('DELETE', `/api/databases/${projekte}/fields/${field(p, 'Stunden').id}`, users.kevin),
    );
    const s = await load(stunden);
    expect(s.fields.find((f) => f.name === 'Projekt')).toBeUndefined();
    const p2 = await load(projekte);
    expect(cell(p2, 'Haus am See', 'Einträge')).toEqual({ t: 'error', v: 'Relation fehlt' });
    const title = await send(
      'DELETE',
      `/api/databases/${projekte}/fields/${field(p, 'Name').id}`,
      users.kevin,
    );
    expect(title.statusCode).toBe(400);
  });

  it('Ansichten anlegen, ändern, die letzte bleibt', async () => {
    const v = await ok(
      send('POST', `/api/databases/${projekte}/views`, users.anna, {
        name: 'Board',
        type: 'board',
      }),
      201,
    );
    let d = await load(projekte);
    const board = d.views.find((x) => x.id === v.id)!;
    expect(board.config.groupBy).toBe(field(d, 'Phase').id);
    await ok(
      send('PATCH', `/api/databases/${projekte}/views/${v.id}`, users.anna, {
        config: { ...board.config, sorts: [{ fieldId: field(d, 'Start').id, dir: 'desc' }] },
      }),
    );
    d = await load(projekte);
    expect(d.views.find((x) => x.id === v.id)!.config.sorts).toHaveLength(1);
    await ok(send('DELETE', `/api/databases/${projekte}/views/${v.id}`, users.anna));
    const last = await send(
      'DELETE',
      `/api/databases/${projekte}/views/${d.views[0]!.id}`,
      users.anna,
    );
    expect(last.statusCode).toBe(400);
  });

  it('andere Workspaces sehen nichts', async () => {
    expect((await get(`/api/databases/${projekte}`, users.bob)).statusCode).toBe(404);
    const d = await load(projekte);
    const res = await send('PATCH', `/api/databases/${projekte}/rows/${d.rows[0]!.id}`, users.bob, {
      title: 'x',
    });
    expect(res.statusCode).toBe(404);
  });

  it('Relation zu einer nicht lesbaren Datenbank zeigt keinen Inhalt', async () => {
    const fremd = (
      await ok(
        send('POST', '/api/pages', users.bob, {
          workspaceId: ws['Invention Architekten'],
          title: 'Fremd',
          kind: 'database',
        }),
        201,
      )
    ).id;
    const res = await send('POST', `/api/databases/${projekte}/fields`, users.anna, {
      name: 'Fremd',
      type: 'relation',
      options: { databaseId: fremd },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('Module Projekte und Kontakte', () => {
  it('legt Module beim ersten Öffnen an, mit festen Feldern und Relation zum Bauherrn', async () => {
    const W = ws['KEKS ARCHITEKTEN'];
    const p1 = (await get(`/api/workspaces/${W}/modules/projekte`, users.anna)).json() as {
      id: string;
    };
    const p2 = (await get(`/api/workspaces/${W}/modules/projekte`, users.kevin)).json() as {
      id: string;
    };
    expect(p2.id).toBe(p1.id);
    const k = (await get(`/api/workspaces/${W}/modules/kontakte`, users.kevin)).json() as {
      id: string;
    };

    const projekte = await load(p1.id);
    expect(projekte.fields.map((f) => f.name)).toContain('Projektnummer');
    expect(projekte.fields.filter((f) => f.locked).length).toBe(11);
    expect(projekte.views.map((v) => v.type)).toEqual(['table', 'board']);
    const bauherr = field(projekte, 'Bauherr');
    expect(bauherr.options.databaseId).toBe(k.id);
    const kontakte = await load(k.id);
    expect(field(kontakte, 'Projekte').options.reverseFieldId).toBe(bauherr.id);

    // Kontakt anlegen und als Bauherr verknüpfen
    const kontakt = await ok(
      send('POST', `/api/databases/${k.id}/rows`, users.anna, { title: 'Familie Berger' }),
      201,
    );
    await ok(
      send('POST', `/api/databases/${p1.id}/rows`, users.anna, {
        title: 'Haus am See',
        values: { [bauherr.id]: [kontakt.id], [field(projekte, 'Projektnummer').id]: '2301' },
      }),
      201,
    );
    const k2 = await load(k.id);
    const refs = cell(k2, 'Familie Berger', 'Projekte');
    expect(refs?.t === 'refs' && refs.v.map((r) => r.name)).toEqual(['Haus am See']);

    // Feste Felder bleiben, freie kommen dazu
    const del = await send('DELETE', `/api/databases/${p1.id}/fields/${bauherr.id}`, users.kevin);
    expect(del.statusCode).toBe(400);
    await ok(
      send('POST', `/api/databases/${p1.id}/fields`, users.anna, {
        name: 'Grundstück m²',
        type: 'number',
      }),
      201,
    );
    const free = field(await load(p1.id), 'Grundstück m²');
    expect(free.locked).toBeUndefined();
    await ok(send('DELETE', `/api/databases/${p1.id}/fields/${free.id}`, users.anna));

    // Modul selbst: nicht löschen, nicht umbenennen, nicht im Baum
    expect((await send('DELETE', `/api/pages/${p1.id}`, users.kevin)).statusCode).toBe(400);
    expect(
      (await send('PATCH', `/api/pages/${p1.id}`, users.kevin, { title: 'X' })).statusCode,
    ).toBe(400);
    const tree = (await get(`/api/workspaces/${W}/pages`, users.kevin)).json() as {
      pages: { id: string }[];
    };
    expect(tree.pages.some((p) => p.id === p1.id || p.id === k.id)).toBe(false);
    const detail = (await get(`/api/pages/${p1.id}`, users.kevin)).json() as { module: string };
    expect(detail.module).toBe('projekte');

    // Andere Workspaces
    expect((await get(`/api/workspaces/${W}/modules/projekte`, users.bob)).statusCode).toBe(404);
    expect((await get(`/api/databases/${p1.id}`, users.bob)).statusCode).toBe(404);
    expect((await get(`/api/workspaces/${W}/modules/unbekannt`, users.kevin)).statusCode).toBe(404);
  });

  it('Kontakte: Vor- und Nachname, Name daraus abgeleitet, gleiche Namen erlaubt', async () => {
    const W = ws['KEKS ARCHITEKTEN'];
    const k = (await get(`/api/workspaces/${W}/modules/kontakte`, users.kevin)).json() as {
      id: string;
    };
    let d = await load(k.id);
    const vor = field(d, 'Vorname');
    const nach = field(d, 'Nachname');
    const firma = field(d, 'Firma');
    expect(vor.locked && nach.locked).toBe(true);
    // Standardansicht: nach Nachname, dann Name
    expect(d.views[0]!.config.sorts.map((s) => s.fieldId)).toEqual([nach.id, field(d, 'Name').id]);
    // Name ist ausgeblendet, er wird automatisch gebildet
    expect(d.views[0]!.config.hidden).toContain(field(d, 'Name').id);

    const a = await ok(
      send('POST', `/api/databases/${k.id}/rows`, users.anna, {
        values: { [vor.id]: 'Hans', [nach.id]: 'Müller' },
      }),
      201,
    );
    // Zweimal Müller ist erlaubt
    await ok(
      send('POST', `/api/databases/${k.id}/rows`, users.anna, {
        values: { [vor.id]: 'Hans', [nach.id]: 'Müller' },
      }),
      201,
    );
    const f = await ok(
      send('POST', `/api/databases/${k.id}/rows`, users.anna, {
        values: { [firma.id]: 'Müller Bau GmbH' },
      }),
      201,
    );
    d = await load(k.id);
    expect(d.rows.filter((r) => r.title === 'Hans Müller')).toHaveLength(2);
    expect(d.rows.find((r) => r.id === f.id)!.title).toBe('Müller Bau GmbH');

    // Name folgt Vorname …
    await ok(
      send('PATCH', `/api/databases/${k.id}/rows/${a.id}`, users.anna, {
        values: { [vor.id]: 'Johann' },
      }),
    );
    d = await load(k.id);
    expect(d.rows.find((r) => r.id === a.id)!.title).toBe('Johann Müller');
    // … bis er von Hand geändert wird
    await ok(
      send('PATCH', `/api/databases/${k.id}/rows/${a.id}`, users.anna, { title: 'Dr. J. Müller' }),
    );
    await ok(
      send('PATCH', `/api/databases/${k.id}/rows/${a.id}`, users.anna, {
        values: { [vor.id]: 'Jo' },
      }),
    );
    d = await load(k.id);
    expect(d.rows.find((r) => r.id === a.id)!.title).toBe('Dr. J. Müller');
  });

  it('neuer Kontakt nur mit Namen (aus einer Verknüpfung): Person oder Firma erkannt', async () => {
    const W = ws['KEKS ARCHITEKTEN'];
    const k = (await get(`/api/workspaces/${W}/modules/kontakte`, users.kevin)).json() as {
      id: string;
    };
    await ok(
      send('POST', `/api/databases/${k.id}/rows`, users.anna, { title: 'Eva Maria Roth' }),
      201,
    );
    await ok(
      send('POST', `/api/databases/${k.id}/rows`, users.anna, { title: 'Holz Huber GmbH' }),
      201,
    );
    await ok(
      send('POST', `/api/databases/${k.id}/rows`, users.anna, { title: 'Stadtbauamt Ulm' }),
      201,
    );
    const d = await load(k.id);
    const text = (title: string, f: string) => {
      const c = cell(d, title, f);
      return c?.t === 'text' ? c.v : null;
    };
    const art = (title: string) => {
      const c = cell(d, title, 'Art');
      return c?.t === 'select' ? c.v : null;
    };
    expect(text('Eva Maria Roth', 'Vorname')).toBe('Eva Maria');
    expect(text('Eva Maria Roth', 'Nachname')).toBe('Roth');
    expect(art('Eva Maria Roth')).toEqual(['person']);
    expect(text('Holz Huber GmbH', 'Firma')).toBe('Holz Huber GmbH');
    expect(text('Holz Huber GmbH', 'Nachname')).toBeNull();
    expect(art('Holz Huber GmbH')).toEqual(['firma']);
    expect(text('Stadtbauamt Ulm', 'Firma')).toBe('Stadtbauamt Ulm');
    // Name bleibt abgeleitet: Nachname ändern zieht den Namen nach.
    const roth = row(d, 'Eva Maria Roth');
    await ok(
      send('PATCH', `/api/databases/${k.id}/rows/${roth.id}`, users.anna, {
        values: { [field(d, 'Nachname').id]: 'Roth-Weber' },
      }),
    );
    expect(row(await load(k.id), 'Eva Maria Roth-Weber')).toBeDefined();
  });

  it('ergänzt Vor-/Nachname in bestehenden Kontakten und teilt Namen auf', async () => {
    const W = ws['Invention Architekten'];
    const k = (await get(`/api/workspaces/${W}/modules/kontakte`, users.bob)).json() as {
      id: string;
    };
    let d = await load(k.id, users.bob);
    const art = field(d, 'Art');
    const name = field(d, 'Name');
    const add = (title: string, a?: string) =>
      ok(
        send('POST', `/api/databases/${k.id}/rows`, users.bob, {
          title,
          values: a ? { [art.id]: a } : {},
        }),
        201,
      );
    await add('Anna Maria Schulz', 'person');
    await add('Statik Plus GmbH', 'firma');
    await add('Bauamt Nord');
    // Stand vor dieser Änderung: ohne Vor-/Nachname, eigene Spaltenreihenfolge
    const old = [field(d, 'Bild').id, field(d, 'Vorname').id, field(d, 'Nachname').id];
    const order = d.fields.map((x) => x.id).filter((x) => !old.includes(x) && x !== name.id);
    await ok(
      send('PATCH', `/api/databases/${k.id}/views/${d.views[0]!.id}`, users.bob, {
        config: { ...d.views[0]!.config, order },
      }),
    );
    await t.sql`delete from db_field where id in ${t.sql(old)}`;

    // Beim Start bzw. beim Öffnen des Moduls ergänzt
    await upgradeModules(t.db);
    d = await load(k.id, users.bob);
    const vor = field(d, 'Vorname');
    const nach = field(d, 'Nachname');
    expect(vor.position).toBeLessThan(nach.position);
    expect(nach.position).toBeLessThan(art.position);
    // Neue Felder vorn in der eigenen Reihenfolge (Name war dort nicht aufgeführt)
    expect(d.views[0]!.config.order.slice(0, 4)).toEqual([
      field(d, 'Bild').id,
      vor.id,
      nach.id,
      order[0],
    ]);
    expect(cell(d, 'Anna Maria Schulz', 'Vorname')).toEqual({ t: 'text', v: 'Anna Maria' });
    expect(cell(d, 'Anna Maria Schulz', 'Nachname')).toEqual({ t: 'text', v: 'Schulz' });
    expect(cell(d, 'Statik Plus GmbH', 'Firma')).toEqual({ t: 'text', v: 'Statik Plus GmbH' });
    expect(cell(d, 'Bauamt Nord', 'Nachname')).toEqual({ t: 'empty' });
    expect(d.rows.map((r) => r.title).sort()).toEqual([
      'Anna Maria Schulz',
      'Bauamt Nord',
      'Statik Plus GmbH',
    ]);
    // Einmal reicht
    d = await load(k.id, users.bob);
    expect(d.fields.filter((x) => x.name === 'Vorname')).toHaveLength(1);
  });

  it('zeigt geteilte Projekte anderer Büros, ganz oder einzeln', async () => {
    const W = ws['KEKS ARCHITEKTEN'];
    const I = ws['Invention Architekten'];
    const inv = (await get(`/api/workspaces/${I}/modules/projekte`, users.bob)).json() as {
      id: string;
    };
    const a = await ok(
      send('POST', `/api/databases/${inv.id}/rows`, users.bob, { title: 'Turnhalle Nord' }),
      201,
    );
    await ok(send('POST', `/api/databases/${inv.id}/rows`, users.bob, { title: 'Intern' }), 201);
    const shared = async () =>
      (await get(`/api/workspaces/${W}/modules/projekte/shared`, users.anna)).json() as {
        databaseId: string;
        workspaceName: string;
        level: string;
        count: number;
      }[];
    expect(await shared()).toEqual([]);

    // Ein Projekt an KEKS teilen: nur dieses ist sichtbar
    await ok(
      send('PUT', `/api/pages/${a.id}/access`, users.bob, {
        restricted: false,
        grants: [{ subjectType: 'workspace', subjectId: W, level: 'edit' }],
      }),
    );
    expect(await shared()).toEqual([
      {
        databaseId: inv.id,
        workspaceId: I,
        workspaceName: 'Invention Architekten',
        level: 'none',
        count: 1,
      },
    ]);
    const only = await load(inv.id, users.anna);
    expect(only.level).toBe('none');
    expect(only.rows.map((r) => r.title)).toEqual(['Turnhalle Nord']);
    const nr = field(only, 'Projektnummer');
    await ok(
      send('PATCH', `/api/databases/${inv.id}/rows/${a.id}`, users.anna, {
        values: { [nr.id]: '1207' },
      }),
    );
    expect(
      (await send('POST', `/api/databases/${inv.id}/rows`, users.anna, { title: 'X' })).statusCode,
    ).toBe(404);

    // Ganze Datenbank teilen braucht Vollzugriff (Admins); hier KEKS an Invention, lesend
    const keks = (await get(`/api/workspaces/${W}/modules/projekte`, users.kevin)).json() as {
      id: string;
    };
    await ok(
      send('PUT', `/api/pages/${keks.id}/access`, users.kevin, {
        restricted: false,
        grants: [{ subjectType: 'workspace', subjectId: I, level: 'read' }],
      }),
    );
    const fromKeks = (
      await get(`/api/workspaces/${I}/modules/projekte/shared`, users.bob)
    ).json() as {
      workspaceName: string;
      level: string;
      count: number;
    }[];
    expect(fromKeks).toEqual([
      expect.objectContaining({ workspaceName: 'KEKS ARCHITEKTEN', level: 'read', count: 1 }),
    ]);
    expect((await load(keks.id, users.bob)).rows.length).toBe(1);

    // Wer im anderen Büro Mitglied ist, sieht es dort und nicht als geteilt
    const own = (await get(`/api/workspaces/${W}/modules/projekte/shared`, users.kevin)).json() as {
      workspaceName: string;
    }[];
    expect(own.some((o) => o.workspaceName === 'KEKS ARCHITEKTEN')).toBe(false);
  });

  it('Aufgaben mit Unteraufgaben und Projekt', async () => {
    const W = ws['KEKS ARCHITEKTEN'];
    const a = (await get(`/api/workspaces/${W}/modules/aufgaben`, users.anna)).json() as {
      id: string;
    };
    const p = (await get(`/api/workspaces/${W}/modules/projekte`, users.anna)).json() as {
      id: string;
    };
    const tasks = await load(a.id);
    expect(tasks.module).toBe('aufgaben');
    const parentField = field(tasks, 'Übergeordnet');
    const subField = field(tasks, 'Unteraufgaben');
    expect(subField.key).toBe('unteraufgaben');
    expect(parentField.options.databaseId).toBe(a.id);
    expect(tasks.views[0]!.config.filters).toEqual([
      { fieldId: parentField.id, op: 'leer', value: null },
    ]);
    const projekte = await load(p.id);
    const reverse = field(projekte, 'Aufgaben');
    expect(projekte.views.every((v) => v.config.hidden.includes(reverse.id))).toBe(true);

    const haus = projekte.rows.find((r) => r.title === 'Haus am See')!;
    const parent = await ok(
      send('POST', `/api/databases/${a.id}/rows`, users.anna, {
        title: 'Bauantrag einreichen',
        values: { [field(tasks, 'Projekt').id]: [haus.id] },
      }),
      201,
    );
    await ok(
      send('POST', `/api/databases/${a.id}/rows`, users.anna, {
        title: 'Statik anfragen',
        values: { [parentField.id]: [parent.id] },
      }),
      201,
    );
    const after = await load(a.id);
    const subs = cell(after, 'Bauantrag einreichen', 'Unteraufgaben');
    expect(subs?.t === 'refs' && subs.v.map((r) => r.name)).toEqual(['Statik anfragen']);
    const inProject = cell(await load(p.id), 'Haus am See', 'Aufgaben');
    expect(inProject?.t === 'refs' && inProject.v.map((r) => r.name)).toEqual([
      'Bauantrag einreichen',
    ]);
  });
});
