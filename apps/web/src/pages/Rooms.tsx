import type { BookingDto, ResourceDto, ResourceKind } from '@team-app/shared';
import {
  ChevronLeft,
  ChevronRight,
  DoorOpen,
  List,
  Plus,
  Printer,
  Settings2,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { ModeSwitch } from '../components/ModeSwitch';
import { useWorkspace } from '../components/Shell';
import { t } from '../i18n';
import { errorText } from '../lib/api';
import { hhmm, startOfDay, toIsoLocal } from '../lib/calendar';
import { useMe } from '../lib/queries';
import { useBookings, useResources, useRoomActions } from '../lib/rooms';
import { addDays, fromIso, iso, isoWeek, monday } from '../lib/times';
import { toast } from '../lib/toast';
import { avatarColor, initials } from '../lib/workspace';
import { confirmAction } from '../lib/confirm';

type Tab = 'tag' | 'meine' | 'verwalten';
const TAB_KEY = 'raeume-tab';
/** Sichtbare Stunden im Tagesplan. */
const FIRST = 7;
const LAST = 21;
const SPAN = LAST - FIRST;

const dayFmt = new Intl.DateTimeFormat('de-DE', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const shortFmt = new Intl.DateTimeFormat('de-DE', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const kindIcon: Record<ResourceKind, LucideIcon> = { raum: DoorOpen, geraet: Printer };

type Editing = {
  booking?: BookingDto;
  resourceId?: string;
  start?: Date;
} | null;

/** Räume und Geräte: Tagesplan, eigene Buchungen, Liste pflegen. */
export function RoomsPage() {
  const { current } = useWorkspace();
  const { data: me } = useMe();
  const manages = (me?.workspaces ?? []).some((w) => w.role === 'admin');
  const [tab, setTab] = useState<Tab>(() => {
    try {
      return (localStorage.getItem(TAB_KEY) as Tab) || 'tag';
    } catch {
      return 'tag';
    }
  });
  const select = (v: Tab) => {
    setTab(v);
    try {
      localStorage.setItem(TAB_KEY, v);
    } catch {
      /* egal */
    }
  };
  const [editing, setEditing] = useState<Editing>(null);
  useEffect(() => {
    document.title = `${t.rooms.title} · ${t.app.name}`;
    return () => void (document.title = t.app.name);
  }, []);

  const tabs: { key: Tab; label: string; icon: LucideIcon }[] = [
    { key: 'tag', label: t.rooms.plan, icon: DoorOpen },
    { key: 'meine', label: t.rooms.mine, icon: List },
    ...(manages ? [{ key: 'verwalten' as Tab, label: t.rooms.manage, icon: Settings2 }] : []),
  ];
  const active = tabs.some((x) => x.key === tab) ? tab : 'tag';

  return (
    <article className="page page-db rooms">
      <div className="page-head module-head">
        <h1 className="page-title module-title">{t.rooms.title}</h1>
        <p className="module-sub">{t.rooms.sub}</p>
      </div>
      <div className="db-bar">
        <div className="db-views">
          {tabs.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              className={`db-tab${active === key ? ' on' : ''}`}
              onClick={() => select(key)}
            >
              <Icon size={14} />
              {label}
            </button>
          ))}
        </div>
        <div className="cal-actions">
          <button className="btn primary sm" onClick={() => setEditing({})}>
            <Plus />
            {t.rooms.book}
          </button>
        </div>
      </div>
      {active === 'tag' && <Plan onEdit={setEditing} />}
      {active === 'meine' && <Mine onEdit={setEditing} />}
      {active === 'verwalten' && <Manage />}
      {editing && (
        <BookingDialog
          editing={editing}
          defaultParty={current?.kind === 'partei' ? current.id : undefined}
          onClose={() => setEditing(null)}
        />
      )}
    </article>
  );
}

/* --------------------------------- Tag --------------------------------- */

type Mode = 'tag' | 'woche' | 'monat';
const MODE_KEY = 'raeume-ansicht';
const monthFmt = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' });
const dmFmt = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });
const wdFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'short' });

