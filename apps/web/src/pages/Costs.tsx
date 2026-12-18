import {
  formatEuro,
  parseEuro,
  splitCents,
  type CostCategoryDto,
  type CostItemDto,
  type CostPartyDto,
  type Shares,
} from '@team-app/shared';
import {
  ChartColumn,
  ChevronLeft,
  ChevronRight,
  Download,
  Paperclip,
  Plus,
  Receipt,
  Tags,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { useWorkspace } from '../components/Shell';
import { t } from '../i18n';
import { errorText } from '../lib/api';
import { uploadReceipt, useCostActions, useCostItems, useCostSetup } from '../lib/costs';
import { useMe } from '../lib/queries';
import { fromIso, iso } from '../lib/times';
import { toast } from '../lib/toast';
import { confirmAction } from '../lib/confirm';

type Tab = 'posten' | 'auswertung' | 'arten';
const TAB_KEY = 'kosten-tab';
type Period = { kind: 'monat' | 'jahr'; start: Date };

const monthFmt = new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric' });
const dayFmt = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });
const pct = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 2 })} %`;
/** Betrag ohne Währungszeichen für Eingabe und Export: „1.234,56“. */
const plain = (cents: number) =>
  (cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function periodRange(p: Period) {
  const y = p.start.getFullYear();
  if (p.kind === 'jahr') return { from: `${y}-01-01`, to: `${y}-12-31`, label: String(y) };
  const first = new Date(y, p.start.getMonth(), 1);
  const last = new Date(y, p.start.getMonth() + 1, 0);
  return { from: iso(first), to: iso(last), label: monthFmt.format(first) };
}

/** Kosten des gemeinsamen Workspaces: Posten, Auswertung mit Saldo, Kostenarten. */
export function CostsPage() {
  const { current } = useWorkspace();
  const { data: me } = useMe();
  // Kosten gehören zum gemeinsamen Workspace (Büro E2), auch aus einem Büro heraus.
  const shared =
    current?.kind === 'gemeinsam'
      ? current
      : (me?.workspaces ?? []).find((w) => w.kind === 'gemeinsam');
  const ws = shared?.id ?? '';
  const { data: setup } = useCostSetup(ws);
  const [tab, setTab] = useState<Tab>(() => {
    try {
      return (localStorage.getItem(TAB_KEY) as Tab) || 'posten';
    } catch {
      return 'posten';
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
  const [period, setPeriod] = useState<Period>({ kind: 'monat', start: new Date() });
  const { from, to, label } = periodRange(period);
  const { data: items = [] } = useCostItems(ws, from, to);
  const [editing, setEditing] = useState<CostItemDto | 'new' | null>(null);
  useEffect(() => {
    document.title = `${t.costs.title} · ${t.app.name}`;
    return () => void (document.title = t.app.name);
  }, []);

  if (me && !shared) {
    return (
      <article className="page page-db costs">
        <div className="page-head module-head">
          <h1 className="page-title module-title">{t.costs.title}</h1>
          <p className="module-sub">{t.costs.none}</p>
        </div>
      </article>
    );
  }

  const parties = setup?.parties ?? [];
  const categories = setup?.categories ?? [];
  const admin = Boolean(setup?.isAdmin);
  const tabs: { key: Tab; label: string; icon: LucideIcon }[] = [
    { key: 'posten', label: t.costs.items, icon: Receipt },
    { key: 'auswertung', label: t.costs.report, icon: ChartColumn },
    ...(admin ? [{ key: 'arten' as Tab, label: t.costs.categories, icon: Tags }] : []),
  ];
  const active = tabs.some((x) => x.key === tab) ? tab : 'posten';
  const move = (n: number) =>
    setPeriod((p) => ({
      ...p,
      start:
        p.kind === 'jahr'
          ? new Date(p.start.getFullYear() + n, 0, 1)
          : new Date(p.start.getFullYear(), p.start.getMonth() + n, 1),
    }));
  const total = items.reduce((s, i) => s + i.amount, 0);

  return (
    <article className="page page-db costs">
      <div className="page-head module-head">
        <h1 className="page-title module-title">{t.costs.title}</h1>
        <p className="module-sub">{t.costs.sub(shared?.name ?? '')}</p>
      </div>
      <div className="db-bar">
        <div className="db-views">
          {tabs.map(({ key, label: l, icon: Icon }) => (
            <button
              key={key}
              className={`db-tab${active === key ? ' on' : ''}`}
              onClick={() => select(key)}
            >
              <Icon size={14} />
              {l}
            </button>
          ))}
        </div>
        <div className="cal-actions">
          <button className="btn primary sm" onClick={() => setEditing('new')}>
            <Plus />
            {t.costs.add}
          </button>
        </div>
      </div>

      {active !== 'arten' && (
        <div className="week-bar">
          <div className="week-nav">
            <button className="icon-btn" onClick={() => move(-1)} title={t.costs.prev}>
              <ChevronLeft />
            </button>
            <button className="icon-btn" onClick={() => move(1)} title={t.costs.next}>
              <ChevronRight />
            </button>
            <span className="week-label">
              <b>{label}</b>
              <span>{formatEuro(total)}</span>
            </span>
          </div>
          <div className="report-tools">
            <div className="seg" role="tablist">
              {(['monat', 'jahr'] as const).map((k) => (
                <button
                  key={k}
                  role="tab"
                  aria-selected={period.kind === k}
                  className={period.kind === k ? 'on' : ''}
                  onClick={() => setPeriod({ kind: k, start: period.start })}
                >
                  {k === 'monat' ? t.costs.month : t.costs.year}
                </button>
              ))}
            </div>
            <button
              className="btn ghost sm"
              disabled={!items.length}
              onClick={() => exportCsv(items, parties, categories, label)}
            >
              <Download size={14} />
              {t.costs.export}
            </button>
          </div>
        </div>
      )}

      {active === 'posten' && (
        <Items
          items={items}
          parties={parties}
          categories={categories}
          onOpen={(i) => setEditing(i)}
        />
      )}
      {active === 'auswertung' && (
        <Report items={items} parties={parties} categories={categories} />
      )}
      {active === 'arten' && <Categories ws={ws} parties={parties} categories={categories} />}

      {editing && setup && (
        <ItemDialog
          ws={ws}
          item={editing === 'new' ? undefined : editing}
          parties={parties}
          categories={categories}
          admin={admin}
          onClose={() => setEditing(null)}
        />
      )}
    </article>
  );
}

/* ------------------------------- Rechnen ------------------------------- */

/** Bezahlt, Anteil und Saldo je Partei (Cent). */
function balances(items: CostItemDto[], parties: CostPartyDto[]) {
  const out = new Map(parties.map((p) => [p.id, { paid: 0, owed: 0 }]));
  for (const i of items) {
    if (i.paidBy) out.get(i.paidBy) && (out.get(i.paidBy)!.paid += i.amount);
    for (const [pid, c] of Object.entries(i.split)) out.get(pid) && (out.get(pid)!.owed += c);
  }
  return parties.map((p) => {
    const b = out.get(p.id)!;
    return { party: p, paid: b.paid, owed: b.owed, balance: b.paid - b.owed };
  });
}

const partyIndex = (parties: CostPartyDto[], id: string | null) =>
  Math.max(
    0,
    parties.findIndex((p) => p.id === id),
  );

function Balances({ items, parties }: { items: CostItemDto[]; parties: CostPartyDto[] }) {
  return (
    <div className="ct-balances">
      {balances(items, parties).map((b, i) => (
        <div key={b.party.id} className={`ct-card p${i % 4}`}>
          <div className="ct-card-head">
            <i className="ct-dot" />
            {b.party.name}
          </div>
          <dl>
            <dt>{t.costs.paid}</dt>
            <dd>{formatEuro(b.paid)}</dd>
            <dt>{t.costs.share}</dt>
            <dd>{formatEuro(b.owed)}</dd>
          </dl>
          <div className={`ct-balance${b.balance > 0 ? ' plus' : b.balance < 0 ? ' minus' : ''}`}>
            <span>{t.costs.balance}</span>
            <b>
              {b.balance > 0 ? '+' : ''}
              {formatEuro(b.balance)}
            </b>
            <small>
              {b.balance > 0 ? t.costs.gets : b.balance < 0 ? t.costs.owes : t.costs.even}
            </small>
          </div>
        </div>
      ))}
    </div>
  );
}

/* -------------------------------- Posten -------------------------------- */

function Items({
  items,
  parties,
  categories,
  onOpen,
}: {
  items: CostItemDto[];
  parties: CostPartyDto[];
  categories: CostCategoryDto[];
  onOpen: (i: CostItemDto) => void;
}) {
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const partyName = new Map(parties.map((p) => [p.id, p.name]));
  return (
    <>
      <Balances items={items} parties={parties} />
      {!items.length ? (
        <p className="tt-empty">{t.costs.empty}</p>
      ) : (
        <div className="ct-scroll">
          <table className="ct-table">
            <thead>
              <tr>
                <th className="ct-c-date">{t.costs.date}</th>
                <th>{t.costs.note}</th>
                <th className="ct-c-cat">{t.costs.category}</th>
                <th className="ct-c-paid">{t.costs.paidBy}</th>
                <th className="ct-c-split">{t.costs.split}</th>
                <th className="ct-c-amount">{t.costs.amount}</th>
                <th className="ct-c-receipt" aria-label={t.costs.receipt} />
              </tr>
            </thead>
            <tbody>
              {[...items].reverse().map((i) => (
                <tr
                  key={i.id}
                  onClick={() => i.canEdit && onOpen(i)}
                  className={i.canEdit ? 'can' : ''}
                >
                  <td className="ct-c-date">{dayFmt.format(fromIso(i.day))}</td>
                  <td className="ct-note">{i.note || <span className="muted">–</span>}</td>
                  <td className="ct-c-cat">{(i.categoryId && catName.get(i.categoryId)) || '–'}</td>
                  <td className="ct-c-paid">
                    <span className={`ct-party p${partyIndex(parties, i.paidBy) % 4}`}>
                      <i className="ct-dot" />
                      {(i.paidBy && partyName.get(i.paidBy)) || '–'}
                    </span>
                  </td>
                  <td className="ct-c-split">
                    <SplitBar shares={i.shares} parties={parties} custom={i.custom} />
                  </td>
                  <td className="ct-c-amount">{formatEuro(i.amount)}</td>
                  <td className="ct-c-receipt">
                    {i.receipt && (
                      <a
                        href={i.receipt.url}
                        target="_blank"
                        rel="noreferrer"
                        title={i.receipt.name}
                        className="icon-btn sm"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Paperclip />
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** Schlüssel als schmaler Balken mit Prozenten im Titel. */
function SplitBar({
  shares,
  parties,
  custom,
}: {
  shares: Shares;
  parties: CostPartyDto[];
  custom?: boolean;
}) {
  const title = parties
    .filter((p) => shares[p.id])
    .map((p) => `${p.name}: ${pct(shares[p.id]!)}`)
    .join('\n');
  return (
    <span className="ct-split" title={title}>
      <span className="ct-split-bar">
        {parties.map((p, i) =>
          shares[p.id] ? (
            <span key={p.id} className={`p${i % 4}`} style={{ flexGrow: shares[p.id] }} />
          ) : null,
        )}
      </span>
      {custom && <small>{t.costs.custom}</small>}
    </span>
  );
}

/* ------------------------------ Auswertung ------------------------------ */

function Report({
  items,
  parties,
  categories,
}: {
  items: CostItemDto[];
  parties: CostPartyDto[];
  categories: CostCategoryDto[];
}) {
  const rows = categories
    .map((c) => {
      const list = items.filter((i) => i.categoryId === c.id);
      const per = Object.fromEntries(
        parties.map((p) => [p.id, list.reduce((s, i) => s + (i.split[p.id] ?? 0), 0)]),
      );
      return { c, total: list.reduce((s, i) => s + i.amount, 0), per };
    })
    .filter((r) => r.total > 0);
  const total = items.reduce((s, i) => s + i.amount, 0);
  return (
    <>
      <Balances items={items} parties={parties} />
      {!items.length ? (
        <p className="tt-empty">{t.costs.empty}</p>
      ) : (
        <div className="ct-scroll">
          <table className="ct-table ct-report">
            <thead>
              <tr>
                <th>{t.costs.byCategory}</th>
                {parties.map((p, i) => (
                  <th key={p.id} className="ct-c-amount">
                    <span className={`ct-party p${i % 4}`}>
                      <i className="ct-dot" />
                      {p.name}
                    </span>
                  </th>
                ))}
                <th className="ct-c-amount">{t.costs.total}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.c.id}>
                  <td>{r.c.name}</td>
                  {parties.map((p) => (
                    <td key={p.id} className="ct-c-amount">
                      {r.per[p.id] ? formatEuro(r.per[p.id]!) : <span className="muted">–</span>}
                    </td>
                  ))}
                  <td className="ct-c-amount ct-strong">{formatEuro(r.total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>{t.costs.total}</td>
                {balances(items, parties).map((b) => (
                  <td key={b.party.id} className="ct-c-amount">
                    {formatEuro(b.owed)}
                  </td>
                ))}
                <td className="ct-c-amount">{formatEuro(total)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </>
  );
}

function exportCsv(
  items: CostItemDto[],
  parties: CostPartyDto[],
  categories: CostCategoryDto[],
  label: string,
) {
  const cat = new Map(categories.map((c) => [c.id, c.name]));
  const party = new Map(parties.map((p) => [p.id, p.name]));
  const rows: string[][] = [
    [
      'Datum',
      'Beschreibung',
      'Kostenart',
      'Bezahlt von',
      'Betrag',
      ...parties.map((p) => `Anteil ${p.name}`),
      'Beleg',
    ],
  ];
  for (const i of items) {
    rows.push([
      fromIso(i.day).toLocaleDateString('de-DE'),
      i.note,
      (i.categoryId && cat.get(i.categoryId)) || '',
      (i.paidBy && party.get(i.paidBy)) || '',
      plain(i.amount),
      ...parties.map((p) => plain(i.split[p.id] ?? 0)),
      i.receipt?.name ?? '',
    ]);
  }
  rows.push([]);
  rows.push(['Partei', 'Bezahlt', 'Anteil', 'Saldo']);
  for (const b of balances(items, parties)) {
    rows.push([b.party.name, plain(b.paid), plain(b.owed), plain(b.balance)]);
  }
  const csv =
    '﻿' + rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `Kosten ${label}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ------------------------------ Kostenarten ------------------------------ */

