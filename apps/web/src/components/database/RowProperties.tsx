import { atLeast, computedTypes, type Choice, type FieldDto } from '@team-app/shared';
import { Link } from '@tanstack/react-router';
import { Plus, Table2 } from 'lucide-react';
import { useState } from 'react';
import { t } from '../../i18n';
import { useDatabase, useDatabaseActions, type CellInput } from '../../lib/database';
import { choicesOf } from '../../lib/dbview';
import { CellEditor, CellView, CheckboxCell, FieldIcon } from './Cell';
import { FieldMenu, NewFieldMenu } from './FieldMenu';
import { SharedBadge } from './SharedBadge';
import { Subtasks } from './Subtasks';
import { TaskPillsBar, TASK_PILL_KEYS } from '../tasks/TaskPillsBar';

/** Eigenschaften eines Datenbank-Eintrags oben auf seiner Seite. */
export function RowProperties({
  databaseId,
  rowId,
  wsId,
  editable,
  sharedFrom,
}: {
  databaseId: string;
  rowId: string;
  wsId: string;
  editable: boolean;
  /** Eintrag eines anderen Büros: dessen Name. */
  sharedFrom?: string;
}) {
  const { data: d, error } = useDatabase(databaseId);
  const actions = useDatabaseActions(databaseId);
  const [editing, setEditing] = useState<{ fieldId: string; el: HTMLElement } | null>(null);
  const [menu, setMenu] = useState<{ fieldId: string; el: HTMLElement } | null>(null);
  const [adding, setAdding] = useState<HTMLElement | null>(null);

  if (error) return <p className="props-note">{t.db.noAccess}</p>;
  if (!d) return <div className="props props-loading" />;
  const row = d.rows.find((r) => r.id === rowId);
  if (!row) return null;
  const tasks = d.module === 'aufgaben';
  // Unteraufgaben stehen bei Aufgaben als eigene Liste unter den Eigenschaften.
  const fields = d.fields.filter(
    (f) =>
      f.type !== 'title' &&
      !(tasks && f.key === 'unteraufgaben') &&
      // Feste Eigenschaften einer Aufgabe stehen als Pillen darüber (wie beim Anlegen).
      !(tasks && f.locked && TASK_PILL_KEYS.includes(f.key ?? '')) &&
      // „Übergeordnet“ nur bei Unteraufgaben zeigen.
      !(tasks && f.key === 'oberaufgabe' && row.cells[f.id]?.t !== 'refs'),
  );
  // Felder ändern braucht Bearbeitungsrecht an der Datenbank, nicht nur am Eintrag.
  const schema = editable && atLeast(d.level, 'edit');

  const setValue = (field: FieldDto, v: CellInput) =>
    actions.updateRow.mutate({ rowId, values: { [field.id]: v } });
  const addChoice = async (field: FieldDto, choice: Choice) => {
    await actions.updateField.mutateAsync({
      fieldId: field.id,
      options: { choices: [...choicesOf(field), choice] },
    });
  };
  const editField = editing && d.fields.find((f) => f.id === editing.fieldId);
  const menuField = menu && d.fields.find((f) => f.id === menu.fieldId);

  return (
    <div className="props">
      <div className="props-db">
        <Table2 size={13} />
        {t.db.inDatabase}{' '}
        <Link to="/w/$id/seite/$pageId" params={{ id: wsId, pageId: d.id }}>
          {d.title || t.db.untitled}
        </Link>
        {sharedFrom && <SharedBadge name={sharedFrom} />}
      </div>
      {tasks && (
        <TaskPillsBar d={d} row={row} editable={editable} onSet={(f, v) => setValue(f, v)} />
      )}
      {fields.map((f) => {
        const cell = row.cells[f.id];
        const computed = computedTypes.includes(f.type);
        const empty = !cell || cell.t === 'empty';
        return (
          <div className="prop" key={f.id}>
            <button
              className="prop-name"
              data-field={f.id}
              disabled={!schema}
              onClick={(e) => setMenu({ fieldId: f.id, el: e.currentTarget })}
            >
              <FieldIcon type={f.type} />
              <span>{f.name}</span>
            </button>
            <div
              className={`prop-value t-${f.type}${computed || !editable ? ' static' : ''}`}
              onClick={(e) => {
                if (!editable || computed || f.type === 'checkbox') return;
                setEditing({ fieldId: f.id, el: e.currentTarget });
              }}
            >
              {f.type === 'checkbox' ? (
                <CheckboxCell
                  checked={cell?.t === 'bool' && cell.v}
                  disabled={!editable}
                  onChange={(v) => setValue(f, v)}
                />
              ) : empty ? (
                <span className="prop-empty">{computed ? '–' : t.db.emptyValue}</span>
              ) : (
                <CellView field={f} cell={cell} wsId={wsId} zoom={!editable || computed} />
              )}
            </div>
          </div>
        );
      })}
      {schema && (
        <button className="prop-add" onClick={(e) => setAdding(e.currentTarget)}>
          <Plus size={14} />
          {t.db.addField}
        </button>
      )}

      {tasks && <Subtasks d={d} row={row} wsId={wsId} editable={editable} />}

      {editing && editField && (
        <CellEditor
          key={editing.fieldId}
          d={d}
          field={editField}
          row={row}
          anchor={editing.el}
          onClose={() => setEditing(null)}
          onChange={(v) => setValue(editField, v)}
          onAddChoice={schema ? addChoice : undefined}
        />
      )}
      {menu && menuField && (
        <FieldMenu
          d={d}
          field={menuField}
          anchor={menu.el}
          actions={actions}
          onClose={() => setMenu(null)}
        />
      )}
      {adding && (
        <NewFieldMenu
          d={d}
          anchor={adding}
          actions={actions}
          onClose={() => setAdding(null)}
          onCreated={(fieldId) =>
            setTimeout(() => {
              const el = document.querySelector<HTMLElement>(`.prop-name[data-field="${fieldId}"]`);
              if (el) setMenu({ fieldId, el });
            }, 250)
          }
        />
      )}
    </div>
  );
}