/** Belegung: Tag (Zeitstrahl), Woche oder Monat (Raster je Raum und Tag). */
function Plan({ onEdit }: { onEdit: (e: Editing) => void }) {
  const [mode, setModeState] = useState<Mode>(() => {
    try {
      const v = localStorage.getItem(MODE_KEY) as Mode | null;
      return v && ['tag', 'woche', 'monat'].includes(v) ? v : 'tag';
    } catch {
      return 'tag';
    }
  });
  const setMode = (m: Mode) => {
    setModeState(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      /* egal */
    }
  };
  const [day, setDay] = useState(() => startOfDay(new Date()));
  const now = startOfDay(new Date());
  const weekStart = monday(day);
  const first = new Date(day.getFullYear(), day.getMonth(), 1);
  const days =
    mode === 'tag'
      ? [day]
      : mode === 'woche'
        ? Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
        : Array.from(
            { length: new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate() },
            (_, i) => addDays(first, i),
          );
  const isCurrent =
    days.some((d) => iso(d) === iso(now)) && (mode !== 'tag' || iso(day) === iso(now));
  const move = (n: number) =>
    setDay((d) =>
      mode === 'tag'
        ? addDays(d, n)
        : mode === 'woche'
          ? addDays(d, 7 * n)
          : new Date(d.getFullYear(), d.getMonth() + n, 1),
    );
  const [prevT, nextT] =
    mode === 'tag'
      ? [t.rooms.prevDay, t.rooms.nextDay]
      : mode === 'woche'
        ? [t.rooms.prevWeek, t.rooms.nextWeek]
        : [t.rooms.prevMonth, t.rooms.nextMonth];
  const last = days[days.length - 1]!;

  return (
    <>
      <div className="week-bar">
        <div className="week-nav">
          <button className="icon-btn" title={prevT} onClick={() => move(-1)}>
            <ChevronLeft />
          </button>
          <button className="icon-btn" title={nextT} onClick={() => move(1)}>
            <ChevronRight />
          </button>
          <span className="week-label">
            {mode === 'tag' && <b>{dayFmt.format(day)}</b>}
            {mode === 'woche' && (
              <>
                <b>{t.times.kw(isoWeek(weekStart))}</b>
                <span>
                  {dmFmt.format(weekStart)} – {dmFmt.format(last)} {last.getFullYear()}
                </span>
              </>
            )}
            {mode === 'monat' && <b>{monthFmt.format(first)}</b>}
          </span>
          {!isCurrent && (
            <button className="btn ghost sm" onClick={() => setDay(now)}>
              {mode === 'tag'
                ? t.rooms.today
                : mode === 'woche'
                  ? t.times.thisWeek
                  : t.times.thisMonth}
            </button>
          )}
        </div>
        <div className="report-tools">
          {mode === 'tag' && (
            <input
              type="date"
              className="input rm-date"
              value={iso(day)}
              aria-label={t.rooms.date}
              onChange={(e) => e.target.value && setDay(fromIso(e.target.value))}
            />
          )}
          <ModeSwitch mode={mode} onChange={setMode} />
        </div>
      </div>
      {mode === 'tag' ? (
        <Day day={day} onEdit={onEdit} />
      ) : (
        <Range
          days={days}
          dense={mode === 'monat'}
          onEdit={onEdit}
          onPick={(d) => {
            setDay(d);
            setMode('tag');
          }}
        />
      )}
    </>
  );
}

