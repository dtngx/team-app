/**
 * Formeln für Datenbanken, Schreibweise wie Excel auf Deutsch:
 *   WENN([Status] = "Fertig"; [Honorar] * 0,8; 0)
 * Felder in eckigen Klammern, Argumente mit Semikolon, Dezimalkomma.
 */

export type FormulaValue = number | string | boolean | Date | null | FormulaValue[];

export class FormulaError extends Error {}

type Node =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'ref'; name: string }
  | { k: 'call'; name: string; args: Node[] }
  | { k: 'un'; op: '-' | '+'; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node };

type Tok =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'ref'; v: string }
  | { t: 'id'; v: string }
  | { t: 'op'; v: string }
  | { t: 'end' };

/* ------------------------------ Zerlegen ------------------------------ */

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
    } else if (/\d/.test(c)) {
      const m = /^\d+(?:,\d+)?/.exec(src.slice(i))!;
      out.push({ t: 'num', v: Number(m[0].replace(',', '.')) });
      i += m[0].length;
    } else if (c === '"') {
      let s = '';
      i++;
      for (;;) {
        if (i >= src.length) throw new FormulaError('Anführungszeichen nicht geschlossen.');
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            s += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        s += src[i++];
      }
      out.push({ t: 'str', v: s });
    } else if (c === '[') {
      const end = src.indexOf(']', i);
      if (end < 0) throw new FormulaError('Eckige Klammer nicht geschlossen.');
      out.push({ t: 'ref', v: src.slice(i + 1, end).trim() });
      i = end + 1;
    } else if (/[\p{L}_]/u.test(c)) {
      const m = /^[\p{L}_][\p{L}\p{N}_.]*/u.exec(src.slice(i))!;
      out.push({ t: 'id', v: m[0].toUpperCase() });
      i += m[0].length;
    } else {
      const two = src.slice(i, i + 2);
      if (['<>', '<=', '>='].includes(two)) {
        out.push({ t: 'op', v: two });
        i += 2;
      } else if ('+-*/^&=<>();'.includes(c)) {
        out.push({ t: 'op', v: c });
        i++;
      } else {
        throw new FormulaError(`Unbekanntes Zeichen „${c}“.`);
      }
    }
  }
  out.push({ t: 'end' });
  return out;
}

/** Formel in einen Baum zerlegen. Ein führendes „=“ ist erlaubt. */
export function parseFormula(src: string): Node {
  const toks = tokenize(src.trim().replace(/^=/, ''));
  let p = 0;
  const peek = () => toks[p]!;
  const isOp = (v: string) => {
    const t = peek();
    return t.t === 'op' && t.v === v;
  };
  const expect = (v: string) => {
    if (!isOp(v)) throw new FormulaError(`„${v}“ erwartet.`);
    p++;
  };

  const levels: string[][] = [['=', '<>', '<', '>', '<=', '>='], ['&'], ['+', '-'], ['*', '/']];
  const binary = (level: number): Node => {
    if (level === levels.length) return power();
    let a = binary(level + 1);
    for (;;) {
      const t = peek();
      if (t.t === 'op' && levels[level]!.includes(t.v)) {
        p++;
        a = { k: 'bin', op: t.v, a, b: binary(level + 1) };
      } else return a;
    }
  };
  const power = (): Node => {
    const a = unary();
    if (isOp('^')) {
      p++;
      return { k: 'bin', op: '^', a, b: power() };
    }
    return a;
  };
  const unary = (): Node => {
    if (isOp('-') || isOp('+')) {
      const op = (peek() as { v: '-' | '+' }).v;
      p++;
      return { k: 'un', op, a: unary() };
    }
    return primary();
  };
  const primary = (): Node => {
    const t = peek();
    p++;
    if (t.t === 'num') return { k: 'num', v: t.v };
    if (t.t === 'str') return { k: 'str', v: t.v };
    if (t.t === 'ref') return { k: 'ref', name: t.v };
    if (t.t === 'id') {
      if (isOp('(')) {
        p++;
        const args: Node[] = [];
        if (!isOp(')')) {
          args.push(binary(0));
          while (isOp(';')) {
            p++;
            args.push(binary(0));
          }
        }
        expect(')');
        if (!(t.v in FUNCTIONS)) throw new FormulaError(`Unbekannte Funktion ${t.v}.`);
        return { k: 'call', name: t.v, args };
      }
      if (t.v === 'WAHR') return { k: 'bool', v: true };
      if (t.v === 'FALSCH') return { k: 'bool', v: false };
      throw new FormulaError(`Unbekannter Name ${t.v}. Felder stehen in eckigen Klammern: [Name].`);
    }
    if (t.t === 'op' && t.v === '(') {
      const e = binary(0);
      expect(')');
      return e;
    }
    throw new FormulaError(
      t.t === 'end' ? 'Formel ist unvollständig.' : `Unerwartetes „${'v' in t ? t.v : ''}“.`,
    );
  };

  const ast = binary(0);
  if (peek().t !== 'end') throw new FormulaError('Zu viele Zeichen am Ende der Formel.');
  return ast;
}