function Categories({
  ws,
  parties,
  categories,
}: {
  ws: string;
  parties: CostPartyDto[];
  categories: CostCategoryDto[];
}) {
  const actions = useCostActions(ws);
  const [name, setName] = useState('');
  return (
    <div className="ct-cats">
      <p className="tt-hint">{t.costs.keyHint}</p>
      <div className="ct-scroll">
        <table className="ct-table ct-keys">
          <thead>
            <tr>
              <th>{t.costs.category}</th>
              {parties.map((p, i) => (
                <th key={p.id} className="ct-c-key">
                  <span className={`ct-party p${i % 4}`}>
                    <i className="ct-dot" />
                    {p.name}
                  </span>
                </th>
              ))}
              <th className="ct-c-active">{t.costs.active}</th>
              <th className="ct-c-receipt" />
            </tr>
          </thead>
          <tbody>
            {categories.map((c) => (
              <CategoryRow key={c.id} c={c} parties={parties} actions={actions} />
            ))}
          </tbody>
        </table>
      </div>
      <form
        className="acts-add"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) actions.addCategory.mutate(name.trim());
          setName('');
        }}
      >
        <Plus size={14} />
        <input
          value={name}
          placeholder={t.costs.addCategory}
          onChange={(e) => setName(e.target.value)}
        />
        {name && (
          <button type="button" className="icon-btn sm" onClick={() => setName('')}>
            <X />
          </button>
        )}
      </form>
    </div>
  );
}

