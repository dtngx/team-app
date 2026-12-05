import type {
  CellDto,
  DatabaseDto,
  FieldDto,
  RowDto,
  TimelineScale,
  ViewConfig,
  ViewDto,
} from '@team-app/shared';
import { timelineScales } from '@team-app/shared';
import { ChevronLeft, ChevronRight, Plus, Settings2 } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t } from '../../i18n';
import type { CellInput } from '../../lib/database';
import { choicesOf, displayText } from '../../lib/dbview';
import { PageIcon } from '../../lib/icons';
import { FieldIcon } from './Cell';
import { Floating } from './Floating';

/* Zeitleiste: Einträge als Balken über die Zeit (wie bei Macro: Tabelle, Board, Zeitleiste). */

const DAY = 86_400_000;
/** Breite eines Tages je Maßstab. */
const DAY_W: Record<TimelineScale, number> = { woche: 44, monat: 20, quartal: 7 };
/** Sichtbarer Bereich: Monate vor und nach dem Bezugsmonat. */
const SPAN: Record<TimelineScale, [number, number]> = {
  woche: [1, 2],
  monat: [2, 5],
  quartal: [3, 12],
};
const STEP: Record<TimelineScale, number> = { woche: 7, monat: 30, quartal: 91 };

const dateFields = (d: DatabaseDto) =>
  d.fields.filter((f) => f.type === 'date' || f.type === 'dateRange');

/** „YYYY-MM-DD…“ → Tag als UTC-Zeitstempel. */
const dayOf = (v: string) => Date.UTC(+v.slice(0, 4), +v.slice(5, 7) - 1, +v.slice(8, 10));
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const todayUtc = () => {
  const n = new Date();
  return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate());
};
/** ISO-Kalenderwoche. */
function isoWeek(ms: number) {
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return (
    1 + Math.round(((d.getTime() - first.getTime()) / DAY - 3 + ((first.getUTCDay() + 6) % 7)) / 7)
  );
}

type Span = { start: number; end: number };

/** Beginn und Ende eines Eintrags nach den Feldern der Ansicht. */
function spanOf(row: RowDto, field: FieldDto | undefined, endField: FieldDto | undefined) {
  if (!field) return null;
  const c = row.cells[field.id];
  if (c?.t !== 'date') return null;
  const start = dayOf(c.v);
  let end = c.end ? dayOf(c.end) : start;
  if (field.type === 'date' && endField) {
    const e = row.cells[endField.id];
    if (e?.t === 'date') end = Math.max(start, dayOf(e.v));
  }
  return { start, end } satisfies Span;
}

