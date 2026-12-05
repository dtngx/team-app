import type { GraphEvent } from '../lib/outlook.js';

type Stored = GraphEvent & { ver: number };
type Box = {
  tenant: string;
  events: Map<string, Stored>;
  removed: Map<string, number>;
  ver: number;
};

/**
 * Kleiner Ersatz für Microsoft Graph (Token, Postfach, Termine, Delta der Kalenderansicht).
 * Zeitfenster der Delta-Abfrage werden nicht ausgewertet.
 */
export function createFakeGraph() {
  const consented = new Set<string>();
  const boxes = new Map<string, Box>();
  const calls: string[] = [];
  let seq = 0;

  const json = (status: number, body?: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  const notFound = () => json(404, { error: { code: 'ErrorItemNotFound', message: 'Not found' } });

  const touch = (box: Box, e: GraphEvent) => {
    box.ver += 1;
    box.events.set(e.id, { ...e, ver: box.ver });
  };

  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url.pathname}`);

    if (url.hostname === 'login.microsoftonline.com') {
      const tenant = url.pathname.split('/')[1]!;
      return consented.has(tenant)
        ? json(200, { access_token: `token-${tenant}`, expires_in: 3600 })
        : json(400, { error: 'invalid_client' });
    }

    const tenant = (init?.headers as Record<string, string>).authorization?.replace(
      'Bearer token-',
      '',
    );
    const m = url.pathname.match(/^\/v1\.0\/users\/([^/]+)\/(.+)$/);
    if (!m) return notFound();
    const box = boxes.get(decodeURIComponent(m[1]!));
    if (!box || box.tenant !== tenant) return notFound();
    const rest = m[2]!;

    if (rest === 'calendar') return json(200, { id: 'cal' });
    if (rest === 'calendarView/delta') {
      const since = Number(url.searchParams.get('$deltatoken') ?? 0);
      const value: GraphEvent[] = [];
      for (const e of box.events.values()) {
        if (e.ver > since) {
          const { ver: _v, ...rest } = e;
          value.push(rest);
        }
      }
      for (const [id, ver] of box.removed) {
        if (ver > since && since > 0) value.push({ id, '@removed': { reason: 'deleted' } });
      }
      const link = new URL(url);
      link.search = `?$deltatoken=${box.ver}`;
      return json(200, { value, '@odata.deltaLink': link.href });
    }
    if (rest === 'events' && method === 'POST') {
      const body = JSON.parse(String(init!.body)) as GraphEvent;
      const id = `ev${++seq}`;
      const e: GraphEvent = {
        ...body,
        id,
        iCalUId: `uid${seq}`,
        isOrganizer: true,
        sensitivity: 'normal',
        // Graph liefert mit Prefer UTC die Zeiten in UTC; Ganztags als Datum um Mitternacht.
        start: toUtc(body.start!, body.isAllDay),
        end: toUtc(body.end!, body.isAllDay),
      };
      touch(box, e);
      return json(201, e);
    }
    const ev = rest.match(/^events\/(.+)$/);
    if (ev) {
      const id = decodeURIComponent(ev[1]!);
      const e = box.events.get(id);
      if (!e) return notFound();
      if (method === 'DELETE') {
        box.events.delete(id);
        box.ver += 1;
        box.removed.set(id, box.ver);
        return new Response(null, { status: 204 });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(String(init!.body)) as GraphEvent;
        const next = { ...e, ...body };
        if (body.start) next.start = toUtc(body.start, body.isAllDay);
        if (body.end) next.end = toUtc(body.end, body.isAllDay);
        touch(box, next);
        return json(200, next);
      }
      return json(200, e);
    }
    return notFound();
  }) as typeof globalThis.fetch;

  return {
    fetch,
    calls,
    consent: (tenant: string) => consented.add(tenant),
    mailbox: (address: string, tenant: string) =>
      boxes.set(address, { tenant, events: new Map(), removed: new Map(), ver: 0 }),
    events: (address: string) => [...boxes.get(address)!.events.values()],
    /** Termin direkt in Outlook anlegen oder ändern. */
    put: (address: string, e: Partial<GraphEvent> & { id?: string }) => {
      const box = boxes.get(address)!;
      const id = e.id ?? `ol${++seq}`;
      const prev = box.events.get(id);
      const next = {
        iCalUId: `uid-${id}`,
        isOrganizer: true,
        sensitivity: 'normal',
        ...prev,
        ...e,
        id,
      } as GraphEvent;
      touch(box, next);
      return id;
    },
    remove: (address: string, id: string) => {
      const box = boxes.get(address)!;
      box.events.delete(id);
      box.ver += 1;
      box.removed.set(id, box.ver);
    },
  };
}

/** Zeitangabe (UTC oder Berlin) in die UTC-Darstellung von Graph umrechnen. */
function toUtc(t: { dateTime: string; timeZone: string }, allDay?: boolean) {
  if (allDay || t.timeZone === 'UTC') return { dateTime: `${t.dateTime}.0000000`, timeZone: 'UTC' };
  return t;
}
