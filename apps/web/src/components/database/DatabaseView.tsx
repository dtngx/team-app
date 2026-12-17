import type {
  Choice,
  DatabaseDto,
  FieldDto,
  RowDto,
  ViewConfig,
  ViewDto,
  ViewType,
} from '@team-app/shared';
import { computedTypes } from '@team-app/shared';
import { useNavigate } from '@tanstack/react-router';
import {
  ArrowUpDown,
  ChartNoAxesGantt,
  ChevronRight,
  Kanban,
  ListFilter,
  Maximize2,
  MoreHorizontal,
  Pencil,
  Plus,
  Rows3,
  Search,
  Settings2,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../../i18n';
import { errorText } from '../../lib/api';
import { PageIcon } from '../../lib/icons';
import { useDatabase, useDatabaseActions, type CellInput } from '../../lib/database';
import { useDiscardDraft, useOnLeave } from '../../lib/drafts';
import { applyView, choicesOf, visibleFields, type Group } from '../../lib/dbview';
import { toast } from '../../lib/toast';
import {
  CellEditor,
  CellView,
  CheckboxCell,
  Chip,
  FieldIcon,
  Person,
  inlineTypes,
  popoverTypes,
} from './Cell';
import { FieldMenu, NewFieldMenu } from './FieldMenu';
import { Floating } from './Floating';
import { TimelineView } from './Timeline';
import { FieldsMenu, FilterMenu, GroupMenu, SortMenu } from './ViewMenus';
import { confirmAction } from '../../lib/confirm';

/** Auf Karten mit Feldnamen, weil der Wert allein nicht verständlich ist. */
const LABELED = new Set([
  'number',
  'rollup',
  'formula',
  'date',
  'text',
  'createdTime',
  'updatedTime',
]);

const VIEW_KEY = (id: string) => `db-view:${id}`;
const VIEW_ICONS: Record<ViewType, typeof Table2> = {
  table: Table2,
  board: Kanban,
  timeline: ChartNoAxesGantt,
};
const defaultWidth = (f: FieldDto) =>
  f.type === 'title' ? 280 : f.type === 'checkbox' ? 110 : f.type === 'image' ? 90 : 180;

type Actions = ReturnType<typeof useDatabaseActions>;
type Editing = { rowId: string; fieldId: string; el: HTMLElement };
type Pop =
  | { kind: 'field'; fieldId: string; el: HTMLElement }
  | { kind: 'newField'; el: HTMLElement }
  | { kind: 'filter' | 'sort' | 'group' | 'fields' | 'addView'; el: HTMLElement }
  | { kind: 'view'; viewId: string; el: HTMLElement }
  | { kind: 'row'; rowId: string; el: HTMLElement };

export function DatabaseView({
  id,
  wsId,
  editable,
}: {
  id: string;
  wsId: string;
  editable: boolean;
}) {
  const { data: d, error } = useDatabase(id);
  if (error) return <p className="muted">{errorText(error)}</p>;
  if (!d) return <div className="db-loading" />;
  return <DatabaseBody d={d} wsId={wsId} editable={editable} />;
}

function DatabaseBody({ d, wsId, editable }: { d: DatabaseDto; wsId: string; editable: boolean }) {
  const actions = useDatabaseActions(d.id);
  const navigate = useNavigate();
  const [viewId, setViewId] = useState<string>(() => {
    try {
      return localStorage.getItem(VIEW_KEY(d.id)) ?? '';
    } catch {
      return '';
    }
  });
  // Ohne Bearbeitungsrecht gelten Filter und Sortierung nur lokal.
  const [local, setLocal] = useState<Record<string, Partial<ViewConfig>>>({});
  const stored = d.views.find((v) => v.id === viewId) ?? d.views[0]!;
  const view = editable ? stored : { ...stored, config: { ...stored.config, ...local[stored.id] } };
  const selectView = (v: string) => {
    setViewId(v);
    try {
      localStorage.setItem(VIEW_KEY(d.id), v);
    } catch {
      /* ignorieren */
    }
  };
  const [search, setSearch] = useState<string | null>(null);
  const [pop, setPop] = useState<Pop | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const close = () => setPop(null);

  const result = useMemo(() => applyView(d, view, search ?? ''), [d, view, search]);
  const fields = useMemo(() => visibleFields(d.fields, view), [d.fields, view]);

  const setConfig = (c: Partial<ViewConfig>) =>
    editable
      ? actions.updateView.mutate({ viewId: view.id, config: { ...view.config, ...c } })
      : setLocal((l) => ({ ...l, [view.id]: { ...l[view.id], ...c } }));

  // Hier angelegte, noch unbearbeitete Einträge beim Verlassen der Ansicht verwerfen.
  // (Geöffnete Einträge verwirft die Seitenansicht selbst.)
  const drafts = useRef(new Set<string>());
  const discardDraft = useDiscardDraft();
  useOnLeave(() => {
    for (const rowId of drafts.current) void discardDraft(rowId, wsId, d.id);
  });

  const openRow = (rowId: string) => {
    // Geöffnet: verwirft dann die Seitenansicht beim Verlassen.
    drafts.current.delete(rowId);
    void navigate({ to: '/w/$id/seite/$pageId', params: { id: wsId, pageId: rowId } });
  };

  const setValue = (row: RowDto, field: FieldDto, v: CellInput) => {
    if (field.type === 'title')
      actions.updateRow.mutate({ rowId: row.id, title: typeof v === 'string' ? v : '' });
    else actions.updateRow.mutate({ rowId: row.id, values: { [field.id]: v } });
  };

  const addChoice = async (field: FieldDto, choice: Choice) => {
    await actions.updateField.mutateAsync({
      fieldId: field.id,
      options: { choices: [...choicesOf(field), choice] },
    });
  };

  /** Neuer Eintrag; in einer Gruppe mit deren Wert. */
  const addRow = async (group?: Group, open = false, focusTitle = true) => {
    const values: Record<string, CellInput> = {};
    const gf = result.groupField;
    if (group && gf && group.key) {
      values[gf.id] =
        gf.type === 'checkbox'
          ? group.key === 'true'
          : gf.type === 'select' || gf.type === 'week'
            ? group.key
            : [group.key];
    }
    try {
      const { id: rowId } = await actions.createRow.mutateAsync({ title: '', values, draft: true });
      if (open) openRow(rowId);
      else drafts.current.add(rowId);
      if (!open && focusTitle) {
        // Erste beschreibbare Spalte des neuen Eintrags gleich bearbeiten (meist der Titel)
        const first = fields.find((f) => inlineTypes.includes(f.type));
        requestAnimationFrame(() =>
          setTimeout(() => {
            if (!first) return;
            const key = first.type === 'title' ? 'title' : first.id;
            const el = document.querySelector<HTMLElement>(`[data-cell="${rowId}:${key}"]`);
            if (el) setEditing({ rowId, fieldId: first.id, el });
          }, 120),
        );
      }
    } catch {
      /* Meldung kommt aus der Mutation */
    }
  };

  const deleteRow = (rowId: string) => {
    actions.deleteRow.mutate(rowId);
    toast(t.db.rowDeleted, {
      label: t.wiki.undo,
      run: () => actions.restoreRow.mutateAsync(rowId),
    });
  };

  const startEdit = (row: RowDto, field: FieldDto, el: HTMLElement) => {
    if (!editable || computedTypes.includes(field.type)) return;
    if (field.type === 'checkbox') return;
    if (inlineTypes.includes(field.type) || popoverTypes.includes(field.type)) {
      setEditing({ rowId: row.id, fieldId: field.id, el });
    }
  };

  const editRow = editing && d.rows.find((r) => r.id === editing.rowId);
  const editField = editing && d.fields.find((f) => f.id === editing.fieldId);
  const popField = pop?.kind === 'field' ? d.fields.find((f) => f.id === pop.fieldId) : undefined;

  const filterCount = view.config.filters.length;
  const sortCount = view.config.sorts.length;
  const groupField = result.groupField;

  return (
    <div className="db">
      <div className="db-bar">
        <div className="db-views" role="tablist">
          {d.views.map((v) => {
            const Icon = VIEW_ICONS[v.type];
            return (
              <button
                key={v.id}
                role="tab"
                aria-selected={v.id === view.id}
                className={`db-tab${v.id === view.id ? ' on' : ''}`}
                onClick={(e) =>
                  v.id === view.id && editable
                    ? setPop({ kind: 'view', viewId: v.id, el: e.currentTarget })
                    : selectView(v.id)
                }
              >
                <Icon size={14} />
                {v.name}
              </button>
            );
          })}
          {editable && (
            <button
              className="icon-btn sm"
              title={t.db.addView}
              onClick={(e) => setPop({ kind: 'addView', el: e.currentTarget })}
            >
              <Plus />
            </button>
          )}
        </div>
        <div className="db-tools">
          {search !== null ? (
            <span className="db-search">
              <Search size={14} />
              <input
                autoFocus
                placeholder={t.db.search}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && setSearch(null)}
              />
              <button
                className="icon-btn sm"
                onClick={() => setSearch(null)}
                aria-label={t.db.clear}
              >
                <X />
              </button>
            </span>
          ) : (
            <button className="icon-btn" title={t.db.search} onClick={() => setSearch('')}>
              <Search />
            </button>
          )}
          {/* Filter, Sortierung und Gruppen auch ohne Bearbeitungsrecht (dann nur lokal). */}
          <>
            <button
              className={`tool${filterCount ? ' active' : ''}`}
              onClick={(e) => setPop({ kind: 'filter', el: e.currentTarget })}
            >
              <ListFilter size={14} />
              <span className="tool-label">{t.db.filter}</span>
              {filterCount > 0 && <span className="tool-count">{filterCount}</span>}
            </button>
            <button
              className={`tool${sortCount ? ' active' : ''}`}
              onClick={(e) => setPop({ kind: 'sort', el: e.currentTarget })}
            >
              <ArrowUpDown size={14} />
              <span className="tool-label">{t.db.sort}</span>
              {sortCount > 0 && <span className="tool-count">{sortCount}</span>}
            </button>
            <button
              className={`tool${groupField && view.type !== 'board' ? ' active' : ''}`}
              onClick={(e) => setPop({ kind: 'group', el: e.currentTarget })}
            >
              <Rows3 size={14} />
              <span className="tool-label">
                {view.type === 'board'
                  ? (groupField?.name ?? t.db.columnsBy)
                  : view.type === 'timeline'
                    ? t.db.colorBy
                    : t.db.group}
              </span>
            </button>
          </>
          {editable && (
            <>
              <button
                className="icon-btn"
                title={t.db.fields}
                onClick={(e) => setPop({ kind: 'fields', el: e.currentTarget })}
              >
                <Settings2 />
              </button>
              <button className="btn primary sm" onClick={() => void addRow(undefined, true)}>
                <Plus size={14} />
                {t.db.newRow}
              </button>
            </>
          )}
        </div>
      </div>

      {view.type === 'table' ? (
        <TableView
          d={d}
          view={view}
          fields={fields}
          result={result}
          wsId={wsId}
          editable={editable}
          actions={actions}
          editing={editing}
          setPop={setPop}
          setConfig={setConfig}
          startEdit={startEdit}
          setValue={setValue}
          addRow={addRow}
          openRow={openRow}
        />
      ) : view.type === 'timeline' ? (
        <TimelineView
          d={d}
          view={view}
          rows={result.rows}
          editable={editable}
          setConfig={setConfig}
          setValue={setValue}
          addRow={() => addRow(undefined, true)}
          openRow={openRow}
        />
      ) : (
        <BoardView
          d={d}
          fields={fields}
          result={result}
          wsId={wsId}
          editable={editable}
          setValue={setValue}
          addRow={addRow}
          openRow={openRow}
          onPick={(el) => setPop({ kind: 'group', el })}
        />
      )}

      {/* Schwebende Felder */}
      {editing && editRow && editField && (
        <CellEditor
          key={`${editing.rowId}:${editing.fieldId}`}
          d={d}
          field={editField}
          row={editRow}
          anchor={editing.el}
          onClose={() => setEditing(null)}
          onChange={(v) => setValue(editRow, editField, v)}
          onAddChoice={addChoice}
        />
      )}
      {pop?.kind === 'field' && popField && (
        <FieldMenu
          d={d}
          field={popField}
          anchor={pop.el}
          actions={actions}
          onClose={close}
          onSort={
            editable ? (dir) => setConfig({ sorts: [{ fieldId: popField.id, dir }] }) : undefined
          }
          onFilter={() =>
            setConfig({
              filters: [
                ...view.config.filters,
                { fieldId: popField.id, op: 'nichtLeer', value: null },
              ],
            })
          }
          onHide={() => setConfig({ hidden: [...view.config.hidden, popField.id] })}
        />
      )}
      {pop?.kind === 'newField' && (
        <NewFieldMenu
          d={d}
          anchor={pop.el}
          actions={actions}
          onClose={close}
          onCreated={(fieldId) =>
            // Menü des neuen Feldes öffnen, sobald es in der Kopfzeile steht
            setTimeout(() => {
              const el = document.querySelector<HTMLElement>(`[data-field="${fieldId}"]`);
              if (el) setPop({ kind: 'field', fieldId, el });
            }, 250)
          }
        />
      )}
      {pop?.kind === 'filter' && (
        <FilterMenu d={d} view={view} anchor={pop.el} onClose={close} setConfig={setConfig} />
      )}
      {pop?.kind === 'sort' && (
        <SortMenu d={d} view={view} anchor={pop.el} onClose={close} setConfig={setConfig} />
      )}
      {pop?.kind === 'group' && (
        <GroupMenu d={d} view={view} anchor={pop.el} onClose={close} setConfig={setConfig} />
      )}
      {pop?.kind === 'fields' && (
        <FieldsMenu
          d={d}
          view={view}
          anchor={pop.el}
          onClose={close}
          setConfig={setConfig}
          onAddField={(el) => setPop({ kind: 'newField', el })}
        />
      )}
      {pop?.kind === 'addView' && (
        <Floating anchor={pop.el} onClose={close} width={280} className="menu-pop">
          <div className="pop-label">{t.db.addView}</div>
          {(['table', 'board', 'timeline'] as const).map((type) => {
            const Icon = VIEW_ICONS[type];
            return (
              <button
                key={type}
                className="item view-type"
                onClick={async () => {
                  close();
                  const date = d.fields.find((f) => f.type === 'dateRange' || f.type === 'date');
                  const status = d.fields.find((f) => f.type === 'select');
                  const res = await actions.createView.mutateAsync({
                    name: t.db.views[type],
                    type,
                    config:
                      type === 'timeline'
                        ? { dateField: date?.id ?? null, groupBy: status?.id ?? null }
                        : type === 'board'
                          ? { groupBy: status?.id ?? null }
                          : {},
                  });
                  selectView(res.id);
                }}
              >
                <span className="view-type-ic">
                  <Icon size={15} />
                </span>
                <span className="view-type-text">
                  <b>{t.db.views[type]}</b>
                  <small>{t.db.viewHints[type]}</small>
                </span>
              </button>
            );
          })}
        </Floating>
      )}
      {pop?.kind === 'view' && (
        <ViewMenu
          view={d.views.find((v) => v.id === pop.viewId)!}
          canDelete={d.views.length > 1}
          anchor={pop.el}
          onClose={close}
          actions={actions}
        />
      )}
      {pop?.kind === 'row' && (
        <Floating anchor={pop.el} onClose={close} width={200} className="menu-pop">
          <button className="item" onClick={() => (close(), openRow(pop.rowId))}>
            <Maximize2 size={14} />
            {t.db.open}
          </button>
          {editable && (
            <button className="item danger" onClick={() => (close(), deleteRow(pop.rowId))}>
              <Trash2 size={14} />
              {t.db.deleteRow}
            </button>
          )}
        </Floating>
      )}
    </div>
  );
}

