import { t } from '../i18n';

/** Relative Zeitangabe: „vor 5 Min.“, „gestern“, sonst Datum. */
export function ago(iso: string, now = Date.now()) {
  const d = new Date(iso);
  const s = Math.max(0, (now - d.getTime()) / 1000);
  if (s < 60) return t.time.justNow;
  if (s < 3600) return t.time.minutes(Math.floor(s / 60));
  if (s < 86400 && new Date(now).getDate() === d.getDate())
    return t.time.hours(Math.floor(s / 3600));
  if (s < 2 * 86400) return t.time.yesterday;
  return t.time.date(d);
}
