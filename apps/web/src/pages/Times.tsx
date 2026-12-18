import {
  formatMinutes,
  parseDuration,
  type ActivityDto,
  type TimeEntryDto,
  type TimeProjectDto,
} from '@team-app/shared';
import { useParams } from '@tanstack/react-router';
import {
  ChartColumn,
  ChevronLeft,
  ChevronRight,
  Download,
  Plus,
  Search,
  Table2,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { Floating } from '../components/database/Floating';
import { ModeSwitch } from '../components/ModeSwitch';
import { SharedBadge } from '../components/database/SharedBadge';
import { useWorkspace } from '../components/Shell';
import { t } from '../i18n';
import { PageIcon } from '../lib/icons';
import { startOfDay } from '../lib/calendar';
import { useMe } from '../lib/queries';
import {
  addDays,
  iso,
  isoWeek,
  monday,
  useActivities,
  useEntries,
  useMembers,
  useSummary,
  useTimeActions,
  useTimeProjects,
} from '../lib/times';
import { avatarColor, initials } from '../lib/workspace';
import { confirmAction } from '../lib/confirm';

type Tab = 'woche' | 'auswertung' | 'taetigkeiten';
const TAB_KEY = 'zeiten-tab';

const dayFmt = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });
const wdFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'short' });
const monthFmt = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' });

/** Projektzeiten: Woche erfassen, auswerten, Tätigkeiten pflegen. */
export function TimesPage() {
  const { id: ws } = useParams({ from: '/app/w/$id/zeiten' });
  const { current } = useWorkspace();
  const admin = current?.role === 'admin';
  const [tab, setTab] = useState<Tab>(() => {
    try {
      return (localStorage.getItem(TAB_KEY) as Tab) || 'woche';
    } catch {
      return 'woche';
    }
  });
  const select = (v: Tab) => {
    setTab(v);
    try {
      localStorage.setItem(TAB_KEY, v);
    } catch {
      /* egal */
    }
  };
  useEffect(() => {
    document.title = `${t.times.title} · ${t.app.name}`;
    return () => void (document.title = t.app.name);
  }, []);

  const tabs: { key: Tab; label: string; icon: typeof Table2 }[] = [
    { key: 'woche', label: t.times.capture, icon: Table2 },
    { key: 'auswertung', label: t.times.report, icon: ChartColumn },
    ...(admin ? [{ key: 'taetigkeiten' as Tab, label: t.times.activities, icon: Tags }] : []),
  ];
  const active = tabs.some((x) => x.key === tab) ? tab : 'woche';

  return (
    <article className="page page-db times">
      <div className="page-head module-head">
        <h1 className="page-title module-title">{t.times.title}</h1>
        <p className="module-sub">{t.times.sub(current?.name ?? '')}</p>
      </div>
      <div className="db-bar">
        <div className="db-views">
          {tabs.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              className={`db-tab${active === key ? ' on' : ''}`}
              onClick={() => select(key)}
            >
              <Icon size={14} />
              {label}
            </button>
          ))}
        </div>
      </div>
      {active === 'woche' && <Capture ws={ws} admin={admin} />}
      {active === 'auswertung' && <Report ws={ws} admin={admin} />}
      {active === 'taetigkeiten' && <Activities ws={ws} />}
    </article>
  );
}

/* ------------------------------- Woche ------------------------------- */

type RowKey = string; // projectId|activityId
const keyOf = (p: string, a: string | null) => `${p}|${a ?? ''}`;