function ViewMenu({
  view,
  canDelete,
  anchor,
  onClose,
  actions,
}: {
  view: ViewDto;
  canDelete: boolean;
  anchor: HTMLElement;
  onClose: () => void;
  actions: Actions;
}) {
  const [name, setName] = useState(view.name);
  const save = () => {
    const v = name.trim();
    if (v && v !== view.name) actions.updateView.mutate({ viewId: view.id, name: v });
  };
  return (
    <Floating anchor={anchor} onClose={() => (save(), onClose())} width={240} className="menu-pop">
      <div className="field-name-row">
        <span className="field-type-badge">
          <Pencil size={13} />
        </span>
        <input
          className="input sm"
          value={name}
          autoFocus
          aria-label={t.db.renameView}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (save(), onClose())}
        />
      </div>
      {canDelete && (
        <>
          <hr />
          <button
            className="item danger"
            onClick={async () => {
              onClose();
              const ok = await confirmAction({
                title: t.confirm.view(view.name),
                text: t.confirm.viewText,
                confirm: t.confirm.delete,
                danger: true,
              });
              if (ok) actions.deleteView.mutate(view.id);
            }}
          >
            <Trash2 size={14} />
            {t.db.deleteView}
          </button>
        </>
      )}
    </Floating>
  );
}

