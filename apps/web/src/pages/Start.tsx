import { currentWeek, formatWeek, type EventDto, type BookingDto } from '@team-app/shared';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { AtSign, CalendarDays, CheckSquare, Clock, FileText, Plus } from 'lucide-react';
import { PageIcon } from '../components/PageTree';
import { MyWeek } from '../components/tasks/MyWeek';
import { TASK_TAB } from '../components/tasks/TaskTabs';
import { useWorkspace, WorkspaceLogo } from '../components/Shell';
import { t } from '../i18n';
import { api } from '../lib/api';
import { useCalendar } from '../lib/calendar';
import { useNotifications } from '../lib/comments';
import { useDatabase } from '../lib/database';
import { usePageActions, useRecent } from '../lib/pages';
import { useMe } from '../lib/queries';
import { useBookings, useResources } from '../lib/rooms';
import { taskFields, toTask } from '../lib/tasks';
import { ago } from '../lib/time';
import { addDays, iso, monday, useEntries } from '../lib/times';
import { avatarColor, initials } from '../lib/workspace';

/**
 * Start als Übersicht: oben vier Kennzahlen (Aufgaben, Termine, Stunden, Eingang),
 * darunter „Heute“ und „Braucht dich“, dann die eigene Woche und zuletzt Bearbeitetes.
 * Nielsen: Sichtbarkeit des Systemstatus – was ansteht, ohne erst in Module zu wechseln.
 */
