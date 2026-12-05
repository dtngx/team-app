/* iCalendar (RFC 5545) für das Kalender-Abo in Outlook und anderen Programmen. */

export type IcalEvent = {
  uid: string;
  title: string;
  start: Date;
  end: Date;
  /** Ganztägig: start/end als lokale Tage (Ende exklusiv). */
  allDay?: { from: string; toExclusive: string };
  location?: string;
  description?: string;
  updated?: Date;
};

const esc = (s: string) =>
  s.replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

const utc = (d: Date) =>
  d
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
const dayValue = (iso: string) => iso.replace(/-/g, '');

/** Zeilen über 75 Byte falten (Folgezeilen beginnen mit Leerzeichen). */
function fold(line: string) {
  const out: string[] = [];
  let rest = line;
  while (Buffer.byteLength(rest) > 75) {
    let cut = 75;
    while (Buffer.byteLength(rest.slice(0, cut)) > 75) cut--;
    out.push(rest.slice(0, cut));
    rest = ' ' + rest.slice(cut);
  }
  out.push(rest);
  return out.join('\r\n');
}

export function toIcal(name: string, events: IcalEvent[], now = new Date()) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Team-App//Kalender//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(name)}`,
    'X-WR-TIMEZONE:Europe/Berlin',
    'REFRESH-INTERVAL;VALUE=DURATION:PT30M',
    'X-PUBLISHED-TTL:PT30M',
  ];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${utc(e.updated ?? now)}`);
    if (e.allDay) {
      lines.push(
        `DTSTART;VALUE=DATE:${dayValue(e.allDay.from)}`,
        `DTEND;VALUE=DATE:${dayValue(e.allDay.toExclusive)}`,
      );
    } else {
      lines.push(`DTSTART:${utc(e.start)}`, `DTEND:${utc(e.end)}`);
    }
    lines.push(`SUMMARY:${esc(e.title)}`);
    if (e.location) lines.push(`LOCATION:${esc(e.location)}`);
    if (e.description) lines.push(`DESCRIPTION:${esc(e.description)}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