/** Namen aller Felder, auf die die Formel verweist. */
export function formulaRefs(src: string): string[] {
  const out = new Set<string>();
  const walk = (n: Node) => {
    if (n.k === 'ref') out.add(n.name);
    if (n.k === 'call') n.args.forEach(walk);
    if (n.k === 'un') walk(n.a);
    if (n.k === 'bin') (walk(n.a), walk(n.b));
  };
  walk(parseFormula(src));
  return [...out];
}

/** Feldnamen in einer Formel umbenennen (beim Umbenennen eines Feldes). */
export function renameRef(src: string, from: string, to: string) {
  return src.replace(/\[([^\]]*)\]/g, (m, name: string) =>
    name.trim().toLowerCase() === from.toLowerCase() ? `[${to}]` : m,
  );
}

/* ------------------------------ Rechnen ------------------------------- */

const DAY = 86_400_000;
const isDate = (v: unknown): v is Date => v instanceof Date;
const flat = (vals: FormulaValue[]): FormulaValue[] =>
  vals.flatMap((v) => (Array.isArray(v) ? flat(v) : [v]));

function num(v: FormulaValue): number {
  if (Array.isArray(v)) return num(v.length === 1 ? v[0]! : sum(v));
  if (v === null || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (isDate(v)) return Math.floor(v.getTime() / DAY);
  const n = Number(v.trim().replace(/\./g, '').replace(',', '.'));
  if (Number.isNaN(n)) throw new FormulaError(`„${v}“ ist keine Zahl.`);
  return n;
}
function sum(vals: FormulaValue[]) {
  return flat(vals).reduce<number>((a, v) => a + (v === null || v === '' ? 0 : num(v)), 0);
}
function bool(v: FormulaValue): boolean {
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'string') return v.length > 0;
  return Boolean(v) && v !== 0;
}
function date(v: FormulaValue): Date | null {
  if (v === null || v === '') return null;
  if (isDate(v)) return v;
  if (typeof v === 'string') {
    const d = parseDate(v);
    if (d) return d;
  }
  if (typeof v === 'number') return new Date(v * DAY);
  throw new FormulaError('Datum erwartet.');
}
const empty = (v: FormulaValue) => v === null || v === '' || (Array.isArray(v) && v.length === 0);

function parseDate(s: string): Date | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s);
  if (iso) {
    return iso[4]
      ? new Date(s)
      : new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
  }
  const de = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s.trim());
  if (de) return new Date(Date.UTC(Number(de[3]), Number(de[2]) - 1, Number(de[1])));
  return null;
}

const today = () => {
  const n = new Date();
  return new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()));
};

