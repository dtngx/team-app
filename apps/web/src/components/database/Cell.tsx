import {
  addWeeks,
  currentWeek,
  formatWeek,
  formatWeekRange,
  type CellDto,
  type Choice,
  type DatabaseDto,
  type FieldDto,
  type FieldType,
  type OptionColor,
  type RowDto,
} from '@team-app/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import {
  AlignLeft,
  ArrowUpRight,
  AtSign,
  Calendar,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleChevronDown,
  Clock,
  Hash,
  ImageIcon,
  Link as LinkIcon,
  List,
  Lock,
  Mail,
  Phone,
  Plus,
  Sigma,
  SquareCheck,
  SquareFunction,
  Trash2,
  Type,
  Upload,
  User,
  UserPen,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { t } from '../../i18n';
import { Progress } from './Progress';
import type { CellInput } from '../../lib/database';
import { dbKeys, usePeople, useRowTitles } from '../../lib/database';
import { displayText, nextColor } from '../../lib/dbview';
import { avatarColor, initials } from '../../lib/workspace';
import { Floating } from './Floating';
import { matchOptions, MentionChip, MentionInput, MentionList, MentionText } from '../Mention';
import { useMentionOptions } from '../../lib/mentions';
import { api, errorText } from '../../lib/api';
import { uploadFile } from '../../lib/pages';
import { toast } from '../../lib/toast';
import { openLightbox } from '../../lib/lightbox';

export const FIELD_ICONS: Record<FieldType, LucideIcon> = {
  title: Type,
  text: AlignLeft,
  number: Hash,
  date: Calendar,
  dateRange: CalendarRange,
  week: CalendarDays,
  select: CircleChevronDown,
  multiSelect: List,
  person: User,
  mention: AtSign,
  checkbox: SquareCheck,
  url: LinkIcon,
  email: Mail,
  phone: Phone,
  image: ImageIcon,
  relation: ArrowUpRight,
  rollup: Sigma,
  formula: SquareFunction,
  createdTime: Clock,
  createdBy: UserPen,
  updatedTime: Clock,
  updatedBy: UserPen,
};

export function FieldIcon({ type, size = 14 }: { type: FieldType; size?: number }) {
  const Icon = FIELD_ICONS[type];
  return <Icon size={size} className="field-ic" aria-hidden />;
}

export function Chip({
  name,
  color = 'grau',
  onRemove,
}: {
  name: string;
  color?: OptionColor | string;
  onRemove?: () => void;
}) {
  return (
    <span className={`chip c-${color}`}>
      <span className="chip-text">{name}</span>
      {onRemove && (
        <button
          className="chip-x"
          aria-label="Entfernen"
          onClick={(e) => (e.stopPropagation(), onRemove())}
        >
          <X size={11} />
        </button>
      )}
    </span>
  );
}

export function Person({ id, name }: { id: string; name: string }) {
  return (
    <span className="person">
      <span className="av sm" style={{ background: avatarColor(id) }}>
        {initials(name)}
      </span>
      <span className="person-name">{name}</span>
    </span>
  );
}

function CellImage({ src, alt, zoom }: { src: string; alt: string; zoom: boolean }) {
  const img = <img className="cell-image" src={src} alt="" loading="lazy" />;
  if (!zoom) return img;
  return (
    <button
      type="button"
      className="img-zoom"
      title={t.lightbox.enlarge}
      aria-label={t.lightbox.enlarge}
      onClick={(e) => (e.stopPropagation(), openLightbox([{ src, alt }]))}
    >
      {img}
    </button>
  );
}

