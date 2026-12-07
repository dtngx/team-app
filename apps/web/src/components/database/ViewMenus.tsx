import {
  addWeeks,
  currentWeek,
  formatWeek,
  type DatabaseDto,
  type FieldDto,
  type FilterOp,
  type ViewConfig,
  type ViewDto,
} from '@team-app/shared';
import { Eye, EyeOff, GripVertical, Plus, X } from 'lucide-react';
import { useRef } from 'react';
import { t } from '../../i18n';
import { groupable, needsValue, opsFor, orderedFields } from '../../lib/dbview';
import { FieldIcon } from './Cell';
import { Floating } from './Floating';

type Props = {
  d: DatabaseDto;
  view: ViewDto;
  anchor: HTMLElement;
  onClose: () => void;
  setConfig: (c: Partial<ViewConfig>) => void;
};

function FieldSelect({
  fields,
  value,
  onChange,
}: {
  fields: FieldDto[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <select className="select sm" value={value} onChange={(e) => onChange(e.target.value)}>
      {fields.map((f) => (
        <option key={f.id} value={f.id}>
          {f.name}
        </option>
      ))}
    </select>
  );
}

/* ------------------------------ Filter ------------------------------ */

export function FilterMenu({ d, view, anchor, onClose, setConfig }: Props) {
  const filters = view.config.filters;
  const byId = new Map(d.fields.map((f) => [f.id, f]));
  const set = (next: typeof filters) => setConfig({ filters: next });
  const add = () => {
    const f = d.fields[0]!;
    set([...filters, { fieldId: f.id, op: opsFor(f.type)[0]!, value: null }]);
  };
  return (
    <Floating
      anchor={anchor}
      onClose={onClose}
      width={460}
      align="end"
      className="menu-pop pad-pop"
    >
      {filters.length === 0 && <div className="pop-meta">{t.db.noFilters}</div>}
      {filters.map((flt, i) => {
        const field = byId.get(flt.fieldId);
        if (!field) return null;
        const ops = opsFor(field.type);
        const update = (patch: Partial<(typeof filters)[number]>) =>
          set(filters.map((x, j) => (j === i ? { ...x, ...patch } : x)));
        return (
          <div className="rule" key={i}>
            <FieldSelect
              fields={d.fields}
              value={flt.fieldId}
              onChange={(id) => {
                const f = byId.get(id)!;
                update({ fieldId: id, op: opsFor(f.type)[0]!, value: null });
              }}
            />
            <select
              className="select sm"
              value={flt.op}
              onChange={(e) => update({ op: e.target.value as FilterOp })}
            >
              {ops.map((op) => (
                <option key={op} value={op}>
                  {t.db.ops[op]}
                </option>
              ))}
            </select>
            {needsValue(flt.op) ? (
              <FilterValue
                field={field}
                value={flt.value}
                onChange={(value) => update({ value })}
              />
            ) : (
              <span className="rule-fill" />
            )}
            <button
              className="icon-btn sm"
              title="Entfernen"
              onClick={() => set(filters.filter((_, j) => j !== i))}
            >
              <X />
            </button>
          </div>
        );
      })}
      <button className="item add-rule" onClick={add}>
        <Plus size={14} />
        {t.db.addFilter}
      </button>
    </Floating>
  );
}

function FilterValue({
  field,
  value,
  onChange,
}: {
  field: FieldDto;
  value: string | number | boolean | null;
  onChange: (v: string | null) => void;
}) {
  const v = value === null ? '' : String(value);
  if (field.type === 'select' || field.type === 'multiSelect') {
    return (
      <select
        className="select sm rule-value"
        value={v}
        onChange={(e) => onChange(e.target.value || null)}
      >
        <option value="">–</option>
        {field.options.choices?.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    );
  }
  if (field.type === 'week') {
    const now = currentWeek();
    const weeks = Array.from({ length: 53 }, (_, i) => addWeeks(now, i - 26));
    return (
      <select
        className="select sm rule-value"
        value={v}
        onChange={(e) => onChange(e.target.value || null)}
      >
        <option value="">–</option>
        {weeks.map((w) => (
          <option key={w} value={w}>
            {formatWeek(w)}
            {w === now ? ` · ${t.weeks.thisWeek}` : ''}
          </option>
        ))}
      </select>
    );
  }
  const date = ['date', 'dateRange', 'createdTime', 'updatedTime'].includes(field.type);
  return (
    <input
      className="input sm rule-value"
      type={date ? 'date' : 'text'}
      inputMode={field.type === 'number' || field.type === 'rollup' ? 'decimal' : undefined}
      placeholder={t.db.value}
      value={v}
      onChange={(e) => onChange(e.target.value || null)}
    />
  );
}

/* ---------------------------- Sortieren ---------------------------- */

export function SortMenu({ d, view, anchor, onClose, setConfig }: Props) {
  const sorts = view.config.sorts;
  const set = (next: typeof sorts) => setConfig({ sorts: next });
  const unused = d.fields.filter((f) => !sorts.some((s) => s.fieldId === f.id));
  return (
    <Floating
      anchor={anchor}
      onClose={onClose}
      width={360}
      align="end"
      className="menu-pop pad-pop"
    >
      {sorts.length === 0 && <div className="pop-meta">{t.db.noSorts}</div>}
      {sorts.map((s, i) => (
        <div className="rule" key={s.fieldId}>
          <FieldSelect
            fields={d.fields.filter((f) => f.id === s.fieldId || unused.includes(f))}
            value={s.fieldId}
            onChange={(id) => set(sorts.map((x, j) => (j === i ? { ...x, fieldId: id } : x)))}
          />
          <select
            className="select sm"
            value={s.dir}
            onChange={(e) =>
              set(
                sorts.map((x, j) =>
                  j === i ? { ...x, dir: e.target.value as 'asc' | 'desc' } : x,
                ),
              )
            }
          >
            <option value="asc">{t.db.asc}</option>
            <option value="desc">{t.db.desc}</option>
          </select>
          <span className="rule-fill" />
          <button
            className="icon-btn sm"
            title="Entfernen"
            onClick={() => set(sorts.filter((_, j) => j !== i))}
          >
            <X />
          </button>
        </div>
      ))}
      {unused.length > 0 && sorts.length < 5 && (
        <button
          className="item add-rule"
          onClick={() => set([...sorts, { fieldId: unused[0]!.id, dir: 'asc' }])}
        >
          <Plus size={14} />
          {t.db.addSort}
        </button>
      )}
    </Floating>
  );
}

/* ---------------------------- Gruppieren ---------------------------- */

export function GroupMenu({ d, view, anchor, onClose, setConfig }: Props) {
  const options = d.fields.filter((f) => groupable.includes(f.type));
  const board = view.type === 'board';
  return (
    <Floating anchor={anchor} onClose={onClose} width={240} align="end" className="menu-pop">
      <div className="pop-label">{board ? t.db.columnsBy : t.db.group}</div>
      {!board && (
        <button className="item" onClick={() => (setConfig({ groupBy: null }), onClose())}>
          <span className="field-ic-spacer" />
          {t.db.groupNone}
          {!view.config.groupBy && <small>✓</small>}
        </button>
      )}
      {options.map((f) => (
        <button
          key={f.id}
          className="item"
          onClick={() => (setConfig({ groupBy: f.id }), onClose())}
        >
          <FieldIcon type={f.type} />
          {f.name}
          {view.config.groupBy === f.id && <small>✓</small>}
        </button>
      ))}
      {board && !options.length && <div className="pop-meta">{t.db.boardNeedsSelect}</div>}
    </Floating>
  );
}

/* ------------------------------ Felder ------------------------------ */

export function FieldsMenu({
  d,
  view,
  anchor,
  onClose,
  setConfig,
  onAddField,
}: Props & { onAddField: (el: HTMLElement) => void }) {
  const hidden = new Set(view.config.hidden);
  const ordered = orderedFields(d.fields, view);
  const dragId = useRef<string | null>(null);
  const toggle = (id: string) =>
    setConfig({
      hidden: hidden.has(id)
        ? view.config.hidden.filter((x) => x !== id)
        : [...view.config.hidden, id],
    });
  return (
    <Floating anchor={anchor} onClose={onClose} width={260} align="end" className="menu-pop">
      <div className="pop-label">{t.db.fields}</div>
      {ordered.map((f) => (
        <div
          key={f.id}
          className={`item field-row${hidden.has(f.id) ? ' off' : ''}`}
          draggable
          onDragStart={() => (dragId.current = f.id)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => {
            const ids = ordered.map((x) => x.id);
            const from = ids.indexOf(dragId.current ?? '');
            const to = ids.indexOf(f.id);
            if (from < 0 || to < 0 || from === to) return;
            ids.splice(to, 0, ids.splice(from, 1)[0]!);
            setConfig({ order: ids });
          }}
        >
          <GripVertical size={13} className="grip" />
          <FieldIcon type={f.type} />
          <span className="field-row-name">{f.name}</span>
          <button
            className="icon-btn sm"
            title={hidden.has(f.id) ? t.db.show : t.db.hide}
            onClick={() => toggle(f.id)}
          >
            {hidden.has(f.id) ? <EyeOff /> : <Eye />}
          </button>
        </div>
      ))}
      <hr />
      <button className="item" onClick={(e) => onAddField(e.currentTarget)}>
        <Plus size={14} />
        {t.db.addField}
      </button>
    </Floating>
  );
}
