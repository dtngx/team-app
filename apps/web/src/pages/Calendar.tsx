import type { AbsenceDto, AbsenceKind, EventDto, MemberDto } from '@team-app/shared';
import { useParams } from '@tanstack/react-router';
import {
  CalendarDays,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Link2,
  MapPin,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { FeedDialog } from '../components/FeedDialog';
import { useWorkspace } from '../components/Shell';
import { t } from '../i18n';
import {
  addMonths,
  dayDiff,
  hhmm,
  lanes,
  lastDay,
  monthStart,
  startOfDay,
  toIsoLocal,
  useCalendar,
  useCalendarActions,
  workdays,
} from '../lib/calendar';
import { usePhone } from '../lib/media';
import { useMe } from '../lib/queries';
import { addDays, fromIso, iso, isoWeek, monday, useMembers, useTimeProjects } from '../lib/times';
import { toast } from '../lib/toast';
import { avatarColor, initials } from '../lib/workspace';
import { confirmAction } from '../lib/confirm';

type View = 'monat' | 'woche' | 'team';
const VIEW_KEY = 'kalender-ansicht';

const monthFmt = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' });
const wdFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'short' });
const dmFmt = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });
const longFmt = new Intl.DateTimeFormat('de-DE', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const wd = (d: Date) => wdFmt.format(d).replace('.', '');
const isWeekend = (d: Date) => d.getDay() === 0 || d.getDay() === 6;

/** Was ein Dialog bearbeitet. */
type Editing =
  | { type: 'event'; event?: EventDto; start?: Date; end?: Date; allDay?: boolean }
  | { type: 'absence'; absence?: AbsenceDto; from?: string; userId?: string }
  | null;

/** Balken über mehrere Tage (Abwesenheit, ganztägiger oder mehrtägiger Termin). */
type Bar = {
  key: string;
  first: Date;
  last: Date;
  label: string;
  sub?: string;
  cls: string;
  title: string;
  onOpen?: () => void;
};

/** Kalender: Monat, Woche, Abwesenheiten im Team. */
export function CalendarPage() {
  const { id: ws } = useParams({ from: '/app/w/$id/kalender' });
  const { current } = useWorkspace();
  const admin = current?.role === 'admin';
  const [view, setView] = useState<View>(() => {
    try {
      return (localStorage.getItem(VIEW_KEY) as View) || 'monat';
    } catch {
      return 'monat';
    }
  });
  const select = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* egal */
    }
  };
  const [cursor, setCursor] = useState(() => startOfDay(new Date()));
  const [editing, setEditing] = useState<Editing>(null);
  const [feed, setFeed] = useState(false);
  const phone = usePhone();
  useEffect(() => {
    document.title = `${t.calendar.title} · ${t.app.name}`;
    return () => void (document.title = t.app.name);
  }, []);

  // Sichtbarer Zeitraum je Ansicht.
  const { first, days, label } = useMemo(() => {
    if (view === 'woche') {
      const start = monday(cursor);
      const end = addDays(start, 6);
      return {
        first: start,
        days: 7,
        label: (
          <>
            <b>{t.calendar.kw(isoWeek(start))}</b>
            <span>
              {dmFmt.format(start)} – {dmFmt.format(end)} {end.getFullYear()}
            </span>
          </>
        ),
      };
    }
    const m = monthStart(cursor);
    const mEnd = addDays(addMonths(m, 1), -1);
    const title = <b>{monthFmt.format(m)}</b>;
    if (view === 'team') return { first: m, days: mEnd.getDate(), label: title };
    const start = monday(m);
    const weeks = Math.ceil((dayDiff(start, mEnd) + 1) / 7);
    return { first: start, days: weeks * 7, label: title };
  }, [view, cursor]);

  const from = iso(first);
  const to = iso(addDays(first, days - 1));
  const { data } = useCalendar(ws, from, to);
  const events = data?.events ?? [];
  const absences = data?.absences ?? [];

  const step = (dir: number) =>
    setCursor(view === 'woche' ? addDays(cursor, 7 * dir) : addMonths(cursor, dir));
  const today = startOfDay(new Date());
  const showsToday =
    view === 'woche'
      ? iso(monday(today)) === iso(monday(cursor))
      : monthStart(today).getTime() === monthStart(cursor).getTime();

  const openEvent = (e: EventDto) => setEditing({ type: 'event', event: e });
  const openAbsence = (a: AbsenceDto) => a.canEdit && setEditing({ type: 'absence', absence: a });
  const bars = useMemo(() => toBars(events, absences, openEvent, openAbsence), [events, absences]);

  const views: { key: View; label: string; icon: typeof CalendarDays }[] = [
    { key: 'monat', label: t.calendar.month, icon: CalendarDays },
    { key: 'woche', label: t.calendar.week, icon: CalendarRange },
    { key: 'team', label: t.calendar.absences, icon: Users },
  ];

  return (
    <article className="page page-db cal">
      <div className="page-head module-head">
        <h1 className="page-title module-title">{t.calendar.title}</h1>
        <p className="module-sub">{t.calendar.sub(current?.name ?? '')}</p>
      </div>
      <div className="db-bar">
        <div className="db-views">
          {views.map(({ key, label: l, icon: Icon }) => (
            <button
              key={key}
              className={`db-tab${view === key ? ' on' : ''}`}
              onClick={() => select(key)}
            >
              <Icon size={14} />
              {l}
            </button>
          ))}
        </div>
        <div className="cal-actions">
          <button
            className="btn ghost sm cal-feed"
            title={t.calendar.subscribe}
            onClick={() => setFeed(true)}
          >
            <Link2 />
            <span>{t.calendar.subscribe}</span>
          </button>
          <button className="btn sm" onClick={() => setEditing({ type: 'absence' })}>
            <Plus />
            {t.calendar.newAbsence}
          </button>
          <button className="btn primary sm" onClick={() => setEditing({ type: 'event' })}>
            <Plus />
            {t.calendar.newEvent}
          </button>
        </div>
      </div>

      <div className="week-bar">
        <div className="week-nav">
          <button className="icon-btn" title={t.calendar.prev} onClick={() => step(-1)}>
            <ChevronLeft />
          </button>
          <button className="icon-btn" title={t.calendar.next} onClick={() => step(1)}>
            <ChevronRight />
          </button>
          <span className="week-label">{label}</span>
          {!showsToday && (
            <button className="btn ghost sm" onClick={() => setCursor(today)}>
              {t.calendar.today}
            </button>
          )}
        </div>
        <Legend />
      </div>

      {view === 'monat' && phone && (
        <MonthCompact
          first={first}
          weeks={days / 7}
          month={monthStart(cursor).getMonth()}
          bars={bars}
          events={events}
          selected={cursor}
          onSelect={setCursor}
          onOpen={openEvent}
          onNew={(d) =>
            setEditing({ type: 'event', start: at(d, 9), end: at(d, 10), allDay: false })
          }
        />
      )}
      {view === 'monat' && !phone && (
        <Month
          first={first}
          weeks={days / 7}
          month={monthStart(cursor).getMonth()}
          bars={bars}
          events={events}
          onDay={(d) =>
            setEditing({ type: 'event', start: at(d, 9), end: at(d, 10), allDay: false })
          }
          onOpen={openEvent}
          onMore={(d) => {
            setCursor(d);
            select('woche');
          }}
        />
      )}
      {view === 'woche' && (
        <Week
          first={first}
          bars={bars}
          events={events}
          onSlot={(start) =>
            setEditing({
              type: 'event',
              start,
              end: new Date(start.getTime() + 3600000),
              allDay: false,
            })
          }
          onDay={(d) => setEditing({ type: 'event', start: d, end: addDays(d, 1), allDay: true })}
          onOpen={openEvent}
        />
      )}
      {view === 'team' && (
        <Team
          ws={ws}
          first={first}
          days={days}
          absences={absences}
          admin={admin}
          onNew={(userId, day) => setEditing({ type: 'absence', userId, from: iso(day) })}
          onOpen={openAbsence}
        />
      )}

      {feed && <FeedDialog onClose={() => setFeed(false)} />}
      {editing?.type === 'event' && (
        <EventDialog ws={ws} editing={editing} onClose={() => setEditing(null)} />
      )}
      {editing?.type === 'absence' && (
        <AbsenceDialog
          ws={ws}
          wsName={current?.name ?? ''}
          admin={admin}
          editing={editing}
          onClose={() => setEditing(null)}
        />
      )}
    </article>
  );
}

