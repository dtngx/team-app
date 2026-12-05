import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Db } from '../db/client.js';
import {
  calendarEvent,
  eventAttendee,
  membership,
  outlookLink,
  outlookMailbox,
  outlookTenant,
  user,
} from '../db/schema.js';
import type { Env } from '../env.js';
import { newId } from './ids.js';

/**
 * Zweiwege-Abgleich mit Outlook über Microsoft Graph.
 *
 * - Eine mehrinstanzenfähige Entra-App; jeder Tenant (Büro) erteilt einmal die Admin-Zustimmung
 *   und wird mit dem Workspace seines Büros verbunden (Anwendungsberechtigung Calendars.ReadWrite).
 * - Outlook → App: je Postfach Delta-Abfrage der Kalenderansicht; neue Termine landen im
 *   Workspace des Tenants. Besprechungen mit gleicher iCalUId werden nicht doppelt angelegt.
 * - App → Outlook: Termine werden in die Postfächer von Ersteller und Teilnehmenden geschrieben,
 *   ohne Einladungs-Mails. Die Kopien merkt sich `outlook_link`.
 */

const LOGIN = 'https://login.microsoftonline.com';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const SCOPE = 'https://graph.microsoft.com/.default';
/** Zeitfenster des Abgleichs. */
const PAST_DAYS = 30;
const FUTURE_DAYS = 365;
/** Nach dieser Zeit beginnt der Abgleich mit neuem Zeitfenster. */
const WINDOW_RENEW_MS = 7 * 24 * 3600_000;
const BERLIN = 'W. Europe Standard Time';

export class GraphError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

type DateTimeTz = { dateTime: string; timeZone: string };
export type GraphEvent = {
  id: string;
  '@removed'?: { reason: string };
  subject?: string | null;
  start?: DateTimeTz;
  end?: DateTimeTz;
  isAllDay?: boolean;
  isCancelled?: boolean;
  isOrganizer?: boolean;
  sensitivity?: string;
  iCalUId?: string | null;
  location?: { displayName?: string | null } | null;
  body?: { contentType?: string; content?: string | null } | null;
};

type Log = (msg: string, err?: unknown) => void;

/** Tag in Berlin als JJJJ-MM-TT. */
export const berlinDay = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(d);

/** Mitternacht in Berlin für einen Tag JJJJ-MM-TT als Zeitpunkt. */
export function berlinMidnight(day: string): Date {
  const utc = new Date(`${day}T00:00:00Z`);
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Berlin',
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(utc),
  );
  return new Date(utc.getTime() - hour * 3600_000);
}

/** Graph-Zeit (mit `Prefer: outlook.timezone="UTC"`) als Date. */
const fromGraph = (t: DateTimeTz) => new Date(`${t.dateTime.slice(0, 19)}Z`);