/** Zellwert anzeigen (Tabelle, Board, Eigenschaften). */
export function CellView({
  field,
  cell,
  wsId,
  zoom = true,
}: {
  field: FieldDto;
  cell: CellDto | undefined;
  wsId: string;
  /** Bild per Klick groß zeigen (aus, wo der Klick das Feld bearbeitet). */
  zoom?: boolean;
}) {
  if (!cell || cell.t === 'empty') return null;
  switch (cell.t) {
    case 'locked':
      return (
        <span className="cell-locked" title={t.db.lockedCell}>
          <Lock size={12} aria-hidden />
          {t.db.lockedCell}
        </span>
      );
    case 'error':
      return (
        <span className="cell-error" title={cell.v}>
          {cell.v}
        </span>
      );
    case 'bool':
      return field.type === 'checkbox' ? null : <span>{cell.v ? 'Ja' : 'Nein'}</span>;
    case 'select': {
      const byId = new Map(field.options.choices?.map((c) => [c.id, c]));
      return (
        <span className="chips">
          {cell.v.map((id) => {
            const c = byId.get(id);
            return c ? <Chip key={id} name={c.name} color={c.color} /> : null;
          })}
        </span>
      );
    }
    case 'refs':
      if (field.key === 'unteraufgaben') {
        return <Progress done={cell.v.filter((r) => r.done).length} total={cell.v.length} />;
      }
      if (field.type === 'relation') {
        return (
          <span className="chips">
            {cell.v.map((r) => (
              <Link
                key={r.id}
                to="/w/$id/seite/$pageId"
                params={{ id: wsId, pageId: r.id }}
                className="ref"
                onClick={(e) => e.stopPropagation()}
              >
                <ArrowUpRight size={12} />
                {r.name || t.db.untitled}
              </Link>
            ))}
          </span>
        );
      }
      // Mehrere Personen: nur Kürzel, Namen beim Darüberfahren.
      if (cell.v.length > 1) {
        return (
          <span className="avatars" title={cell.v.map((r) => r.name).join(', ')}>
            {cell.v.map((r) => (
              <span key={r.id} className="av sm" style={{ background: avatarColor(r.id) }}>
                {initials(r.name)}
              </span>
            ))}
          </span>
        );
      }
      return <Person id={cell.v[0]!.id} name={cell.v[0]!.name} />;
    case 'mentions':
      return (
        <span className="chips">
          {cell.v.map((r) => (
            <MentionChip key={r.key} r={r} />
          ))}
        </span>
      );
    case 'list':
      return <span className="cell-list">{cell.v.join(', ')}</span>;
    case 'image':
      return <CellImage src={`/api/files/${cell.v}`} alt={field.name} zoom={zoom} />;
    case 'number':
      return <span className="num">{displayText(field, cell)}</span>;
    case 'text':
      if (field.type === 'url') {
        return (
          <a
            className="cell-link"
            href={cell.v}
            target="_blank"
            rel="noreferrer noopener"
            onClick={(e) => e.stopPropagation()}
          >
            {cell.v.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
          </a>
        );
      }
      if (field.type === 'email') {
        return (
          <a className="cell-link" href={`mailto:${cell.v}`} onClick={(e) => e.stopPropagation()}>
            {cell.v}
          </a>
        );
      }
      if (field.type === 'phone') {
        return (
          <a
            className="cell-link"
            href={`tel:${cell.v.replace(/[^\d+]/g, '')}`}
            onClick={(e) => e.stopPropagation()}
          >
            {cell.v}
          </a>
        );
      }
      return (
        <span className="cell-text">
          {cell.m ? <MentionText text={cell.v} refs={cell.m} /> : cell.v}
        </span>
      );
    case 'date':
      return cell.end ? (
        <span className="cell-range">
          {displayText(field, { t: 'date', v: cell.v })}
          <span className="range-sep">–</span>
          {displayText(field, { t: 'date', v: cell.end })}
        </span>
      ) : (
        <span>{displayText(field, cell)}</span>
      );
    default:
      return <span>{displayText(field, cell)}</span>;
  }
}

/** Kontrollkästchen, direkt klickbar. */
export function CheckboxCell({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      className={`check${checked ? ' on' : ''}`}
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      onClick={(e) => (e.stopPropagation(), onChange(!checked))}
    >
      {checked && <Check size={12} strokeWidth={3} />}
    </button>
  );
}

/** Rohwert einer Zelle für das Bearbeiten. */
export function editText(field: FieldDto, row: RowDto): string {
  if (field.type === 'title') return row.title;
  const c = row.cells[field.id];
  if (!c) return '';
  if (c.t === 'number') return String(c.v).replace('.', ',');
  if (c.t === 'text') return c.v;
  if (c.t === 'date') return c.end ? `${c.v}/${c.end}` : c.v;
  return '';
}

export const inlineTypes: FieldType[] = ['title', 'text', 'number', 'url', 'email', 'phone'];
export const popoverTypes: FieldType[] = [
  'date',
  'dateRange',
  'week',
  'select',
  'multiSelect',
  'person',
  'relation',
  'mention',
  'image',
];

/* ------------------------------------------------------------------ */
/* Editoren                                                           */
/* ------------------------------------------------------------------ */

type EditorProps = {
  d: DatabaseDto;
  field: FieldDto;
  row: RowDto;
  anchor: HTMLElement;
  onClose: () => void;
  onChange: (v: CellInput) => void;
  /** Neue Option für Auswahlfelder anlegen. */
  /** Fehlt, wenn keine neuen Optionen angelegt werden dürfen. */
  onAddChoice?: (field: FieldDto, choice: Choice) => Promise<void>;
};

/** Text, Zahl, Link …: Eingabe über der Zelle. */
export function TextEditor({ field, row, anchor, onClose, onChange }: EditorProps) {
  const initial = editText(field, row);
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const commit = () => {
    if (done.current) return;
    done.current = true;
    if (value !== initial) onChange(value.trim() === '' ? null : value);
    onClose();
  };
  const multiline = field.type === 'text' || field.type === 'title';
  if (field.type === 'text') {
    const c = row.cells[field.id];
    return (
      <Floating anchor={anchor} onClose={commit} cover width="anchor" className="cell-editor">
        <MentionInput
          autoFocus
          className="cell-input"
          rows={1}
          pageId={row.id}
          initial={c?.t === 'text' ? c.v : ''}
          refs={c?.t === 'text' ? c.m : undefined}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(stored) => setValue(stored)}
          onKey={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              commit();
            }
            if (e.key === 'Escape') {
              done.current = true;
              onClose();
            }
          }}
        />
      </Floating>
    );
  }
  return (
    <Floating anchor={anchor} onClose={commit} cover width="anchor" className="cell-editor">
      {multiline ? (
        <textarea
          autoFocus
          className="cell-input"
          value={value}
          rows={1}
          onFocus={(e) => e.currentTarget.select()}
          ref={(el) => {
            if (el) {
              el.style.height = '0';
              el.style.height = `${el.scrollHeight}px`;
            }
          }}
          onChange={(e) =>
            setValue(field.type === 'title' ? e.target.value.replace(/\n/g, '') : e.target.value)
          }
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              commit();
            }
            if (e.key === 'Escape') {
              done.current = true;
              onClose();
            }
          }}
        />
      ) : (
        <input
          autoFocus
          className={`cell-input${field.type === 'number' ? ' num' : ''}`}
          value={value}
          inputMode={
            field.type === 'number' ? 'decimal' : field.type === 'phone' ? 'tel' : undefined
          }
          type={field.type === 'email' ? 'email' : 'text'}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key === 'Escape') {
              done.current = true;
              onClose();
            }
          }}
        />
      )}
    </Floating>
  );
}

