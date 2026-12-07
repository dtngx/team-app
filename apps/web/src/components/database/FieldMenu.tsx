import {
  computedTypes,
  FUNCTION_HELP,
  numberFormats,
  optionColors,
  parseFormula,
  rollupFns,
  type Choice,
  type DatabaseDto,
  type FieldDto,
  type FieldOptions,
  type FieldType,
  type OptionColor,
} from '@team-app/shared';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  EyeOff,
  GripVertical,
  ListFilter,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { t } from '../../i18n';
import { errorText } from '../../lib/api';
import { PageIcon } from '../../lib/icons';
import { useDatabaseActions, useDatabaseList } from '../../lib/database';
import { nextColor } from '../../lib/dbview';
import { toast } from '../../lib/toast';
import { FieldIcon } from './Cell';
import { Floating } from './Floating';

type Actions = ReturnType<typeof useDatabaseActions>;

const TYPE_GROUPS: { label: string; types: FieldType[] }[] = [
  {
    label: t.db.typeGroups.basic,
    types: [
      'text',
      'number',
      'select',
      'multiSelect',
      'date',
      'dateRange',
      'week',
      'person',
      'checkbox',
      'url',
      'email',
      'phone',
      'image',
    ],
  },
  { label: t.db.typeGroups.link, types: ['mention', 'relation', 'rollup', 'formula'] },
  { label: t.db.typeGroups.auto, types: ['createdTime', 'createdBy', 'updatedTime', 'updatedBy'] },
];