/** Wert als Text, deutsch formatiert. */
export function formulaText(v: FormulaValue): string {
  if (v === null) return '';
  if (Array.isArray(v)) return v.map(formulaText).filter(Boolean).join(', ');
  if (typeof v === 'boolean') return v ? 'WAHR' : 'FALSCH';
  if (typeof v === 'number') return v.toLocaleString('de-DE', { maximumFractionDigits: 10 });
  if (isDate(v))
    return v.toLocaleDateString('de-DE', {
      timeZone: 'UTC',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  return v;
}

function compare(a: FormulaValue, b: FormulaValue): number {
  if (empty(a) && empty(b)) return 0;
  if (typeof a === 'string' && typeof b === 'string') {
    return a.localeCompare(b, 'de', { sensitivity: 'base' });
  }
  if (isDate(a) || isDate(b)) return (date(a)?.getTime() ?? 0) - (date(b)?.getTime() ?? 0);
  if (typeof a === 'string' || typeof b === 'string') {
    return formulaText(a).localeCompare(formulaText(b), 'de', { sensitivity: 'base' });
  }
  return num(a) - num(b);
}

const isoWeek = (d: Date) => {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - y0.getTime()) / DAY + 1) / 7);
};

const round = (x: number, n: number, mode: 'round' | 'floor' | 'ceil') => {
  const f = 10 ** n;
  const v = Math[mode](Math.abs(x) * f + (mode === 'round' ? 1e-9 : 0)) / f;
  return x < 0 ? -v : v;
};

type Fn = {
  min: number;
  max?: number;
  lazy?: boolean;
  run: (args: FormulaValue[]) => FormulaValue;
};

/** Verfügbare Funktionen mit kurzer Beschreibung (für die Hilfe). */
export const FUNCTION_HELP: Record<string, string> = {
  WENN: 'WENN(Bedingung; dann; sonst)',
  UND: 'UND(Wert1; Wert2; …)',
  ODER: 'ODER(Wert1; Wert2; …)',
  NICHT: 'NICHT(Wert)',
  ISTLEER: 'ISTLEER(Wert)',
  SUMME: 'SUMME(Zahl1; Zahl2; …)',
  MIN: 'MIN(Zahl1; …)',
  MAX: 'MAX(Zahl1; …)',
  MITTELWERT: 'MITTELWERT(Zahl1; …)',
  ANZAHL: 'ANZAHL(Wert1; …) zählt nicht leere Werte',
  RUNDEN: 'RUNDEN(Zahl; Stellen)',
  ABRUNDEN: 'ABRUNDEN(Zahl; Stellen)',
  AUFRUNDEN: 'AUFRUNDEN(Zahl; Stellen)',
  ABS: 'ABS(Zahl)',
  REST: 'REST(Zahl; Teiler)',
  WURZEL: 'WURZEL(Zahl)',
  HEUTE: 'HEUTE()',
  JETZT: 'JETZT()',
  DATUM: 'DATUM(Jahr; Monat; Tag)',
  JAHR: 'JAHR(Datum)',
  MONAT: 'MONAT(Datum)',
  TAG: 'TAG(Datum)',
  WOCHENTAG: 'WOCHENTAG(Datum) 1 = Montag … 7 = Sonntag',
  KALENDERWOCHE: 'KALENDERWOCHE(Datum)',
  TAGE: 'TAGE(Ende; Anfang) Tage dazwischen',
  NETTOARBEITSTAGE: 'NETTOARBEITSTAGE(Anfang; Ende) Mo–Fr',
  EDATUM: 'EDATUM(Datum; Monate)',
  VERKETTEN: 'VERKETTEN(Text1; Text2; …)',
  LÄNGE: 'LÄNGE(Text)',
  GROSS: 'GROSS(Text)',
  KLEIN: 'KLEIN(Text)',
  LINKS: 'LINKS(Text; Anzahl)',
  RECHTS: 'RECHTS(Text; Anzahl)',
  ENTHÄLT: 'ENTHÄLT(Text; Suchtext)',
  WERT: 'WERT(Text) Text in Zahl',
};