type Mode = 'tag' | 'woche' | 'monat';
const MODE_KEY = 'zeiten-ansicht';
const longFmt = new Intl.DateTimeFormat('de-DE', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

/** Erfassen: Tag, Woche oder Monat, eigene Zeiten oder (Admins) die einer Person. */
function Capture({ ws, admin }: { ws: string; admin: boolean }) {
  const { data: me } = useMe();
  const { data: members = [] } = useMembers(ws, admin);
  const [mode, setModeState] = useState<Mode>(() => {
    try {
      const v = localStorage.getItem(MODE_KEY) as Mode | null;
      return v && ['tag', 'woche', 'monat'].includes(v) ? v : 'woche';
    } catch {
      return 'woche';
    }
  });
  const setMode = (m: Mode) => {
    setModeState(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      /* egal */
    }
  };
  const [date, setDate] = useState(() => startOfDay(new Date()));
  const [person, setPerson] = useState<string>('');
  const who = person && person !== me?.user.id ? person : undefined;
  const canEdit = !who || admin;

  const weekStart = monday(date);
  const first = new Date(date.getFullYear(), date.getMonth(), 1);
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0);
  const now = startOfDay(new Date());
  const isCurrent =
    mode === 'tag'
      ? iso(date) === iso(now)
      : mode === 'woche'
        ? iso(weekStart) === iso(monday(now))
        : first.getTime() === new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const move = (n: number) =>
    setDate((d) =>
      mode === 'tag'
        ? addDays(d, n)
        : mode === 'woche'
          ? addDays(d, 7 * n)
          : new Date(d.getFullYear(), d.getMonth() + n, 1),
    );
  const prevTitle =
    mode === 'tag' ? t.times.prevDay : mode === 'woche' ? t.times.prevWeek : t.times.prevMonth;
  const nextTitle =
    mode === 'tag' ? t.times.nextDay : mode === 'woche' ? t.times.nextWeek : t.times.nextMonth;
  const todayLabel =
    mode === 'tag' ? t.times.today : mode === 'woche' ? t.times.thisWeek : t.times.thisMonth;
  const weekEnd = addDays(weekStart, 6);

  return (
    <div className="week">
      <div className="week-bar">
        <div className="week-nav">
          <button className="icon-btn" title={prevTitle} onClick={() => move(-1)}>
            <ChevronLeft />
          </button>
          <button className="icon-btn" title={nextTitle} onClick={() => move(1)}>
            <ChevronRight />
          </button>
          <span className="week-label">
            {mode === 'tag' && (
              <>
                <b>{longFmt.format(date)}</b>
                <span>{t.times.kw(isoWeek(date))}</span>
              </>
            )}
            {mode === 'woche' && (
              <>
                <b>{t.times.kw(isoWeek(weekStart))}</b>
                <span>
                  {dayFmt.format(weekStart)} – {dayFmt.format(weekEnd)} {weekEnd.getFullYear()}
                </span>
              </>
            )}
            {mode === 'monat' && <b>{monthFmt.format(first)}</b>}
          </span>
          {!isCurrent && (
            <button className="btn ghost sm" onClick={() => setDate(now)}>
              {todayLabel}
            </button>
          )}
        </div>
        <div className="report-tools">
          {admin && members.length > 1 && (
            <select
              className="select sm week-person"
              value={person || me?.user.id || ''}
              onChange={(e) => setPerson(e.target.value)}
              aria-label={t.times.person}
            >
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                </option>
              ))}
            </select>
          )}
          <ModeSwitch mode={mode} onChange={setMode} />
        </div>
      </div>

      {mode === 'monat' ? (
        <MonthGrid
          ws={ws}
          first={first}
          last={last}
          who={who}
          onPick={(d) => {
            setDate(d);
            setMode('tag');
          }}
        />
      ) : (
        <Sheet
          ws={ws}
          days={
            mode === 'tag' ? [date] : Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
          }
          who={who}
          canEdit={canEdit}
        />
      )}
    </div>
  );
}