const at = (d: Date, h: number, m = 0) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m);

/** Ganztägig oder über Mitternacht hinaus: als Balken. */
const isBar = (e: EventDto) => {
  if (e.allDay) return true;
  const s = new Date(e.start);
  return dayDiff(s, lastDay(s, new Date(e.end))) > 0;
};

function toBars(
  events: EventDto[],
  absences: AbsenceDto[],
  openEvent: (e: EventDto) => void,
  openAbsence: (a: AbsenceDto) => void,
): Bar[] {
  const out: Bar[] = absences.map((a) => {
    const kind = a.kind ? t.calendar.kinds[a.kind] : t.calendar.away;
    return {
      key: `a-${a.id}`,
      first: fromIso(a.from),
      last: fromIso(a.to),
      label: a.userName,
      sub: kind,
      cls: `k-${a.kind ?? 'away'}${a.canEdit ? '' : ' ro'}`,
      title: `${a.userName}: ${kind}${a.note ? ` (${a.note})` : ''}`,
      onOpen: a.canEdit ? () => openAbsence(a) : undefined,
    };
  });
  for (const e of events.filter(isBar)) {
    const s = new Date(e.start);
    out.push({
      key: `e-${e.id}`,
      first: startOfDay(s),
      last: lastDay(s, new Date(e.end)),
      label: e.allDay ? e.title : `${hhmm(s)} ${e.title}`,
      cls: 'ev',
      title: e.title,
      onOpen: () => openEvent(e),
    });
  }
  return out;
}

/** Balken einer Zeile (Woche) mit Spalten und Spuren. */
function rowBars(bars: Bar[], start: Date, n: number) {
  const end = addDays(start, n - 1);
  return lanes(
    bars
      .filter((b) => b.last >= start && b.first <= end)
      .map((b) => ({
        ...b,
        start: Math.max(0, dayDiff(start, b.first)),
        end: Math.min(n - 1, dayDiff(start, b.last)),
        contL: b.first < start,
        contR: b.last > end,
      })),
  );
}

