/* Kalenderwochen nach ISO 8601 (Woche beginnt Montag, KW 1 enthält den 4. Januar). */

/** Gespeicherte Form einer Kalenderwoche, z. B. „2026-W50“. */
export const WEEK_PATTERN = /^(\d{4})-W(\d{2})$/;

const DAY = 86_400_000;

const pad = (n: number) => String(n).padStart(2, '0');
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Tag (YYYY-MM-DD) in Europe/Berlin. */
export const berlinDay = (d: Date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(d);

/** Kalenderwoche eines Tages (YYYY-MM-DD, Uhrzeit wird ignoriert). */
export function weekOf(day: string): string {
  const [y, m, d] = day.slice(0, 10).split('-').map(Number) as [number, number, number];
  const t = Date.UTC(y, m - 1, d);
  const dow = (new Date(t).getUTCDay() + 6) % 7;
  const thursday = new Date(t + (3 - dow) * DAY);
  const year = thursday.getUTCFullYear();
  const week = 1 + Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * DAY));
  return `${year}-W${pad(week)}`;
}

/** Aktuelle Kalenderwoche (Europe/Berlin). */
export const currentWeek = (now: Date = new Date()) => weekOf(berlinDay(now));

/** Kalenderwoche eines Zeitpunkts (ISO-Zeit oder YYYY-MM-DD[THH:mm] in Berliner Zeit). */
export function weekOfTime(v: string): string {
  // Mit Zeitzone (Z oder ±hh:mm): erst in Berliner Tag umrechnen.
  if (/[zZ]|[+-]\d{2}:\d{2}$/.test(v.slice(10))) return weekOf(berlinDay(new Date(v)));
  return weekOf(v);
}

function parse(week: string) {
  const m = WEEK_PATTERN.exec(week);
  if (!m) return null;
  return { year: Number(m[1]), week: Number(m[2]) };
}

/** Montag der KW 1 eines Jahres (UTC-Millisekunden). */
function firstMonday(year: number) {
  const jan4 = Date.UTC(year, 0, 4);
  return jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY;
}

/** Anzahl Kalenderwochen eines Jahres (52 oder 53). */
export const weeksInYear = (year: number) => Number(weekOf(`${year}-12-28`).slice(6));

export function isWeek(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const p = parse(v);
  return Boolean(p && p.week >= 1 && p.week <= weeksInYear(p.year));
}

/** Montag einer Kalenderwoche (YYYY-MM-DD). */
export function weekStart(week: string): string {
  const p = parse(week)!;
  return isoDay(firstMonday(p.year) + (p.week - 1) * 7 * DAY);
}

/** Sonntag einer Kalenderwoche (YYYY-MM-DD). */
export const weekEnd = (week: string) => isoDay(Date.parse(weekStart(week)) + 6 * DAY);

/** Kalenderwoche n Wochen später (oder früher bei negativem n). */
export const addWeeks = (week: string, n: number) =>
  weekOf(isoDay(Date.parse(weekStart(week)) + n * 7 * DAY));

/** Abstand in Wochen von a nach b (b später = positiv). */
export const weeksBetween = (a: string, b: string) =>
  Math.round((Date.parse(weekStart(b)) - Date.parse(weekStart(a))) / (7 * DAY));

/** „KW 50“, mit Jahr, wenn es nicht das aktuelle ist: „KW 2 / 2027“. */
export function formatWeek(week: string, now: Date = new Date()) {
  const p = parse(week);
  if (!p) return week;
  const same = p.year === Number(currentWeek(now).slice(0, 4));
  return same ? `KW ${p.week}` : `KW ${p.week} / ${p.year}`;
}

/** Zeitraum einer Kalenderwoche: „07.12.–13.12.2026“. */
export function formatWeekRange(week: string) {
  const [y1, m1, d1] = weekStart(week).split('-');
  const [y2, m2, d2] = weekEnd(week).split('-');
  return y1 === y2 ? `${d1}.${m1}.–${d2}.${m2}.${y2}` : `${d1}.${m1}.${y1}–${d2}.${m2}.${y2}`;
}