export function TimelineView(props: {
  d: DatabaseDto;
  view: ViewDto;
  rows: RowDto[];
  editable: boolean;
  setConfig: (c: Partial<ViewConfig>) => void;
  setValue: (row: RowDto, field: FieldDto, v: CellInput) => void;
  addRow: () => Promise<void>;
  openRow: (id: string) => void;
}) {
  const { d, view, rows, editable } = props;
  const cfg = view.config;
  const candidates = dateFields(d);
  const field =
    d.fields.find((f) => f.id === cfg.dateField && candidates.includes(f)) ?? candidates[0];
  const endField =
    field?.type === 'date'
      ? d.fields.find((f) => f.id === cfg.endField && f.type === 'date' && f.id !== field.id)
      : undefined;
  const scale = cfg.scale;
  const dayW = DAY_W[scale];
  const colorField = d.fields.find(
    (f) => f.id === cfg.groupBy && (f.type === 'select' || f.type === 'multiSelect'),
  );

  const [anchor, setAnchor] = useState(todayUtc);
  const [settings, setSettings] = useState<HTMLElement | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Sichtbarer Anfang (für Titel von Balken, die links aus dem Bild ragen).
  const [scrollX, setScrollX] = useState(0);
  const frame = useRef(0);
  const onScroll = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => setScrollX(scroller.current?.scrollLeft ?? 0));
  };
  const [drag, setDrag] = useState<{
    rowId: string;
    mode: 'move' | 'start' | 'end';
    x: number;
    delta: number;
  } | null>(null);
  const [hover, setHover] = useState<{ rowId: string; day: number } | null>(null);

  // Sichtbarer Zeitraum: ganze Monate um den Bezugstag.
  const { from, days, months } = useMemo(() => {
    const a = new Date(anchor);
    const [before, after] = SPAN[scale];
    const from = Date.UTC(a.getUTCFullYear(), a.getUTCMonth() - before, 1);
    const to = Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + after + 1, 1);
    const days = Math.round((to - from) / DAY);
    const months: { start: number; days: number; label: string }[] = [];
    for (let m = from; m < to;) {
      const dt = new Date(m);
      const next = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1);
      months.push({
        start: Math.round((m - from) / DAY),
        days: Math.round((next - m) / DAY),
        label: dt.toLocaleDateString('de-DE', {
          month: scale === 'quartal' ? 'short' : 'long',
          year: 'numeric',
          timeZone: 'UTC',
        }),
      });
      m = next;
    }
    return { from, days, months };
  }, [anchor, scale]);

  const today = todayUtc();
  const todayX = ((today - from) / DAY) * dayW;

  // Beim Öffnen und nach „Heute“/Blättern den Bezugstag links ins Bild holen.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const x = ((anchor - from) / DAY) * dayW;
    el.scrollLeft = Math.max(0, x - Math.min(el.clientWidth * 0.25, 7 * dayW));
    setScrollX(el.scrollLeft);
  }, [anchor, from, dayW]);

  if (!field) {
    return (
      <div className="board-empty">
        <p className="muted">{t.db.timeline.needsDate}</p>
      </div>
    );
  }

  const spans = new Map(rows.map((r) => [r.id, spanOf(r, field, endField)]));
  const undated = rows.filter((r) => !spans.get(r.id)).length;
  const canEdit = editable && field.type !== 'formula';

  /** Neue Werte nach dem Ziehen speichern. */
  const save = (row: RowDto, span: Span) => {
    if (field.type === 'dateRange') {
      props.setValue(
        row,
        field,
        span.end > span.start ? `${iso(span.start)}/${iso(span.end)}` : iso(span.start),
      );
      return;
    }
    // Uhrzeit des Beginns behalten.
    const c = row.cells[field.id];
    const time = c?.t === 'date' && c.v.length > 10 ? c.v.slice(10) : '';
    props.setValue(row, field, iso(span.start) + time);
    if (endField) {
      const e = row.cells[endField.id];
      const etime = e?.t === 'date' && e.v.length > 10 ? e.v.slice(10) : '';
      props.setValue(row, endField, span.end > span.start ? iso(span.end) + etime : null);
    }
  };

  const shifted = (span: Span, mode: 'move' | 'start' | 'end', delta: number): Span => {
    if (mode === 'move') return { start: span.start + delta * DAY, end: span.end + delta * DAY };
    if (mode === 'start')
      return { start: Math.min(span.start + delta * DAY, span.end), end: span.end };
    return { start: span.start, end: Math.max(span.end + delta * DAY, span.start) };
  };

  const startDrag = (e: React.PointerEvent, row: RowDto, mode: 'move' | 'start' | 'end') => {
    if (!canEdit || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    let delta = 0;
    let moved = false;
    setDrag({ rowId: row.id, mode, x: x0, delta: 0 });
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0;
      if (Math.abs(dx) > 3) moved = true;
      delta = Math.round(dx / dayW);
      setDrag({ rowId: row.id, mode, x: x0, delta });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrag(null);
      const span = spans.get(row.id);
      if (!moved) {
        if (mode === 'move') props.openRow(row.id);
        return;
      }
      if (span && delta) save(row, shifted(span, mode, delta));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const barColor = (row: RowDto) => {
    if (!colorField) return undefined;
    const c = row.cells[colorField.id];
    const id = c?.t === 'select' ? c.v[0] : undefined;
    return choicesOf(colorField).find((o) => o.id === id)?.color;
  };

  const width = days * dayW;
  const dayCells = Array.from({ length: days }, (_, i) => from + i * DAY);

  return (
    <div className="tl">
      <div className="tl-bar">
        <div className="seg" role="tablist" aria-label={t.db.timeline.scale}>
          {timelineScales.map((s) => (
            <button
              key={s}
              role="tab"
              aria-selected={s === scale}
              className={s === scale ? 'on' : ''}
              onClick={() => props.setConfig({ scale: s })}
            >
              {t.db.timeline.scales[s]}
            </button>
          ))}
        </div>
        <div className="tl-nav">
          <button
            className="icon-btn sm"
            title={t.db.timeline.prev}
            onClick={() => setAnchor((a) => a - STEP[scale] * DAY)}
          >
            <ChevronLeft />
          </button>
          <button className="btn ghost sm" onClick={() => setAnchor(todayUtc())}>
            {t.db.timeline.today}
          </button>
          <button
            className="icon-btn sm"
            title={t.db.timeline.next}
            onClick={() => setAnchor((a) => a + STEP[scale] * DAY)}
          >
            <ChevronRight />
          </button>
        </div>
        <button
          className="tool"
          onClick={(e) => setSettings(e.currentTarget)}
          title={t.db.timeline.settings}
        >
          <FieldIcon type={field.type} />
          <span className="tool-label">
            {field.name}
            {endField ? ` – ${endField.name}` : ''}
          </span>
          <Settings2 size={13} />
        </button>
        {undated > 0 && <span className="tl-undated">{t.db.timeline.undated(undated)}</span>}
      </div>

      <div className="tl-frame">
        <div className="tl-scroll" ref={scroller} onScroll={onScroll}>
          <div className="tl-grid" style={{ width: `calc(${width}px + var(--tl-name))` }}>
            {/* Kopf: Monate und Tage */}
            <div className="tl-head">
              <div className="tl-corner">{d.fields.find((f) => f.type === 'title')?.name}</div>
              <div className="tl-scale" style={{ width }}>
                <div className="tl-months">
                  {months.map((m) => (
                    <div
                      key={m.start}
                      className="tl-month"
                      style={{ left: m.start * dayW, width: m.days * dayW }}
                    >
                      <span>{m.label}</span>
                    </div>
                  ))}
                </div>
                <div className="tl-days">
                  {scale === 'quartal'
                    ? dayCells.map((ms, i) =>
                        new Date(ms).getUTCDay() === 1 ? (
                          <div
                            key={ms}
                            className="tl-week"
                            style={{ left: i * dayW, width: 7 * dayW }}
                          >
                            {isoWeek(ms)}
                          </div>
                        ) : null,
                      )
                    : dayCells.map((ms, i) => {
                        const dt = new Date(ms);
                        const wd = dt.getUTCDay();
                        return (
                          <div
                            key={ms}
                            className={`tl-day${wd === 0 || wd === 6 ? ' we' : ''}${ms === today ? ' today' : ''}${wd === 1 ? ' mon' : ''}`}
                            style={{ left: i * dayW, width: dayW }}
                          >
                            {scale === 'woche' && (
                              <small>
                                {dt
                                  .toLocaleDateString('de-DE', {
                                    weekday: 'short',
                                    timeZone: 'UTC',
                                  })
                                  .slice(0, 2)}
                              </small>
                            )}
                            <span>{dt.getUTCDate()}</span>
                          </div>
                        );
                      })}
                </div>
              </div>
            </div>

            {/* Zeilen */}
            <div className="tl-body">
              <div className="tl-bg" style={{ width }} aria-hidden>
                {dayCells.map((ms, i) => {
                  const wd = new Date(ms).getUTCDay();
                  const weekend = wd === 0 || wd === 6;
                  const line = scale === 'quartal' ? wd === 1 : true;
                  return weekend || line ? (
                    <span
                      key={ms}
                      className={`${weekend && scale !== 'quartal' ? 'we' : ''}${line ? ' line' : ''}${wd === 1 ? ' mon' : ''}`}
                      style={{ left: i * dayW, width: dayW }}
                    />
                  ) : null;
                })}
                {todayX >= 0 && todayX <= width && (
                  <span className="tl-today" style={{ left: todayX + dayW / 2 }} />
                )}
              </div>
              {rows.map((row) => {
                const base = spans.get(row.id);
                const span =
                  base && drag?.rowId === row.id ? shifted(base, drag.mode, drag.delta) : base;
                const left = span ? ((span.start - from) / DAY) * dayW : 0;
                const w = span ? ((span.end - span.start) / DAY + 1) * dayW : 0;
                const out = span && (left + w < 0 || left > width);
                const color = barColor(row);
                return (
                  <div className="tl-row" key={row.id}>
                    <button className="tl-name" onClick={() => props.openRow(row.id)}>
                      {row.icon && <PageIcon icon={row.icon} size={14} fallback={false} />}
                      <span className={row.title ? '' : 'placeholder'}>
                        {row.title || t.db.untitled}
                      </span>
                    </button>
                    <div
                      className="tl-lane"
                      style={{ width }}
                      onPointerMove={(e) => {
                        if (span || !canEdit) return;
                        const r = e.currentTarget.getBoundingClientRect();
                        setHover({ rowId: row.id, day: Math.floor((e.clientX - r.left) / dayW) });
                      }}
                      onPointerLeave={() => setHover(null)}
                      onClick={() => {
                        if (span || !canEdit || hover?.rowId !== row.id) return;
                        const day = from + hover.day * DAY;
                        save(row, {
                          start: day,
                          end: day + (field.type === 'dateRange' ? 2 * DAY : 0),
                        });
                      }}
                    >
                      {span && !out && (
                        <div
                          className={`tl-item${color ? ` c-${color} colored` : ''}${drag?.rowId === row.id ? ' dragging' : ''}${canEdit ? ' editable' : ''}`}
                          style={{ left, width: Math.max(w, dayW) }}
                          title={`${row.title || t.db.untitled} · ${displayText(field, row.cells[field.id] as CellDto)}`}
                          onPointerDown={(e) => startDrag(e, row, 'move')}
                        >
                          {canEdit && (field.type === 'dateRange' || endField) && (
                            <span
                              className="tl-grip start"
                              onPointerDown={(e) => startDrag(e, row, 'start')}
                            />
                          )}
                          <span
                            className="tl-item-text"
                            style={
                              scrollX > left
                                ? { marginLeft: Math.min(scrollX - left, Math.max(w - 80, 0)) }
                                : undefined
                            }
                          >
                            {row.title || t.db.untitled}
                          </span>
                          {canEdit && (field.type === 'dateRange' || endField) && (
                            <span
                              className="tl-grip end"
                              onPointerDown={(e) => startDrag(e, row, 'end')}
                            />
                          )}
                        </div>
                      )}
                      {out && (
                        <button
                          className={`tl-out ${left < 0 ? 'left' : 'right'}`}
                          onClick={() => setAnchor(span.start)}
                          title={displayText(field, row.cells[field.id] as CellDto)}
                        >
                          {left < 0 ? <ChevronLeft size={13} /> : <ChevronRight size={13} />}
                        </button>
                      )}
                      {!span && hover?.rowId === row.id && (
                        <div
                          className="tl-ghost"
                          style={{
                            left: hover.day * dayW,
                            width: (field.type === 'dateRange' ? 3 : 1) * dayW,
                          }}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
              {editable && (
                <button className="tl-row tl-add" onClick={() => void props.addRow()}>
                  <span className="tl-name">
                    <Plus size={14} />
                    {t.db.addRow}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {settings && (
        <Floating
          anchor={settings}
          onClose={() => setSettings(null)}
          width={260}
          className="menu-pop"
        >
          <div className="pop-label">{t.db.timeline.dateField}</div>
          {candidates.map((f) => (
            <button
              key={f.id}
              className={`item${f.id === field.id ? ' on' : ''}`}
              onClick={() => props.setConfig({ dateField: f.id, endField: null })}
            >
              <FieldIcon type={f.type} />
              {f.name}
            </button>
          ))}
          {field.type === 'date' && candidates.filter((f) => f.type === 'date').length > 1 && (
            <>
              <hr />
              <div className="pop-label">{t.db.timeline.endField}</div>
              <button
                className={`item${!endField ? ' on' : ''}`}
                onClick={() => props.setConfig({ dateField: field.id, endField: null })}
              >
                {t.db.timeline.endNone}
              </button>
              {candidates
                .filter((f) => f.type === 'date' && f.id !== field.id)
                .map((f) => (
                  <button
                    key={f.id}
                    className={`item${f.id === endField?.id ? ' on' : ''}`}
                    onClick={() => props.setConfig({ dateField: field.id, endField: f.id })}
                  >
                    <FieldIcon type={f.type} />
                    {f.name}
                  </button>
                ))}
            </>
          )}
        </Floating>
      )}
    </div>
  );
}
