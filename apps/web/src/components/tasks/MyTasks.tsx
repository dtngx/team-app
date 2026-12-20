import { atLeast, formatWeek, type DatabaseDto } from '@team-app/shared';
import { Link } from '@tanstack/react-router';
import { ChevronDown, FolderKanban, ListPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { t } from '../../i18n';
import { useDatabaseActions } from '../../lib/database';
import { choicesOf } from '../../lib/dbview';
import { useMe } from '../../lib/queries';
import { openTaskComposer } from '../../lib/taskComposer';
import { compareTasks, taskFields, toTask, type Task } from '../../lib/tasks';
import { Avatars, isOverdue, PrioIcon, shortDate, StatusIcon } from './TaskPills';

const FILTER = 'aufgaben-liste-filter';
const SHOW_DONE = 'aufgaben-liste-erledigt';
type Filter = 'mine' | 'all';

/**
 * Meine Aufgaben: alle mir zugewiesenen Aufgaben (jede zuständige Person sieht sie hier),
 * nach Priorität gruppiert wie in Macro. Ohne Kalenderwoche-Grenze.
 */
export function MyTasks({
  d,
  wsId,
  editable,
}: {
  d: DatabaseDto;
  wsId: string;
  editable: boolean;
}) {
  const { data: me } = useMe();
  const actions = useDatabaseActions(d.id);
  const f = taskFields(d);
  const [filter, setFilter] = useState<Filter>(() =>
    localStorage.getItem(FILTER) === 'all' ? 'all' : 'mine',
  );
  const [showDone, setShowDone] = useState(() => localStorage.getItem(SHOW_DONE) === '1');
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const myId = me?.user.id ?? '';
  const statusField = f.status;
  const statusOf = (task: Task) => {
    const c = statusField ? task.row.cells[statusField.id] : undefined;
    return c?.t === 'select' ? (c.v[0] ?? null) : null;
  };

  const groups = useMemo(() => {
    const prios = f.prio ? choicesOf(f.prio) : [];
    const tasks = d.rows
      .map((r) => toTask(f, r))
      // Unteraufgaben stehen bei ihrer Aufgabe, außer sie sind mir selbst zugewiesen.
      .filter((x) => (filter === 'all' ? !x.parent : x.people.some((p) => p.id === myId)))
      .filter((x) => showDone || !x.done)
      .sort(compareTasks);
    const list = [
      ...prios.map((p) => ({ id: p.id, name: p.name, tasks: [] as Task[] })),
      { id: '', name: t.taskComposer.noPrioGroup, tasks: [] as Task[] },
    ];
    const done = { id: 'erledigt', name: t.taskComposer.doneGroup, tasks: [] as Task[] };
    for (const task of tasks) {
      if (task.done) done.tasks.push(task);
      else (list.find((g) => g.id === (task.prio ?? '')) ?? list.at(-1)!).tasks.push(task);
    }
    return [...list, done].filter((g) => g.tasks.length);
  }, [d, f, filter, showDone, myId]);

  const pick = (next: Filter) => {
    setFilter(next);
    localStorage.setItem(FILTER, next);
  };
  const toggle = (task: Task) =>
    statusField &&
    actions.updateRow.mutate({
      rowId: task.row.id,
      values: { [statusField.id]: task.done ? 'offen' : 'erledigt' },
    });
  const total = groups.reduce((n, g) => n + g.tasks.length, 0);

  return (
    <div className="mt">
      <div className="mt-bar">
        <div className="seg" role="radiogroup">
          {(['mine', 'all'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={filter === k}
              className={filter === k ? 'on' : ''}
              onClick={() => pick(k)}
            >
              {k === 'mine' ? t.taskComposer.filterMine : t.taskComposer.filterAll}
            </button>
          ))}
        </div>
        <label className="mt-done">
          <input
            type="checkbox"
            checked={showDone}
            onChange={(e) => {
              setShowDone(e.target.checked);
              localStorage.setItem(SHOW_DONE, e.target.checked ? '1' : '0');
            }}
          />
          {t.taskComposer.showDone}
        </label>
        <span className="mt-grow" />
        {atLeast(d.level, 'edit') && (
          <button
            type="button"
            className="btn primary sm"
            onClick={() =>
              openTaskComposer({
                workspaceId: d.workspaceId,
                ...(filter === 'mine' && myId ? { assignees: [myId] } : {}),
              })
            }
          >
            <ListPlus size={14} aria-hidden />
            {t.taskComposer.newTask}
            <kbd>A</kbd>
          </button>
        )}
      </div>
      {!total && <p className="mt-empty">{t.taskComposer.myEmpty}</p>}
      {groups.map((g) => {
        const open = !closed.has(g.id);
        return (
          <section key={g.id} className="mt-group">
            <button
              type="button"
              className="mt-group-head"
              aria-expanded={open}
              onClick={() =>
                setClosed((s) => {
                  const n = new Set(s);
                  if (n.has(g.id)) n.delete(g.id);
                  else n.add(g.id);
                  return n;
                })
              }
            >
              <ChevronDown size={13} className={`mt-chev${open ? '' : ' shut'}`} aria-hidden />
              {g.id === 'erledigt' ? (
                <StatusIcon status="erledigt" />
              ) : (
                <PrioIcon prio={g.id || null} />
              )}
              <span>{g.name}</span>
              <span className="mt-n">{g.tasks.length}</span>
            </button>
            {open && (
              <ul className="mt-list">
                {g.tasks.map((task) => (
                  <li key={task.row.id} className={`mt-row${task.done ? ' done' : ''}`}>
                    <PrioIcon prio={task.prio} />
                    <button
                      type="button"
                      className="mt-status"
                      disabled={!editable}
                      title={task.done ? t.taskComposer.reopen : t.taskComposer.markDone}
                      aria-label={task.done ? t.taskComposer.reopen : t.taskComposer.markDone}
                      onClick={() => toggle(task)}
                    >
                      <StatusIcon status={statusOf(task)} size={15} />
                    </button>
                    <Link
                      to="/w/$id/seite/$pageId"
                      params={{ id: wsId, pageId: task.row.id }}
                      className="mt-title"
                    >
                      {task.row.title || t.db.untitled}
                      {task.parent && <small className="mt-parent">{task.parent.name}</small>}
                    </Link>
                    <span className="mt-meta">
                      {task.projects[0] && (
                        <span className="mt-project" title={t.taskComposer.project}>
                          <FolderKanban size={12} aria-hidden />
                          {task.projects[0].name}
                        </span>
                      )}
                      {task.week && <span className="mt-week">{formatWeek(task.week)}</span>}
                      {task.due && (
                        <span className={`mt-due${isOverdue(task.due, task.done) ? ' late' : ''}`}>
                          {shortDate(task.due)}
                        </span>
                      )}
                      <Avatars people={task.people} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
