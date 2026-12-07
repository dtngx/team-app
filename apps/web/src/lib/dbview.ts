import {
  cellText,
  currentWeek,
  formatWeek,
  formatWeekRange,
  formatDate,
  formatNumber,
  type CellDto,
  type Choice,
  type DatabaseDto,
  type FieldDto,
  type FieldType,
  type FilterOp,
  type RowDto,
  type ViewDto,
} from '@team-app/shared';

/**
 * Felder in der Reihenfolge der Ansicht. Der Titel lässt sich wie jedes Feld
 * verschieben; ohne eigene Reihenfolge steht er vorn.
 */
export function orderedFields(fields: FieldDto[], view: ViewDto) {
  const rank = new Map(view.config.order.map((id, i) => [id, i]));
  const rankOf = (f: FieldDto) => rank.get(f.id) ?? (f.type === 'title' ? -1 : undefined);
  return [...fields].sort((a, b) => {
    const ra = rankOf(a);
    const rb = rankOf(b);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.position - b.position;
  });
}

export function visibleFields(fields: FieldDto[], view: ViewDto) {
  const hidden = new Set(view.config.hidden);
  const shown = orderedFields(fields, view).filter((f) => !hidden.has(f.id));
  // Mindestens eine Spalte bleibt sichtbar.
  return shown.length ? shown : fields.filter((f) => f.type === 'title');
}

export const choicesOf = (f: FieldDto): Choice[] => f.options.choices ?? [];

/** Anzeige-Text einer Zelle (Auswahl mit Namen, Zahlen formatiert). */
export function displayText(field: FieldDto, c: CellDto | undefined): string {
  if (!c) return '';
  if (c.t === 'select') {
    const byId = new Map(choicesOf(field).map((o) => [o.id, o.name]));
    return c.v
      .map((id) => byId.get(id) ?? '')
      .filter(Boolean)
      .join(', ');
  }
  if (c.t === 'number') return formatNumber(c.v, field.options.format, field.options.decimals);
  if (c.t === 'date') {
    const f = (v: string) => formatDate(field.options.time === false ? v.slice(0, 10) : v);
    return c.end ? `${f(c.v)} – ${f(c.end)}` : f(c.v);
  }
  return cellText(c);
}

const isEmpty = (c: CellDto | undefined) =>
  !c ||
  c.t === 'empty' ||
  (c.t === 'text' && !c.v) ||
  ((c.t === 'select' || c.t === 'refs' || c.t === 'list' || c.t === 'mentions') && !c.v.length);

const dayOf = (v: string) => v.slice(0, 10);

/** Welche Bedingungen zu welchem Feldtyp passen. */
export function opsFor(type: FieldType): FilterOp[] {
  switch (type) {
    case 'number':
    case 'rollup':
      return ['ist', 'istNicht', 'groesser', 'kleiner', 'leer', 'nichtLeer'];
    case 'date':
    case 'dateRange':
    case 'createdTime':
    case 'updatedTime':
      return ['ist', 'vor', 'nach', 'leer', 'nichtLeer'];
    case 'week':
      return ['ist', 'vor', 'nach', 'leer', 'nichtLeer'];
    case 'checkbox':
      return ['angehakt', 'nichtAngehakt'];
    case 'image':
      return ['leer', 'nichtLeer'];
    case 'select':
    case 'multiSelect':
    case 'person':
    case 'relation':
    case 'mention':
    case 'createdBy':
    case 'updatedBy':
      return ['ist', 'istNicht', 'leer', 'nichtLeer'];
    default:
      return ['enthaelt', 'enthaeltNicht', 'ist', 'istNicht', 'leer', 'nichtLeer'];
  }
}

export const needsValue = (op: FilterOp) =>
  !['leer', 'nichtLeer', 'angehakt', 'nichtAngehakt'].includes(op);

function matches(
  field: FieldDto,
  c: CellDto | undefined,
  op: FilterOp,
  value: string | number | boolean | null,
): boolean {
  if (op === 'leer') return isEmpty(c);
  if (op === 'nichtLeer') return !isEmpty(c);
  if (op === 'angehakt') return c?.t === 'bool' && c.v;
  if (op === 'nichtAngehakt') return !(c?.t === 'bool' && c.v);
  if (value === null || value === '') return true;
  const text = displayText(field, c).toLowerCase();
  const q = String(value).toLowerCase();
  switch (op) {
    case 'enthaelt':
      return text.includes(q);
    case 'enthaeltNicht':
      return !text.includes(q);
    case 'ist':
    case 'istNicht': {
      let hit: boolean;
      if (c?.t === 'select') hit = c.v.includes(String(value));
      else if (c?.t === 'refs') hit = c.v.some((r) => r.id === value || r.name.toLowerCase() === q);
      else if (c?.t === 'mentions')
        hit = c.v.some((r) => r.key === value || r.name.toLowerCase() === q);
      else if (c?.t === 'number') hit = c.v === Number(value);
      else if (c?.t === 'week') hit = c.v === value;
      else if (c?.t === 'date')
        hit = c.end
          ? dayOf(c.v) <= String(value) && String(value) <= dayOf(c.end)
          : dayOf(c.v) === String(value);
      else hit = text === q;
      return op === 'ist' ? hit : !hit;
    }
    case 'groesser':
      return c?.t === 'number' && c.v > Number(value);
    case 'kleiner':
      return c?.t === 'number' && c.v < Number(value);
    case 'vor':
      if (c?.t === 'week') return c.v < String(value);
      return c?.t === 'date' && dayOf(c.v) < String(value);
    case 'nach':
      if (c?.t === 'week') return c.v > String(value);
      return c?.t === 'date' && dayOf(c.end ?? c.v) > String(value);
    default:
      return true;
  }
}

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