/* ------------------------------------------------------------------ */
/* Tabelle                                                            */
/* ------------------------------------------------------------------ */

type ViewResult = ReturnType<typeof applyView>;

function TableView(props: {
  d: DatabaseDto;
  view: ViewDto;
  fields: FieldDto[];
  result: ViewResult;
  wsId: string;
  editable: boolean;
  actions: Actions;
  editing: Editing | null;
  setPop: (p: Pop) => void;
  setConfig: (c: Partial<ViewConfig>) => void;
  startEdit: (row: RowDto, field: FieldDto, el: HTMLElement) => void;
  setValue: (row: RowDto, field: FieldDto, v: CellInput) => void;
  addRow: (group?: Group, open?: boolean) => Promise<void>;
  openRow: (id: string) => void;
}) {
  const { d, view, fields, result, editable } = props;
  const [widths, setWidths] = useState<Record<string, number>>(view.config.widths);
  useEffect(() => setWidths(view.config.widths), [view.config.widths]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const dragField = useRef<string | null>(null);
  const [dropField, setDropField] = useState<string | null>(null);

  const width = (f: FieldDto) => widths[f.id] ?? defaultWidth(f);
  const total = fields.reduce((s, f) => s + width(f), 0);

  const startResize = (f: FieldDto, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const start = width(f);
    let current = start;
    const move = (ev: PointerEvent) => {
      current = Math.max(60, Math.min(800, start + ev.clientX - startX));
      setWidths((w) => ({ ...w, [f.id]: current }));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (current !== start)
        props.setConfig({ widths: { ...view.config.widths, [f.id]: current } });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const reorder = (targetId: string) => {
    const from = dragField.current;
    setDropField(null);
    dragField.current = null;
    if (!from || from === targetId) return;
    const ids = fields.map((f) => f.id);
    const to = ids.indexOf(targetId);
    // Nach rechts gezogen: hinter das Ziel, nach links: davor.
    const after = ids.indexOf(from) < to;
    ids.splice(ids.indexOf(from), 1);
    ids.splice(ids.indexOf(targetId) + (after ? 1 : 0), 0, from);
    // Ausgeblendete behalten ihren Platz am Ende.
    const rest = view.config.order.filter((id) => !ids.includes(id));
    props.setConfig({ order: [...ids, ...rest] });
  };

  const renderRow = (row: RowDto) => (
    <div className="tr" key={row.id}>
      <div className="td-gutter">
        <button
          className="row-menu"
          aria-label={t.wiki.more}
          onClick={(e) => props.setPop({ kind: 'row', rowId: row.id, el: e.currentTarget })}
        >
          <MoreHorizontal size={14} />
        </button>
      </div>
      {fields.map((f, i) => {
        const cell = row.cells[f.id];
        const computed = computedTypes.includes(f.type);
        const isEditing = props.editing?.rowId === row.id && props.editing.fieldId === f.id;
        return (
          <div
            key={f.id}
            className={`td t-${f.type}${computed ? ' computed' : ''}${isEditing ? ' editing' : ''}`}
            style={{ width: width(f) }}
            data-cell={`${row.id}:${f.type === 'title' ? 'title' : f.id}`}
            onClick={(e) => props.startEdit(row, f, e.currentTarget)}
          >
            {f.type === 'title' ? (
              <>
                {row.icon && <PageIcon icon={row.icon} size={15} fallback={false} />}
                <span className={`title-text${row.title ? '' : ' placeholder'}`}>
                  {row.title || t.db.untitled}
                </span>
              </>
            ) : f.type === 'checkbox' ? (
              <CheckboxCell
                checked={cell?.t === 'bool' && cell.v}
                disabled={!editable}
                onChange={(v) => props.setValue(row, f, v)}
              />
            ) : (
              <CellView field={f} cell={cell} wsId={props.wsId} zoom={!editable} />
            )}
            {/* Öffnen sitzt in der ersten Spalte, egal welches Feld dort steht. */}
            {i === 0 && (
              <button
                className="open-btn"
                onClick={(e) => (e.stopPropagation(), props.openRow(row.id))}
              >
                <Maximize2 size={12} />
                <span className="open-label">{t.db.open}</span>
              </button>
            )}
          </div>
        );
      })}
      <div className="td td-fill" />
    </div>
  );

  const addButton = (group?: Group) =>
    editable && (
      <button className="tr add-row" onClick={() => void props.addRow(group)}>
        <span className="td-gutter" />
        <Plus size={14} />
        {t.db.addRow}
      </button>
    );

  return (
    <div className="table-scroll">
      <div className="table" style={{ minWidth: total + 28 + 120 }}>
        <div className="tr th-row">
          <div className="td-gutter" />
          {fields.map((f) => (
            <div
              key={f.id}
              className={`th${dropField === f.id ? ' drop' : ''}`}
              style={{ width: width(f) }}
              data-field={f.id}
              draggable={editable}
              onDragStart={() => (dragField.current = f.id)}
              onDragOver={(e) => {
                if (!dragField.current) return;
                e.preventDefault();
                setDropField(f.id);
              }}
              onDragLeave={() => setDropField(null)}
              onDrop={() => reorder(f.id)}
              onClick={(e) =>
                editable && props.setPop({ kind: 'field', fieldId: f.id, el: e.currentTarget })
              }
            >
              <FieldIcon type={f.type} />
              <span className="th-name">{f.name}</span>
              {editable && (
                <span
                  className="resize"
                  onPointerDown={(e) => startResize(f, e)}
                  onClick={(e) => e.stopPropagation()}
                />
              )}
            </div>
          ))}
          <div className="th th-fill">
            {editable && (
              <button
                className="icon-btn sm"
                title={t.db.addField}
                onClick={(e) => props.setPop({ kind: 'newField', el: e.currentTarget })}
              >
                <Plus />
              </button>
            )}
          </div>
        </div>

        {result.groups ? (
          result.groups
            .filter((g) => g.rows.length || g.key)
            .map((g) => {
              const open = !collapsed.has(g.key);
              return (
                <div className="tgroup" key={g.key || '_'}>
                  <button
                    className="tgroup-head"
                    onClick={() =>
                      setCollapsed((s) => {
                        const n = new Set(s);
                        if (n.has(g.key)) n.delete(g.key);
                        else n.add(g.key);
                        return n;
                      })
                    }
                  >
                    <ChevronRight
                      size={14}
                      style={{ transform: open ? 'rotate(90deg)' : undefined }}
                    />
                    <GroupLabel group={g} field={result.groupField!} />
                    <span className="count">{g.rows.length}</span>
                  </button>
                  {open && (
                    <>
                      {g.rows.map(renderRow)}
                      {addButton(g)}
                    </>
                  )}
                </div>
              );
            })
        ) : (
          <>
            {result.rows.map(renderRow)}
            {addButton()}
          </>
        )}
        {!d.rows.length && !editable && <div className="table-empty">{t.db.empty}</div>}
        {d.rows.length > 0 && !result.rows.length && (
          <div className="table-empty">{t.db.noMatch}</div>
        )}
        <div className="table-foot">{t.db.count(result.rows.length)}</div>
      </div>
    </div>
  );
}

function GroupLabel({ group, field }: { group: Group; field: FieldDto }) {
  if (!group.key) return <span className="group-none">{group.label}</span>;
  if (field.type === 'person') return <Person id={group.key} name={group.label} />;
  if (field.type === 'checkbox') return <span className="group-text">{group.label}</span>;
  return <Chip name={group.label} color={group.color} />;
}

/* ------------------------------------------------------------------ */
/* Board                                                              */
/* ------------------------------------------------------------------ */

function BoardView(props: {
  d: DatabaseDto;
  fields: FieldDto[];
  result: ViewResult;
  wsId: string;
  editable: boolean;
  setValue: (row: RowDto, field: FieldDto, v: CellInput) => void;
  addRow: (group?: Group, open?: boolean, focus?: boolean) => Promise<void>;
  openRow: (id: string) => void;
  onPick: (el: HTMLElement) => void;
}) {
  const { result, fields, editable } = props;
  const [drag, setDrag] = useState<{ rowId: string; from: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const field = result.groupField;

  if (!field || !result.groups) {
    return (
      <div className="board-empty">
        <p className="muted">{t.db.boardNeedsSelect}</p>
        {editable && (
          <button className="btn sm" onClick={(e) => props.onPick(e.currentTarget)}>
            {t.db.columnsBy}
          </button>
        )}
      </div>
    );
  }

  const cardFields = fields.filter((f) => f.type !== 'title' && f.id !== field.id);

  const moveTo = (g: Group) => {
    setOver(null);
    if (!drag || drag.from === g.key) return setDrag(null);
    const row = props.d.rows.find((r) => r.id === drag.rowId);
    setDrag(null);
    if (!row) return;
    let v: CellInput;
    if (field.type === 'checkbox') v = g.key === 'true';
    else if (field.type === 'select' || field.type === 'week') v = g.key || null;
    else if (field.type === 'multiSelect') {
      const c = row.cells[field.id];
      const cur = c?.t === 'select' ? c.v.filter((x) => x !== drag.from) : [];
      v = g.key ? [...new Set([...cur, g.key])] : [];
    } else v = g.key ? [g.key] : [];
    props.setValue(row, field, v);
  };

  // Leere Spalte „Ohne …“ nur beim Ziehen zeigen.
  const groups = result.groups.filter((g) => g.key || g.rows.length || drag);

  return (
    <div className="board">
      {groups.map((g) => (
        <div
          key={g.key || '_'}
          className={`board-col${over === g.key ? ' over' : ''}`}
          onDragOver={(e) => {
            if (!drag) return;
            e.preventDefault();
            setOver(g.key);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null);
          }}
          onDrop={() => moveTo(g)}
        >
          <div className="board-head">
            <GroupLabel group={g} field={field} />
            <span className="count">{g.rows.length}</span>
          </div>
          <div className="board-cards">
            {g.rows.map((row) => (
              <div
                key={row.id}
                className={`card${drag?.rowId === row.id ? ' dragging' : ''}`}
                draggable={editable}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = 'move';
                  setDrag({ rowId: row.id, from: g.key });
                }}
                onDragEnd={() => (setDrag(null), setOver(null))}
                onClick={() => props.openRow(row.id)}
              >
                <div className="card-title">
                  {row.icon && <PageIcon icon={row.icon} size={15} fallback={false} />}
                  <span className={row.title ? '' : 'placeholder'}>
                    {row.title || t.db.untitled}
                  </span>
                </div>
                {cardFields.map((f) => {
                  const c = row.cells[f.id];
                  if (!c || c.t === 'empty' || (c.t === 'bool' && !c.v && f.type === 'checkbox'))
                    return null;
                  return (
                    <div className="card-prop" key={f.id} title={f.name}>
                      {f.type === 'checkbox' ? (
                        <span className="card-check">
                          <CheckboxCell checked disabled onChange={() => {}} />
                          {f.name}
                        </span>
                      ) : (
                        <>
                          {LABELED.has(f.type) && <span className="card-label">{f.name}</span>}
                          <CellView field={f} cell={c} wsId={props.wsId} />
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
            {editable && (
              <button className="board-add" onClick={() => void props.addRow(g, true)}>
                <Plus size={14} />
                {t.db.newRow}
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
