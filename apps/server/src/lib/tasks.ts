import { currentWeek, isWeek, type FieldDto } from '@team-app/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { page } from '../db/schema.js';
import { loadFields } from './database.js';

/*
 * Aufgaben nach Kalenderwochen:
 * - „Erledigt am“ wird beim Erledigen gesetzt und beim Wiedereröffnen geleert.
 * - „Ursprünglich geplant“ merkt sich die erste Kalenderwoche einer Aufgabe.
 * - Nicht erledigte Aufgaben vergangener Wochen wandern in die aktuelle Woche.
 */

const DONE = 'erledigt';

/** Feld-IDs der festen Aufgabenfelder. */
export function taskKeys(fields: FieldDto[]) {
  const id = (k: string) => fields.find((f) => f.locked && f.key === k)?.id;
  return {
    status: id('status'),
    kw: id('kw'),
    erledigtAm: id('erledigtAm'),
    geplantKw: id('geplantKw'),
  };
}

const isDone = (v: unknown) => v === DONE || (Array.isArray(v) && v.includes(DONE));

/** Jetzt in Berliner Ortszeit, wie Datumsfelder mit Uhrzeit es speichern (YYYY-MM-DDTHH:mm). */
export function berlinNow(now: Date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Berlin',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/**
 * Automatische Werte einer Aufgabe ergänzen. `prev` ist der gespeicherte Stand, `set`/`unset`
 * die Änderung; beide werden angepasst. Von Hand gesetzte Werte haben Vorrang.
 */
export function applyTaskRules(
  fields: FieldDto[],
  prev: Record<string, unknown>,
  set: Record<string, unknown>,
  unset: string[],
  now: Date = new Date(),
) {
  const k = taskKeys(fields);
  if (!k.status) return;
  const next = { ...prev, ...set };
  for (const u of unset) delete next[u];
  if (k.erledigtAm && !(k.erledigtAm in set) && !unset.includes(k.erledigtAm)) {
    const was = isDone(prev[k.status]);
    const is = isDone(next[k.status]);
    if (is && !was) set[k.erledigtAm] = berlinNow(now);
    if (!is && was && next[k.erledigtAm] !== undefined) unset.push(k.erledigtAm);
  }
  if (k.kw && k.geplantKw && isWeek(next[k.kw]) && !isWeek(next[k.geplantKw])) {
    if (!(k.geplantKw in set)) set[k.geplantKw] = next[k.kw];
  }
}

/**
 * Nicht erledigte Aufgaben aus vergangenen Kalenderwochen in die aktuelle Woche holen.
 * Die ursprüngliche Woche bleibt in „Ursprünglich geplant“ erhalten.
 * Gibt die geänderten Aufgaben-Datenbanken zurück.
 */
export async function rollOverTasks(db: Db, now: Date = new Date()) {
  const week = currentWeek(now);
  const dbs = await db
    .select({ id: page.id })
    .from(page)
    .where(and(eq(page.kind, 'database'), eq(page.module, 'aufgaben'), isNull(page.deletedAt)));
  const changed: { databaseId: string; rows: number }[] = [];
  for (const d of dbs) {
    const k = taskKeys(await loadFields(db, d.id));
    if (!k.kw || !k.status) continue;
    const kw = k.kw;
    const status = k.status;
    const geplant = k.geplantKw;
    // Wochen als „YYYY-Www“ lassen sich als Text vergleichen.
    const res = await db.execute<{ id: string }>(sql`
      update page set
        props = props
          || jsonb_build_object(${kw}::text, ${week}::text)
          ${
            geplant
              ? sql`|| case when props ? ${geplant} then '{}'::jsonb
                   else jsonb_build_object(${geplant}::text, props->>${kw}) end`
              : sql``
          },
        updated_at = now()
      where parent_id = ${d.id} and kind = 'row' and deleted_at is null
        and props ? ${kw} and props->>${kw} < ${week}
        and coalesce(props->>${status}, '') <> ${DONE}
        and not coalesce(props->${status} @> ${JSON.stringify([DONE])}::jsonb, false)
      returning id`);
    const n = [...res].length;
    if (n) changed.push({ databaseId: d.id, rows: n });
  }
  return changed;
}
