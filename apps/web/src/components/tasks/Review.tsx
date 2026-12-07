import {
  addWeeks,
  currentWeek,
  formatWeek,
  formatWeekRange,
  weeksBetween,
  type DatabaseDto,
} from '@team-app/shared';
import { Link } from '@tanstack/react-router';
import { ArrowUpRight, Check } from 'lucide-react';
import { useMemo, useState } from 'react';
import { t } from '../../i18n';
import { usePeople } from '../../lib/database';
import { taskFields, toTask, type Task } from '../../lib/tasks';
import { avatarColor, initials } from '../../lib/workspace';

const RANGES = [4, 8, 12, 26] as const;
const RANGE_KEY = 'aufgaben-rueckblick';

const doneFmt = new Intl.DateTimeFormat('de-DE', {
  weekday: 'short',
  day: '2-digit',
  month: '2-digit',
});

/** Rückblick: was in welcher Kalenderwoche erledigt wurde, neueste Woche zuerst. */
export function Review({ d, wsId }: { d: DatabaseDto; wsId: string }) {
  const { data: people = [] } = usePeople(d.id);
  const [range, setRange] = useState<number>(() => {
    const n = Number(localStorage.getItem(RANGE_KEY));
    return (RANGES as readonly number[]).includes(n) ? n : 8;
  });
  const [person, setPerson] = useState('');
  const now = currentWeek();

  const weeks = useMemo(() => {
    const f = taskFields(d);
    const first = addWeeks(now, -(range - 1));
    const done = d.rows
      .map((r) => toTask(f, r))
      .filter((x) => x.done && x.doneWeek && x.doneWeek >= first && x.doneWeek <= now)
      .filter((x) => !person || x.people.some((p) => p.id === person));
    return Array.from({ length: range }, (_, i) => {
      const w = addWeeks(now, -i);
      const tasks = done
        .filter((x) => x.doneWeek === w)
        .sort((a, b) => (a.doneAt! < b.doneAt! ? 1 : -1));
      return { week: w, tasks };
    });
  }, [d, range, person, now]);

  const total = weeks.reduce((n, w) => n + w.tasks.length, 0);
  const max = Math.max(1, ...weeks.map((w) => w.tasks.length));

  return (
    <section className="rv">
      <div className="wp-bar">
        <div className="wp-week">
          <div className="seg" role="tablist" aria-label={t.weeks.reviewRange}>
            {RANGES.map((n) => (
              <button
                key={n}
                className={range === n ? 'on' : ''}
                onClick={() => (setRange(n), localStorage.setItem(RANGE_KEY, String(n)))}
              >
                {t.weeks.reviewWeeks(n)}
              </button>
            ))}
          </div>
          <select
            className="select sm"
            value={person}
            aria-label={t.weeks.reviewPerson}
            onChange={(e) => setPerson(e.target.value)}
          >
            <option value="">{t.weeks.reviewAll}</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <span className="wp-count">{t.weeks.reviewTotal(total, range)}</span>
      </div>

      {total === 0 && <p className="rv-empty">{t.weeks.reviewEmpty}</p>}

      <ol className="rv-weeks">
        {weeks.map(({ week, tasks }) => (
          <li key={week} className={`rv-week${tasks.length ? '' : ' none'}`}>
            <div className="rv-head">
              <b>{formatWeek(week)}</b>
              <span className="rv-range">{formatWeekRange(week)}</span>
              {week === now && <span className="wp-now">{t.weeks.current}</span>}
              <span className="rv-bar" aria-hidden>
                <span style={{ width: `${(tasks.length / max) * 100}%` }} />
              </span>
              <span className="rv-n">
                {tasks.length ? t.weeks.reviewDone(tasks.length) : t.weeks.reviewNone}
              </span>
            </div>
            {tasks.length > 0 && (
              <ul className="rv-list">
                {tasks.map((task) => (
                  <ReviewRow key={task.row.id} task={task} wsId={wsId} />
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function ReviewRow({ task, wsId }: { task: Task; wsId: string }) {
  const late = task.planned && task.doneWeek ? weeksBetween(task.planned, task.doneWeek) : 0;
  return (
    <li className="rv-row">
      <span className="rv-check" aria-hidden>
        <Check size={12} strokeWidth={3} />
      </span>
      <Link
        to="/w/$id/seite/$pageId"
        params={{ id: wsId, pageId: task.row.id }}
        className="rv-title"
      >
        {task.row.title || t.db.untitled}
      </Link>
      <span className="rv-meta">
        {task.projects.map((p) => (
          <span key={p.id} className="wp-project">
            <ArrowUpRight size={11} aria-hidden />
            {p.name || t.db.untitled}
          </span>
        ))}
        {late > 0 && (
          <span className="wp-late" title={t.weeks.carriedTitle(formatWeek(task.planned!), late)}>
            {t.weeks.reviewLate(formatWeek(task.planned!))}
          </span>
        )}
      </span>
      <span className="rv-people">
        {task.people.map((p) => (
          <span
            key={p.id}
            className="av sm"
            title={p.name}
            style={{ background: avatarColor(p.id) }}
          >
            {initials(p.name)}
          </span>
        ))}
      </span>
      <time className="rv-date" dateTime={task.doneAt!}>
        {doneFmt.format(new Date(task.doneAt!))}
      </time>
    </li>
  );
}