function BarButton({
  b,
  style,
}: {
  b: Bar & { contL: boolean; contR: boolean; start: number; end: number };
  style: React.CSSProperties;
}) {
  return (
    <button
      className={`cal-bar ${b.cls}${b.contL ? ' cont-l' : ''}${b.contR ? ' cont-r' : ''}${b.start === b.end ? ' one' : ''}`}
      style={style}
      title={b.title}
      disabled={!b.onOpen}
      onClick={(e) => {
        e.stopPropagation();
        b.onOpen?.();
      }}
    >
      <span className="cal-bar-label">{b.label}</span>
      {b.sub && <span className="cal-bar-sub">{b.sub}</span>}
    </button>
  );
}

function Legend() {
  const items: [string, string][] = [
    ['ev', t.calendar.newEvent],
    ['k-urlaub', t.calendar.kinds.urlaub!],
    ['k-krank', t.calendar.kinds.krank!],
    ['k-sonstiges', t.calendar.kinds.sonstiges!],
    ['k-away', t.calendar.away],
  ];
  return (
    <div className="cal-legend" aria-hidden>
      {items.map(([cls, l]) => (
        <span key={cls}>
          <i className={`cal-swatch ${cls}`} />
          {l}
        </span>
      ))}
    </div>
  );
}

/* ------------------------------- Monat ------------------------------- */

const MAX_CHIPS = 3;

