import {
  addWeeks,
  currentWeek,
  formatWeek,
  formatWeekRange,
  type Choice,
  type RefOptionDto,
} from '@team-app/shared';
import {
  CalendarDays,
  CalendarRange,
  Check,
  ChevronDown,
  FolderKanban,
  Search,
  SignalHigh,
  SignalLow,
  SignalMedium,
  SignalZero,
  UserRound,
  X,
} from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { t } from '../../i18n';
import { avatarColor, initials } from '../../lib/workspace';
import { Floating } from '../database/Floating';

/*
 * Eigenschaften einer Aufgabe als Pillen: gleich im Aufgaben-Fenster und oben auf der
 * Aufgabe selbst (Status, Priorität, Zuständig, Fällig, KW, Projekt).
 */

/** Status als Kreis: leer (offen), halb (in Arbeit), gestrichelt (wartet), Haken (erledigt). */
export function StatusIcon({ status, size = 14 }: { status: string | null; size?: number }) {
  const s = status ?? 'offen';
  return (
    <svg
      className={`st-icon st-${s}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden
      fill="none"
    >
      {s === 'erledigt' ? (
        <>
          <circle cx="8" cy="8" r="7" fill="currentColor" />
          <path
            d="M5 8.2l2 2 4-4.2"
            stroke="var(--s1)"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : s === 'wartet' ? (
        <circle
          cx="8"
          cy="8"
          r="6.25"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray="2.6 2.1"
        />
      ) : (
        <>
          <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
          {s === 'arbeit' && <path d="M8 3.5a4.5 4.5 0 0 1 0 9z" fill="currentColor" />}
        </>
      )}
    </svg>
  );
}

const PRIO_ICON: Record<string, typeof SignalHigh> = {
  hoch: SignalHigh,
  mittel: SignalMedium,
  niedrig: SignalLow,
};
export function PrioIcon({ prio, size = 14 }: { prio: string | null; size?: number }) {
  const Icon = (prio && PRIO_ICON[prio]) || SignalZero;
  return <Icon size={size} className={`prio-icon prio-${prio ?? 'none'}`} aria-hidden />;
}

export function Avatars({ people, max = 3 }: { people: RefOptionDto[]; max?: number }) {
  return (
    <span className="tp-avs">
      {people.slice(0, max).map((p) => (
        <span key={p.id} className="av xs" style={{ background: avatarColor(p.id) }} title={p.name}>
          {initials(p.name)}
        </span>
      ))}
    </span>
  );
}

/** Datum kurz: „Heute“, „Morgen“, „Fr 9. Jan.“ */
export function shortDate(day: string) {
  const d = new Date(`${day}T12:00:00`);
  const today = new Date();
  today.setHours(12, 0, 0, 0);
  const diff = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  if (diff === 0) return t.taskComposer.today;
  if (diff === 1) return t.taskComposer.tomorrow;
  if (diff === -1) return t.taskComposer.yesterday;
  return d.toLocaleDateString('de-DE', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}),
  });
}
const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const isOverdue = (day: string | null, done = false) =>
  !done && !!day && day < isoDay(new Date());

/** Knopf einer Eigenschaft mit Menü darunter. */
function Pill({
  label,
  icon,
  empty,
  title,
  disabled,
  className = '',
  width = 240,
  children,
}: {
  label: ReactNode;
  icon: ReactNode;
  empty?: boolean;
  title: string;
  disabled?: boolean;
  className?: string;
  width?: number;
  children: (close: () => void) => ReactNode;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  // Nur lesen: leere Eigenschaften weglassen.
  if (disabled && empty) return null;
  return (
    <>
      <button
        type="button"
        className={`tpill${empty ? ' tp-empty' : ''}${anchor ? ' on' : ''} ${className}`}
        title={title}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        disabled={disabled}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        {icon}
        <span className="tpill-label">{label}</span>
        {!disabled && <ChevronDown size={12} className="tpill-chev" aria-hidden />}
      </button>
      {anchor && (
        <Floating
          anchor={anchor}
          onClose={() => setAnchor(null)}
          width={width}
          className="menu-pop tp-menu"
        >
          {children(() => setAnchor(null))}
        </Floating>
      )}
    </>
  );
}

/** Auswahlliste mit Suche (Personen, Projekte). */
function SearchList({
  options,
  selected,
  multi,
  placeholder,
  empty,
  onToggle,
  render,
}: {
  options: RefOptionDto[];
  selected: string[];
  multi?: boolean;
  placeholder: string;
  empty: string;
  onToggle: (id: string) => void;
  render: (o: RefOptionDto) => ReactNode;
}) {
  const [q, setQ] = useState('');
  const [index, setIndex] = useState(0);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const hits = s ? options.filter((o) => o.name.toLowerCase().includes(s)) : options;
    // Ausgewählte zuerst.
    return [...hits].sort(
      (a, b) => Number(selected.includes(b.id)) - Number(selected.includes(a.id)),
    );
  }, [q, options, selected]);
  return (
    <div className="tp-search">
      <div className="tp-search-in">
        <Search size={13} aria-hidden />
        <input
          autoFocus
          value={q}
          placeholder={placeholder}
          onChange={(e) => (setQ(e.target.value), setIndex(0))}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') setIndex((i) => Math.min(i + 1, list.length - 1));
            else if (e.key === 'ArrowUp') setIndex((i) => Math.max(i - 1, 0));
            else if (e.key === 'Enter' && list[index]) onToggle(list[index].id);
            else return;
            e.preventDefault();
          }}
        />
      </div>
      <div className="tp-list" role="listbox" aria-multiselectable={multi}>
        {list.map((o, i) => {
          const on = selected.includes(o.id);
          return (
            <button
              key={o.id}
              type="button"
              role="option"
              aria-selected={on}
              className={`item tp-opt${i === index ? ' hi' : ''}`}
              onMouseEnter={() => setIndex(i)}
              onClick={() => onToggle(o.id)}
            >
              {multi && (
                <span className={`tp-check${on ? ' on' : ''}`}>{on && <Check size={11} />}</span>
              )}
              {render(o)}
              {!multi && on && <Check size={14} className="tp-tick" />}
            </button>
          );
        })}
        {!list.length && <div className="tp-none">{empty}</div>}
      </div>
    </div>
  );
}

function ChoiceList({
  choices,
  value,
  icon,
  onPick,
  clear,
}: {
  choices: Choice[];
  value: string | null;
  icon: (id: string) => ReactNode;
  onPick: (id: string | null) => void;
  clear?: string;
}) {
  return (
    <div className="tp-list">
      {choices.map((c) => (
        <button
          key={c.id}
          type="button"
          className={`item tp-opt${c.id === value ? ' sel' : ''}`}
          onClick={() => onPick(c.id)}
        >
          {icon(c.id)}
          <span>{c.name}</span>
          {c.id === value && <Check size={14} className="tp-tick" />}
        </button>
      ))}
      {clear && value && (
        <>
          <hr />
          <button type="button" className="item tp-opt" onClick={() => onPick(null)}>
            <X size={14} />
            <span>{clear}</span>
          </button>
        </>
      )}
    </div>
  );
}

const nameOf = (choices: Choice[], id: string | null) => choices.find((c) => c.id === id)?.name;

export function StatusPill(p: {
  choices: Choice[];
  value: string | null;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <Pill
      title={t.taskComposer.status}
      disabled={p.disabled}
      icon={<StatusIcon status={p.value} />}
      label={nameOf(p.choices, p.value) ?? t.taskComposer.status}
      className={`st-pill st-${p.value ?? 'offen'}`}
      width={200}
    >
      {(close) => (
        <ChoiceList
          choices={p.choices}
          value={p.value}
          icon={(id) => <StatusIcon status={id} />}
          onPick={(v) => (v && p.onChange(v), close())}
        />
      )}
    </Pill>
  );
}

export function PrioPill(p: {
  choices: Choice[];
  value: string | null;
  onChange: (v: string | null) => void;
  disabled?: boolean;
}) {
  return (
    <Pill
      title={t.taskComposer.prio}
      disabled={p.disabled}
      empty={!p.value}
      icon={<PrioIcon prio={p.value} />}
      label={nameOf(p.choices, p.value) ?? t.taskComposer.prio}
      width={200}
    >
      {(close) => (
        <ChoiceList
          choices={p.choices}
          value={p.value}
          icon={(id) => <PrioIcon prio={id} />}
          clear={t.taskComposer.noPrio}
          onPick={(v) => (p.onChange(v), close())}
        />
      )}
    </Pill>
  );
}

export function PeoplePill(p: {
  people: RefOptionDto[];
  value: string[];
  /** Namen von Personen, die nicht (mehr) in der Liste stehen. */
  known?: RefOptionDto[];
  onChange: (v: string[]) => void;
  disabled?: boolean;
}) {
  const all = useMemo(() => {
    const m = new Map(p.people.map((x) => [x.id, x]));
    for (const k of p.known ?? []) if (!m.has(k.id)) m.set(k.id, k);
    return [...m.values()];
  }, [p.people, p.known]);
  const chosen = p.value.map((id) => all.find((x) => x.id === id) ?? { id, name: '–' });
  const label =
    chosen.length === 0
      ? t.taskComposer.assignees
      : chosen.length === 1
        ? chosen[0]!.name
        : t.taskComposer.people(chosen.length);
  return (
    <Pill
      title={t.taskComposer.assignees}
      disabled={p.disabled}
      empty={!chosen.length}
      icon={chosen.length ? <Avatars people={chosen} /> : <UserRound size={14} aria-hidden />}
      label={label}
      width={260}
    >
      {() => (
        <SearchList
          multi
          options={all}
          selected={p.value}
          placeholder={t.taskComposer.addAssignees}
          empty={t.db.relationNone}
          onToggle={(id) =>
            p.onChange(p.value.includes(id) ? p.value.filter((x) => x !== id) : [...p.value, id])
          }
          render={(o) => (
            <>
              <span className="av xs" style={{ background: avatarColor(o.id) }}>
                {initials(o.name)}
              </span>
              <span className="tp-name">{o.name}</span>
            </>
          )}
        />
      )}
    </Pill>
  );
}

const plusDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return isoDay(d);
};
const nextMonday = () => {
  const d = new Date();
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
  return isoDay(d);
};
const friday = () => {
  const d = new Date();
  d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7));
  return isoDay(d);
};

export function DuePill(p: {
  value: string | null;
  done?: boolean;
  onChange: (v: string | null) => void;
  disabled?: boolean;
}) {
  const quick: [string, string][] = [
    [t.taskComposer.today, plusDays(0)],
    [t.taskComposer.tomorrow, plusDays(1)],
    [t.taskComposer.friday, friday()],
    [t.taskComposer.nextMonday, nextMonday()],
  ];
  return (
    <Pill
      title={t.taskComposer.due}
      disabled={p.disabled}
      empty={!p.value}
      className={isOverdue(p.value, p.done) ? 'late' : ''}
      icon={<CalendarDays size={14} aria-hidden />}
      label={p.value ? shortDate(p.value) : t.taskComposer.due}
      width={220}
    >
      {(close) => (
        <div className="tp-list">
          {quick.map(([label, day]) => (
            <button
              key={label}
              type="button"
              className={`item tp-opt${p.value === day ? ' sel' : ''}`}
              onClick={() => (p.onChange(day), close())}
            >
              <span>{label}</span>
              <small className="tp-hint">{shortDate(day) === label ? '' : shortDate(day)}</small>
            </button>
          ))}
          <hr />
          <label className="tp-date">
            <span>{t.taskComposer.pickDate}</span>
            <input
              type="date"
              className="input"
              value={p.value ?? ''}
              onChange={(e) => p.onChange(e.target.value || null)}
            />
          </label>
          {p.value && (
            <button
              type="button"
              className="item tp-opt"
              onClick={() => (p.onChange(null), close())}
            >
              <X size={14} />
              <span>{t.taskComposer.noDue}</span>
            </button>
          )}
        </div>
      )}
    </Pill>
  );
}

export function WeekPill(p: {
  value: string | null;
  /** Woche, die ohne Auswahl gilt (z. B. aus der Fälligkeit). */
  auto?: string;
  onChange: (v: string | null) => void;
  disabled?: boolean;
  allowAuto?: boolean;
}) {
  const now = currentWeek();
  const weeks = Array.from({ length: 6 }, (_, i) => addWeeks(now, i));
  const shown = p.value ?? p.auto ?? null;
  return (
    <Pill
      title={t.taskComposer.week}
      disabled={p.disabled}
      empty={!p.value}
      icon={<CalendarRange size={14} aria-hidden />}
      label={shown ? formatWeek(shown) : t.taskComposer.week}
      width={240}
    >
      {(close) => (
        <div className="tp-list">
          {p.allowAuto && (
            <button
              type="button"
              className={`item tp-opt${!p.value ? ' sel' : ''}`}
              onClick={() => (p.onChange(null), close())}
            >
              <span>{t.taskComposer.weekAuto}</span>
            </button>
          )}
          {weeks.map((w, i) => (
            <button
              key={w}
              type="button"
              className={`item tp-opt${p.value === w ? ' sel' : ''}`}
              onClick={() => (p.onChange(w), close())}
            >
              <span>{formatWeek(w)}</span>
              <small className="tp-hint">
                {i === 0 ? t.weeks.thisWeek : i === 1 ? t.weeks.nextWeek : formatWeekRange(w)}
              </small>
            </button>
          ))}
          {!p.allowAuto && p.value && (
            <>
              <hr />
              <button
                type="button"
                className="item tp-opt"
                onClick={() => (p.onChange(null), close())}
              >
                <X size={14} />
                <span>{t.taskComposer.noWeek}</span>
              </button>
            </>
          )}
        </div>
      )}
    </Pill>
  );
}

export function ProjectPill(p: {
  projects: RefOptionDto[];
  value: string | null;
  known?: RefOptionDto | null;
  onChange: (v: string | null) => void;
  disabled?: boolean;
}) {
  const name =
    p.projects.find((x) => x.id === p.value)?.name ?? (p.value ? p.known?.name : undefined);
  return (
    <Pill
      title={t.taskComposer.project}
      disabled={p.disabled}
      empty={!p.value}
      icon={<FolderKanban size={14} aria-hidden />}
      label={name || t.taskComposer.project}
      width={280}
    >
      {(close) => (
        <SearchList
          options={p.projects}
          selected={p.value ? [p.value] : []}
          placeholder={t.taskComposer.findProject}
          empty={t.db.relationNone}
          onToggle={(id) => (p.onChange(id === p.value ? null : id), close())}
          render={(o) => <span className="tp-name">{o.name || t.db.untitled}</span>}
        />
      )}
    </Pill>
  );
}