function DateEditor({ field, row, anchor, onClose, onChange }: EditorProps) {
  const c = row.cells[field.id];
  const current = c?.t === 'date' ? c.v : '';
  const withTime = Boolean(field.options.time);
  const [value, setValue] = useState(withTime ? current.slice(0, 16) : current.slice(0, 10));
  const today = new Date();
  const iso = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const set = (v: string) => {
    setValue(v);
    onChange(v || null);
  };
  return (
    <Floating anchor={anchor} onClose={onClose} width={260} className="pad-pop">
      <input
        autoFocus
        className="input sm"
        type={withTime ? 'datetime-local' : 'date'}
        value={value}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && onClose()}
      />
      <div className="pop-actions">
        <button
          className="btn ghost sm"
          onClick={() => (
            set(withTime ? `${iso(today)}T${today.toTimeString().slice(0, 5)}` : iso(today)),
            onClose()
          )}
        >
          {t.db.today}
        </button>
        <button className="btn ghost sm" onClick={() => (set(''), onClose())} disabled={!value}>
          {t.db.clear}
        </button>
      </div>
    </Floating>
  );
}

/** Kalenderwoche wählen: Liste von Wochen, blätterbar, aktuelle und gewählte markiert. */
function WeekEditor({ field, row, anchor, onClose, onChange }: EditorProps) {
  const c = row.cells[field.id];
  const value = c?.t === 'week' ? c.v : '';
  const now = currentWeek();
  const [from, setFrom] = useState(() => addWeeks(value || now, -2));
  const weeks = Array.from({ length: 8 }, (_, i) => addWeeks(from, i));
  const pick = (w: string | null) => (onChange(w), onClose());
  return (
    <Floating anchor={anchor} onClose={onClose} width={260} className="menu-pop week-pop">
      <div className="week-pop-quick">
        <button className="btn ghost sm" onClick={() => pick(now)}>
          {t.weeks.thisWeek}
        </button>
        <button className="btn ghost sm" onClick={() => pick(addWeeks(now, 1))}>
          {t.weeks.nextWeek}
        </button>
      </div>
      <div className="week-pop-nav">
        <button
          className="icon-btn sm"
          title={t.weeks.earlier}
          onClick={() => setFrom(addWeeks(from, -4))}
        >
          <ChevronLeft size={14} />
        </button>
        <span>
          {formatWeek(weeks[0]!)} – {formatWeek(weeks[weeks.length - 1]!)}
        </span>
        <button
          className="icon-btn sm"
          title={t.weeks.later}
          onClick={() => setFrom(addWeeks(from, 4))}
        >
          <ChevronRight size={14} />
        </button>
      </div>
      {weeks.map((w) => (
        <button
          key={w}
          className={`item week-item${w === value ? ' on' : ''}${w === now ? ' now' : ''}`}
          onClick={() => pick(w)}
        >
          <b>{formatWeek(w)}</b>
          <span>{formatWeekRange(w)}</span>
          {w === value && <Check size={14} />}
        </button>
      ))}
      {value && (
        <button className="item muted-item" onClick={() => pick(null)}>
          <X size={14} />
          {t.db.clear}
        </button>
      )}
    </Floating>
  );
}