export function createOutlook({
  db,
  env,
  fetch: http = fetch,
  log = () => {},
}: {
  db: Db;
  env: Env;
  fetch?: typeof fetch;
  log?: Log;
}) {
  const enabled = Boolean(env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET);
  const redirectUri = new URL('/api/outlook/callback', env.PUBLIC_URL).href;

  /* ------------------------------ Zustimmung ------------------------------ */

  const sign = (data: string) =>
    createHmac('sha256', env.BETTER_AUTH_SECRET).update(`outlook:${data}`).digest('base64url');

  /** Link zur Admin-Zustimmung; `state` bindet Workspace, Person und Ablaufzeit. */
  const consentUrl = (workspaceId: string, userId: string) => {
    const data = Buffer.from(
      JSON.stringify({ w: workspaceId, u: userId, e: Date.now() + 30 * 60_000 }),
    ).toString('base64url');
    const url = new URL(`${LOGIN}/organizations/v2.0/adminconsent`);
    url.searchParams.set('client_id', env.MICROSOFT_CLIENT_ID ?? '');
    url.searchParams.set('scope', SCOPE);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('state', `${data}.${sign(data)}`);
    return url.href;
  };

  /** `state` prüfen; liefert Workspace-ID oder null. */
  const readState = (state: string, userId: string): string | null => {
    const [data, mac] = state.split('.');
    if (!data || !mac) return null;
    const a = Buffer.from(mac);
    const b = Buffer.from(sign(data));
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      const s = JSON.parse(Buffer.from(data, 'base64url').toString()) as {
        w: string;
        u: string;
        e: number;
      };
      return s.u === userId && s.e > Date.now() ? s.w : null;
    } catch {
      return null;
    }
  };

  /* ------------------------------- Graph ------------------------------- */

  const tokens = new Map<string, { value: string; until: number }>();

  async function token(tenantId: string) {
    const cached = tokens.get(tenantId);
    if (cached && cached.until > Date.now()) return cached.value;
    const res = await http(`${LOGIN}/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env.MICROSOFT_CLIENT_ID ?? '',
        client_secret: env.MICROSOFT_CLIENT_SECRET ?? '',
        scope: SCOPE,
        grant_type: 'client_credentials',
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!res.ok || !body.access_token) {
      throw new GraphError(
        res.status,
        body.error ?? 'token_failed',
        `Anmeldung bei Microsoft fehlgeschlagen (${body.error ?? res.status}).`,
      );
    }
    tokens.set(tenantId, {
      value: body.access_token,
      until: Date.now() + ((body.expires_in ?? 3600) - 120) * 1000,
    });
    return body.access_token;
  }

  async function graph<T>(
    tenantId: string,
    method: string,
    pathOrUrl: string,
    body?: unknown,
    retry = true,
  ): Promise<T> {
    const url = pathOrUrl.startsWith('https://') ? pathOrUrl : `${GRAPH}${pathOrUrl}`;
    const res = await http(url, {
      method,
      headers: {
        authorization: `Bearer ${await token(tenantId)}`,
        'content-type': 'application/json',
        prefer: 'outlook.timezone="UTC", outlook.body-content-type="text", odata.maxpagesize=100',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 429 && retry) {
      const wait = Math.min(Number(res.headers.get('retry-after') ?? 5), 30);
      await new Promise((r) => setTimeout(r, wait * 1000));
      return graph(tenantId, method, pathOrUrl, body, false);
    }
    if (res.status === 401 && retry) {
      tokens.delete(tenantId);
      return graph(tenantId, method, pathOrUrl, body, false);
    }
    if (res.status === 204) return undefined as T;
    const json = (await res.json().catch(() => ({}))) as T & {
      error?: { code?: string; message?: string };
    };
    if (!res.ok) {
      const code = json.error?.code ?? String(res.status);
      throw new GraphError(res.status, code, json.error?.message ?? `Graph ${res.status}`);
    }
    return json;
  }

  const mailboxPath = (address: string) => `/users/${encodeURIComponent(address)}`;

  /* ------------------------------ Warteschlange ------------------------------ */

  // Alle Graph-Vorgänge nacheinander: kein doppelter Abgleich, keine Wettläufe.
  let queue: Promise<unknown> = Promise.resolve();
  function enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = queue.then(job, job);
    queue = run.catch(() => {});
    return run;
  }

  /* ------------------------------ Verbinden ------------------------------ */

  /** Tenant nach erteilter Zustimmung mit dem Workspace verbinden. */
  async function connect(tenantId: string, workspaceId: string, userId: string) {
    await token(tenantId); // prüft, ob die Zustimmung wirklich vorliegt
    const [other] = await db
      .select()
      .from(outlookTenant)
      .where(and(eq(outlookTenant.tenantId, tenantId), ne(outlookTenant.workspaceId, workspaceId)));
    if (other) throw new GraphError(409, 'tenant_taken', 'Tenant ist schon verbunden.');
    await db.delete(outlookTenant).where(eq(outlookTenant.workspaceId, workspaceId));
    await db.insert(outlookTenant).values({ tenantId, workspaceId, connectedBy: userId });
    await enqueue(() => discover(tenantId));
  }

  async function disconnect(workspaceId: string) {
    await enqueue(async () => {
      const [t] = await db
        .select()
        .from(outlookTenant)
        .where(eq(outlookTenant.workspaceId, workspaceId));
      if (!t) return;
      const boxes = await db
        .select({ userId: outlookMailbox.userId })
        .from(outlookMailbox)
        .where(eq(outlookMailbox.tenantId, t.tenantId));
      if (boxes.length) {
        // Verknüpfungen lösen; Termine bleiben in App und Outlook bestehen.
        const ids = boxes.map((b) => b.userId);
        await db.delete(outlookLink).where(inArray(outlookLink.userId, ids));
      }
      await db.delete(outlookTenant).where(eq(outlookTenant.tenantId, t.tenantId));
      tokens.delete(t.tenantId);
    });
  }

  /** Postfächer der Workspace-Mitglieder im Tenant suchen. */
  async function discover(tenantId: string) {
    const [t] = await db.select().from(outlookTenant).where(eq(outlookTenant.tenantId, tenantId));
    if (!t) return;
    const members = await db
      .select({ id: user.id, email: user.email })
      .from(membership)
      .innerJoin(user, eq(user.id, membership.userId))
      .leftJoin(outlookMailbox, eq(outlookMailbox.userId, user.id))
      .where(and(eq(membership.workspaceId, t.workspaceId), isNull(outlookMailbox.userId)));
    for (const m of members) {
      try {
        await graph(tenantId, 'GET', `${mailboxPath(m.email)}/calendar?$select=id`);
        await db
          .insert(outlookMailbox)
          .values({ userId: m.id, tenantId, address: m.email })
          .onConflictDoNothing();
      } catch (err) {
        if (!(err instanceof GraphError) || err.status >= 500) throw err;
        // Kein Postfach in diesem Tenant (anderes Büro oder abweichende Adresse).
      }
    }
  }

  /* --------------------------- Outlook → App --------------------------- */

  type Mailbox = typeof outlookMailbox.$inferSelect;

  async function syncMailbox(box: Mailbox) {
    const [t] = await db
      .select()
      .from(outlookTenant)
      .where(eq(outlookTenant.tenantId, box.tenantId));
    if (!t || box.paused) return;
    const renew =
      !box.deltaLink || !box.deltaSince || +box.deltaSince < Date.now() - WINDOW_RENEW_MS;
    let next: string | undefined;
    let deltaSince = box.deltaSince;
    if (renew) {
      const lo = new Date(Date.now() - PAST_DAYS * 86400_000).toISOString();
      const hi = new Date(Date.now() + FUTURE_DAYS * 86400_000).toISOString();
      next = `${mailboxPath(box.address)}/calendarView/delta?startDateTime=${lo}&endDateTime=${hi}`;
      deltaSince = new Date();
    } else {
      next = box.deltaLink!;
    }
    let deltaLink: string | undefined;
    try {
      while (next) {
        const page: {
          value: GraphEvent[];
          '@odata.nextLink'?: string;
          '@odata.deltaLink'?: string;
        } = await graph(box.tenantId, 'GET', next);
        for (const item of page.value) await applyItem(box.userId, t.workspaceId, item);
        next = page['@odata.nextLink'];
        deltaLink = page['@odata.deltaLink'] ?? deltaLink;
      }
    } catch (err) {
      // Abgelaufener Delta-Stand: beim nächsten Lauf neu beginnen.
      if (err instanceof GraphError && (err.status === 410 || err.code === 'SyncStateNotFound')) {
        await db
          .update(outlookMailbox)
          .set({ deltaLink: null, deltaSince: null })
          .where(eq(outlookMailbox.userId, box.userId));
      }
      throw err;
    }
    await db
      .update(outlookMailbox)
      .set({ deltaLink: deltaLink ?? null, deltaSince, lastSyncAt: new Date(), error: null })
      .where(eq(outlookMailbox.userId, box.userId));
  }

  /** Felder eines Outlook-Termins in App-Felder übersetzen. */
  function fields(item: GraphEvent) {
    if (!item.start || !item.end) return null;
    const isPrivate = item.sensitivity === 'private' || item.sensitivity === 'confidential';
    const allDay = Boolean(item.isAllDay);
    return {
      title: isPrivate ? 'Privat' : (item.subject?.trim() || 'Ohne Titel').slice(0, 300),
      startsAt: allDay ? berlinMidnight(item.start.dateTime.slice(0, 10)) : fromGraph(item.start),
      endsAt: allDay ? berlinMidnight(item.end.dateTime.slice(0, 10)) : fromGraph(item.end),
      allDay,
      location: isPrivate ? '' : (item.location?.displayName ?? '').slice(0, 300),
      note: isPrivate ? '' : (item.body?.content ?? '').trim().slice(0, 5000),
      private: isPrivate,
      readOnly: isPrivate || item.isOrganizer === false,
    };
  }

  async function applyItem(userId: string, homeWs: string, item: GraphEvent) {
    const [link] = await db
      .select()
      .from(outlookLink)
      .where(and(eq(outlookLink.userId, userId), eq(outlookLink.outlookId, item.id)));
    const gone = Boolean(item['@removed']) || item.isCancelled === true;

    if (link) {
      const [e] = await db.select().from(calendarEvent).where(eq(calendarEvent.id, link.eventId));
      if (!e) return;
      const owner = e.createdBy === userId;
      if (gone) {
        if (owner) {
          const others = await db
            .select()
            .from(outlookLink)
            .where(and(eq(outlookLink.eventId, e.id), ne(outlookLink.userId, userId)));
          await db.delete(calendarEvent).where(eq(calendarEvent.id, e.id));
          await removeCopies(others, link.iCalUId);
        } else {
          await db
            .delete(outlookLink)
            .where(and(eq(outlookLink.eventId, e.id), eq(outlookLink.userId, userId)));
          await db
            .delete(eventAttendee)
            .where(and(eq(eventAttendee.eventId, e.id), eq(eventAttendee.userId, userId)));
        }
        return;
      }
      // Nur die Kopie des Erstellers ändert den Termin; Kopien bei Teilnehmenden nicht.
      if (!owner) return;
      const f = fields(item);
      if (!f) return;
      const changed =
        f.title !== e.title ||
        +f.startsAt !== +e.startsAt ||
        +f.endsAt !== +e.endsAt ||
        f.allDay !== e.allDay ||
        f.location !== e.location ||
        f.note !== e.note ||
        f.private !== e.private ||
        f.readOnly !== e.readOnly;
      if (!changed) return;
      await db.update(calendarEvent).set(f).where(eq(calendarEvent.id, e.id));
      await pushNow(e.id, userId);
      return;
    }

    if (gone) return;
    const f = fields(item);
    if (!f) return;

    // Dieselbe Besprechung ist schon in der App (aus einem anderen Postfach)?
    if (item.iCalUId) {
      const shared = await db
        .select({ eventId: outlookLink.eventId, workspaceId: calendarEvent.workspaceId })
        .from(outlookLink)
        .innerJoin(calendarEvent, eq(calendarEvent.id, outlookLink.eventId))
        .innerJoin(
          membership,
          and(eq(membership.workspaceId, calendarEvent.workspaceId), eq(membership.userId, userId)),
        )
        .where(eq(outlookLink.iCalUId, item.iCalUId))
        .limit(1);
      if (shared[0]) {
        const eventId = shared[0].eventId;
        await db
          .insert(outlookLink)
          .values({ eventId, userId, outlookId: item.id, iCalUId: item.iCalUId })
          .onConflictDoNothing();
        const [e] = await db.select().from(calendarEvent).where(eq(calendarEvent.id, eventId));
        if (!e || e.createdBy === userId) return;
        if (item.isOrganizer && e.readOnly && !e.private && e.createdBy) {
          // Bisher nur als Einladung bekannt; jetzt kommt die Kopie der organisierenden Person.
          await db
            .update(calendarEvent)
            .set({ ...f, createdBy: userId })
            .where(eq(calendarEvent.id, eventId));
          await db
            .delete(eventAttendee)
            .where(and(eq(eventAttendee.eventId, eventId), eq(eventAttendee.userId, userId)));
          await db
            .insert(eventAttendee)
            .values({ eventId, userId: e.createdBy })
            .onConflictDoNothing();
          return;
        }
        await db.insert(eventAttendee).values({ eventId, userId }).onConflictDoNothing();
        return;
      }
    }

    const [member] = await db
      .select({ userId: membership.userId })
      .from(membership)
      .where(and(eq(membership.workspaceId, homeWs), eq(membership.userId, userId)));
    if (!member) return;
    const id = newId();
    await db.insert(calendarEvent).values({ id, workspaceId: homeWs, createdBy: userId, ...f });
    await db
      .insert(outlookLink)
      .values({ eventId: id, userId, outlookId: item.id, iCalUId: item.iCalUId ?? null });
  }

  /* --------------------------- App → Outlook --------------------------- */

  type Link = typeof outlookLink.$inferSelect;

  /** Aktive Postfächer der genannten Personen. */
  async function activeBoxes(userIds: string[]) {
    if (!userIds.length) return new Map<string, Mailbox>();
    const rows = await db
      .select()
      .from(outlookMailbox)
      .where(and(inArray(outlookMailbox.userId, userIds), eq(outlookMailbox.paused, false)));
    return new Map(rows.map((r) => [r.userId, r]));
  }

  function payload(e: typeof calendarEvent.$inferSelect) {
    const when = (d: Date): DateTimeTz =>
      e.allDay
        ? { dateTime: `${berlinDay(d)}T00:00:00`, timeZone: BERLIN }
        : { dateTime: d.toISOString().slice(0, 19), timeZone: 'UTC' };
    return {
      subject: e.title,
      body: { contentType: 'text', content: e.note },
      start: when(e.startsAt),
      end: when(e.endsAt),
      isAllDay: e.allDay,
      location: { displayName: e.location },
    };
  }

  /** Kopien in Outlook auf den Stand des Termins bringen (außer im Postfach `skip`). */
  async function pushNow(eventId: string, skip?: string) {
    const [e] = await db.select().from(calendarEvent).where(eq(calendarEvent.id, eventId));
    if (!e || e.readOnly || !e.createdBy) return;
    const attendees = await db
      .select({ userId: eventAttendee.userId })
      .from(eventAttendee)
      .where(eq(eventAttendee.eventId, e.id));
    const people = [e.createdBy, ...attendees.map((a) => a.userId)];
    const boxes = await activeBoxes(people);
    const links = await db.select().from(outlookLink).where(eq(outlookLink.eventId, e.id));
    const ownerUid = links.find((l) => l.userId === e.createdBy)?.iCalUId ?? null;
    const body = payload(e);

    for (const userId of new Set(people)) {
      if (userId === skip) continue;
      const box = boxes.get(userId);
      if (!box) continue;
      const link = links.find((l) => l.userId === userId);
      // Echte Einladung aus Outlook (gleiche iCalUId): das Postfach verwaltet Outlook selbst.
      if (link && userId !== e.createdBy && ownerUid && link.iCalUId === ownerUid) continue;
      try {
        if (link) {
          await graph(
            box.tenantId,
            'PATCH',
            `${mailboxPath(box.address)}/events/${link.outlookId}`,
            body,
          );
          continue;
        }
      } catch (err) {
        if (!(err instanceof GraphError) || err.status !== 404) throw err;
        await db
          .delete(outlookLink)
          .where(and(eq(outlookLink.eventId, e.id), eq(outlookLink.userId, userId)));
      }
      const created = await graph<{ id: string; iCalUId?: string }>(
        box.tenantId,
        'POST',
        `${mailboxPath(box.address)}/events`,
        body,
      );
      await db
        .insert(outlookLink)
        .values({ eventId: e.id, userId, outlookId: created.id, iCalUId: created.iCalUId ?? null })
        .onConflictDoNothing();
    }

    // Wer nicht mehr teilnimmt: Kopie entfernen.
    const stale = links.filter((l) => !people.includes(l.userId));
    await removeCopies(stale, ownerUid);
  }

  /** Von der App angelegte Kopien in Outlook löschen und Verknüpfungen lösen. */
  async function removeCopies(links: Link[], ownerUid: string | null) {
    if (!links.length) return;
    const boxes = await activeBoxes(links.map((l) => l.userId));
    for (const l of links) {
      const box = boxes.get(l.userId);
      const invite = ownerUid && l.iCalUId === ownerUid;
      if (box && !invite) {
        try {
          await graph(box.tenantId, 'DELETE', `${mailboxPath(box.address)}/events/${l.outlookId}`);
        } catch (err) {
          if (!(err instanceof GraphError) || err.status !== 404) throw err;
        }
      }
      await db
        .delete(outlookLink)
        .where(and(eq(outlookLink.eventId, l.eventId), eq(outlookLink.userId, l.userId)));
    }
  }

  /* ------------------------------ Steuerung ------------------------------ */

  const fail = (userId: string | null) => async (err: unknown) => {
    log('Outlook-Abgleich fehlgeschlagen', err);
    if (userId) {
      const message = err instanceof Error ? err.message : String(err);
      await db
        .update(outlookMailbox)
        .set({ error: message.slice(0, 300) })
        .where(eq(outlookMailbox.userId, userId))
        .catch(() => {});
    }
  };

  /** Termin nach Änderung in der App nach Outlook schreiben (im Hintergrund). */
  const pushEvent = (eventId: string) => {
    if (!enabled) return;
    void enqueue(() => pushNow(eventId)).catch(fail(null));
  };

  /** Vor dem Löschen eines Termins: Kopien merken; danach in Outlook löschen. */
  async function beforeDelete(eventId: string) {
    if (!enabled) return () => {};
    const links = await db.select().from(outlookLink).where(eq(outlookLink.eventId, eventId));
    const [e] = await db
      .select({ createdBy: calendarEvent.createdBy })
      .from(calendarEvent)
      .where(eq(calendarEvent.id, eventId));
    const ownerUid = links.find((l) => l.userId === e?.createdBy)?.iCalUId ?? null;
    return () => {
      // Der Termin ist gelöscht, die Verknüpfungen mit ihm; Kopien in Outlook noch nicht.
      void enqueue(async () => {
        const boxes = await activeBoxes(links.map((l) => l.userId));
        for (const l of links) {
          const box = boxes.get(l.userId);
          if (!box || (l.userId !== e?.createdBy && ownerUid && l.iCalUId === ownerUid)) continue;
          await graph(
            box.tenantId,
            'DELETE',
            `${mailboxPath(box.address)}/events/${l.outlookId}`,
          ).catch((err) => {
            if (!(err instanceof GraphError) || err.status !== 404) throw err;
          });
        }
      }).catch(fail(null));
    };
  }

  /** Ein Postfach jetzt abgleichen. */
  const syncUser = (userId: string) =>
    enqueue(async () => {
      const [box] = await db.select().from(outlookMailbox).where(eq(outlookMailbox.userId, userId));
      if (box) await syncMailbox(box).catch(fail(userId));
    });

  /** Alle Tenants: neue Postfächer suchen, alle abgleichen. */
  const syncAll = (tenantId?: string) =>
    enqueue(async () => {
      const tenants = await db
        .select()
        .from(outlookTenant)
        .where(tenantId ? eq(outlookTenant.tenantId, tenantId) : undefined);
      for (const t of tenants) {
        await discover(t.tenantId).catch(fail(null));
        const boxes = await db
          .select()
          .from(outlookMailbox)
          .where(eq(outlookMailbox.tenantId, t.tenantId));
        for (const box of boxes) await syncMailbox(box).catch(fail(box.userId));
      }
    });

  return {
    enabled,
    consentUrl,
    readState,
    connect,
    disconnect,
    syncAll,
    syncUser,
    pushEvent,
    beforeDelete,
    /** Wartet, bis alle anstehenden Vorgänge erledigt sind (Tests). */
    flush: () => enqueue(async () => {}),
  };
}

export type Outlook = ReturnType<typeof createOutlook>;