function CategoryRow({
  c,
  parties,
  actions,
}: {
  c: CostCategoryDto;
  parties: CostPartyDto[];
  actions: ReturnType<typeof useCostActions>;
}) {
  const [shares, setShares] = useState<Record<string, string>>({});
  useEffect(
    () =>
      setShares(
        Object.fromEntries(
          parties.map((p) => [p.id, String(c.shares[p.id] ?? 0).replace('.', ',')]),
        ),
      ),
    [c.shares, parties],
  );
  const sum = parties.reduce(
    (s, p) => s + (Number((shares[p.id] ?? '0').replace(',', '.')) || 0),
    0,
  );
  const ok = Math.abs(sum - 100) < 0.011;
  const commit = () => {
    if (!ok) return;
    const next = Object.fromEntries(
      parties.map((p) => [p.id, Number((shares[p.id] ?? '0').replace(',', '.')) || 0]),
    );
    if (parties.every((p) => next[p.id] === (c.shares[p.id] ?? 0))) return;
    actions.updateCategory.mutate({ id: c.id, shares: next });
  };
  return (
    <tr className={c.active ? '' : 'off'}>
      <td>
        <input
          className="acts-name"
          defaultValue={c.name}
          aria-label={t.costs.category}
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v && v !== c.name) actions.updateCategory.mutate({ id: c.id, name: v });
            else e.target.value = c.name;
          }}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        {!ok && <small className="ct-bad">{t.costs.badShares(sum.toLocaleString('de-DE'))}</small>}
      </td>
      {parties.map((p) => (
        <td key={p.id} className="ct-c-key">
          <span className={`ct-pct${ok ? '' : ' bad'}`}>
            <input
              inputMode="decimal"
              value={shares[p.id] ?? ''}
              aria-label={`${c.name}, ${p.name}`}
              onChange={(e) => setShares((s) => ({ ...s, [p.id]: e.target.value }))}
              onFocus={(e) => e.target.select()}
              onBlur={commit}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
            />
            %
          </span>
        </td>
      ))}
      <td className="ct-c-active">
        <input
          type="checkbox"
          checked={c.active}
          aria-label={t.costs.active}
          onChange={(e) => actions.updateCategory.mutate({ id: c.id, active: e.target.checked })}
        />
      </td>
      <td className="ct-c-receipt">
        <button
          className="icon-btn sm"
          title={t.costs.remove}
          onClick={async () => {
            const ok = await confirmAction({
              title: t.confirm.category,
              text: t.confirm.irreversible,
              confirm: t.confirm.delete,
              danger: true,
            });
            if (ok) actions.removeCategory.mutate(c.id);
          }}
        >
          <Trash2 />
        </button>
      </td>
    </tr>
  );
}

