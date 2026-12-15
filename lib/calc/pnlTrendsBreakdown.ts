// P&L Trends, stage 4 (12/13/26): sales broken down by customer (top 6 and
// Other; a chain such as PCC is one segment, its stores inside) and by product
// group (the 9 products.group_name groups, their products inside), price
// against volume for a group, and the spreadsheet of every period. Pure.

import { divRound, periodValues, type SalesPiece, type TrendPeriod } from "./pnlTrends";

const ZERO = BigInt(0);
const HUNDRED = BigInt(100);

export type By = "customer" | "group";

export type Part = { key: string; name: string; cents: bigint; lb: bigint };
export type Segment = Part & { parts: Part[] };

/** Biggest first; names break ties. */
const bigFirst = (a: Part, b: Part) => (b.cents > a.cents ? 1 : b.cents < a.cents ? -1 : a.name.localeCompare(b.name));

/**
 * One period's sales by customer or product group. A customer segment is a
 * chain (all its stores) or a customer with no chain; its parts are the
 * stores. A group segment's parts are its products.
 */
export function segments(pieces: SalesPiece[], by: By, chainName: (id: string) => string): Segment[] {
  const segs = new Map<string, Segment>();
  for (const s of pieces) {
    const key = by === "group" ? s.group : (s.chainId ?? s.customerId ?? `name:${s.customer}`);
    const name = by === "group" ? s.group : s.chainId ? chainName(s.chainId) : s.customer;
    const partKey = by === "group" ? (s.productId ?? `name:${s.product}`) : (s.customerId ?? `name:${s.customer}`);
    const partName = by === "group" ? s.product : s.customer;
    const seg = segs.get(key) ?? { key, name, cents: ZERO, lb: ZERO, parts: [] };
    seg.cents += s.cents;
    seg.lb += s.lb;
    const part = seg.parts.find((p) => p.key === partKey);
    if (part) {
      part.cents += s.cents;
      part.lb += s.lb;
    } else seg.parts.push({ key: partKey, name: partName, cents: s.cents, lb: s.lb });
    segs.set(key, seg);
  }
  return [...segs.values()].map((s) => ({ ...s, parts: [...s.parts].sort(bigFirst) })).sort(bigFirst);
}

export const OTHER_KEY = "__other";

export type Stack = {
  /** The segments drawn, biggest overall first; "Other customers" last when some were folded in. */
  keys: { key: string; name: string }[];
  /** Each period's amount per key (cents). */
  rows: { period: TrendPeriod; values: Map<string, bigint>; total: bigint }[];
};

/**
 * Sales of each period stacked by segment. Customers: the `top` biggest over
 * all the periods given, the rest as "Other customers". Groups: every group.
 */
export function stack(periods: TrendPeriod[], by: By, chainName: (id: string) => string, top = 6): Stack {
  const per = periods.map((p) => segments(p.salesDetail, by, chainName));
  const totals = new Map<string, Part>();
  for (const segs of per)
    for (const s of segs) {
      const t = totals.get(s.key) ?? { key: s.key, name: s.name, cents: ZERO, lb: ZERO };
      t.cents += s.cents;
      totals.set(s.key, t);
    }
  const order = [...totals.values()].sort(bigFirst);
  const keep = by === "customer" ? order.slice(0, top) : order;
  const kept = new Set(keep.map((k) => k.key));
  const folded = by === "customer" && order.length > keep.length;
  const keys = [...keep.map(({ key, name }) => ({ key, name })), ...(folded ? [{ key: OTHER_KEY, name: "Other customers" }] : [])];
  const rows = periods.map((period, i) => {
    const values = new Map<string, bigint>();
    let total = ZERO;
    for (const s of per[i]) {
      const k = kept.has(s.key) ? s.key : OTHER_KEY;
      values.set(k, (values.get(k) ?? ZERO) + s.cents);
      total += s.cents;
    }
    return { period, values, total };
  });
  return { keys, rows };
}

/** Cents per lb (to the cent), or null with no lb. */
export function perLb(cents: bigint, lb: bigint): bigint | null {
  return lb > ZERO ? divRound(cents * HUNDRED, lb) : null;
}

export type PriceVolume = {
  change: bigint;
  /** Δlb × last period's $/lb: what selling more or less would have made at the old price. */
  volume: bigint;
  /** The rest: the price (and mix inside the group). */
  price: bigint;
};

/** A group's change in sales split into volume and price. Null when either period sold none by the lb. */
export function priceVolume(now: Part, prior: Part): PriceVolume | null {
  const before = perLb(prior.cents, prior.lb);
  if (before == null || now.lb <= ZERO) return null;
  const change = now.cents - prior.cents;
  const volume = divRound((now.lb - prior.lb) * before, HUNDRED);
  return { change, volume, price: change - volume };
}

// ---------------------------------------------------------------------------
// The spreadsheet: one row per period, every line a column
// ---------------------------------------------------------------------------

const d = (c: bigint | null) => (c == null ? "" : (Number(c) / 100).toFixed(2));

/** Rows for toCsv(): one per period, its totals, then every line (income and expense) as a column. */
export function trendsRows(periods: TrendPeriod[], withFreezer: boolean): Record<string, string | number>[] {
  const names = new Map<string, string>();
  for (const p of periods) for (const l of p.lines) if (withFreezer || !l.freezer) names.set(l.key, `${l.side === "income" ? "Income" : "Expense"}: ${l.name}`);
  const cols = [...names.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  return periods.map((p) => {
    const tot = periodValues(p, "totals", withFreezer);
    const lamb = periodValues(p, "per_lamb", withFreezer);
    const lb = periodValues(p, "per_lb", withFreezer);
    const row: Record<string, string | number> = {
      Period: p.label,
      "First week": p.weeks[0],
      Weeks: p.weeks.length,
      "INV#": p.invFrom == null ? "" : p.invFrom === p.invTo ? String(p.invFrom) : `${p.invFrom}-${p.invTo}`,
      Status: p.draft ? "Draft" : p.status === "closed" ? "Closed" : "Reviewed",
      "Weeks not counted": p.notCounted.join(" "),
      Lambs: p.lambs,
      "Carcass lb": d(p.carcassLb),
      Income: d(tot.income),
      Expenses: d(tot.expense),
      "Net profit": d(tot.net),
      "Net per lamb": d(lamb.net),
      "Net per carcass lb": d(lb.net),
      // Not income (12/14/26): beside the totals, in none of them.
      "Donated product (not income)": d(p.donated ?? ZERO),
      "Total product moved (not income)": d(p.productMoved ?? ZERO),
    };
    for (const [key, name] of cols) row[name] = d(p.lines.find((l) => l.key === key)?.cents ?? ZERO);
    return row;
  });
}
