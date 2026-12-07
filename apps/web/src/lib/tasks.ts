import { weekOfTime, type CellDto, type DatabaseDto, type RowDto } from '@team-app/shared';

/** Feste Felder des Aufgaben-Moduls und die Werte einer Aufgabe daraus. */
export function taskFields(d: DatabaseDto) {
  const id = (k: string) => d.fields.find((f) => f.key === k);
  return {
    status: id('status'),
    who: id('zustaendig'),
    kw: id('kw'),
    due: id('faellig'),
    prio: id('prioritaet'),
    project: id('projekt'),
    parent: id('oberaufgabe'),
    doneAt: id('erledigtAm'),
    planned: id('geplantKw'),
  };
}
export type TaskFields = ReturnType<typeof taskFields>;

const refs = (c: CellDto | undefined) => (c?.t === 'refs' ? c.v : []);
const week = (c: CellDto | undefined) => (c?.t === 'week' ? c.v : null);

export type Task = {
  row: RowDto;
  done: boolean;
  people: { id: string; name: string }[];
  week: string | null;
  planned: string | null;
  due: string | null;
  prio: string | null;
  projects: { id: string; name: string }[];
  parent: { id: string; name: string } | null;
  doneAt: string | null;
  /** Kalenderwoche, in der die Aufgabe erledigt wurde. */
  doneWeek: string | null;
};

export function toTask(f: TaskFields, row: RowDto): Task {
  const c = (field: { id: string } | undefined) => (field ? row.cells[field.id] : undefined);
  const status = c(f.status);
  const doneAt = c(f.doneAt);
  const due = c(f.due);
  const prio = c(f.prio);
  const at = doneAt?.t === 'date' ? doneAt.v : null;
  return {
    row,
    done: status?.t === 'select' && status.v.includes('erledigt'),
    people: refs(c(f.who)),
    week: week(c(f.kw)),
    planned: week(c(f.planned)),
    due: due?.t === 'date' ? due.v.slice(0, 10) : null,
    prio: prio?.t === 'select' ? (prio.v[0] ?? null) : null,
    projects: refs(c(f.project)),
    parent: refs(c(f.parent))[0] ?? null,
    doneAt: at,
    doneWeek: at ? weekOfTime(at) : null,
  };
}

const PRIO: Record<string, number> = { hoch: 0, mittel: 1, niedrig: 2 };

/** Offene zuerst, dann nach Priorität, Fälligkeit und Reihenfolge. */
export function compareTasks(a: Task, b: Task) {
  if (a.done !== b.done) return a.done ? 1 : -1;
  const pa = PRIO[a.prio ?? ''] ?? 3;
  const pb = PRIO[b.prio ?? ''] ?? 3;
  if (pa !== pb) return pa - pb;
  if (a.due !== b.due) return !a.due ? 1 : !b.due ? -1 : a.due < b.due ? -1 : 1;
  return a.row.position - b.row.position;
}