/* -------------------------------- Dialog -------------------------------- */

function ItemDialog({
  ws,
  item,
  parties,
  categories,
  admin,
  onClose,
}: {
  ws: string;
  item?: CostItemDto;
  parties: CostPartyDto[];
  categories: CostCategoryDto[];
  admin: boolean;
  onClose: () => void;
}) {
  const { data: me } = useMe();
  const actions = useCostActions(ws);
  const fileRef = useRef<HTMLInputElement>(null);
  const myParty =
    parties.find((p) => me?.workspaces.some((w) => w.id === p.id))?.id ?? parties[0]?.id ?? '';
  const active = categories.filter((c) => c.active || c.id === item?.categoryId);
  const [f, setF] = useState(() => ({
    day: item?.day ?? iso(new Date()),
    amount: item ? plain(item.amount) : '',
    categoryId: item?.categoryId ?? active[0]?.id ?? '',
    paidBy: item?.paidBy ?? myParty,
    note: item?.note ?? '',
    custom: item?.custom ?? false,
    shares: Object.fromEntries(
      parties.map((p) => [p.id, String(item?.shares[p.id] ?? 0).replace('.', ',')]),
    ) as Record<string, string>,
    receipt: item?.receipt ?? null,
  }));
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const category = categories.find((c) => c.id === f.categoryId);
  const effective: Shares = useMemo(
    () =>
      f.custom
        ? Object.fromEntries(
            parties.map((p) => [p.id, Number((f.shares[p.id] ?? '0').replace(',', '.')) || 0]),
          )
        : (category?.shares ?? {}),
    [f.custom, f.shares, category, parties],
  );
  const sum = Object.values(effective).reduce((a, b) => a + b, 0);
  const cents = parseEuro(f.amount);
  const preview = cents ? splitCents(cents, effective) : {};

  const toggleCustom = (on: boolean) =>
    setF((x) => ({
      ...x,
      custom: on,
      shares: Object.fromEntries(
        parties.map((p) => [p.id, String(category?.shares[p.id] ?? 0).replace('.', ',')]),
      ),
    }));

  const attach = async (file: File) => {
    setUploading(true);
    try {
      const r = await uploadReceipt(ws, file);
      set('receipt', { id: r.id, name: r.name, url: r.url });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    setError('');
    if (cents === null || cents <= 0) return setError(t.costs.badAmount);
    if (f.custom && Math.abs(sum - 100) > 0.011)
      return setError(t.costs.badShares(sum.toLocaleString('de-DE')));
    try {
      await actions.saveItem.mutateAsync({
        id: item?.id,
        day: f.day,
        amount: cents,
        categoryId: f.categoryId,
        paidBy: f.paidBy,
        note: f.note,
        receiptId: f.receipt?.id ?? null,
        ...(admin ? { shares: f.custom ? effective : null } : {}),
      });
      onClose();
    } catch (e) {
      setError(errorText(e));
    }
  };
  const remove = async () => {
    if (!item) return;
    if (
      !(await confirmAction({
        title: t.confirm.cost,
        text: t.confirm.costText,
        confirm: t.confirm.delete,
        danger: true,
      }))
    )
      return;
    await actions.removeItem.mutateAsync(item.id);
    toast(t.costs.deleted, undefined, 2500);
    onClose();
  };

  return (
    <Dialog
      title={item ? t.costs.edit : t.costs.add}
      onClose={onClose}
      foot={
        <>
          {item && (
            <button className="btn ghost sm danger cal-del" onClick={remove}>
              <Trash2 />
              {t.costs.delete}
            </button>
          )}
          <button className="btn ghost sm" onClick={onClose}>
            {t.costs.cancel}
          </button>
          <button
            className="btn primary sm"
            onClick={save}
            disabled={actions.saveItem.isPending || uploading || !f.categoryId}
          >
            {t.costs.save}
          </button>
        </>
      }
    >
      <div className="cal-form">
        <div className="ct-amount-row">
          <input
            className="ct-amount-input"
            inputMode="decimal"
            value={f.amount}
            placeholder="0,00"
            aria-label={t.costs.amount}
            autoFocus={!item}
            onChange={(e) => set('amount', e.target.value)}
            onBlur={() => cents !== null && set('amount', plain(cents))}
            onKeyDown={(e) => e.key === 'Enter' && save()}
          />
          <span className="ct-eur">€</span>
        </div>
        <label className="cal-row">
          <span className="cal-k">{t.costs.note}</span>
          <input
            className="input"
            value={f.note}
            placeholder={t.costs.notePlaceholder}
            onChange={(e) => set('note', e.target.value)}
          />
        </label>
        <div className="cal-row">
          <span className="cal-k">{t.costs.date}</span>
          <div className="cal-dt">
            <input
              type="date"
              className="input"
              value={f.day}
              onChange={(e) => e.target.value && set('day', e.target.value)}
            />
          </div>
        </div>
        <label className="cal-row">
          <span className="cal-k">{t.costs.category}</span>
          <select
            className="select"
            value={f.categoryId}
            onChange={(e) => set('categoryId', e.target.value)}
          >
            {active.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div className="cal-row">
          <span className="cal-k">{t.costs.paidBy}</span>
          <div className="seg ct-parties">
            {parties.map((p, i) => (
              <button
                key={p.id}
                className={f.paidBy === p.id ? 'on' : ''}
                onClick={() => set('paidBy', p.id)}
              >
                <i className={`ct-dot p${i % 4}`} />
                {p.name}
              </button>
            ))}
          </div>
        </div>
        <div className="cal-row at-top">
          <span className="cal-k">{t.costs.split}</span>
          <div className="ct-splitbox">
            <div className="ct-splitlist">
              {parties.map((p, i) => (
                <div key={p.id} className={`ct-splitline p${i % 4}`}>
                  <i className="ct-dot" />
                  <span className="ct-sname">{p.name}</span>
                  {f.custom ? (
                    <span className="ct-pct">
                      <input
                        inputMode="decimal"
                        value={f.shares[p.id] ?? ''}
                        aria-label={`${t.costs.split} ${p.name}`}
                        onChange={(e) => set('shares', { ...f.shares, [p.id]: e.target.value })}
                        onFocus={(e) => e.target.select()}
                      />
                      %
                    </span>
                  ) : (
                    <span className="ct-spct">{pct(effective[p.id] ?? 0)}</span>
                  )}
                  <span className="ct-samount">{cents ? formatEuro(preview[p.id] ?? 0) : ''}</span>
                </div>
              ))}
            </div>
            {admin ? (
              <label className="cal-check">
                <input
                  type="checkbox"
                  checked={f.custom}
                  onChange={(e) => toggleCustom(e.target.checked)}
                />
                {t.costs.customToggle}
              </label>
            ) : (
              f.custom && <small className="note">{t.costs.customHint}</small>
            )}
          </div>
        </div>
        <div className="cal-row">
          <span className="cal-k">{t.costs.receipt}</span>
          <div className="ct-receipt">
            {f.receipt && (
              <a href={f.receipt.url} target="_blank" rel="noreferrer" className="ct-file">
                <Paperclip size={14} />
                <span>{f.receipt.name}</span>
              </a>
            )}
            <button
              className="btn sm"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
            >
              <Paperclip />
              {uploading ? t.costs.uploading : f.receipt ? t.costs.replace : t.costs.attach}
            </button>
            {f.receipt && (
              <button
                className="icon-btn sm"
                aria-label={t.costs.remove}
                onClick={() => set('receipt', null)}
              >
                <X />
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,image/*"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void attach(file);
                e.target.value = '';
              }}
            />
          </div>
        </div>
      </div>
      {item?.createdBy && <p className="note cal-meta">{t.costs.createdBy(item.createdBy.name)}</p>}
      {error && <p className="error">{error}</p>}
    </Dialog>
  );
}