/** Gemeinsame Auswahlliste: Suche oben, Gewähltes als Chips, Treffer darunter. */
function PickList({
  anchor,
  onClose,
  placeholder,
  selected,
  options,
  multi,
  onToggle,
  onCreate,
  createLabel = t.db.createOption,
  render,
  empty,
}: {
  anchor: HTMLElement;
  onClose: () => void;
  placeholder: string;
  selected: string[];
  options: { id: string; name: string }[];
  multi: boolean;
  onToggle: (id: string) => void;
  onCreate?: (name: string) => void;
  /** Beschriftung für „neu anlegen“; Standard: Option anlegen. */
  createLabel?: (name: string) => string;
  render: (o: { id: string; name: string }, onRemove?: () => void) => React.ReactNode;
  empty: string;
}) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const byId = new Map(options.map((o) => [o.id, o]));
  const hits = options.filter((o) => o.name.toLowerCase().includes(q.trim().toLowerCase()));
  const exact = options.some((o) => o.name.toLowerCase() === q.trim().toLowerCase());
  const canCreate = Boolean(onCreate && q.trim() && !exact);
  const total = hits.length + (canCreate ? 1 : 0);
  const choose = (i: number) => {
    if (i < hits.length) {
      onToggle(hits[i]!.id);
      if (!multi) onClose();
    } else if (canCreate) {
      onCreate!(q.trim());
      if (!multi) onClose();
    }
    setQ('');
    setActive(0);
  };
  return (
    <Floating anchor={anchor} onClose={onClose} width={280} className="pick">
      <div className="pick-head">
        {selected.map((id) => {
          const o = byId.get(id);
          return o ? <span key={id}>{render(o, () => onToggle(id))}</span> : null;
        })}
        <input
          autoFocus
          className="pick-input"
          placeholder={selected.length ? '' : placeholder}
          value={q}
          onChange={(e) => (setQ(e.target.value), setActive(0))}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown')
              (e.preventDefault(), setActive((a) => Math.min(a + 1, total - 1)));
            if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(a - 1, 0)));
            if (e.key === 'Enter') (e.preventDefault(), choose(active));
            if (e.key === 'Backspace' && !q && selected.length) onToggle(selected.at(-1)!);
          }}
        />
      </div>
      <div className="pick-list">
        {hits.map((o, i) => (
          <button
            key={o.id}
            className={`item${i === active ? ' on' : ''}`}
            onMouseEnter={() => setActive(i)}
            onClick={() => choose(i)}
          >
            {render(o)}
            {selected.includes(o.id) && <Check size={14} className="pick-check" />}
          </button>
        ))}
        {canCreate && (
          <button
            className={`item${active === hits.length ? ' on' : ''}`}
            onMouseEnter={() => setActive(hits.length)}
            onClick={() => choose(hits.length)}
          >
            <Plus size={14} />
            {createLabel(q.trim())}
          </button>
        )}
        {!total && <div className="pick-empty">{empty}</div>}
      </div>
    </Floating>
  );
}