const FUNCTIONS: Record<string, Fn> = {
  WENN: { min: 2, max: 3, lazy: true, run: () => null },
  UND: { min: 1, run: (a) => flat(a).every(bool) },
  ODER: { min: 1, run: (a) => flat(a).some(bool) },
  NICHT: { min: 1, max: 1, run: ([a]) => !bool(a!) },
  ISTLEER: { min: 1, max: 1, run: ([a]) => empty(a!) },
  SUMME: { min: 1, run: (a) => sum(a) },
  MIN: { min: 1, run: (a) => (nums(a).length ? Math.min(...nums(a)) : 0) },
  MAX: { min: 1, run: (a) => (nums(a).length ? Math.max(...nums(a)) : 0) },
  MITTELWERT: {
    min: 1,
    run: (a) => {
      const n = nums(a);
      if (!n.length) throw new FormulaError('MITTELWERT ohne Zahlen.');
      return n.reduce((x, y) => x + y, 0) / n.length;
    },
  },
  ANZAHL: { min: 1, run: (a) => flat(a).filter((v) => !empty(v)).length },
  RUNDEN: { min: 1, max: 2, run: ([x, n]) => round(num(x!), num(n ?? 0), 'round') },
  ABRUNDEN: { min: 1, max: 2, run: ([x, n]) => round(num(x!), num(n ?? 0), 'floor') },
  AUFRUNDEN: { min: 1, max: 2, run: ([x, n]) => round(num(x!), num(n ?? 0), 'ceil') },
  ABS: { min: 1, max: 1, run: ([x]) => Math.abs(num(x!)) },
  REST: {
    min: 2,
    max: 2,
    run: ([x, y]) => {
      const d = num(y!);
      if (d === 0) throw new FormulaError('Teilen durch 0.');
      return num(x!) - d * Math.floor(num(x!) / d);
    },
  },
  WURZEL: {
    min: 1,
    max: 1,
    run: ([x]) => {
      if (num(x!) < 0) throw new FormulaError('Wurzel aus negativer Zahl.');
      return Math.sqrt(num(x!));
    },
  },
  HEUTE: { min: 0, max: 0, run: () => today() },
  JETZT: { min: 0, max: 0, run: () => new Date() },
  DATUM: {
    min: 3,
    max: 3,
    run: ([y, m, d]) => new Date(Date.UTC(num(y!), num(m!) - 1, num(d!))),
  },
  JAHR: { min: 1, max: 1, run: ([d]) => date(d!)?.getUTCFullYear() ?? null },
  MONAT: { min: 1, max: 1, run: ([d]) => (date(d!) ? date(d!)!.getUTCMonth() + 1 : null) },
  TAG: { min: 1, max: 1, run: ([d]) => date(d!)?.getUTCDate() ?? null },
  WOCHENTAG: { min: 1, max: 1, run: ([d]) => (date(d!) ? date(d!)!.getUTCDay() || 7 : null) },
  KALENDERWOCHE: { min: 1, max: 1, run: ([d]) => (date(d!) ? isoWeek(date(d!)!) : null) },
  TAGE: {
    min: 2,
    max: 2,
    run: ([e, s]) => {
      const a = date(e!);
      const b = date(s!);
      return a && b ? Math.round((a.getTime() - b.getTime()) / DAY) : null;
    },
  },
  NETTOARBEITSTAGE: {
    min: 2,
    max: 2,
    run: ([s, e]) => {
      let a = date(s!);
      let b = date(e!);
      if (!a || !b) return null;
      const sign = a <= b ? 1 : -1;
      if (sign < 0) [a, b] = [b, a];
      let n = 0;
      for (let t = a.getTime(); t <= b.getTime() && n < 100_000; t += DAY) {
        const wd = new Date(t).getUTCDay();
        if (wd !== 0 && wd !== 6) n++;
      }
      return n * sign;
    },
  },
  EDATUM: {
    min: 2,
    max: 2,
    run: ([d, m]) => {
      const x = date(d!);
      if (!x) return null;
      return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + num(m!), x.getUTCDate()));
    },
  },
  VERKETTEN: { min: 1, run: (a) => a.map(formulaText).join('') },
  LÄNGE: { min: 1, max: 1, run: ([t]) => formulaText(t!).length },
  GROSS: { min: 1, max: 1, run: ([t]) => formulaText(t!).toUpperCase() },
  KLEIN: { min: 1, max: 1, run: ([t]) => formulaText(t!).toLowerCase() },
  LINKS: { min: 1, max: 2, run: ([t, n]) => formulaText(t!).slice(0, num(n ?? 1)) },
  RECHTS: {
    min: 1,
    max: 2,
    run: ([t, n]) => {
      const s = formulaText(t!);
      const k = num(n ?? 1);
      return k <= 0 ? '' : s.slice(-k);
    },
  },
  ENTHÄLT: {
    min: 2,
    max: 2,
    run: ([t, s]) => formulaText(t!).toLowerCase().includes(formulaText(s!).toLowerCase()),
  },
  WERT: { min: 1, max: 1, run: ([t]) => num(t!) },
};

