import {
  addWeeks,
  currentWeek,
  formatDate,
  formatWeek,
  formatWeekRange,
  weeksBetween,
  type DatabaseDto,
} from '@team-app/shared';
import { Link } from '@tanstack/react-router';
import {
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  CornerDownRight,
  Plus,
  Repeat,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { t } from '../../i18n';
import { usePeople, useDatabaseActions } from '../../lib/database';
import { useMe } from '../../lib/queries';
import { compareTasks, taskFields, toTask, type Task } from '../../lib/tasks';
import { avatarColor, initials } from '../../lib/workspace';
import { CheckboxCell } from '../database/Cell';

type Lane = { id: string; name: string; tasks: Task[] };

const ONLY_ME = 'aufgaben-nur-ich';

/** Wochenplan: Aufgaben einer Kalenderwoche, je Person eine Spalte. */
export function WeekPlan({
  d,
  wsId,
  editable,
  week,
  setWeek,
}: {
  d: DatabaseDto;
  wsId: string;
  editable: boolean;
  week: string;
  setWeek: (w: string) => void;
}) {
  const { data: me } = useMe();
  const { data: people = [] } = usePeople(d.id);
  const actions = useDatabaseActions(d.id);
  const f = taskFields(d);
  const now = currentWeek();
  const [onlyMe, setOnlyMe] = useState(() => localStorage.getItem(ONLY_ME) === '1');
  const [drag, setDrag] = useState<{ rowId: string; from: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const myId = me?.user.id ?? '';

  const lanes = useMemo<Lane[]>(() => {
    const tasks = d.rows
      .map((r) => toTask(f, r))
      .filter((x) => x.week === week)
      .sort(compareTasks);
    // Ich zuerst, dann alle Mitglieder; Personen außerhalb des Workspaces dahinter.
    const list: Lane[] = [];
    const byId = new Map<string, Lane>();
    const add = (id: string, name: string) => {
      if (byId.has(id)) return;
      const lane = { id, name, tasks: [] };
      byId.set(id, lane);
      list.push(lane);
    };
    if (me) add(me.user.id, me.user.name);
    for (const p of people) add(p.id, p.name);
    const none: Lane = { id: '', name: t.weeks.unassigned, tasks: [] };
    for (const task of tasks) {
      if (!task.people.length) none.tasks.push(task);
      for (const p of task.people) {
        add(p.id, p.name);
        byId.get(p.id)!.tasks.push(task);
      }
    }
    const shown = onlyMe ? list.filter((l) => l.id === myId) : list;
    return none.tasks.length && !onlyMe ? [...shown, none] : shown;
  }, [d, week, people, me, onlyMe, myId]);

  if (!f.kw || !f.status) return <p className="muted">{t.weeks.noWeekField}</p>;
  const kw = f.kw;
  const status = f.status;
  const who = f.who;

  const toggle = (task: Task) =>
    actions.updateRow.mutate({
      rowId: task.row.id,
      values: { [status.id]: task.done ? 'offen' : 'erledigt' },
    });
  const moveNext = (task: Task) =>
    actions.updateRow.mutate({ rowId: task.row.id, values: { [kw.id]: addWeeks(week, 1) } });
  const add = (lane: Lane, title: string) =>
    actions.createRow.mutate({
      title,
      values: {
        [kw.id]: week,
        [status.id]: 'offen',
        ...(who && lane.id ? { [who.id]: [lane.id] } : {}),
      },
    });
  const reassign = (to: Lane) => {
    setOver(null);
    if (!drag || !who || drag.from === to.id) return setDrag(null);
    const task = d.rows.find((r) => r.id === drag.rowId);
    setDrag(null);
    if (!task) return;
    const cur = toTask(f, task).people.map((p) => p.id);
    const next = [...cur.filter((id) => id !== drag.from), ...(to.id ? [to.id] : [])];
    actions.updateRow.mutate({ rowId: task.id, values: { [who.id]: [...new Set(next)] } });
  };

  const all = lanes.flatMap((l) => l.tasks);
  const uniq = new Set(all.map((x) => x.row.id));
  const doneCount = new Set(all.filter((x) => x.done).map((x) => x.row.id)).size;

  return (
    <section className="wp">
      <div className="wp-bar">
        <div className="wp-week">
          <button
            className="icon-btn"
            title={t.weeks.prevWeek}
            onClick={() => setWeek(addWeeks(week, -1))}
          >
            <ChevronLeft />
          </button>
          <button
            className="icon-btn"
            title={t.weeks.nextWeek}
            onClick={() => setWeek(addWeeks(week, 1))}
          >
            <ChevronRight />
          </button>
          <span className="week-label">
            <b>{formatWeek(week)}</b>
            <span>{formatWeekRange(week)}</span>
          </span>
          {week === now ? (
            <span className="wp-now">{t.weeks.current}</span>
          ) : (
            <button className="btn ghost sm" onClick={() => setWeek(now)}>
              {t.weeks.thisWeek}
            </button>
          )}
        </div>
        <div className="wp-tools">
          {uniq.size > 0 && (
            <span className="wp-count">{t.tasks.progress(doneCount, uniq.size)}</span>
          )}
          <div className="seg" role="tablist">
            <button
              className={onlyMe ? '' : 'on'}
              onClick={() => (setOnlyMe(false), localStorage.setItem(ONLY_ME, '0'))}
            >
              {t.weeks.everyone}
            </button>
            <button
              className={onlyMe ? 'on' : ''}
              onClick={() => (setOnlyMe(true), localStorage.setItem(ONLY_ME, '1'))}
            >
              {t.weeks.onlyMe}
            </button>
          </div>
        </div>
      </div>
      <p className="wp-hint">
        <Repeat size={13} aria-hidden />
        {t.weeks.autoHint}
      </p>

      <div className="wp-lanes">
        {lanes.map((lane) => {
          const done = lane.tasks.filter((x) => x.done).length;
          return (
            <div
              key={lane.id || '_'}
              className={`wp-lane${over === lane.id && drag ? ' over' : ''}`}
              onDragOver={(e) => {
                if (!drag || !editable) return;
                e.preventDefault();
                setOver(lane.id);
              }}
              onDragLeave={() => setOver((o) => (o === lane.id ? null : o))}
              onDrop={(e) => (e.preventDefault(), reassign(lane))}
            >
              <div className="wp-lane-head">
                {lane.id ? (
                  <span className="av" style={{ background: avatarColor(lane.id) }}>
                    {initials(lane.name)}
                  </span>
                ) : (
                  <span className="av wp-av-none" />
                )}
                <span className="wp-lane-name">
                  {lane.name}
                  {lane.id && lane.id === myId && <small> · {t.weeks.me}</small>}
                </span>
                {lane.tasks.length > 0 && (
                  <span className="wp-lane-count" title={t.tasks.progress(done, lane.tasks.length)}>
                    {t.weeks.doneOf(done, lane.tasks.length)}
                  </span>
                )}
              </div>
              {lane.tasks.length > 0 && (
                <div className="wp-meter" aria-hidden>
                  <span style={{ width: `${(done / lane.tasks.length) * 100}%` }} />
                </div>
              )}
              <ul className="wp-list">
                {lane.tasks.map((task) => (
                  <TaskCard
                    key={task.row.id}
                    task={task}
                    wsId={wsId}
                    editable={editable}
                    onToggle={() => toggle(task)}
                    onNext={() => moveNext(task)}
                    onDragStart={() => setDrag({ rowId: task.row.id, from: lane.id })}
                    onDragEnd={() => (setDrag(null), setOver(null))}
                  />
                ))}
              </ul>
              {editable && <AddTask lane={lane} onAdd={(title) => add(lane, title)} />}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function TaskCard({
  task,
  wsId,
  editable,
  onToggle,
  onNext,
  onDragStart,
  onDragEnd,
}: {
  task: Task;
  wsId: string;
  editable: boolean;
  onToggle: () => void;
  onNext: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const late = task.planned && task.week ? weeksBetween(task.planned, task.week) : 0;
  const prio = task.prio === 'hoch' ? 'hoch' : null;
  return (
    <li
      className={`wp-card${task.done ? ' done' : ''}`}
      draggable={editable}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', task.row.id);
        onDragStart();
      }}
      onDragEnd={onDragEnd}
    >
      <CheckboxCell checked={task.done} disabled={!editable} onChange={onToggle} />
      <div className="wp-card-main">
        {task.parent && (
          <span className="wp-parent">
            <CornerDownRight size={11} aria-hidden />
            {task.parent.name || t.db.untitled}
          </span>
        )}
        <Link
          to="/w/$id/seite/$pageId"
          params={{ id: wsId, pageId: task.row.id }}
          className="wp-title"
        >
          {task.row.title || t.db.untitled}
        </Link>
        {(task.projects.length > 0 || task.due || late > 0 || prio) && (
          <span className="wp-meta">
            {prio && <span className="wp-prio">{t.weeks.prioHigh}</span>}
            {task.projects.map((p) => (
              <span key={p.id} className="wp-project">
                <ArrowUpRight size={11} aria-hidden />
                {p.name || t.db.untitled}
              </span>
            ))}
            {task.due && <span className="wp-due">{formatDate(task.due)}</span>}
            {late > 0 && !task.done && (
              <span
                className="wp-late"
                title={t.weeks.carriedTitle(formatWeek(task.planned!), late)}
              >
                <Repeat size={11} aria-hidden />
                {t.weeks.carried(formatWeek(task.planned!))}
              </span>
            )}
          </span>
        )}
      </div>
      {editable && !task.done && (
        <button className="icon-btn sm wp-next" title={t.weeks.moveNext} onClick={onNext}>
          <ArrowRight size={14} />
        </button>
      )}
    </li>
  );
}

function AddTask({
  lane,
  onAdd,
}: {
  lane: { id: string; name: string };
  onAdd: (t: string) => void;
}) {
  const [title, setTitle] = useState('');
  return (
    <form
      className="wp-add"
      onSubmit={(e) => {
        e.preventDefault();
        const name = title.trim();
        if (!name) return;
        setTitle('');
        onAdd(name);
      }}
    >
      <Plus size={14} aria-hidden />
      <input
        value={title}
        placeholder={t.weeks.add}
        aria-label={lane.id ? t.weeks.addFor(lane.name) : t.weeks.add}
        onChange={(e) => setTitle(e.target.value)}
      />
    </form>
  );
}