const newChoiceId = () => Math.random().toString(36).slice(2, 10);

function SelectEditor({ field, row, anchor, onClose, onChange, onAddChoice }: EditorProps) {
  const c = row.cells[field.id];
  const [selected, setSelected] = useState<string[]>(c?.t === 'select' ? c.v : []);
  const multi = field.type === 'multiSelect';
  const choices = field.options.choices ?? [];
  const byId = new Map(choices.map((o) => [o.id, o]));
  const commit = (ids: string[]) => {
    setSelected(ids);
    onChange(ids.length ? (multi ? ids : ids[0]!) : null);
  };
  return (
    <PickList
      anchor={anchor}
      onClose={onClose}
      placeholder={t.db.pickOption}
      selected={selected}
      options={choices}
      multi={multi}
      empty={t.db.noOptions}
      onToggle={(id) =>
        commit(
          selected.includes(id)
            ? selected.filter((x) => x !== id)
            : multi
              ? [...selected, id]
              : [id],
        )
      }
      onCreate={
        onAddChoice &&
        ((name) => {
          const color = nextColor(choices);
          const choice = { id: newChoiceId(), name, color };
          void onAddChoice(field, choice).then(() =>
            commit(multi ? [...selected, choice.id] : [choice.id]),
          );
        })
      }
      render={(o, onRemove) => (
        <Chip name={o.name} color={byId.get(o.id)?.color} onRemove={onRemove} />
      )}
    />
  );
}

function PersonEditor({ d, field, row, anchor, onClose, onChange }: EditorProps) {
  const { data = [] } = usePeople(d.id);
  const c = row.cells[field.id];
  const [selected, setSelected] = useState<string[]>(c?.t === 'refs' ? c.v.map((r) => r.id) : []);
  const options = useMemo(() => {
    const known = new Map(data.map((p) => [p.id, p.name]));
    // Personen, die nicht mehr im Workspace sind, bleiben sichtbar.
    if (c?.t === 'refs') for (const r of c.v) if (!known.has(r.id)) known.set(r.id, r.name);
    return [...known].map(([id, name]) => ({ id, name }));
  }, [data, c]);
  return (
    <PickList
      anchor={anchor}
      onClose={onClose}
      placeholder={t.db.person}
      selected={selected}
      options={options}
      multi
      empty={t.db.relationNone}
      onToggle={(id) => {
        const next = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
        setSelected(next);
        onChange(next);
      }}
      render={(o, onRemove) =>
        onRemove ? <Chip name={o.name} onRemove={onRemove} /> : <Person id={o.id} name={o.name} />
      }
    />
  );
}

