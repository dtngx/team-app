import { z } from 'zod';

/* Kosten im gemeinsamen Workspace: Kostenarten mit Schlüssel, Posten, Saldo. */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum als JJJJ-MM-TT.');

/** Anteile je Partei in Prozent; Summe 100 (auf 0,01 genau). */
export const sharesInput = z
  .record(z.string().max(64), z.number().min(0).max(100))
  .refine((s) => Math.abs(Object.values(s).reduce((a, b) => a + b, 0) - 100) < 0.011, {
    message: 'Die Anteile müssen zusammen 100 % ergeben.',
  });
export type Shares = Record<string, number>;

export const costCategoryInput = z.object({
  name: z.string().trim().min(1).max(80),
  shares: sharesInput.optional(),
});
export const costCategoryPatch = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  shares: sharesInput.optional(),
  active: z.boolean().optional(),
  position: z.number().finite().optional(),
});

export const costItemInput = z.object({
  day,
  /** Cent, bis 10 Mio. € */
  amount: z.number().int().min(1).max(1_000_000_000),
  categoryId: z.string().max(64),
  paidBy: z.string().max(64),
  /** Nur Admins; null = Schlüssel der Kostenart. */
  shares: sharesInput.nullable().optional(),
  receiptId: z.string().max(64).nullable().optional(),
  note: z.string().max(500).optional(),
});
export type CostItemInput = z.infer<typeof costItemInput>;

export type CostPartyDto = { id: string; name: string };
export type CostCategoryDto = {
  id: string;
  name: string;
  shares: Shares;
  active: boolean;
  position: number;
};
export type CostSetupDto = {
  parties: CostPartyDto[];
  categories: CostCategoryDto[];
  isAdmin: boolean;
};
export type CostItemDto = {
  id: string;
  day: string;
  amount: number;
  categoryId: string | null;
  paidBy: string | null;
  /** Wirksamer Schlüssel und ob er abweicht. */
  shares: Shares;
  custom: boolean;
  /** Anteile in Cent je Partei (Summe = Betrag). */
  split: Record<string, number>;
  receipt: { id: string; name: string; url: string } | null;
  note: string;
  createdBy: { id: string; name: string } | null;
  canEdit: boolean;
};

/** Gleichmäßiger Schlüssel (Rest auf die ersten Parteien). */
export function equalShares(ids: string[]): Shares {
  if (!ids.length) return {};
  const base = Math.floor(10000 / ids.length);
  let rest = 10000 - base * ids.length;
  return Object.fromEntries(ids.map((id) => [id, (base + (rest-- > 0 ? 1 : 0)) / 100]));
}

/** Betrag (Cent) nach Schlüssel aufteilen; Rundungsrest nach größtem Rest. */
export function splitCents(amount: number, shares: Shares): Record<string, number> {
  const entries = Object.entries(shares).filter(([, p]) => p > 0);
  const total = entries.reduce((s, [, p]) => s + p, 0);
  if (!entries.length || total <= 0) return {};
  const raw = entries.map(([id, p]) => ({ id, exact: (amount * p) / total }));
  const out = Object.fromEntries(raw.map((r) => [r.id, Math.floor(r.exact)]));
  let rest = amount - Object.values(out).reduce((s, v) => s + v, 0);
  for (const r of [...raw].sort((a, b) => (b.exact % 1) - (a.exact % 1))) {
    if (rest <= 0) break;
    out[r.id]! += 1;
    rest--;
  }
  return out;
}

/** „1.234,56“, „1234.5“, „12“ → Cent; null bei Unsinn. */
export function parseEuro(text: string): number | null {
  let s = text.trim().replace(/\s|€/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{0,2})?$/.test(s)) return null;
  return Math.round(parseFloat(s) * 100);
}

const euro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
/** Cent → „1.234,56 €“ */
export const formatEuro = (cents: number) => euro.format(cents / 100);