function nums(a: FormulaValue[]) {
  return flat(a)
    .filter((v) => !empty(v))
    .map(num);
}

/** Formel auswerten; `get` liefert den Wert eines Feldes nach Namen. */
export function evaluateFormula(ast: Node, get: (name: string) => FormulaValue): FormulaValue {
  const ev = (n: Node): FormulaValue => {
    switch (n.k) {
      case 'num':
        return n.v;
      case 'str':
        return n.v;
      case 'bool':
        return n.v;
      case 'ref':
        return get(n.name);
      case 'un':
        return n.op === '-' ? -num(ev(n.a)) : num(ev(n.a));
      case 'call': {
        const fn = FUNCTIONS[n.name]!;
        if (n.args.length < fn.min || (fn.max !== undefined && n.args.length > fn.max)) {
          throw new FormulaError(`Falsche Anzahl Argumente: ${FUNCTION_HELP[n.name] ?? n.name}`);
        }
        if (n.name === 'WENN') {
          return bool(ev(n.args[0]!)) ? ev(n.args[1]!) : n.args[2] ? ev(n.args[2]) : false;
        }
        return fn.run(n.args.map(ev));
      }
      case 'bin': {
        const a = ev(n.a);
        const b = ev(n.b);
        switch (n.op) {
          case '&':
            return formulaText(a) + formulaText(b);
          case '=':
            return compare(a, b) === 0;
          case '<>':
            return compare(a, b) !== 0;
          case '<':
            return compare(a, b) < 0;
          case '>':
            return compare(a, b) > 0;
          case '<=':
            return compare(a, b) <= 0;
          case '>=':
            return compare(a, b) >= 0;
          case '+':
            if (isDate(a) && !isDate(b)) return new Date(a.getTime() + num(b) * DAY);
            if (isDate(b) && !isDate(a)) return new Date(b.getTime() + num(a) * DAY);
            return num(a) + num(b);
          case '-':
            if (isDate(a) && isDate(b)) return Math.round((a.getTime() - b.getTime()) / DAY);
            if (isDate(a)) return new Date(a.getTime() - num(b) * DAY);
            return num(a) - num(b);
          case '*':
            return num(a) * num(b);
          case '/': {
            const d = num(b);
            if (d === 0) throw new FormulaError('Teilen durch 0.');
            return num(a) / d;
          }
          case '^':
            return num(a) ** num(b);
        }
      }
    }
    throw new FormulaError('Ungültige Formel.');
  };
  const out = ev(ast);
  if (typeof out === 'number' && !Number.isFinite(out))
    throw new FormulaError('Ergebnis ist keine Zahl.');
  return out;
}

export type FormulaAst = Node;
