import { formatDate, type DatabaseDto, type RowDto } from '@team-app/shared';
import { Link } from '@tanstack/react-router';
import { ListTree, Plus } from 'lucide-react';
import { useState } from 'react';
import { t } from '../../i18n';
import { useDatabaseActions } from '../../lib/database';
import { avatarColor, initials } from '../../lib/workspace';
import { CheckboxCell } from './Cell';
import { Progress } from './Progress';

const byKey = (d: DatabaseDto, key: string) => d.fields.find((f) => f.key === key);

/** Unteraufgaben einer Aufgabe: abhaken, öffnen, neue anlegen. */
export function Subtasks({
  d,
  row,
  wsId,
  editable,
}: {
  d: DatabaseDto;
  row: RowDto;
  wsId: string;
  editable: boolean;
}) {
  const actions = useDatabaseActions(d.id);
  const [title, setTitle] = useState('');
  const subField = byKey(d, 'unteraufgaben');
  const parentField = byKey(d, 'oberaufgabe');
  const status = byKey(d, 'status');
  const who = byKey(d, 'zustaendig');
  const due = byKey(d, 'faellig');
  if (!subField || !parentField || !status) return null;
  const cell = row.cells[subField.id];
  const refs = cell?.t === 'refs' ? cell.v : [];
  const rows = new Map(d.rows.map((r) => [r.id, r]));
  const done = refs.filter((r) => r.done).length;

  const toggle = (id: string, isDone: boolean) =>
    actions.updateRow.mutate({ rowId: id, values: { [status.id]: isDone ? 'offen' : 'erledigt' } });
  const add = () => {
    const name = title.trim();
    if (!name) return;
    setTitle('');
    actions.createRow.mutate({
      title: name,
      values: { [parentField.id]: [row.id], [status.id]: 'offen' },
    });
  };

  return (
    <section className="subtasks">
      <div className="subtasks-head">
        <ListTree size={14} />
        <span>{t.tasks.subtasks}</span>
        {refs.length > 0 && <Progress done={done} total={refs.length} />}
      </div>
      {refs.length > 0 && (
        <ul className="subtask-list">
          {refs.map((ref) => {
            const sub = rows.get(ref.id);
            const person = who && sub?.cells[who.id];
            const date = due && sub?.cells[due.id];
            return (
              <li key={ref.id} className={`subtask${ref.done ? ' done' : ''}`}>
                <CheckboxCell
                  checked={!!ref.done}
                  disabled={!editable}
                  onChange={() => toggle(ref.id, !!ref.done)}
                />
                <Link
                  to="/w/$id/seite/$pageId"
                  params={{ id: wsId, pageId: ref.id }}
                  className="subtask-title"
                >
                  {ref.name || t.db.untitled}
                </Link>
                {date?.t === 'date' && (
                  <span className="subtask-date">{formatDate(date.v.slice(0, 10))}</span>
                )}
                {person?.t === 'refs' &&
                  person.v.map((p) => (
                    <span
                      key={p.id}
                      className="av sm"
                      title={p.name}
                      style={{ background: avatarColor(p.id) }}
                    >
                      {initials(p.name)}
                    </span>
                  ))}
              </li>
            );
          })}
        </ul>
      )}
      {editable && (
        <form
          className="subtask-add"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Plus size={14} />
          <input
            value={title}
            placeholder={t.tasks.addSubtask}
            onChange={(e) => setTitle(e.target.value)}
          />
        </form>
      )}
    </section>
  );
}
