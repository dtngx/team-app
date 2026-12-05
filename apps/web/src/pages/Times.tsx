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
import { SharedBadge } from '../components/database/SharedBadge';
import { useWorkspace } from '../components/Shell';
import { t } from '../i18n';
import { PageIcon } from '../lib/icons';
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
    { key: 'woche', label: t.times.week, icon: Table2 },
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
      {active === 'woche' && <Week ws={ws} admin={admin} />}
      {active === 'auswertung' && <Report ws={ws} admin={admin} />}
      {active === 'taetigkeiten' && <Activities ws={ws} />}
    </article>
  );
}

/* ------------------------------- Woche ------------------------------- */

type RowKey = string; // projectId|activityId
const keyOf = (p: string, a: string | null) => `${p}|${a ?? ''}`;

function Week({ ws, admin }: { ws: string; admin: boolean }) {
  const { data: me } = useMe();
  const [start, setStart] = useState(() => monday(new Date()));
  const [person, setPerson] = useState<string>('');
  const from = iso(start);
  const to = iso(addDays(start, 6));
  const who = person && person !== me?.user.id ? person : undefined;
  const { data: entries = [] } = useEntries(ws, from, to, who);
  const { data: projects = [] } = useTimeProjects(ws);
  const { data: activities = [] } = useActivities(ws);
  const { data: members = [] } = useMembers(ws, admin);
  const actions = useTimeActions(ws);
  const [extra, setExtra] = useState<RowKey[]>([]);
  const [adding, setAdding] = useState<HTMLElement | null>(null);
  useEffect(() => setExtra([]), [from, who]);

  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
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
  const weekTotal = entries.reduce((s, e) => s + e.minutes, 0);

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

  const viewingOther = Boolean(who);
  const canEdit = !viewingOther || admin;

  return (
    <div className="week">
      <div className="week-bar">
        <div className="week-nav">
          <button
            className="icon-btn"
            title={t.times.prevWeek}
            onClick={() => setStart(addDays(start, -7))}
          >
            <ChevronLeft />
          </button>
          <button
            className="icon-btn"
            title={t.times.nextWeek}
            onClick={() => setStart(addDays(start, 7))}
          >
            <ChevronRight />
          </button>
          <span className="week-label">
            <b>{t.times.kw(isoWeek(start))}</b>
            <span>
              {dayFmt.format(start)} – {dayFmt.format(addDays(start, 6))}
              {start.getFullYear() !== addDays(start, 6).getFullYear()
                ? ` ${addDays(start, 6).getFullYear()}`
                : ` ${start.getFullYear()}`}
            </span>
          </span>
          {iso(monday(new Date())) !== from && (
            <button className="btn ghost sm" onClick={() => setStart(monday(new Date()))}>
              {t.times.thisWeek}
            </button>
          )}
        </div>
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
      </div>

      <div className="tt-scroll">
        <table className="tt">
          <colgroup>
            <col className="tt-c-project" />
            <col className="tt-c-activity" />
            {days.map((d) => (
              <col key={iso(d)} className="tt-c-day" />
            ))}
            <col className="tt-c-sum" />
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
                    className={`tt-h tt-day${we ? ' we' : ''}${k === today ? ' today' : ''}`}
                  >
                    <span className="tt-wd">{wdFmt.format(d).replace('.', '')}</span>
                    <span className="tt-date">{dayFmt.format(d)}</span>
                  </th>
                );
              })}
              <th className="tt-h tt-num">{t.times.sum}</th>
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
                      <td key={day} className={`tt-cell${we ? ' we' : ''}`}>
                        <DurationInput
                          value={sum(row?.get(day))}
                          disabled={!canEdit}
                          label={`${p?.title ?? ''}, ${wdFmt.format(d)} ${dayFmt.format(d)}`}
                          onCommit={(m) => save(k, day, m)}
                        />
                      </td>
                    );
                  })}
                  <td className="tt-num tt-rowsum">{formatMinutes(sumRow(row))}</td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={10} className="tt-empty">
                  {viewingOther ? t.times.emptyOther : t.times.empty}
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
              {days.map((d) => {
                const v = dayTotal(iso(d));
                return (
                  <td key={iso(d)} className="tt-num tt-daysum">
                    {v ? formatMinutes(v) : ''}
                  </td>
                );
              })}
              <td className="tt-num tt-total">{formatMinutes(weekTotal)}</td>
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
    </div>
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
              onClick={() => actions.removeActivity.mutate(a.id)}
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
