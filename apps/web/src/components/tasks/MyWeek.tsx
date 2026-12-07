import { currentWeek, formatDate, formatWeek, weeksBetween } from '@team-app/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowUpRight, Repeat } from 'lucide-react';
import { t } from '../../i18n';
import { api } from '../../lib/api';
import { useDatabase, useDatabaseActions } from '../../lib/database';
import { compareTasks, taskFields, toTask } from '../../lib/tasks';
import { CheckboxCell } from '../database/Cell';
import { TASK_TAB } from './TaskTabs';

/** Start: die mir in der aktuellen Kalenderwoche zugewiesenen Aufgaben. */
export function MyWeek({ wsId, userId }: { wsId: string; userId: string }) {
  const { data: mod } = useQuery({
    queryKey: ['module', wsId, 'aufgaben'],
    queryFn: () => api<{ id: string }>(`/api/workspaces/${wsId}/modules/aufgaben`),
    staleTime: Infinity,
  });
  const { data: d } = useDatabase(mod?.id);
  const actions = useDatabaseActions(mod?.id ?? '');
  if (!d) return null;
  const f = taskFields(d);
  if (!f.kw || !f.status) return null;
  const status = f.status;
  const week = currentWeek();
  const tasks = d.rows
    .map((r) => toTask(f, r))
    .filter((x) => x.week === week && x.people.some((p) => p.id === userId))
    .sort(compareTasks);
  const done = tasks.filter((x) => x.done).length;

  return (
    <section className="my-week">
      <div className="h2-row">
        <h2 className="h2">{t.weeks.myWeek(formatWeek(week))}</h2>
        {tasks.length > 0 && (
          <span className="wp-count">{t.tasks.progress(done, tasks.length)}</span>
        )}
        <Link
          to="/w/$id/aufgaben"
          params={{ id: wsId }}
          className="btn sm my-week-link"
          onClick={() => localStorage.setItem(TASK_TAB, 'plan')}
        >
          {t.weeks.toPlan}
        </Link>
      </div>
      {tasks.length === 0 ? (
        <p className="muted">{t.weeks.myWeekEmpty}</p>
      ) : (
        <ul className="my-week-list">
          {tasks.map((task) => {
            const late = task.planned && task.week ? weeksBetween(task.planned, task.week) : 0;
            return (
              <li key={task.row.id} className={`subtask${task.done ? ' done' : ''}`}>
                <CheckboxCell
                  checked={task.done}
                  onChange={() =>
                    actions.updateRow.mutate({
                      rowId: task.row.id,
                      values: { [status.id]: task.done ? 'offen' : 'erledigt' },
                    })
                  }
                />
                <Link
                  to="/w/$id/seite/$pageId"
                  params={{ id: wsId, pageId: task.row.id }}
                  className="subtask-title"
                >
                  {task.row.title || t.db.untitled}
                </Link>
                {task.projects.map((p) => (
                  <span key={p.id} className="wp-project">
                    <ArrowUpRight size={11} aria-hidden />
                    {p.name || t.db.untitled}
                  </span>
                ))}
                {late > 0 && !task.done && (
                  <span className="wp-late">
                    <Repeat size={11} aria-hidden />
                    {t.weeks.carried(formatWeek(task.planned!))}
                  </span>
                )}
                {task.due && <span className="subtask-date">{formatDate(task.due)}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