function Month({
  first,
  weeks,
  month,
  bars,
  events,
  onDay,
  onOpen,
  onMore,
}: {
  first: Date;
  weeks: number;
  month: number;
  bars: Bar[];
  events: EventDto[];
  onDay: (d: Date) => void;
  onOpen: (e: EventDto) => void;
  onMore: (d: Date) => void;
}) {
  const today = iso(new Date());
  const timed = events.filter((e) => !isBar(e));
  return (
    <div className="cal-month">
      <div className="cal-mhead">
        <span className="cal-kw-h">{t.calendar.kwShort}</span>
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} className={i >= 5 ? 'we' : ''}>
            {wd(addDays(first, i))}
          </span>
        ))}
      </div>
      {Array.from({ length: weeks }, (_, w) => {
        const start = addDays(first, w * 7);
        const placed = rowBars(bars, start, 7);
        const n = placed.reduce((m, b) => Math.max(m, b.lane + 1), 0);
        return (
          <div
            key={iso(start)}
            className="cal-week"
            style={{ gridTemplateRows: `30px repeat(${n}, 24px) 1fr` }}
          >
            <span className="cal-kw" style={{ gridRow: '1 / -1' }}>
              {isoWeek(start)}
            </span>
            {Array.from({ length: 7 }, (_, i) => {
              const d = addDays(start, i);
              const k = iso(d);
              const out = d.getMonth() !== month;
              return (
                <div
                  key={k}
                  className={`cal-day${out ? ' out' : ''}${isWeekend(d) ? ' we' : ''}`}
                  style={{ gridRow: '1 / -1', gridColumn: i + 2 }}
                  onClick={() => onDay(d)}
                />
              );
            })}
            {Array.from({ length: 7 }, (_, i) => {
              const d = addDays(start, i);
              const k = iso(d);
              return (
                <span
                  key={`n${k}`}
                  className={`cal-dnum${k === today ? ' today' : ''}${d.getMonth() !== month ? ' out' : ''}`}
                  style={{ gridRow: 1, gridColumn: i + 2 }}
                >
                  <span>{d.getDate()}</span>
                </span>
              );
            })}
            {placed.map((b) => (
              <BarButton
                key={b.key}
                b={b}
                style={{ gridRow: b.lane + 2, gridColumn: `${b.start + 2} / ${b.end + 3}` }}
              />
            ))}
            {Array.from({ length: 7 }, (_, i) => {
              const d = addDays(start, i);
              const list = timed.filter((e) => iso(new Date(e.start)) === iso(d));
              if (!list.length) return null;
              const shown = list.length > MAX_CHIPS + 1 ? list.slice(0, MAX_CHIPS) : list;
              return (
                <div
                  key={`l${iso(d)}`}
                  className="cal-list"
                  style={{ gridRow: n + 2, gridColumn: i + 2 }}
                >
                  {shown.map((e) => (
                    <button
                      key={e.id}
                      className="cal-chip"
                      title={e.title}
                      onClick={() => onOpen(e)}
                    >
                      <i />
                      <time>{hhmm(new Date(e.start))}</time>
                      <span>{e.title}</span>
                    </button>
                  ))}
                  {shown.length < list.length && (
                    <button className="cal-more" onClick={() => onMore(d)}>
                      {t.calendar.more(list.length - shown.length)}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Monat auf dem Telefon: kompaktes Raster mit Punkten, darunter die Termine des
 * gewählten Tages als Liste (wie in nativen Kalender-Apps).
 */
function MonthCompact({
  first,
  weeks,
  month,
  bars,
  events,
  selected,
  onSelect,
  onOpen,
  onNew,
}: {
  first: Date;
  weeks: number;
  month: number;
  bars: Bar[];
  events: EventDto[];
  selected: Date;
  onSelect: (d: Date) => void;
  onOpen: (e: EventDto) => void;
  onNew: (d: Date) => void;
}) {
  const today = iso(new Date());
  const sel = iso(selected);
  const timed = events.filter((e) => !isBar(e));
  const barsOn = (d: Date) => bars.filter((b) => b.first <= d && b.last >= d);
  const timedOn = (d: Date) =>
    timed
      .filter((e) => iso(new Date(e.start)) === iso(d))
      .sort((a, b) => a.start.localeCompare(b.start));

  const dayBars = barsOn(selected);
  const dayEvents = timedOn(selected);

  return (
    <div className="calm">
      <div className="calm-grid" role="grid">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={`h${i}`} className={`calm-wd${i >= 5 ? ' we' : ''}`}>
            {wd(addDays(first, i)).slice(0, 2)}
          </span>
        ))}
        {Array.from({ length: weeks * 7 }, (_, i) => {
          const d = addDays(first, i);
          const k = iso(d);
          const tones = [
            ...barsOn(d).map((b) => b.cls.split(' ')[0]!),
            ...timedOn(d).map(() => 'ev'),
          ].slice(0, 3);
          return (
            <button
              key={k}
              role="gridcell"
              aria-selected={k === sel}
              className={`calm-day${d.getMonth() !== month ? ' out' : ''}${k === today ? ' today' : ''}${k === sel ? ' sel' : ''}`}
              onClick={() => onSelect(startOfDay(d))}
            >
              <span className="calm-num">{d.getDate()}</span>
              <span className="calm-dots">
                {tones.map((c, j) => (
                  <i key={j} className={c} />
                ))}
              </span>
            </button>
          );
        })}
      </div>

      <div className="calm-agenda">
        <div className="calm-agenda-h">
          <b>{longFmt.format(selected)}</b>
          <button className="icon-btn" title={t.calendar.newEvent} onClick={() => onNew(selected)}>
            <Plus />
          </button>
        </div>
        {dayBars.length === 0 && dayEvents.length === 0 && (
          <p className="calm-empty">{t.calendar.noEvents}</p>
        )}
        {dayBars.map((b) => (
          <button key={b.key} className="calm-item" disabled={!b.onOpen} onClick={b.onOpen}>
            <span className="calm-time">{t.calendar.allDay}</span>
            <i className={`calm-tone ${b.cls.split(' ')[0]}`} />
            <span className="calm-text">
              <b>{b.label}</b>
              {b.sub && <small>{b.sub}</small>}
            </span>
          </button>
        ))}
        {dayEvents.map((e) => (
          <button key={e.id} className="calm-item" onClick={() => onOpen(e)}>
            <span className="calm-time">
              {hhmm(new Date(e.start))}
              <small>{hhmm(new Date(e.end))}</small>
            </span>
            <i className="calm-tone ev" />
            <span className="calm-text">
              <b>{e.title}</b>
              {e.location && (
                <small>
                  <MapPin size={11} />
                  {e.location}
                </small>
              )}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------- Woche ------------------------------- */

const HOUR = 44;

/**
 * Überlappende Termine eines Tages nebeneinander. Ein Termin wird nach rechts
 * verbreitert, solange die Spalten daneben in seiner Zeit frei sind.
 */
function columns(items: { id: string; top: number; bottom: number }[]) {
  const sorted = [...items].sort((a, b) => a.top - b.top || b.bottom - a.bottom);
  const out = new Map<string, { col: number; cols: number; span: number }>();
  let cluster: { id: string; col: number; top: number; bottom: number }[] = [];
  let clusterEnd = -1;
  let colEnds: number[] = [];
  const flush = () => {
    const cols = colEnds.length;
    for (const c of cluster) {
      let span = 1;
      while (
        c.col + span < cols &&
        !cluster.some((o) => o.col === c.col + span && o.top < c.bottom && o.bottom > c.top)
      )
        span++;
      out.set(c.id, { col: c.col, cols, span });
    }
    cluster = [];
    colEnds = [];
  };
  for (const it of sorted) {
    if (it.top >= clusterEnd) flush();
    let col = colEnds.findIndex((e) => e <= it.top);
    if (col < 0) col = colEnds.length;
    colEnds[col] = it.bottom;
    cluster.push({ ...it, col });
    clusterEnd = Math.max(clusterEnd, it.bottom);
  }
  flush();
  return out;
}

function Week({
  first,
  bars,
  events,
  onSlot,
  onDay,
  onOpen,
}: {
  first: Date;
  bars: Bar[];
  events: EventDto[];
  onSlot: (start: Date) => void;
  onDay: (d: Date) => void;
  onOpen: (e: EventDto) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(id);
  }, []);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = HOUR * 7 - 8;
  }, []);

  const days = Array.from({ length: 7 }, (_, i) => addDays(first, i));
  const today = iso(now);
  const placed = rowBars(bars, first, 7);
  const n = Math.max(
    1,
    placed.reduce((m, b) => Math.max(m, b.lane + 1), 0),
  );
  const timed = events.filter((e) => !isBar(e));

  return (
    <div className="cal-wk">
      <div className="cal-wk-head">
        <span />
        {days.map((d) => (
          <span
            key={iso(d)}
            className={`cal-wk-day${iso(d) === today ? ' today' : ''}${isWeekend(d) ? ' we' : ''}`}
          >
            <small>{wd(d)}</small>
            <b>{d.getDate()}</b>
          </span>
        ))}
      </div>
      <div className="cal-wk-allday" style={{ gridTemplateRows: `repeat(${n}, 24px)` }}>
        <span className="cal-wk-gl" style={{ gridRow: '1 / -1' }}>
          {t.calendar.allDay}
        </span>
        {days.map((d, i) => (
          <div
            key={iso(d)}
            className={`cal-wk-adcell${isWeekend(d) ? ' we' : ''}`}
            style={{ gridRow: '1 / -1', gridColumn: i + 2 }}
            onClick={() => onDay(d)}
          />
        ))}
        {placed.map((b) => (
          <BarButton
            key={b.key}
            b={b}
            style={{ gridRow: b.lane + 1, gridColumn: `${b.start + 2} / ${b.end + 3}` }}
          />
        ))}
      </div>
      <div className="cal-wk-scroll" ref={scroller}>
        <div className="cal-wk-grid" style={{ height: HOUR * 24 }}>
          <div className="cal-wk-hours">
            {Array.from({ length: 23 }, (_, h) => (
              <span key={h} style={{ top: (h + 1) * HOUR }}>
                {String(h + 1).padStart(2, '0')}:00
              </span>
            ))}
          </div>
          {days.map((d) => {
            const dayStart = d.getTime();
            const dayEnd = addDays(d, 1).getTime();
            const items = timed
              .filter((e) => iso(new Date(e.start)) === iso(d))
              .map((e) => {
                const s = Math.max(new Date(e.start).getTime(), dayStart);
                const en = Math.min(new Date(e.end).getTime(), dayEnd);
                const top = ((s - dayStart) / 3600000) * HOUR;
                const bottom = Math.max(top + 22, ((en - dayStart) / 3600000) * HOUR);
                return { e, id: e.id, top, bottom };
              });
            const cols = columns(items);
            const isToday = iso(d) === today;
            return (
              <div
                key={iso(d)}
                className={`cal-wk-col${isWeekend(d) ? ' we' : ''}`}
                onClick={(ev) => {
                  const r = ev.currentTarget.getBoundingClientRect();
                  const mins = Math.floor(((ev.clientY - r.top) / HOUR) * 2) * 30;
                  onSlot(at(d, Math.floor(mins / 60), mins % 60));
                }}
              >
                {items.map(({ e, top, bottom }) => {
                  const c = cols.get(e.id)!;
                  const short = bottom - top < 40;
                  return (
                    <button
                      key={e.id}
                      className={`cal-ev${short ? ' short' : ''}`}
                      style={{
                        top,
                        height: bottom - top - 2,
                        left: `calc(${(c.col / c.cols) * 100}% + 2px)`,
                        width: `calc(${(100 * c.span) / c.cols}% - 4px)`,
                      }}
                      title={e.title}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onOpen(e);
                      }}
                    >
                      {short ? <time>{hhmm(new Date(e.start))}</time> : null}
                      <b>{e.title}</b>
                      {!short && (
                        <time>
                          {hhmm(new Date(e.start))} – {hhmm(new Date(e.end))}
                        </time>
                      )}
                      {!short && e.location && (
                        <span className="cal-ev-loc">
                          <MapPin size={11} />
                          {e.location}
                        </span>
                      )}
                    </button>
                  );
                })}
                {isToday && (
                  <i
                    className="cal-now"
                    style={{ top: ((now.getTime() - dayStart) / 3600000) * HOUR }}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/* ------------------------- Abwesenheiten im Team ------------------------- */

function Team({
  ws,
  first,
  days,
  absences,
  admin,
  onNew,
  onOpen,
}: {
  ws: string;
  first: Date;
  days: number;
  absences: AbsenceDto[];
  admin: boolean;
  onNew: (userId: string, day: Date) => void;
  onOpen: (a: AbsenceDto) => void;
}) {
  const { data: me } = useMe();
  const { data: members = [] } = useMembers(ws, true);
  const list = Array.from({ length: days }, (_, i) => addDays(first, i));
  const today = iso(new Date());
  const from = iso(first);
  const to = iso(addDays(first, days - 1));
  const cols = `minmax(140px, 180px) repeat(${days}, minmax(20px, 1fr)) 64px`;

  return (
    <>
      <div className="cal-team-scroll">
        <div className="cal-team" style={{ minWidth: 140 + days * 20 + 64 }}>
          <div className="cal-team-row head" style={{ gridTemplateColumns: cols }}>
            <span className="cal-team-name" />
            {list.map((d) => (
              <span
                key={iso(d)}
                className={`cal-team-dh${isWeekend(d) ? ' we' : ''}${iso(d) === today ? ' today' : ''}`}
              >
                <small>{wd(d).slice(0, 2)}</small>
                <b>{d.getDate()}</b>
              </span>
            ))}
            <span className="cal-team-sum">{t.calendar.daysShort}</span>
          </div>
          {members.map((m: MemberDto) => {
            const own = absences.filter((a) => a.userId === m.userId);
            const bars = rowBars(
              own.map((a) => ({
                key: a.id,
                first: fromIso(a.from),
                last: fromIso(a.to),
                label: a.kind ? t.calendar.kinds[a.kind]! : t.calendar.away,
                cls: `k-${a.kind ?? 'away'}${a.canEdit ? '' : ' ro'}`,
                title: `${m.name}: ${a.kind ? t.calendar.kinds[a.kind] : t.calendar.away} · ${dmFmt.format(fromIso(a.from))} – ${dmFmt.format(fromIso(a.to))}${a.note ? ` (${a.note})` : ''}`,
                onOpen: a.canEdit ? () => onOpen(a) : undefined,
              })),
              first,
              days,
            );
            const n = Math.max(
              1,
              bars.reduce((x, b) => Math.max(x, b.lane + 1), 0),
            );
            const canAdd = m.userId === me?.user.id || admin;
            const total = own.reduce(
              (s, a) => s + workdays(a.from < from ? from : a.from, a.to > to ? to : a.to),
              0,
            );
            return (
              <div
                key={m.userId}
                className="cal-team-row"
                style={{ gridTemplateColumns: cols, gridTemplateRows: `repeat(${n}, 26px)` }}
              >
                <span className="cal-team-name" style={{ gridRow: '1 / -1' }}>
                  <span className="av sm" style={{ background: avatarColor(m.userId) }}>
                    {initials(m.name)}
                  </span>
                  <span className="cal-team-n">{m.name}</span>
                </span>
                {list.map((d, i) => (
                  <div
                    key={iso(d)}
                    className={`cal-team-cell${isWeekend(d) ? ' we' : ''}${iso(d) === today ? ' today' : ''}${canAdd ? ' add' : ''}`}
                    style={{ gridRow: '1 / -1', gridColumn: i + 2 }}
                    onClick={canAdd ? () => onNew(m.userId, d) : undefined}
                  />
                ))}
                {bars.map((b) => (
                  <BarButton
                    key={b.key}
                    b={b}
                    style={{ gridRow: b.lane + 1, gridColumn: `${b.start + 2} / ${b.end + 3}` }}
                  />
                ))}
                <span className="cal-team-sum" style={{ gridRow: '1 / -1' }}>
                  {total || ''}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <p className="tt-hint">{absences.length ? t.calendar.teamHint : t.calendar.noAbsences}</p>
    </>
  );
}

/* ------------------------------- Dialoge ------------------------------- */

function EventDialog({
  ws,
  editing,
  onClose,
}: {
  ws: string;
  editing: Extract<Editing, { type: 'event' }>;
  onClose: () => void;
}) {
  const { data: me } = useMe();
  const { data: members = [] } = useMembers(ws, true);
  const { data: projects = [] } = useTimeProjects(ws);
  const actions = useCalendarActions(ws);
  const e = editing.event;
  const readOnly = Boolean(e && !e.canEdit);

  const init = useMemo(() => {
    const now = new Date();
    const start = e ? new Date(e.start) : (editing.start ?? at(now, now.getHours() + 1));
    const end = e ? new Date(e.end) : (editing.end ?? new Date(start.getTime() + 3600000));
    const allDay = e ? e.allDay : (editing.allDay ?? false);
    return {
      title: e?.title ?? '',
      allDay,
      startDay: iso(start),
      startTime: hhmm(start),
      endDay: iso(allDay ? lastDay(start, end) : end),
      endTime: hhmm(end),
      location: e?.location ?? '',
      note: e?.note ?? '',
      projectId: e?.project?.id ?? '',
      attendees: e ? e.attendees.map((a) => a.id) : me ? [me.user.id] : [],
    };
  }, []);
  const [f, setF] = useState(init);
  const [error, setError] = useState('');
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const start = f.allDay ? toIsoLocal(f.startDay) : toIsoLocal(f.startDay, f.startTime);
  const end = f.allDay
    ? toIsoLocal(iso(addDays(fromIso(f.endDay), 1)))
    : toIsoLocal(f.endDay, f.endTime);

  const save = async () => {
    setError('');
    if (!f.title.trim()) return setError(t.calendar.eventTitle);
    if (new Date(end) <= new Date(start)) return setError('Das Ende muss nach dem Beginn liegen.');
    try {
      await actions.saveEvent.mutateAsync({
        id: e?.id,
        title: f.title.trim(),
        start,
        end,
        allDay: f.allDay,
        location: f.location,
        note: f.note,
        projectId: f.projectId || null,
        attendees: f.attendees,
      });
      onClose();
    } catch {
      /* Meldung kommt als Hinweis */
    }
  };
  const remove = async () => {
    if (!e) return;
    if (
      !(await confirmAction({
        title: t.confirm.event,
        text: t.confirm.irreversible,
        confirm: t.confirm.delete,
        danger: true,
      }))
    )
      return;
    await actions.removeEvent.mutateAsync(e.id);
    toast(t.calendar.deleted, undefined, 2500);
    onClose();
  };

  // Beginn verschieben: Ende behält die Dauer.
  const moveStart = (day: string, time: string) => {
    const before = new Date(start).getTime();
    const dur = new Date(end).getTime() - before;
    const next = f.allDay ? new Date(toIsoLocal(day)) : new Date(toIsoLocal(day, time));
    const e2 = new Date(next.getTime() + dur);
    setF((x) => ({
      ...x,
      startDay: day,
      startTime: time,
      endDay: x.allDay ? iso(lastDay(next, e2)) : iso(e2),
      endTime: hhmm(e2),
    }));
  };

  const byId = new Map(members.map((m) => [m.userId, m]));
  const options = projects.filter((p) => !p.done || p.id === f.projectId);

  return (
    <Dialog
      title={e ? (readOnly ? f.title : t.calendar.editEvent) : t.calendar.newEvent}
      onClose={onClose}
      foot={
        readOnly ? (
          <button className="btn sm" onClick={onClose}>
            {t.calendar.cancel}
          </button>
        ) : (
          <>
            {e && (
              <button className="btn ghost sm danger cal-del" onClick={remove}>
                <Trash2 />
                {t.calendar.delete}
              </button>
            )}
            <button className="btn ghost sm" onClick={onClose}>
              {t.calendar.cancel}
            </button>
            <button
              className="btn primary sm"
              onClick={save}
              disabled={actions.saveEvent.isPending}
            >
              {t.calendar.save}
            </button>
          </>
        )
      }
    >
      <fieldset className="cal-form" disabled={readOnly}>
        <input
          className="cal-title-input"
          value={f.title}
          placeholder={t.calendar.eventTitlePlaceholder}
          aria-label={t.calendar.eventTitle}
          autoFocus={!e}
          onChange={(x) => set('title', x.target.value)}
          onKeyDown={(x) => x.key === 'Enter' && save()}
        />
        <div className="cal-when">
          <span className="cal-k">{t.calendar.start}</span>
          <div className="cal-dt">
            <input
              type="date"
              className="input"
              value={f.startDay}
              onChange={(x) => x.target.value && moveStart(x.target.value, f.startTime)}
            />
            {!f.allDay && (
              <input
                type="time"
                className="input"
                step={900}
                value={f.startTime}
                onChange={(x) => x.target.value && moveStart(f.startDay, x.target.value)}
              />
            )}
          </div>
          <span className="cal-k">{t.calendar.end}</span>
          <div className="cal-dt">
            <input
              type="date"
              className="input"
              value={f.endDay}
              min={f.startDay}
              onChange={(x) => x.target.value && set('endDay', x.target.value)}
            />
            {!f.allDay && (
              <input
                type="time"
                className="input"
                step={900}
                value={f.endTime}
                onChange={(x) => x.target.value && set('endTime', x.target.value)}
              />
            )}
          </div>
          <span />
          <label className="cal-check">
            <input
              type="checkbox"
              checked={f.allDay}
              onChange={(x) => set('allDay', x.target.checked)}
            />
            {t.calendar.allDay}
          </label>
        </div>

        <label className="cal-row">
          <span className="cal-k">{t.calendar.location}</span>
          <input
            className="input"
            value={f.location}
            onChange={(x) => set('location', x.target.value)}
          />
        </label>
        <label className="cal-row">
          <span className="cal-k">{t.calendar.project}</span>
          <select
            className="select"
            value={f.projectId}
            onChange={(x) => set('projectId', x.target.value)}
          >
            <option value="">{t.calendar.noProject}</option>
            {options.map((p) => (
              <option key={p.id} value={p.id}>
                {[p.nummer, p.title || t.db.untitled].filter(Boolean).join('  ')}
                {p.workspaceId !== ws ? ` · ${p.workspaceName}` : ''}
              </option>
            ))}
          </select>
        </label>
        <div className="cal-row">
          <span className="cal-k">{t.calendar.attendees}</span>
          <div className="cal-people">
            {f.attendees.map((id) => {
              const m = byId.get(id);
              const name = m?.name ?? e?.attendees.find((a) => a.id === id)?.name ?? '–';
              return (
                <span key={id} className="cal-person">
                  <span className="av sm" style={{ background: avatarColor(id) }}>
                    {initials(name)}
                  </span>
                  {name}
                  {!readOnly && (
                    <button
                      className="cal-person-x"
                      aria-label={`${name} entfernen`}
                      onClick={() =>
                        set(
                          'attendees',
                          f.attendees.filter((x) => x !== id),
                        )
                      }
                    >
                      <X size={12} />
                    </button>
                  )}
                </span>
              );
            })}
            {!readOnly && members.some((m) => !f.attendees.includes(m.userId)) && (
              <select
                className="select sm cal-add-person"
                value=""
                aria-label={t.calendar.addAttendee}
                onChange={(x) =>
                  x.target.value && set('attendees', [...f.attendees, x.target.value])
                }
              >
                <option value="">{t.calendar.addAttendee}</option>
                {members
                  .filter((m) => !f.attendees.includes(m.userId))
                  .map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.name}
                    </option>
                  ))}
              </select>
            )}
          </div>
        </div>
        <div className="cal-row at-top">
          <span className="cal-k">{t.calendar.note}</span>
          <textarea
            aria-label={t.calendar.note}
            className="input cal-note"
            rows={3}
            value={f.note}
            onChange={(x) => set('note', x.target.value)}
          />
        </div>
      </fieldset>
      {e?.createdBy && (
        <p className="note cal-meta">
          {t.calendar.createdBy(e.createdBy.name)}
          {e.readOnly
            ? ` · ${t.calendar.outlookReadOnly}`
            : `${e.outlook ? ` · ${t.calendar.outlookSynced}` : ''}${readOnly ? ` · ${t.calendar.readOnly}` : ''}`}
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </Dialog>
  );
}

function AbsenceDialog({
  ws,
  wsName,
  admin,
  editing,
  onClose,
}: {
  ws: string;
  wsName: string;
  admin: boolean;
  editing: Extract<Editing, { type: 'absence' }>;
  onClose: () => void;
}) {
  const { data: me } = useMe();
  const { data: members = [] } = useMembers(ws, admin);
  const actions = useCalendarActions(ws);
  const a = editing.absence;
  const startDay = a?.from ?? editing.from ?? iso(new Date());
  const [f, setF] = useState({
    userId: a?.userId ?? editing.userId ?? me?.user.id ?? '',
    kind: (a?.kind ?? 'urlaub') as AbsenceKind,
    from: startDay,
    to: a?.to ?? startDay,
    note: a?.note ?? '',
  });
  const [error, setError] = useState('');
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const save = async () => {
    setError('');
    if (f.to < f.from) return setError('Das Ende liegt vor dem Beginn.');
    try {
      await actions.saveAbsence.mutateAsync({
        id: a?.id,
        userId: f.userId && f.userId !== me?.user.id ? f.userId : undefined,
        kind: f.kind,
        from: f.from,
        to: f.to,
        note: f.note,
      });
      onClose();
    } catch {
      /* Hinweis kommt als Meldung */
    }
  };
  const remove = async () => {
    if (!a) return;
    if (
      !(await confirmAction({
        title: t.confirm.absence,
        text: t.confirm.irreversible,
        confirm: t.confirm.delete,
        danger: true,
      }))
    )
      return;
    await actions.removeAbsence.mutateAsync(a.id);
    toast(t.calendar.absenceDeleted, undefined, 2500);
    onClose();
  };
  const n = f.to >= f.from ? workdays(f.from, f.to) : 0;
  const personName =
    a?.userName ?? members.find((m) => m.userId === f.userId)?.name ?? me?.user.name ?? '';

  return (
    <Dialog
      title={a ? t.calendar.editAbsence : t.calendar.newAbsence}
      onClose={onClose}
      foot={
        <>
          {a && (
            <button className="btn ghost sm danger cal-del" onClick={remove}>
              <Trash2 />
              {t.calendar.delete}
            </button>
          )}
          <button className="btn ghost sm" onClick={onClose}>
            {t.calendar.cancel}
          </button>
          <button
            className="btn primary sm"
            onClick={save}
            disabled={actions.saveAbsence.isPending}
          >
            {t.calendar.save}
          </button>
        </>
      }
    >
      <div className="cal-form">
        <div className="cal-row">
          <span className="cal-k">{t.calendar.person}</span>
          {admin && !a && members.length > 1 ? (
            <select
              className="select"
              value={f.userId}
              onChange={(x) => set('userId', x.target.value)}
            >
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="cal-person plain">
              <span className="av sm" style={{ background: avatarColor(f.userId) }}>
                {initials(personName)}
              </span>
              {personName}
            </span>
          )}
        </div>
        <div className="cal-row">
          <span className="cal-k">{t.calendar.kind}</span>
          <div className="seg cal-kinds">
            {(['urlaub', 'krank', 'sonstiges'] as const).map((k) => (
              <button key={k} className={f.kind === k ? 'on' : ''} onClick={() => set('kind', k)}>
                <i className={`cal-swatch k-${k}`} />
                {t.calendar.kinds[k]}
              </button>
            ))}
          </div>
        </div>
        <div className="cal-row">
          <span className="cal-k">{t.calendar.from}</span>
          <div className="cal-dt">
            <input
              type="date"
              className="input"
              value={f.from}
              onChange={(x) => {
                const v = x.target.value;
                if (!v) return;
                setF((s) => ({ ...s, from: v, to: s.to < v ? v : s.to }));
              }}
            />
            <span className="cal-k">{t.calendar.to}</span>
            <input
              type="date"
              className="input"
              value={f.to}
              min={f.from}
              onChange={(x) => x.target.value && set('to', x.target.value)}
            />
          </div>
        </div>
        <div className="cal-row">
          <span />
          <span className="note">
            {longFmt.format(fromIso(f.from))} – {longFmt.format(fromIso(f.to))} ·{' '}
            {t.calendar.workdays(n)}
          </span>
        </div>
        <label className="cal-row">
          <span className="cal-k">{t.calendar.note}</span>
          <input className="input" value={f.note} onChange={(x) => set('note', x.target.value)} />
        </label>
      </div>
      <p className="note cal-meta">{t.calendar.absenceHint(wsName)}</p>
      {error && <p className="error">{error}</p>}
    </Dialog>
  );
}