function compare(field: FieldDto, a: CellDto | undefined, b: CellDto | undefined) {
  const ea = isEmpty(a);
  const eb = isEmpty(b);
  if (ea || eb) return ea && eb ? 0 : ea ? 1 : -1;
  if (a!.t === 'number' && b!.t === 'number') return a!.v - b!.v;
  if ((a!.t === 'date' && b!.t === 'date') || (a!.t === 'week' && b!.t === 'week'))
    return a!.v < b!.v ? -1 : a!.v > b!.v ? 1 : 0;
  if (a!.t === 'bool' && b!.t === 'bool') return Number(b!.v) - Number(a!.v);
  if (a!.t === 'select' && b!.t === 'select') {
    const idx = new Map(choicesOf(field).map((o, i) => [o.id, i]));
    return (idx.get(a!.v[0]!) ?? 0) - (idx.get(b!.v[0]!) ?? 0);
  }
  return collator.compare(displayText(field, a), displayText(field, b));
}

export type Group = { key: string; label: string; color?: string; rows: RowDto[] };

/** Ansicht anwenden: Suche, Filter, Sortierung, Gruppen. */
export function applyView(d: DatabaseDto, view: ViewDto, search = '') {
  const fieldById = new Map(d.fields.map((f) => [f.id, f]));
  const q = search.trim().toLowerCase();
  let rows = d.rows.filter((r) =>
    view.config.filters.every((flt) => {
      const f = fieldById.get(flt.fieldId);
      return !f || matches(f, r.cells[f.id], flt.op, flt.value);
    }),
  );
  if (q) {
    rows = rows.filter((r) =>
      d.fields.some((f) => displayText(f, r.cells[f.id]).toLowerCase().includes(q)),
    );
  }
  const sorts = view.config.sorts.filter((s) => fieldById.has(s.fieldId));
  rows = [...rows].sort((a, b) => {
    for (const s of sorts) {
      const f = fieldById.get(s.fieldId)!;
      const ca = a.cells[f.id];
      const cb = b.cells[f.id];
      // Leere Werte immer ans Ende, auch absteigend.
      if (isEmpty(ca) !== isEmpty(cb)) return isEmpty(ca) ? 1 : -1;
      const c = compare(f, ca, cb);
      if (c) return s.dir === 'asc' ? c : -c;
    }
    return a.position - b.position;
  });

  const groupField = view.config.groupBy ? fieldById.get(view.config.groupBy) : undefined;
  return { rows, groups: groupField ? groupRows(groupField, rows) : null, groupField };
}

export const groupable: FieldType[] = ['select', 'multiSelect', 'checkbox', 'person', 'week'];

function groupRows(field: FieldDto, rows: RowDto[]): Group[] {
  const groups: Group[] = [];
  const add = (key: string, label: string, color?: string) => {
    const g = { key, label, color, rows: [] as RowDto[] };
    groups.push(g);
    return g;
  };
  if (field.type === 'checkbox') {
    const yes = add('true', 'Angehakt');
    const no = add('false', 'Nicht angehakt');
    for (const r of rows)
      (r.cells[field.id]?.t === 'bool' && (r.cells[field.id] as { v: boolean }).v
        ? yes
        : no
      ).rows.push(r);
    return groups;
  }
  if (field.type === 'week') {
    // Wochen aufsteigend, die aktuelle als solche gekennzeichnet; ohne Woche am Ende.
    const now = currentWeek();
    const byWeek = new Map<string, RowDto[]>();
    const without: RowDto[] = [];
    for (const r of rows) {
      const c = r.cells[field.id];
      if (c?.t !== 'week') without.push(r);
      else byWeek.set(c.v, [...(byWeek.get(c.v) ?? []), r]);
    }
    for (const w of [...byWeek.keys()].sort()) {
      const label = `${formatWeek(w)} · ${formatWeekRange(w)}${w === now ? ' · aktuell' : ''}`;
      groups.push({ key: w, label, color: w === now ? 'blau' : undefined, rows: byWeek.get(w)! });
    }
    add('', `Ohne ${field.name}`).rows.push(...without);
    return groups;
  }
  const none = add('', `Ohne ${field.name}`);
  const byKey = new Map<string, Group>();
  if (field.type === 'select' || field.type === 'multiSelect') {
    for (const o of choicesOf(field)) byKey.set(o.id, add(o.id, o.name, o.color));
  }
  for (const r of rows) {
    const c = r.cells[field.id];
    const keys: { id: string; name: string }[] =
      c?.t === 'select' ? c.v.map((id) => ({ id, name: id })) : c?.t === 'refs' ? c.v : [];
    if (!keys.length) none.rows.push(r);
    for (const k of field.type === 'multiSelect' ? keys : keys.slice(0, 1)) {
      let g = byKey.get(k.id);
      if (!g) {
        g = add(k.id, k.name);
        byKey.set(k.id, g);
      }
      g.rows.push(r);
    }
  }
  return groups;
}

/** Farbe für eine neue Option: gut unterscheidbare zuerst. */
const AUTO_COLORS = [
  'blau',
  'gruen',
  'gelb',
  'rot',
  'lila',
  'orange',
  'rosa',
  'braun',
  'grau',
] as const;
export function nextColor(choices: Choice[]) {
  const used = new Set(choices.map((c) => c.color));
  return AUTO_COLORS.find((c) => !used.has(c)) ?? AUTO_COLORS[choices.length % AUTO_COLORS.length]!;
}