/** Stundenblatt für einen oder mehrere Tage (Tag, Woche). */
function Sheet({
  ws,
  days,
  who,
  canEdit,
}: {
  ws: string;
  days: Date[];
  who?: string;
  canEdit: boolean;
}) {
  const from = iso(days[0]!);
  const to = iso(days[days.length - 1]!);
  const single = days.length === 1;
  const { data: entries = [] } = useEntries(ws, from, to, who);
  const { data: projects = [] } = useTimeProjects(ws);
  const { data: activities = [] } = useActivities(ws);
  const actions = useTimeActions(ws);
  const [extra, setExtra] = useState<RowKey[]>([]);
  const [adding, setAdding] = useState<HTMLElement | null>(null);
  useEffect(() => setExtra([]), [from, to, who]);

  const today = iso(new Date());
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const activityById = new Map(activities.map((a) => [a.id, a]));

  // Zeilen: Projekt × Tätigkeit aus den Einträgen plus neu hinzugefügte.
  const cells = new Map<RowKey, Map<string, TimeEntryDto[]>>();
  for (const e of entries) {
    const k = keyOf(e.projectId, e.activityId);
    const row = cells.get(k) ?? new Map<string, TimeEntryDto[]>();
    row.set(e.day, [...(row.get(e.day) ?? []), e]);
    cells.set(k, row);
  }
  const rows = [...new Set([...cells.keys(), ...extra])].sort((a, b) => {
    const [pa, aa] = a.split('|');
    const [pb, ab] = b.split('|');
    const na = projectById.get(pa!)?.nummer ?? '';
    const nb = projectById.get(pb!)?.nummer ?? '';
    return (
      na.localeCompare(nb, 'de', { numeric: true }) ||
      (activityById.get(aa!)?.position ?? 0) - (activityById.get(ab!)?.position ?? 0)
    );
  });

  const sum = (list?: TimeEntryDto[]) => (list ?? []).reduce((s, e) => s + e.minutes, 0);
  const dayTotal = (d: string) => [...cells.values()].reduce((s, row) => s + sum(row.get(d)), 0);
  const total = entries.reduce((s, e) => s + e.minutes, 0);

  const save = (k: RowKey, day: string, minutes: number) => {
    const [projectId, activityId] = k.split('|');
    const list = cells.get(k)?.get(day) ?? [];
    if (minutes === sum(list)) return;
    if (!list.length) {
      if (minutes > 0)
        actions.create.mutate({
          projectId: projectId!,
          activityId: activityId || null,
          day,
          minutes,
        });
      return;
    }
    // Mehrere Einträge am selben Tag zu einem zusammenfassen.
    for (const e of list.slice(1)) actions.remove.mutate(e.id);
    if (minutes > 0) actions.update.mutate({ id: list[0]!.id, minutes });
    else actions.remove.mutate(list[0]!.id);
  };

  return (
    <>
      <div className="tt-scroll">
        <table className={`tt${single ? ' tt-single' : ''}`}>
          <colgroup>
            <col className="tt-c-project" />
            <col className="tt-c-activity" />
            {days.map((d) => (
              <col key={iso(d)} className="tt-c-day" />
            ))}
            {!single && <col className="tt-c-sum" />}
          </colgroup>
          <thead>
            <tr>
              <th className="tt-h">{t.times.project}</th>
              <th className="tt-h">{t.times.activity}</th>
              {days.map((d) => {
                const k = iso(d);
                const we = d.getDay() === 0 || d.getDay() === 6;
                return (
                  <th
                    key={k}
                    className={`tt-h tt-day${we && !single ? ' we' : ''}${k === today && !single ? ' today' : ''}`}
                  >
                    {single ? (
                      <span className="tt-wd">{t.times.hoursCol}</span>
                    ) : (
                      <>
                        <span className="tt-wd">{wdFmt.format(d).replace('.', '')}</span>
                        <span className="tt-date">{dayFmt.format(d)}</span>
                      </>
                    )}
                  </th>
                );
              })}
              {!single && <th className="tt-h tt-num">{t.times.sum}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((k) => {
              const [pid, aid] = k.split('|');
              const p = projectById.get(pid!);
              const a = aid ? activityById.get(aid) : undefined;
              const row = cells.get(k);
              return (
                <tr key={k} data-row={k}>
                  <td className="tt-project">
                    <ProjectLabel p={p} ws={ws} />
                  </td>
                  <td className="tt-activity">
                    {a ? a.name : <span className="muted">{t.times.noActivity}</span>}
                  </td>
                  {days.map((d) => {
                    const day = iso(d);
                    const we = d.getDay() === 0 || d.getDay() === 6;
                    return (
                      <td key={day} className={`tt-cell${we && !single ? ' we' : ''}`}>
                        <DurationInput
                          value={sum(row?.get(day))}
                          disabled={!canEdit}
                          label={`${p?.title ?? ''}, ${wdFmt.format(d)} ${dayFmt.format(d)}`}
                          onCommit={(m) => save(k, day, m)}
                        />
                      </td>
                    );
                  })}
                  {!single && <td className="tt-num tt-rowsum">{formatMinutes(sumRow(row))}</td>}
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={days.length + 3} className="tt-empty">
                  {who
                    ? single
                      ? t.times.emptyOtherDay
                      : t.times.emptyOther
                    : single
                      ? t.times.emptyDay
                      : t.times.empty}
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>
                {canEdit && (
                  <button className="tt-add" onClick={(e) => setAdding(e.currentTarget)}>
                    <Plus size={14} />
                    {t.times.addRow}
                  </button>
                )}
              </td>
              {!single &&
                days.map((d) => {
                  const v = dayTotal(iso(d));
                  return (
                    <td key={iso(d)} className="tt-num tt-daysum">
                      {v ? formatMinutes(v) : ''}
                    </td>
                  );
                })}
              <td className="tt-num tt-total">{formatMinutes(total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="tt-hint">{t.times.hint}</p>

      {adding && (
        <AddRow
          anchor={adding}
          projects={projects}
          activities={activities.filter((a) => a.active)}
          ws={ws}
          onClose={() => setAdding(null)}
          onAdd={(p, a) => {
            setExtra((x) => [...x, keyOf(p, a)]);
            setAdding(null);
            // Ersten Tag der neuen Zeile fokussieren.
            setTimeout(() => {
              const el = document.querySelector<HTMLInputElement>(
                `.tt tbody tr[data-row="${keyOf(p, a)}"] input`,
              );
              el?.focus();
            }, 50);
          }}
        />
      )}
    </>
  );
}

/** Monat als Kalenderraster: Stunden je Tag mit den Projekten, Summe je KW. */
function MonthGrid({
  ws,
  first,
  last,
  who,
  onPick,
}: {
  ws: string;
  first: Date;
  last: Date;
  who?: string;
  onPick: (d: Date) => void;
}) {
  const gridStart = monday(first);
  const weeks = Math.ceil((Math.round((last.getTime() - gridStart.getTime()) / 86400000) + 1) / 7);
  const gridEnd = addDays(gridStart, weeks * 7 - 1);
  const { data: entries = [] } = useEntries(ws, iso(gridStart), iso(gridEnd), who);
  const { data: projects = [] } = useTimeProjects(ws);
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const today = iso(new Date());
  const month = first.getMonth();

  const byDay = new Map<string, Map<string, number>>();
  for (const e of entries) {
    const m = byDay.get(e.day) ?? new Map<string, number>();
    m.set(e.projectId, (m.get(e.projectId) ?? 0) + e.minutes);
    byDay.set(e.day, m);
  }
  const dayTotal = (k: string) => [...(byDay.get(k)?.values() ?? [])].reduce((s, m) => s + m, 0);
  const monthTotal = entries
    .filter((e) => e.day >= iso(first) && e.day <= iso(last))
    .reduce((s, e) => s + e.minutes, 0);
  const daysWorked = [...byDay.keys()].filter((k) => k >= iso(first) && k <= iso(last)).length;

  return (
    <>
      <div className="tm-month">
        <div className="tm-head">
          {Array.from({ length: 7 }, (_, i) => (
            <span key={i} className={i >= 5 ? 'we' : ''}>
              {wdFmt.format(addDays(gridStart, i)).replace('.', '')}
            </span>
          ))}
          <span className="tm-kw-h">{t.times.sum}</span>
        </div>
        {Array.from({ length: weeks }, (_, w) => {
          const ws0 = addDays(gridStart, w * 7);
          const weekSum = Array.from({ length: 7 }, (_, i) =>
            dayTotal(iso(addDays(ws0, i))),
          ).reduce((a, b) => a + b, 0);
          return (
            <div key={iso(ws0)} className="tm-week">
              {Array.from({ length: 7 }, (_, i) => {
                const d = addDays(ws0, i);
                const k = iso(d);
                const out = d.getMonth() !== month;
                const total = dayTotal(k);
                const list = [...(byDay.get(k)?.entries() ?? [])].sort((a, b) => b[1] - a[1]);
                const shown = list.length > 3 ? list.slice(0, 2) : list;
                return (
                  <button
                    key={k}
                    className={`tm-day${out ? ' out' : ''}${i >= 5 ? ' we' : ''}${k === today ? ' today' : ''}`}
                    onClick={() => onPick(d)}
                    aria-label={`${longFmt.format(d)}${total ? `, ${formatMinutes(total)}` : ''}`}
                  >
                    <span className="tm-top">
                      <span className="tm-num">{d.getDate()}</span>
                      {total > 0 && <b className="tm-total">{formatMinutes(total)}</b>}
                    </span>
                    {shown.map(([pid, m]) => {
                      const p = projectById.get(pid);
                      return (
                        <span key={pid} className="tm-line" title={p?.title}>
                          <span className="tm-p">
                            {p?.nummer || p?.title || t.times.unknownProject}
                          </span>
                          <span className="tm-m">{formatMinutes(m)}</span>
                        </span>
                      );
                    })}
                    {shown.length < list.length && (
                      <span className="tm-more">
                        {t.times.moreProjects(list.length - shown.length)}
                      </span>
                    )}
                  </button>
                );
              })}
              <span className="tm-kw">
                <small>{t.times.kw(isoWeek(ws0))}</small>
                <b>{weekSum ? formatMinutes(weekSum) : '–'}</b>
              </span>
            </div>
          );
        })}
      </div>
      <p className="tt-hint tm-foot">
        <span>{t.times.monthHint}</span>
        <span>
          {t.times.daysWorked(daysWorked)} · <b>{t.times.hours(formatMinutes(monthTotal))}</b>
        </span>
      </p>
    </>
  );
}

const sumRow = (row?: Map<string, TimeEntryDto[]>) =>
  [...(row?.values() ?? [])].flat().reduce((s, e) => s + e.minutes, 0);

function ProjectLabel({ p, ws }: { p?: TimeProjectDto; ws: string }) {
  if (!p) return <span className="muted">{t.times.unknownProject}</span>;
  return (
    <span className="tt-plabel">
      {p.nummer && <span className="tt-nr">{p.nummer}</span>}
      <PageIcon icon={p.icon} size={14} fallback={false} />
      <span className="tt-ptitle">{p.title || t.db.untitled}</span>
      {p.workspaceId !== ws && <SharedBadge name={p.workspaceName} />}
    </span>
  );
}

/** Dauer-Feld: zeigt „1:30“, nimmt „1,5“, „1:30“ oder „90m“. */
function DurationInput({
  value,
  disabled,
  label,
  onCommit,
}: {
  value: number;
  disabled?: boolean;
  label: string;
  onCommit: (minutes: number) => void;
}) {
  const shown = value ? formatMinutes(value) : '';
  const [text, setText] = useState(shown);
  const [bad, setBad] = useState(false);
  useEffect(() => setText(shown), [shown]);
  const commit = () => {
    const m = parseDuration(text);
    if (m === null || m > 24 * 60) {
      setBad(true);
      return;
    }
    setBad(false);
    onCommit(m);
    setText(m ? formatMinutes(m) : '');
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
    if (e.key === 'Escape') {
      setText(shown);
      setBad(false);
      (e.target as HTMLInputElement).blur();
    }
  };
  return (
    <input
      className={`tt-input${bad ? ' bad' : ''}`}
      inputMode="decimal"
      value={text}
      disabled={disabled}
      aria-label={label}
      title={bad ? t.times.badDuration : undefined}
      onChange={(e) => setText(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={commit}
      onKeyDown={onKey}
    />
  );
}

function AddRow({
  anchor,
  projects,
  activities,
  ws,
  onClose,
  onAdd,
}: {
  anchor: HTMLElement;
  projects: TimeProjectDto[];
  activities: ActivityDto[];
  ws: string;
  onClose: () => void;
  onAdd: (projectId: string, activityId: string | null) => void;
}) {
  const [q, setQ] = useState('');
  const [project, setProject] = useState<TimeProjectDto | null>(null);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return projects
      .filter((p) => !s || `${p.nummer} ${p.title}`.toLowerCase().includes(s))
      .sort(
        (a, b) =>
          Number(a.done) - Number(b.done) ||
          Number(a.workspaceId !== ws) - Number(b.workspaceId !== ws) ||
          a.nummer.localeCompare(b.nummer, 'de', { numeric: true }),
      );
  }, [projects, q, ws]);

  return (
    <Floating anchor={anchor} onClose={onClose} width={360} className="menu-pop tt-pick">
      {!project ? (
        <>
          <div className="pick-search">
            <Search size={14} />
            <input
              autoFocus
              placeholder={t.times.findProject}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && list[0] && setProject(list[0])}
            />
          </div>
          <div className="pick-list">
            {list.map((p) => (
              <button
                key={p.id}
                className={`item${p.done ? ' done' : ''}`}
                onClick={() => setProject(p)}
              >
                <ProjectLabel p={p} ws={ws} />
              </button>
            ))}
            {!list.length && <div className="pop-meta">{t.times.noProjects}</div>}
          </div>
        </>
      ) : (
        <>
          <div className="pop-label tt-pick-head">
            <button className="icon-btn sm" onClick={() => setProject(null)} title={t.times.back}>
              <ChevronLeft />
            </button>
            <ProjectLabel p={project} ws={ws} />
          </div>
          <div className="pick-list">
            {activities.map((a) => (
              <button key={a.id} className="item" onClick={() => onAdd(project.id, a.id)}>
                {a.name}
              </button>
            ))}
            <button className="item muted" onClick={() => onAdd(project.id, null)}>
              {t.times.noActivity}
            </button>
          </div>
        </>
      )}
    </Floating>
  );
}

/* ----------------------------- Auswertung ----------------------------- */

type Period = { kind: 'monat' | 'jahr'; start: Date };

function periodRange(p: Period) {
  const y = p.start.getFullYear();
  if (p.kind === 'jahr') return { from: `${y}-01-01`, to: `${y}-12-31`, label: String(y) };
  const first = new Date(y, p.start.getMonth(), 1);
  const last = new Date(y, p.start.getMonth() + 1, 0);
  return { from: iso(first), to: iso(last), label: monthFmt.format(first) };
}

function Report({ ws, admin }: { ws: string; admin: boolean }) {
  const [period, setPeriod] = useState<Period>({ kind: 'monat', start: new Date() });
  const { from, to, label } = periodRange(period);
  const { data } = useSummary(ws, from, to);
  const { data: projects = [] } = useTimeProjects(ws);
  const { data: activities = [] } = useActivities(ws);
  const [open, setOpen] = useState<string | null>(null);
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const activityName = (id: string) =>
    id === 'extern'
      ? t.times.otherOffices
      : id
        ? (activities.find((a) => a.id === id)?.name ?? '–')
        : t.times.noActivity;
  const max = Math.max(1, ...(data?.projects.map((p) => p.minutes) ?? [1]));

  const move = (n: number) =>
    setPeriod((p) => ({
      ...p,
      start:
        p.kind === 'jahr'
          ? new Date(p.start.getFullYear() + n, 0, 1)
          : new Date(p.start.getFullYear(), p.start.getMonth() + n, 1),
    }));

  const exportCsv = () => {
    if (!data) return;
    const rows = [['Projektnummer', 'Projekt', 'Tätigkeit', 'Stunden']];
    for (const p of data.projects) {
      const pr = projectById.get(p.projectId);
      for (const [a, m] of Object.entries(p.byActivity)) {
        rows.push([
          pr?.nummer ?? '',
          pr?.title ?? '',
          activityName(a),
          (m / 60).toFixed(2).replace('.', ','),
        ]);
      }
    }
    const csv =
      '﻿' + rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `Zeiten ${label}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="report">
      <div className="week-bar">
        <div className="week-nav">
          <button className="icon-btn" onClick={() => move(-1)} title={t.times.prev}>
            <ChevronLeft />
          </button>
          <button className="icon-btn" onClick={() => move(1)} title={t.times.next}>
            <ChevronRight />
          </button>
          <span className="week-label">
            <b>{label}</b>
            {data && <span>{t.times.hours(formatMinutes(data.total))}</span>}
          </span>
        </div>
        <div className="report-tools">
          <div className="seg" role="tablist">
            {(['monat', 'jahr'] as const).map((k) => (
              <button
                key={k}
                role="tab"
                aria-selected={period.kind === k}
                className={period.kind === k ? 'on' : ''}
                onClick={() => setPeriod({ kind: k, start: period.start })}
              >
                {k === 'monat' ? t.times.month : t.times.year}
              </button>
            ))}
          </div>
          <button className="btn ghost sm" onClick={exportCsv} disabled={!data?.projects.length}>
            <Download size={14} />
            {t.times.export}
          </button>
        </div>
      </div>

      {data && !data.projects.length && <p className="tt-empty">{t.times.noReport}</p>}
      <ul className="report-list">
        {data?.projects.map((p) => {
          const pr = projectById.get(p.projectId);
          const expanded = open === p.projectId;
          return (
            <li key={p.projectId} className={expanded ? 'open' : ''}>
              <button
                className="report-row"
                onClick={() => setOpen(expanded ? null : p.projectId)}
                aria-expanded={expanded}
              >
                <ProjectLabel p={pr} ws={ws} />
                <span className="report-bar">
                  <span style={{ width: `${(p.minutes / max) * 100}%` }} />
                </span>
                <span className="report-num">{formatMinutes(p.minutes)}</span>
              </button>
              {expanded && (
                <div className="report-detail">
                  <div className="report-col">
                    <div className="pop-label">{t.times.byActivity}</div>
                    {Object.entries(p.byActivity)
                      .sort((a, b) => b[1] - a[1])
                      .map(([a, m]) => (
                        <div key={a} className="report-line">
                          <span>{activityName(a)}</span>
                          <span className="report-num">{formatMinutes(m)}</span>
                        </div>
                      ))}
                  </div>
                  {admin && p.byUser && Object.keys(p.byUser).length > 0 && (
                    <div className="report-col">
                      <div className="pop-label">{t.times.byPerson}</div>
                      {Object.entries(p.byUser)
                        .sort((a, b) => b[1] - a[1])
                        .map(([u, m]) => (
                          <div key={u} className="report-line">
                            <span className="person">
                              <span className="av sm" style={{ background: avatarColor(u) }}>
                                {initials(data.users?.[u] ?? '')}
                              </span>
                              {data.users?.[u] ?? '–'}
                            </span>
                            <span className="report-num">{formatMinutes(m)}</span>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {!admin && <p className="tt-hint">{t.times.memberReport}</p>}
    </div>
  );
}

/* ---------------------------- Tätigkeiten ---------------------------- */

function Activities({ ws }: { ws: string }) {
  const { data: list = [] } = useActivities(ws);
  const actions = useTimeActions(ws);
  const [name, setName] = useState('');
  return (
    <div className="acts">
      <p className="tt-hint">{t.times.activitiesHint}</p>
      <ul className="acts-list">
        {list.map((a) => (
          <li key={a.id} className={a.active ? '' : 'off'}>
            <input
              className="acts-name"
              defaultValue={a.name}
              aria-label={t.times.activity}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== a.name) actions.updateActivity.mutate({ id: a.id, name: v });
                else e.target.value = a.name;
              }}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
            <label className="acts-active">
              <input
                type="checkbox"
                checked={a.active}
                onChange={(e) =>
                  actions.updateActivity.mutate({ id: a.id, active: e.target.checked })
                }
              />
              {t.times.active}
            </label>
            <button
              className="icon-btn sm"
              title={t.times.removeActivity}
              onClick={async () => {
                const ok = await confirmAction({
                  title: t.confirm.activity(a.name),
                  text: t.confirm.irreversible,
                  confirm: t.confirm.delete,
                  danger: true,
                });
                if (ok) actions.removeActivity.mutate(a.id);
              }}
            >
              <Trash2 />
            </button>
          </li>
        ))}
      </ul>
      <form
        className="acts-add"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) actions.addActivity.mutate(name.trim());
          setName('');
        }}
      >
        <Plus size={14} />
        <input
          value={name}
          placeholder={t.times.addActivity}
          onChange={(e) => setName(e.target.value)}
        />
        {name && (
          <button type="button" className="icon-btn sm" onClick={() => setName('')}>
            <X />
          </button>
        )}
      </form>
    </div>
  );
}