function RelationEditor({ field, row, anchor, onClose, onChange }: EditorProps) {
  const dbId = field.options.databaseId;
  const { data = [] } = useRowTitles(dbId);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { id: wsId } = useParams({ strict: false });
  const c = row.cells[field.id];
  const [selected, setSelected] = useState<string[]>(c?.t === 'refs' ? c.v.map((r) => r.id) : []);
  // Neu angelegte Einträge sofort zeigen, bevor die Liste nachgeladen ist.
  const [created, setCreated] = useState<{ id: string; name: string }[]>([]);
  const options = [
    ...data.map((o) => ({ id: o.id, name: o.name || t.db.untitled })),
    ...created.filter((n) => !data.some((o) => o.id === n.id)),
  ];
  const selectedRef = useRef(selected);
  const commit = (next: string[]) => {
    selectedRef.current = next;
    setSelected(next);
    onChange(next);
  };
  /** Neuen Eintrag in der verknüpften Datenbank anlegen und gleich verknüpfen. */
  const create = async (name: string) => {
    if (!dbId) return;
    try {
      const { id } = await api<{ id: string }>(`/api/databases/${dbId}/rows`, {
        method: 'POST',
        body: { title: name },
      });
      setCreated((l) => [...l, { id, name }]);
      commit([...selectedRef.current, id]);
      void qc.invalidateQueries({ queryKey: dbKeys.titles(dbId) });
      void qc.invalidateQueries({ queryKey: dbKeys.db(dbId), exact: true });
      toast(
        t.db.relationCreated(name),
        wsId
          ? {
              label: t.db.relationOpen,
              run: () =>
                void navigate({ to: '/w/$id/seite/$pageId', params: { id: wsId, pageId: id } }),
            }
          : undefined,
      );
    } catch (e) {
      toast(errorText(e));
    }
  };
  return (
    <PickList
      anchor={anchor}
      onClose={onClose}
      placeholder={dbId ? t.db.relationSearchOrCreate : t.db.relationSearch}
      selected={selected}
      options={options}
      multi
      empty={t.db.relationNone}
      onToggle={(id) =>
        commit(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])
      }
      onCreate={dbId ? (name) => void create(name) : undefined}
      createLabel={t.db.relationCreate}
      render={(o, onRemove) =>
        onRemove ? (
          <Chip name={o.name} onRemove={onRemove} />
        ) : (
          <span className="ref plain">
            <ArrowUpRight size={12} />
            {o.name}
          </span>
        )
      }
    />
  );
}

const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Zeitraum: Beginn und Ende. */
function DateRangeEditor({ field, row, anchor, onClose, onChange }: EditorProps) {
  const c = row.cells[field.id];
  const [start, setStart] = useState(c?.t === 'date' ? c.v.slice(0, 10) : '');
  const [end, setEnd] = useState(c?.t === 'date' ? (c.end ?? c.v).slice(0, 10) : '');
  const save = (a: string, b: string) => {
    setStart(a);
    setEnd(b);
    if (!a && !b) onChange(null);
    else if (a && b) onChange(`${a}/${b}`);
    else onChange(a || b);
  };
  const today = new Date();
  const days = (n: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() + n);
    return isoDay(d);
  };
  return (
    <Floating anchor={anchor} onClose={onClose} width={300} className="pad-pop range-pop">
      <div className="range-fields">
        <label>
          <span>{t.db.rangeStart}</span>
          <input
            autoFocus
            className="input sm"
            type="date"
            value={start}
            onChange={(e) => {
              const a = e.target.value;
              save(a, end && a > end ? a : end || a);
            }}
          />
        </label>
        <label>
          <span>{t.db.rangeEnd}</span>
          <input
            className="input sm"
            type="date"
            value={end}
            min={start || undefined}
            onChange={(e) => save(start || e.target.value, e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onClose()}
          />
        </label>
      </div>
      <div className="pop-actions">
        <button className="btn ghost sm" onClick={() => save(days(0), days(6))}>
          {t.db.timeline.scales.woche}
        </button>
        <button className="btn ghost sm" onClick={() => save(days(0), days(29))}>
          {t.db.timeline.scales.monat}
        </button>
        <button
          className="btn ghost sm"
          onClick={() => (save('', ''), onClose())}
          disabled={!start && !end}
        >
          {t.db.clear}
        </button>
      </div>
    </Floating>
  );
}