function Day({ day, onEdit }: { day: Date; onEdit: (e: Editing) => void }) {
  const { data: me } = useMe();
  const key = iso(day);
  const { data: resources = [] } = useResources();
  const { data: bookings = [] } = useBookings(key, key);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(id);
  }, []);

  const list = resources.filter((r) => r.active);
  const groups: [string, ResourceDto[]][] = [
    [t.rooms.rooms, list.filter((r) => r.kind === 'raum')],
    [t.rooms.devices, list.filter((r) => r.kind === 'geraet')],
  ];
  const multiWs = new Set(list.map((r) => r.workspaceId)).size > 1;
  const dayStart = day.getTime() + FIRST * 3600000;
  const pct = (d: Date) =>
    Math.min(100, Math.max(0, ((d.getTime() - dayStart) / (SPAN * 3600000)) * 100));
  const isToday = key === iso(now);
  const nowPct = pct(now);

  return (
    <>
      {!list.length ? (
        <p className="tt-empty rm-empty">{t.rooms.noResources}</p>
      ) : (
        <div className="rm-scroll">
          <div className="rm-plan">
            <div className="rm-row rm-head">
              <span className="rm-name" />
              <div className="rm-track">
                {Array.from({ length: SPAN + 1 }, (_, i) => (
                  <span key={i} className="rm-hour" style={{ left: `${(i / SPAN) * 100}%` }}>
                    {String(FIRST + i).padStart(2, '0')}
                  </span>
                ))}
              </div>
            </div>
            {groups.map(([label, rs]) =>
              rs.length ? (
                <section key={label} className="rm-group">
                  <div className="rm-glabel">{label}</div>
                  {rs.map((r) => {
                    const Icon = kindIcon[r.kind];
                    const own = bookings.filter(
                      (b) =>
                        b.resourceId === r.id &&
                        new Date(b.end).getTime() > day.getTime() &&
                        new Date(b.start).getTime() < addDays(day, 1).getTime(),
                    );
                    return (
                      <div key={r.id} className="rm-row">
                        <span className="rm-name">
                          <Icon size={15} />
                          <span>
                            <b>{r.name}</b>
                            {(r.location || multiWs) && (
                              <small>
                                {[r.location, multiWs ? r.workspaceName : '']
                                  .filter((x, i, a) => x && a.indexOf(x) === i)
                                  .join(' · ')}
                              </small>
                            )}
                          </span>
                        </span>
                        <div
                          className="rm-track"
                          onClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            const h = ((e.clientX - rect.left) / rect.width) * SPAN;
                            const mins = Math.floor(h * 2) * 30;
                            const start = new Date(day);
                            start.setHours(FIRST, mins, 0, 0);
                            onEdit({ resourceId: r.id, start });
                          }}
                        >
                          {Array.from({ length: SPAN - 1 }, (_, i) => (
                            <i
                              key={i}
                              className="rm-line"
                              style={{ left: `${((i + 1) / SPAN) * 100}%` }}
                            />
                          ))}
                          {own.map((b) => {
                            const s = new Date(b.start);
                            const en = new Date(b.end);
                            const left = pct(s);
                            const width = Math.max(pct(en) - left, 0.8);
                            const mine = b.user.id === me?.user.id;
                            const compact = en.getTime() - s.getTime() <= 75 * 60000;
                            return (
                              <button
                                key={b.id}
                                className={`rm-booking${mine ? ' mine' : ''}${compact ? ' compact' : ''}`}
                                style={{ left: `${left}%`, width: `${width}%` }}
                                title={`${hhmm(s)}–${hhmm(en)} · ${b.user.name}${b.party ? ` (${b.party.name})` : ''}${b.purpose ? `\n${b.purpose}` : ''}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (b.canEdit) onEdit({ booking: b });
                                }}
                              >
                                {!compact && (
                                  <span className="rm-b-time">
                                    {hhmm(s)}–{hhmm(en)}
                                  </span>
                                )}
                                <span className="rm-b-who">
                                  <span
                                    className="av sm"
                                    style={{ background: avatarColor(b.user.id) }}
                                  >
                                    {initials(b.user.name)}
                                  </span>
                                  {!compact && (
                                    <span className="rm-b-name">{b.purpose || b.user.name}</span>
                                  )}
                                </span>
                              </button>
                            );
                          })}
                          {isToday && nowPct > 0 && nowPct < 100 && (
                            <i className="rm-now" style={{ left: `${nowPct}%` }} />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </section>
              ) : null,
            )}
          </div>
        </div>
      )}
      {list.length > 0 && <p className="tt-hint">{t.rooms.hint}</p>}
    </>
  );
}

/** Woche/Monat: Zeile je Raum, Spalte je Tag. Woche mit Buchungen, Monat als Belegungsbalken. */
function Range({
  days,
  dense,
  onEdit,
  onPick,
}: {
  days: Date[];
  dense: boolean;
  onEdit: (e: Editing) => void;
  onPick: (d: Date) => void;
}) {
  const { data: me } = useMe();
  const from = iso(days[0]!);
  const to = iso(days[days.length - 1]!);
  const { data: resources = [] } = useResources();
  const { data: bookings = [] } = useBookings(from, to);
  const today = iso(new Date());
  const list = resources.filter((r) => r.active);
  const groups: [string, ResourceDto[]][] = [
    [t.rooms.rooms, list.filter((r) => r.kind === 'raum')],
    [t.rooms.devices, list.filter((r) => r.kind === 'geraet')],
  ];
  const multiWs = new Set(list.map((r) => r.workspaceId)).size > 1;
  const byCell = new Map<string, BookingDto[]>();
  for (const b of bookings) {
    const k = `${b.resourceId}|${iso(new Date(b.start))}`;
    byCell.set(k, [...(byCell.get(k) ?? []), b]);
  }
  const cols = { gridTemplateColumns: `var(--rm-name-w) repeat(${days.length}, minmax(0, 1fr))` };
  const we = (d: Date) => d.getDay() === 0 || d.getDay() === 6;
  const tip = (b: BookingDto) =>
    `${hhmm(new Date(b.start))}–${hhmm(new Date(b.end))} · ${b.user.name}${b.party ? ` (${b.party.name})` : ''}${b.purpose ? ` · ${b.purpose}` : ''}`;

  if (!list.length) return <p className="tt-empty rm-empty">{t.rooms.noResources}</p>;
  return (
    <>
      <div className="rm-scroll">
        <div className={`rm-grid${dense ? ' dense' : ''}`}>
          <div className="rm-grow rm-ghead" style={cols}>
            <span className="rm-name" />
            {days.map((d) => (
              <button
                key={iso(d)}
                className={`rm-dh${we(d) ? ' we' : ''}${iso(d) === today ? ' today' : ''}`}
                onClick={() => onPick(d)}
                title={dayFmt.format(d)}
              >
                <span className="rm-dh-wd">
                  {dense ? wdFmt.format(d).slice(0, 2) : wdFmt.format(d).replace('.', '')}
                </span>
                <span className="rm-dh-n">{dense ? d.getDate() : dmFmt.format(d)}</span>
              </button>
            ))}
          </div>
          {groups.map(([label, rs]) =>
            rs.length ? (
              <section key={label} className="rm-group">
                <div className="rm-glabel">{label}</div>
                {rs.map((r) => {
                  const Icon = kindIcon[r.kind];
                  return (
                    <div key={r.id} className="rm-grow" style={cols}>
                      <span className="rm-name">
                        <Icon size={15} />
                        <span>
                          <b>{r.name}</b>
                          {(r.location || multiWs) && !dense && (
                            <small>
                              {[r.location, multiWs ? r.workspaceName : '']
                                .filter((x, i, a) => x && a.indexOf(x) === i)
                                .join(' · ')}
                            </small>
                          )}
                        </span>
                      </span>
                      {days.map((d) => {
                        const k = iso(d);
                        const own = (byCell.get(`${r.id}|${k}`) ?? []).sort((a, b) =>
                          a.start.localeCompare(b.start),
                        );
                        const cls = `rm-gcell${we(d) ? ' we' : ''}${k === today ? ' today' : ''}`;
                        if (dense) {
                          // Belegung 07–21 Uhr als senkrechter Balken.
                          const base = d.getTime() + FIRST * 3600000;
                          const pos = (x: Date) =>
                            Math.min(
                              100,
                              Math.max(0, ((x.getTime() - base) / (SPAN * 3600000)) * 100),
                            );
                          return (
                            <button
                              key={k}
                              className={cls}
                              title={
                                own.length
                                  ? `${dayFmt.format(d)}\n${own.map(tip).join('\n')}`
                                  : `${dayFmt.format(d)} · ${t.rooms.free}`
                              }
                              onClick={() => onPick(d)}
                            >
                              <span className="rm-occ">
                                {own.map((b) => {
                                  const top = pos(new Date(b.start));
                                  const h = Math.max(pos(new Date(b.end)) - top, 3);
                                  return (
                                    <i
                                      key={b.id}
                                      className={b.user.id === me?.user.id ? 'mine' : ''}
                                      style={{ top: `${top}%`, height: `${h}%` }}
                                    />
                                  );
                                })}
                              </span>
                            </button>
                          );
                        }
                        return (
                          <div
                            key={k}
                            className={cls}
                            onClick={() => {
                              const start = new Date(d);
                              start.setHours(9, 0, 0, 0);
                              onEdit({ resourceId: r.id, start });
                            }}
                          >
                            {own.map((b) => (
                              <button
                                key={b.id}
                                className={`rm-chip${b.user.id === me?.user.id ? ' mine' : ''}`}
                                title={tip(b)}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (b.canEdit) onEdit({ booking: b });
                                }}
                              >
                                <span className="rm-chip-time">
                                  {hhmm(new Date(b.start))}–{hhmm(new Date(b.end))}
                                </span>
                                <span className="rm-chip-who">
                                  <span
                                    className="av sm"
                                    style={{ background: avatarColor(b.user.id) }}
                                  >
                                    {initials(b.user.name)}
                                  </span>
                                  <span className="rm-chip-name">{b.purpose || b.user.name}</span>
                                </span>
                              </button>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </section>
            ) : null,
          )}
        </div>
      </div>
      <p className="tt-hint">{dense ? t.rooms.monthHint : t.rooms.weekHint}</p>
    </>
  );
}

/* --------------------------- Meine Buchungen --------------------------- */

function Mine({ onEdit }: { onEdit: (e: Editing) => void }) {
  const { data: me } = useMe();
  const today = startOfDay(new Date());
  const from = iso(today);
  const to = iso(addDays(today, 90));
  const { data: resources = [] } = useResources();
  const { data: bookings = [] } = useBookings(from, to);
  const byId = new Map(resources.map((r) => [r.id, r]));
  const now = Date.now();
  const mine = bookings.filter((b) => b.user.id === me?.user.id && new Date(b.end).getTime() > now);
  const days = [...new Set(mine.map((b) => iso(new Date(b.start))))];

  if (!mine.length) return <p className="tt-empty rm-empty">{t.rooms.noMine}</p>;
  return (
    <div className="rm-mine">
      {days.map((d) => (
        <section key={d}>
          <h3 className="rm-mine-day">{shortFmt.format(fromIso(d))}</h3>
          <ul>
            {mine
              .filter((b) => iso(new Date(b.start)) === d)
              .map((b) => {
                const r = byId.get(b.resourceId);
                const Icon = r ? kindIcon[r.kind] : DoorOpen;
                return (
                  <li key={b.id}>
                    <button className="rm-mine-row" onClick={() => onEdit({ booking: b })}>
                      <time>
                        {hhmm(new Date(b.start))}–{hhmm(new Date(b.end))}
                      </time>
                      <span className="rm-mine-res">
                        <Icon size={14} />
                        {r?.name ?? '–'}
                      </span>
                      <span className="rm-mine-purpose">{b.purpose}</span>
                      {b.party && <span className="rm-mine-party">{b.party.name}</span>}
                    </button>
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/* ------------------------------- Verwalten ------------------------------- */

function Manage() {
  const { data: me } = useMe();
  const { data: resources = [] } = useResources();
  const actions = useRoomActions();
  const admin = (me?.workspaces ?? []).filter((w) => w.role === 'admin');
  const [draft, setDraft] = useState<Record<string, { name: string; kind: ResourceKind }>>({});

  return (
    <div className="acts rm-manage">
      <p className="tt-hint">{t.rooms.manageHint}</p>
      {admin.map((w) => {
        const list = resources.filter((r) => r.workspaceId === w.id);
        const d = draft[w.id] ?? { name: '', kind: 'raum' as ResourceKind };
        return (
          <section key={w.id} className="rm-ws">
            <h3 className="rm-mine-day">{w.name}</h3>
            <ul className="acts-list">
              {list.map((r) => (
                <li key={r.id} className={r.active ? '' : 'off'}>
                  <select
                    className="select sm rm-kind"
                    value={r.kind}
                    aria-label={t.rooms.resource}
                    onChange={(e) =>
                      actions.updateResource.mutate({
                        id: r.id,
                        kind: e.target.value as ResourceKind,
                      })
                    }
                  >
                    <option value="raum">{t.rooms.kinds.raum}</option>
                    <option value="geraet">{t.rooms.kinds.geraet}</option>
                  </select>
                  <input
                    className="acts-name"
                    defaultValue={r.name}
                    aria-label={t.rooms.name}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v && v !== r.name) actions.updateResource.mutate({ id: r.id, name: v });
                      else e.target.value = r.name;
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                  />
                  <input
                    className="acts-name rm-loc"
                    defaultValue={r.location}
                    placeholder={t.rooms.location}
                    aria-label={t.rooms.location}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v !== r.location)
                        actions.updateResource.mutate({ id: r.id, location: v });
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                  />
                  <label className="acts-active">
                    <input
                      type="checkbox"
                      checked={r.active}
                      onChange={(e) =>
                        actions.updateResource.mutate({ id: r.id, active: e.target.checked })
                      }
                    />
                    {t.rooms.active}
                  </label>
                  <button
                    className="icon-btn sm"
                    title={t.rooms.remove}
                    onClick={async () => {
                      const ok = await confirmAction({
                        title: t.confirm.resource(r.name),
                        text: t.confirm.resourceText,
                        confirm: t.confirm.delete,
                        danger: true,
                      });
                      if (!ok) return;
                      const res = await actions.removeResource.mutateAsync(r.id);
                      if (res.deactivated) toast(t.rooms.deactivated);
                    }}
                  >
                    <Trash2 />
                  </button>
                </li>
              ))}
            </ul>
            <form
              className="acts-add"
              onSubmit={(e) => {
                e.preventDefault();
                if (!d.name.trim()) return;
                actions.addResource.mutate({ ws: w.id, name: d.name.trim(), kind: d.kind });
                setDraft((x) => ({ ...x, [w.id]: { ...d, name: '' } }));
              }}
            >
              <Plus size={14} />
              <input
                value={d.name}
                placeholder={t.rooms.newResource}
                onChange={(e) =>
                  setDraft((x) => ({ ...x, [w.id]: { ...d, name: e.target.value } }))
                }
              />
              <select
                className="select sm rm-kind"
                value={d.kind}
                aria-label={t.rooms.resource}
                onChange={(e) =>
                  setDraft((x) => ({
                    ...x,
                    [w.id]: { ...d, kind: e.target.value as ResourceKind },
                  }))
                }
              >
                <option value="raum">{t.rooms.kinds.raum}</option>
                <option value="geraet">{t.rooms.kinds.geraet}</option>
              </select>
            </form>
          </section>
        );
      })}
    </div>
  );
}

/* -------------------------------- Dialog -------------------------------- */

function BookingDialog({
  editing,
  defaultParty,
  onClose,
}: {
  editing: NonNullable<Editing>;
  defaultParty?: string;
  onClose: () => void;
}) {
  const { data: me } = useMe();
  const { data: resources = [] } = useResources();
  const actions = useRoomActions();
  const b = editing.booking;
  const parties = (me?.workspaces ?? []).filter((w) => w.kind === 'partei');

  const init = useMemo(() => {
    const now = new Date();
    const start = b
      ? new Date(b.start)
      : (editing.start ??
        new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1));
    const end = b ? new Date(b.end) : new Date(start.getTime() + 3600000);
    return {
      resourceId: b?.resourceId ?? editing.resourceId ?? '',
      day: iso(start),
      from: hhmm(start),
      to: hhmm(end),
      purpose: b?.purpose ?? '',
      partyId: b?.party?.id ?? defaultParty ?? parties[0]?.id ?? '',
    };
  }, []);
  const [f, setF] = useState(init);
  const [error, setError] = useState('');
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const options = resources.filter((r) => r.active || r.id === f.resourceId);
  useEffect(() => {
    if (!f.resourceId && options[0]) set('resourceId', options[0].id);
  }, [options.length]);

  const save = async () => {
    setError('');
    const start = toIsoLocal(f.day, f.from);
    const end = toIsoLocal(f.day, f.to);
    if (new Date(end) <= new Date(start)) return setError('Das Ende muss nach dem Beginn liegen.');
    try {
      await actions.saveBooking.mutateAsync({
        id: b?.id,
        resourceId: f.resourceId,
        start,
        end,
        purpose: f.purpose,
        partyId: f.partyId || null,
      });
      onClose();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const remove = async () => {
    if (!b) return;
    if (
      !(await confirmAction({
        title: t.confirm.booking,
        text: t.confirm.irreversible,
        confirm: t.confirm.delete,
        danger: true,
      }))
    )
      return;
    await actions.removeBooking.mutateAsync(b.id);
    toast(t.rooms.deleted, undefined, 2500);
    onClose();
  };
  const own = !b || b.user.id === me?.user.id;

  return (
    <Dialog
      title={b ? t.rooms.editBooking : t.rooms.newBooking}
      onClose={onClose}
      foot={
        <>
          {b && (
            <button className="btn ghost sm danger cal-del" onClick={remove}>
              <Trash2 />
              {t.rooms.delete}
            </button>
          )}
          <button className="btn ghost sm" onClick={onClose}>
            {t.rooms.cancel}
          </button>
          <button
            className="btn primary sm"
            onClick={save}
            disabled={!f.resourceId || actions.saveBooking.isPending}
          >
            {b ? t.rooms.save : t.rooms.book}
          </button>
        </>
      }
    >
      <div className="cal-form">
        <label className="cal-row">
          <span className="cal-k">{t.rooms.resource}</span>
          <select
            className="select"
            value={f.resourceId}
            disabled={Boolean(b)}
            onChange={(e) => set('resourceId', e.target.value)}
          >
            {(['raum', 'geraet'] as const).map((k) => (
              <optgroup key={k} label={k === 'raum' ? t.rooms.rooms : t.rooms.devices}>
                {options
                  .filter((r) => r.kind === k)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <div className="cal-row">
          <span className="cal-k">{t.rooms.date}</span>
          <div className="cal-dt">
            <input
              type="date"
              className="input"
              value={f.day}
              onChange={(e) => e.target.value && set('day', e.target.value)}
            />
          </div>
        </div>
        <div className="cal-row">
          <span className="cal-k">{t.rooms.time}</span>
          <div className="cal-dt">
            <input
              type="time"
              className="input"
              step={900}
              value={f.from}
              aria-label="Von"
              onChange={(e) => {
                const v = e.target.value;
                if (!v) return;
                // Dauer beibehalten
                const dur = toMin(f.to) - toMin(f.from);
                const end = Math.min(toMin(v) + Math.max(dur, 15), 23 * 60 + 59);
                setF((x) => ({ ...x, from: v, to: fromMin(end) }));
              }}
            />
            <span className="cal-k">–</span>
            <input
              type="time"
              className="input"
              step={900}
              value={f.to}
              aria-label="Bis"
              onChange={(e) => e.target.value && set('to', e.target.value)}
            />
          </div>
        </div>
        <label className="cal-row">
          <span className="cal-k">{t.rooms.purpose}</span>
          <input
            className="input"
            value={f.purpose}
            placeholder={t.rooms.purposePlaceholder}
            autoFocus={!b}
            onChange={(e) => set('purpose', e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && save()}
          />
        </label>
        {own && parties.length > 1 && (
          <label className="cal-row">
            <span className="cal-k">{t.rooms.party}</span>
            <select
              className="select"
              value={f.partyId}
              onChange={(e) => set('partyId', e.target.value)}
            >
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {b && !own && <p className="note cal-meta">{t.rooms.bookedBy(b.user.name)}</p>}
      {error && <p className="error">{error}</p>}
    </Dialog>
  );
}

const toMin = (s: string) => {
  const [h, m] = s.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
const fromMin = (n: number) =>
  `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
