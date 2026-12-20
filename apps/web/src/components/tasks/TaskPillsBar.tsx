import type { DatabaseDto, FieldDto, RowDto } from '@team-app/shared';
import { usePeople, useRowTitles, type CellInput } from '../../lib/database';
import { choicesOf } from '../../lib/dbview';
import { DuePill, PeoplePill, PrioPill, ProjectPill, StatusPill, WeekPill } from './TaskPills';

/** Feste Felder, die bei Aufgaben als Pillen erscheinen statt in der Feldliste. */
export const TASK_PILL_KEYS = ['status', 'prioritaet', 'zustaendig', 'faellig', 'kw', 'projekt'];

/**
 * Eigenschaften oben auf einer Aufgabe, als dieselben Pillen wie im Aufgaben-Fenster.
 */
export function TaskPillsBar({
  d,
  row,
  editable,
  onSet,
}: {
  d: DatabaseDto;
  row: RowDto;
  editable: boolean;
  onSet: (field: FieldDto, v: CellInput) => void;
}) {
  const field = (k: string) => d.fields.find((f) => f.locked && f.key === k);
  const status = field('status');
  const prio = field('prioritaet');
  const who = field('zustaendig');
  const due = field('faellig');
  const kw = field('kw');
  const project = field('projekt');
  const { data: people = [] } = usePeople(d.id);
  const { data: projects = [] } = useRowTitles(project?.options.databaseId);
  const cell = (f: FieldDto | undefined) => (f ? row.cells[f.id] : undefined);
  const sel = (f: FieldDto | undefined) => {
    const c = cell(f);
    return c?.t === 'select' ? (c.v[0] ?? null) : null;
  };
  const refs = (f: FieldDto | undefined) => {
    const c = cell(f);
    return c?.t === 'refs' ? c.v : [];
  };
  const dueCell = cell(due);
  const kwCell = cell(kw);
  const statusValue = sel(status);
  const off = !editable;
  return (
    <div className="task-pills">
      {status && (
        <StatusPill
          choices={choicesOf(status)}
          value={statusValue}
          disabled={off}
          onChange={(v) => onSet(status, v)}
        />
      )}
      {prio && (
        <PrioPill
          choices={choicesOf(prio)}
          value={sel(prio)}
          disabled={off}
          onChange={(v) => onSet(prio, v)}
        />
      )}
      {who && (
        <PeoplePill
          people={people}
          known={refs(who)}
          value={refs(who).map((r) => r.id)}
          disabled={off}
          onChange={(v) => onSet(who, v)}
        />
      )}
      {due && (
        <DuePill
          value={dueCell?.t === 'date' ? dueCell.v.slice(0, 10) : null}
          done={statusValue === 'erledigt'}
          disabled={off}
          onChange={(v) => onSet(due, v)}
        />
      )}
      {kw && (
        <WeekPill
          value={kwCell?.t === 'week' ? kwCell.v : null}
          disabled={off}
          onChange={(v) => onSet(kw, v)}
        />
      )}
      {project && (
        <ProjectPill
          projects={projects}
          value={refs(project)[0]?.id ?? null}
          known={refs(project)[0] ?? null}
          disabled={off}
          onChange={(v) => onSet(project, v ? [v] : [])}
        />
      )}
    </div>
  );
}