export function StartPage() {
  const { data: me } = useMe();
  const { current, select } = useWorkspace();
  const navigate = useNavigate();
  const { data: recent } = useRecent(current?.id);
  const { create } = usePageActions(current?.id);
  if (!me) return null;

  const newPage = async () => {
    if (!current) return;
    const node = await create.mutateAsync({ draft: true });
    await navigate({ to: '/w/$id/seite/$pageId', params: { id: current.id, pageId: node.id } });
  };

  return (
    <div className="wrap start">
      <div className="dash-head">
        <div>
          <span className="overline">{t.start.overline(current?.name ?? t.nav.noWorkspace)}</span>
          <h1 className="h1">{t.start.hello(me.user.name)}</h1>
        </div>
        {current && (
          <button className="btn primary" onClick={() => void newPage()}>
            <Plus />
            {t.wiki.newPage}
          </button>
        )}
      </div>

      {current && <Dashboard wsId={current.id} userId={me.user.id} />}

      {current && (
        <section className="dash-section">
          <div className="h2-row">
            <h2 className="h2">{t.start.recent}</h2>
          </div>
          {recent && recent.length === 0 ? (
            <div className="empty">
              <FileText aria-hidden />
              <p>{t.start.noRecent}</p>
              <button className="btn sm" onClick={() => void newPage()}>
                <Plus />
                {t.wiki.newPage}
              </button>
            </div>
          ) : (
            <div className="recent">
              {recent?.map((p) => (
                <Link
                  key={p.id}
                  to="/w/$id/seite/$pageId"
                  params={{ id: p.workspaceId, pageId: p.id }}
                  className="recent-card"
                >
                  <PageIcon icon={p.icon} size={20} />
                  <span className="recent-title">{p.title || t.wiki.untitled}</span>
                  <small>{t.wiki.edited(ago(p.updatedAt), p.updatedBy)}</small>
                </Link>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="dash-section">
        <h2 className="h2">{t.start.yourWorkspaces}</h2>
        {me.workspaces.length === 0 ? (
          <p className="muted">{t.start.none}</p>
        ) : (
          <div className="ws-list">
            {me.workspaces.map((w) => (
              <button
                key={w.id}
                className="ws-card"
                onClick={() => select(w.id)}
                aria-current={w.id === current?.id}
                style={
                  w.id === current?.id ? { boxShadow: '0 0 0 1.5px var(--accent)' } : undefined
                }
              >
                <WorkspaceLogo ws={w} />
                <span>
                  {w.name}
                  <small>
                    {t.kinds[w.kind]} · {t.roles[w.role]}
                  </small>
                </span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

const time = (d: string) =>
  new Date(d).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

function Dashboard({ wsId, userId }: { wsId: string; userId: string }) {
  const today = new Date();
  const day = iso(today);
  const mon = monday(today);
  const week = currentWeek();

  // Aufgaben dieser Kalenderwoche (wie „Meine Woche“)
  const { data: mod } = useQuery({
    queryKey: ['module', wsId, 'aufgaben'],
    queryFn: () => api<{ id: string }>(`/api/workspaces/${wsId}/modules/aufgaben`),
    staleTime: Infinity,
  });
  const { data: db } = useDatabase(mod?.id);
  const f = db ? taskFields(db) : null;
  const tasks =
    db && f?.kw
      ? db.rows
          .map((r) => toTask(f, r))
          .filter((x) => x.week === week && x.people.some((p) => p.id === userId))
      : [];
  const done = tasks.filter((x) => x.done).length;

  // Heute: Termine (mit mir oder ohne Teilnehmende) und eigene Raumbuchungen
  const { data: cal } = useCalendar(wsId, day, day);
  const { data: bookings = [] } = useBookings(day, day);
  const { data: resources = [] } = useResources();
  const events = (cal?.events ?? []).filter(
    (e) => !e.attendees.length || e.attendees.some((a) => a.id === userId),
  );
  const myBookings = bookings.filter((b) => b.user.id === userId);
  type Item = {
    at: string;
    end?: string;
    key: string;
    title: string;
    sub: string;
    kind: string;
    allDay?: boolean;
  };
  const agenda: Item[] = [
    ...events.map((e: EventDto) => ({
      at: e.allDay ? '' : e.start,
      end: e.end,
      key: `e${e.id}`,
      title: e.title,
      sub: [e.allDay ? t.start.allDay : `${time(e.start)} – ${time(e.end)}`, e.location]
        .filter(Boolean)
        .join(' · '),
      kind: t.start.event,
      allDay: e.allDay,
    })),
    ...myBookings.map((b: BookingDto) => ({
      at: b.start,
      end: b.end,
      key: `b${b.id}`,
      title: resources.find((r) => r.id === b.resourceId)?.name ?? t.start.booking,
      sub: [`${time(b.start)} – ${time(b.end)}`, b.purpose].filter(Boolean).join(' · '),
      kind: t.start.booking,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  // Stunden Mo–So
  const { data: entries = [] } = useEntries(wsId, iso(mon), iso(addDays(mon, 6)), userId);
  const minutes = entries.reduce((s, e) => s + e.minutes, 0);
  const perDay = Array.from({ length: 5 }, (_, i) =>
    entries.filter((e) => e.day === iso(addDays(mon, i))).reduce((s, e) => s + e.minutes, 0),
  );

  // Eingang
  const { data: notes = [] } = useNotifications();
  const unread = notes.filter((n) => !n.read);

  const hours = (minutes / 60).toLocaleString('de-DE', { maximumFractionDigits: 1 });
  const todayIdx = (today.getDay() + 6) % 7;

  return (
    <>
      <div className="kpis">
        <Link
          to="/w/$id/aufgaben"
          params={{ id: wsId }}
          className="kpi"
          data-mod="aufgaben"
          onClick={() => localStorage.setItem(TASK_TAB, 'plan')}
        >
          <span className="kpi-top">
            <span>
              {t.start.kpiTasks}
              <br />
              <small>{formatWeek(week)}</small>
            </span>
            <CheckSquare aria-hidden />
          </span>
          <span className="kpi-num">
            {tasks.length - done}
            <small>{t.start.kpiTasksOf(done, tasks.length)}</small>
          </span>
          <span className="kpi-bar" aria-hidden>
            {(tasks.length ? tasks : [null]).slice(0, 12).map((x, i) => (
              <span key={i} className={x?.done ? 'on' : undefined} />
            ))}
          </span>
        </Link>
        <Link to="/w/$id/kalender" params={{ id: wsId }} className="kpi" data-mod="kalender">
          <span className="kpi-top">
            <span>
              {t.start.kpiToday}
              <br />
              <small>
                {today.toLocaleDateString('de-DE', { weekday: 'long' })}
                {myBookings.length > 0 && ` · ${t.start.kpiBookings(myBookings.length)}`}
              </small>
            </span>
            <CalendarDays aria-hidden />
          </span>
          <span className="kpi-num">
            {events.length}
            <small>{t.start.kpiTodayUnit(events.length)}</small>
          </span>
          <span className="kpi-bar" aria-hidden>
            {/* 8 bis 18 Uhr, belegte Stunden in der Leitfarbe */}
            {Array.from({ length: 10 }, (_, i) => {
              const from = new Date(today).setHours(8 + i, 0, 0, 0);
              const to = from + 3600_000;
              const busy = agenda.some(
                (a) => a.at && a.end && +new Date(a.at) < to && +new Date(a.end) > from,
              );
              return <span key={i} className={busy ? 'accent' : undefined} />;
            })}
          </span>
        </Link>
        <Link to="/w/$id/zeiten" params={{ id: wsId }} className="kpi" data-mod="zeiten">
          <span className="kpi-top">
            <span>
              {t.start.kpiHours}
              <br />
              <small>Mo – Fr</small>
            </span>
            <Clock aria-hidden />
          </span>
          <span className="kpi-num">
            {hours}
            <small>{t.start.kpiHoursUnit}</small>
          </span>
          <span className="kpi-bar" aria-hidden>
            {perDay.map((m, i) => (
              <span key={i} className={m > 0 ? 'on' : i === todayIdx ? 'accent' : undefined} />
            ))}
          </span>
        </Link>
        <Link to="/eingang" className="kpi" data-mod="eingang">
          <span className="kpi-top">
            <span>
              {t.start.kpiInbox}
              <br />
              <small>{t.start.kpiInboxSub}</small>
            </span>
            <AtSign aria-hidden />
          </span>
          <span className="kpi-num">
            {unread.length}
            <small>{t.start.kpiInboxUnit}</small>
          </span>
          <span className="kpi-bar" aria-hidden>
            {Array.from({ length: 8 }, (_, i) => (
              <span key={i} className={i < unread.length ? 'accent' : undefined} />
            ))}
          </span>
        </Link>
      </div>

      <div className="dash-grid">
        <section className="panel" data-mod="aufgaben">
          <div className="panel-head">
            <h2>{t.start.week(formatWeek(week))}</h2>
            <Link
              to="/w/$id/aufgaben"
              params={{ id: wsId }}
              className="btn sm ghost"
              onClick={() => localStorage.setItem(TASK_TAB, 'plan')}
            >
              {t.weeks.toPlan}
            </Link>
          </div>
          <MyWeek wsId={wsId} userId={userId} />
        </section>

        <div>
          <section className="panel" data-mod="kalender">
            <div className="panel-head">
              <h2>{t.start.kpiToday}</h2>
              <Link to="/w/$id/kalender" params={{ id: wsId }} className="btn sm ghost">
                {t.start.toCalendar}
              </Link>
            </div>
            {agenda.length === 0 ? (
              <div className="empty">
                <p>{t.start.todayEmpty}</p>
              </div>
            ) : (
              <ul className="agenda">
                {agenda.map((a) => (
                  <li key={a.key}>
                    <div>
                      <span className="when">{a.at ? time(a.at) : '—'}</span>
                      <span className="what">
                        <b>{a.title}</b>
                        <small>{a.sub}</small>
                      </span>
                      <span className="kind">{a.kind}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel" data-mod="eingang">
            <div className="panel-head">
              <h2>
                {t.start.needsYou}
                {unread.length > 0 && <small>({unread.length})</small>}
              </h2>
              <Link to="/eingang" className="btn sm ghost">
                {t.start.toInbox}
              </Link>
            </div>
            {unread.length === 0 ? (
              <div className="empty">
                <p>{t.start.needsYouEmpty}</p>
              </div>
            ) : (
              <ul className="agenda">
                {unread.slice(0, 4).map((n) => (
                  <li key={n.id}>
                    <Link
                      to="/w/$id/seite/$pageId"
                      params={{ id: n.page.workspaceId, pageId: n.page.id }}
                      hash={n.source === 'comment' ? 'kommentare' : undefined}
                      className="mention-row"
                    >
                      <span
                        className="av"
                        style={{ background: n.actor ? avatarColor(n.actor.id) : undefined }}
                      >
                        {n.actor ? initials(n.actor.name) : ''}
                      </span>
                      <span className="what">
                        <b>{n.page.title || t.db.untitled}</b>
                        <small>
                          {n.actor?.name ?? t.comments.unknown} · {n.excerpt}
                        </small>
                      </span>
                      <small className="muted">{ago(n.createdAt)}</small>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