function uniqueName(d: DatabaseDto, base: string) {
  const taken = new Set(d.fields.map((f) => f.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

/* ------------------------------------------------------------------ */
/* Neues Feld                                                         */
/* ------------------------------------------------------------------ */

export function NewFieldMenu({
  d,
  anchor,
  actions,
  onClose,
  onCreated,
}: {
  d: DatabaseDto;
  anchor: HTMLElement;
  actions: Actions;
  onClose: () => void;
  onCreated: (fieldId: string) => void;
}) {
  const [step, setStep] = useState<'type' | 'relation'>('type');
  const [twoWay, setTwoWay] = useState(true);
  const { data: dbs = [] } = useDatabaseList(d.workspaceId, step === 'relation');

  const create = async (type: FieldType, options: FieldOptions = {}, name?: string) => {
    try {
      const res = await actions.createField.mutateAsync({
        name: uniqueName(d, name ?? t.db.types[type]),
        type,
        options,
        twoWay,
      });
      onClose();
      onCreated(res.id);
    } catch (e) {
      toast(errorText(e));
    }
  };

  const pick = (type: FieldType) => {
    if (type === 'relation') return setStep('relation');
    if (type === 'rollup') {
      const rel = d.fields.find((f) => f.type === 'relation');
      if (!rel) return toast(t.db.rollupNeedsRelation);
      return void create('rollup', { relationFieldId: rel.id, fn: 'anzahl' });
    }
    if (type === 'select' || type === 'multiSelect') return void create(type, { choices: [] });
    if (type === 'number') return void create(type, { format: 'zahl' });
    void create(type);
  };

  return (
    <Floating anchor={anchor} onClose={onClose} width={260} align="end" className="menu-pop">
      {step === 'type' ? (
        TYPE_GROUPS.map((g) => (
          <div key={g.label}>
            <div className="pop-label">{g.label}</div>
            {g.types.map((type) => (
              <button key={type} className="item" onClick={() => pick(type)}>
                <FieldIcon type={type} />
                {t.db.types[type]}
              </button>
            ))}
          </div>
        ))
      ) : (
        <>
          <button className="item pop-back" onClick={() => setStep('type')}>
            <ArrowLeft size={14} />
            {t.db.relationTarget}
          </button>
          <hr />
          <div className="pick-list">
            {dbs.map((x) => (
              <button
                key={x.id}
                className="item"
                onClick={() =>
                  void create('relation', { databaseId: x.id }, x.name || t.db.types.relation)
                }
              >
                <PageIcon icon={x.detail} kind="database" size={15} />
                {x.name || t.db.untitled}
                {x.id === d.id && <small>diese</small>}
              </button>
            ))}
          </div>
          <hr />
          <label className="item toggle-row">
            <input type="checkbox" checked={twoWay} onChange={(e) => setTwoWay(e.target.checked)} />
            {t.db.twoWay}
          </label>
        </>
      )}
    </Floating>
  );
}

/* ------------------------------------------------------------------ */
/* Menü eines Feldes (Kopfzeile)                                      */
/* ------------------------------------------------------------------ */

export function FieldMenu({
  d,
  field,
  anchor,
  actions,
  onClose,
  onSort,
  onFilter,
  onHide,
}: {
  d: DatabaseDto;
  field: FieldDto;
  anchor: HTMLElement;
  actions: Actions;
  onClose: () => void;
  onSort?: (dir: 'asc' | 'desc') => void;
  onFilter?: () => void;
  onHide?: () => void;
}) {
  const [name, setName] = useState(field.name);
  const [confirm, setConfirm] = useState(false);
  const saveName = () => {
    const v = name.trim();
    if (!v || v === field.name) return setName(field.name);
    actions.updateField.mutate(
      { fieldId: field.id, name: v },
      { onError: (e) => (toast(errorText(e)), setName(field.name)) },
    );
  };
  const wide = field.type === 'formula' || field.type === 'select' || field.type === 'multiSelect';

  return (
    <Floating
      anchor={anchor}
      onClose={() => (saveName(), onClose())}
      width={wide ? 340 : 270}
      className="menu-pop"
    >
      <div className="field-name-row">
        <span className="field-type-badge" title={t.db.types[field.type]}>
          <FieldIcon type={field.type} />
        </span>
        <input
          className="input sm"
          value={name}
          autoFocus
          aria-label={t.db.fieldName}
          onChange={(e) => setName(e.target.value)}
          onBlur={saveName}
          onKeyDown={(e) => e.key === 'Enter' && (saveName(), onClose())}
        />
      </div>
      <div className="pop-meta">{t.db.types[field.type]}</div>
      <FieldSettings d={d} field={field} actions={actions} />
      <hr />
      {onSort && (
        <>
          <button className="item" onClick={() => (onSort('asc'), onClose())}>
            <ArrowUp size={14} />
            {t.db.sortAsc}
          </button>
          <button className="item" onClick={() => (onSort('desc'), onClose())}>
            <ArrowDown size={14} />
            {t.db.sortDesc}
          </button>
        </>
      )}
      {onFilter && (
        <button className="item" onClick={() => (onFilter(), onClose())}>
          <ListFilter size={14} />
          {t.db.filterBy}
        </button>
      )}
      {onHide && (
        <button className="item" onClick={() => (onHide(), onClose())}>
          <EyeOff size={14} />
          {t.db.hide}
        </button>
      )}
      {field.locked && field.type !== 'title' && (
        <div className="pop-meta locked-note">{t.modules.fixedField}</div>
      )}
      {field.type !== 'title' &&
        !field.locked &&
        (confirm ? (
          <div className="confirm-row">
            <span>{t.db.deleteFieldConfirm(field.name)}</span>
            <div className="pop-actions">
              <button className="btn ghost sm" onClick={() => setConfirm(false)}>
                {t.db.cancel}
              </button>
              <button
                className="btn sm danger-solid"
                onClick={() => (actions.deleteField.mutate(field.id), onClose())}
              >
                {t.db.deleteField}
              </button>
            </div>
          </div>
        ) : (
          <button className="item danger" onClick={() => setConfirm(true)}>
            <Trash2 size={14} />
            {t.db.deleteField}
          </button>
        ))}
    </Floating>
  );
}

/* ------------------------------------------------------------------ */
/* Einstellungen je Typ                                               */
/* ------------------------------------------------------------------ */

function FieldSettings({
  d,
  field,
  actions,
}: {
  d: DatabaseDto;
  field: FieldDto;
  actions: Actions;
}) {
  const save = (options: FieldOptions) =>
    actions.updateField.mutate(
      { fieldId: field.id, options },
      { onError: (e) => toast(errorText(e)) },
    );
  switch (field.type) {
    case 'number':
      return <NumberSettings field={field} save={save} />;
    case 'date':
      return (
        <label className="item toggle-row">
          <input
            type="checkbox"
            checked={Boolean(field.options.time)}
            onChange={(e) => save({ time: e.target.checked })}
          />
          {t.db.withTime}
        </label>
      );
    case 'select':
    case 'multiSelect':
      return <ChoiceSettings field={field} save={save} />;
    case 'relation': {
      const target = field.options.databaseId ? d.databases[field.options.databaseId] : undefined;
      return (
        <div className="setting">
          <span className="setting-label">{t.db.relationTarget}</span>
          <span className="setting-value">
            {field.options.databaseId === d.id
              ? d.title || t.db.untitled
              : target
                ? target.title || t.db.untitled
                : t.db.relationNoAccess}
          </span>
        </div>
      );
    }
    case 'rollup':
      return <RollupSettings d={d} field={field} save={save} />;
    case 'formula':
      return <FormulaSettings d={d} field={field} save={save} />;
    default:
      return computedTypes.includes(field.type) ? (
        <div className="pop-meta">{t.db.computed}</div>
      ) : null;
  }
}

function NumberSettings({ field, save }: { field: FieldDto; save: (o: FieldOptions) => void }) {
  return (
    <>
      <div className="setting">
        <span className="setting-label">Format</span>
        <select
          className="select sm"
          value={field.options.format ?? 'zahl'}
          onChange={(e) => save({ format: e.target.value as FieldOptions['format'] })}
        >
          {numberFormats.map((f) => (
            <option key={f} value={f}>
              {t.db.formats[f]}
            </option>
          ))}
        </select>
      </div>
      <div className="setting">
        <span className="setting-label">{t.db.decimals}</span>
        <select
          className="select sm"
          value={field.options.decimals ?? ''}
          onChange={(e) =>
            save({ decimals: e.target.value === '' ? undefined : Number(e.target.value) })
          }
        >
          <option value="">{t.db.decimalsAuto}</option>
          {[0, 1, 2, 3, 4].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </div>
    </>
  );
}

function ChoiceSettings({ field, save }: { field: FieldDto; save: (o: FieldOptions) => void }) {
  const choices = field.options.choices ?? [];
  const [draft, setDraft] = useState('');
  const [colorFor, setColorFor] = useState<{ id: string; el: HTMLElement } | null>(null);
  const dragId = useRef<string | null>(null);
  const update = (next: Choice[]) => save({ choices: next });
  const add = () => {
    const name = draft.trim();
    if (!name || choices.some((c) => c.name.toLowerCase() === name.toLowerCase())) return;
    const color = nextColor(choices);
    update([...choices, { id: Math.random().toString(36).slice(2, 10), name, color }]);
    setDraft('');
  };
  return (
    <div className="choices">
      <div className="pop-label">{t.db.options}</div>
      {choices.map((c) => (
        <div
          key={c.id}
          className="choice-row"
          draggable
          onDragStart={() => (dragId.current = c.id)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => {
            const from = choices.findIndex((x) => x.id === dragId.current);
            const to = choices.findIndex((x) => x.id === c.id);
            if (from < 0 || from === to) return;
            const next = [...choices];
            next.splice(to, 0, next.splice(from, 1)[0]!);
            update(next);
          }}
        >
          <GripVertical size={13} className="grip" />
          <input
            className="choice-name"
            defaultValue={c.name}
            aria-label={t.db.fieldName}
            onBlur={(e) => {
              const v = e.target.value.trim();
              if (v && v !== c.name)
                update(choices.map((x) => (x.id === c.id ? { ...x, name: v } : x)));
              else e.target.value = c.name;
            }}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
          <button
            className={`swatch c-${c.color}`}
            title={t.db.color}
            onClick={(e) => setColorFor({ id: c.id, el: e.currentTarget })}
          />
          <button
            className="icon-btn sm"
            title="Entfernen"
            onClick={() => update(choices.filter((x) => x.id !== c.id))}
          >
            <X />
          </button>
        </div>
      ))}
      <div className="choice-row add">
        <Plus size={13} className="grip" />
        <input
          className="choice-name"
          placeholder={t.db.addOption}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
          onBlur={add}
        />
      </div>
      {colorFor && (
        <Floating
          anchor={colorFor.el}
          onClose={() => setColorFor(null)}
          width={180}
          className="menu-pop"
        >
          {optionColors.map((col) => (
            <button
              key={col}
              className="item"
              onClick={() => {
                update(
                  choices.map((x) =>
                    x.id === colorFor.id ? { ...x, color: col as OptionColor } : x,
                  ),
                );
                setColorFor(null);
              }}
            >
              <span className={`swatch c-${col}`} />
              {t.db.colors[col]}
            </button>
          ))}
        </Floating>
      )}
    </div>
  );
}

function RollupSettings({
  d,
  field,
  save,
}: {
  d: DatabaseDto;
  field: FieldDto;
  save: (o: FieldOptions) => void;
}) {
  const relations = d.fields.filter((f) => f.type === 'relation');
  const rel = relations.find((f) => f.id === field.options.relationFieldId);
  const targetId = rel?.options.databaseId;
  const target = targetId === d.id ? d : targetId ? d.databases[targetId] : undefined;
  const fn = field.options.fn ?? 'anzahl';
  return (
    <>
      <div className="setting">
        <span className="setting-label">{t.db.rollupRelation}</span>
        <select
          className="select sm"
          value={field.options.relationFieldId ?? ''}
          onChange={(e) =>
            save({ relationFieldId: e.target.value, targetFieldId: undefined, fn: 'anzahl' })
          }
        >
          {relations.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </div>
      <div className="setting">
        <span className="setting-label">{t.db.rollupFn}</span>
        <select
          className="select sm"
          value={fn}
          onChange={(e) => {
            const next = e.target.value as FieldOptions['fn'];
            const first =
              target?.fields.find((f) => f.type !== 'title')?.id ?? target?.fields[0]?.id;
            save({
              fn: next,
              targetFieldId: next === 'anzahl' ? undefined : (field.options.targetFieldId ?? first),
            });
          }}
        >
          {rollupFns.map((f) => (
            <option key={f} value={f}>
              {t.db.fns[f]}
            </option>
          ))}
        </select>
      </div>
      {fn !== 'anzahl' && (
        <div className="setting">
          <span className="setting-label">{t.db.rollupField}</span>
          <select
            className="select sm"
            value={field.options.targetFieldId ?? ''}
            onChange={(e) => save({ targetFieldId: e.target.value })}
          >
            {target?.fields.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {(fn === 'summe' || fn === 'mittelwert' || fn === 'min' || fn === 'max') && (
        <NumberSettings field={field} save={save} />
      )}
    </>
  );
}

function FormulaSettings({
  d,
  field,
  save,
}: {
  d: DatabaseDto;
  field: FieldDto;
  save: (o: FieldOptions) => void;
}) {
  const [expr, setExpr] = useState(field.options.expr ?? '');
  const [showFns, setShowFns] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  let error = '';
  try {
    if (expr.trim()) parseFormula(expr);
  } catch (e) {
    error = errorText(e);
  }
  const insert = (text: string) => {
    const el = ref.current;
    const start = el?.selectionStart ?? expr.length;
    const end = el?.selectionEnd ?? expr.length;
    const next = expr.slice(0, start) + text + expr.slice(end);
    setExpr(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + text.length, start + text.length);
    });
  };
  const dirty = expr !== (field.options.expr ?? '');
  return (
    <div className="formula">
      <div className="pop-label">{t.db.formula}</div>
      <textarea
        ref={ref}
        className="formula-input"
        value={expr}
        spellCheck={false}
        rows={3}
        onChange={(e) => setExpr(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !error) save({ expr });
        }}
      />
      {error ? (
        <div className="formula-error">{error}</div>
      ) : (
        <div className="formula-hint">{t.db.formulaHint}</div>
      )}
      <div className="formula-chips">
        {d.fields
          .filter((f) => f.id !== field.id)
          .map((f) => (
            <button key={f.id} className="formula-chip" onClick={() => insert(`[${f.name}]`)}>
              <FieldIcon type={f.type} size={12} />
              {f.name}
            </button>
          ))}
      </div>
      <button className="item" onClick={() => setShowFns((s) => !s)}>
        <ChevronRight size={14} style={{ transform: showFns ? 'rotate(90deg)' : undefined }} />
        {t.db.formulaFunctions}
      </button>
      {showFns && (
        <div className="formula-fns">
          {Object.entries(FUNCTION_HELP).map(([name, help]) => (
            <button key={name} onClick={() => insert(`${name}(`)} title={help}>
              <code>{name}</code>
              <span>{help}</span>
            </button>
          ))}
        </div>
      )}
      <div className="pop-actions">
        <button
          className="btn sm primary"
          disabled={!dirty || Boolean(error)}
          onClick={() => save({ expr })}
        >
          {t.db.save}
        </button>
      </div>
      <NumberSettings field={field} save={save} />
    </div>
  );
}