/** Erwähnung: Personen und Seiten/Einträge suchen und wählen. */
function MentionEditor({ field, row, anchor, onClose, onChange }: EditorProps) {
  const c = row.cells[field.id];
  const [selected, setSelected] = useState(c?.t === 'mentions' ? c.v : []);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const { data = [], isFetching } = useMentionOptions(row.id, q);
  const items = matchOptions(data, q).filter((o) => !selected.some((s) => s.key === o.key));
  const commit = (next: typeof selected) => {
    setSelected(next);
    onChange(next.map((s) => s.key));
  };
  const pick = (i: number) => {
    const o = items[i];
    if (!o) return;
    commit([
      ...selected,
      {
        key: o.key,
        kind: o.kind,
        id: o.id,
        name: o.name,
        icon: o.icon,
        workspaceId: o.workspaceId,
      },
    ]);
    setQ('');
    setActive(0);
  };
  return (
    <Floating anchor={anchor} onClose={onClose} width={320} className="pick">
      <div className="pick-head">
        {selected.map((r) => (
          <Chip
            key={r.key}
            name={r.kind === 'person' ? `@${r.name}` : r.name}
            onRemove={() => commit(selected.filter((s) => s.key !== r.key))}
          />
        ))}
        <input
          autoFocus
          className="pick-input"
          placeholder={selected.length ? '' : t.db.mentionSearch}
          value={q}
          onChange={(e) => (setQ(e.target.value), setActive(0))}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown')
              (e.preventDefault(), setActive((a) => Math.min(a + 1, items.length - 1)));
            if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(a - 1, 0)));
            if (e.key === 'Enter') (e.preventDefault(), pick(active));
            if (e.key === 'Backspace' && !q && selected.length) commit(selected.slice(0, -1));
          }}
        />
      </div>
      <div className="pick-list">
        <MentionList
          items={items}
          active={active}
          loading={isFetching}
          onPick={(o) => pick(items.indexOf(o))}
          onHover={setActive}
        />
      </div>
    </Floating>
  );
}

/** Bild: hochladen, ersetzen, entfernen. Die Datei gehört zum Eintrag. */
function ImageEditor({ field, row, anchor, onClose, onChange }: EditorProps) {
  const c = row.cells[field.id];
  const current = c?.t === 'image' ? c.v : null;
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith('image/')) return toast(t.db.imageOnly);
    setBusy(true);
    try {
      const up = await uploadFile(row.id, f);
      onChange(up.id);
      onClose();
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Floating anchor={anchor} onClose={onClose} width={240} className="menu-pop image-editor">
      {current && (
        <img
          className="image-editor-preview"
          src={`/api/files/${current}`}
          alt={field.name}
          title={t.lightbox.enlarge}
          onClick={() => openLightbox([{ src: `/api/files/${current}`, alt: field.name }])}
        />
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => void pick(e.target.files?.[0])}
      />
      <button className="item" disabled={busy} onClick={() => input.current?.click()}>
        <Upload size={14} />
        {current ? t.db.imageReplace : t.db.imageUpload}
      </button>
      {current && (
        <button className="item danger" onClick={() => (onChange(null), onClose())}>
          <Trash2 size={14} />
          {t.db.imageRemove}
        </button>
      )}
      <div className="pop-meta">{t.db.imageHint}</div>
    </Floating>
  );
}

export function CellEditor(props: EditorProps) {
  switch (props.field.type) {
    case 'date':
      return <DateEditor {...props} />;
    case 'dateRange':
      return <DateRangeEditor {...props} />;
    case 'week':
      return <WeekEditor {...props} />;
    case 'mention':
      return <MentionEditor {...props} />;
    case 'select':
    case 'multiSelect':
      return <SelectEditor {...props} />;
    case 'person':
      return <PersonEditor {...props} />;
    case 'relation':
      return <RelationEditor {...props} />;
    case 'image':
      return <ImageEditor {...props} />;
    default:
      return <TextEditor {...props} />;
  }
}
