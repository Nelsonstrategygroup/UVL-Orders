// The Pricing report (Reports > Prices; Lucas, 11/30/26): what every product
// cost, for whom, and from when. A lookup history, not an audit: one price
// per product, customer and start date (a re-save that day replaces it).
//
// Works on any dated price: product prices, Mohawk charges and freight. Each
// is a HistoryRow with a key (what it's the price of) and a value to compare.

import { addDays } from "../dates";
import { priceFor, toFixedInt, type PriceRow } from "./prices";

/** One dated price of any kind. */
export type HistoryRow = {
  id: string;
  /** What it's the price of: a product id, "charge:<product id>" or "freight". */
  key: string;
  /** Blank: the default (everyone). */
  customer_id: string | null;
  /** To compare: two rows with the same value are the same price ("135000", "per_delivery 400000"). */
  value: string;
  effective_from: string;
  ends_on?: string | null;
  entered_at?: string;
  entered_by_name?: string;
  reason?: string;
  note?: string;
};

/** A price's value to compare: the same for 13.5, "13.50" and "13.5000". */
export function priceValue(price: number | string): string {
  return toFixedInt(price, 4).toString();
}

export type PriceEventKind = "opening" | "new" | "ended";

/** A line of the history: a price starting, or a customer's own price ending. */
export type PriceEvent = {
  row: HistoryRow;
  kind: PriceEventKind;
  /** The day it applies from: the start date, or for "ended" the day after it ended. */
  effective: string;
};

/**
 * Every price change, newest first.
 * - The prices on a product's first date are its "Opening price" (the 10/8/26
 *   load, or the first price of a product added later).
 * - A price the same as the one before it for the same customer isn't a
 *   change and doesn't show (Lucas: "if there was no new price then there
 *   doesn't need to be a note of it").
 * - A customer's own price that ended shows as its own line the day after,
 *   unless a new price of theirs starts that day.
 */
export function priceEvents(rows: HistoryRow[]): PriceEvent[] {
  const first = new Map<string, string>();
  for (const r of rows) {
    const f = first.get(r.key);
    if (!f || r.effective_from < f) first.set(r.key, r.effective_from);
  }
  const series = new Map<string, HistoryRow[]>();
  for (const r of rows) {
    const k = `${r.key}|${r.customer_id ?? ""}`;
    series.set(k, [...(series.get(k) ?? []), r]);
  }
  const out: PriceEvent[] = [];
  for (const list of series.values()) {
    list.sort((a, b) => a.effective_from.localeCompare(b.effective_from));
    list.forEach((r, i) => {
      const prev = list[i - 1];
      const next = list[i + 1];
      const same = prev && prev.value === r.value && !prev.ends_on;
      if (!same) out.push({ row: r, kind: r.effective_from === first.get(r.key) ? "opening" : "new", effective: r.effective_from });
      if (r.ends_on) {
        const after = addDays(r.ends_on, 1);
        if (!next || next.effective_from > after) out.push({ row: r, kind: "ended", effective: after });
      }
    });
  }
  return out.sort(
    (a, b) =>
      b.effective.localeCompare(a.effective) ||
      a.row.key.localeCompare(b.row.key) ||
      (a.row.customer_id ?? "").localeCompare(b.row.customer_id ?? ""),
  );
}

/** The heading a change is grouped under, with its date: its reason, or what kind of change it is. */
export function eventReason(e: PriceEvent): string {
  if (e.kind === "ended") return "Customer price ended";
  const r = (e.row.reason ?? "").trim();
  if (r) return r;
  return e.kind === "opening" ? "Opening price" : "No reason given";
}

export type ChangeGroup = { effective: string; reason: string; events: PriceEvent[] };

/** Changes that share a start date and a reason, together ("Nov 26, 2026 · PCC price sheet · 26 changes"). Newest first. */
export function changeGroups(events: PriceEvent[]): ChangeGroup[] {
  const out: ChangeGroup[] = [];
  const byKey = new Map<string, ChangeGroup>();
  for (const e of events) {
    const reason = eventReason(e);
    const k = `${e.effective}|${reason}`;
    let g = byKey.get(k);
    if (!g) {
      g = { effective: e.effective, reason, events: [] };
      byKey.set(k, g);
      out.push(g);
    }
    g.events.push(e);
  }
  return out.sort((a, b) => b.effective.localeCompare(a.effective));
}

/** A customer's (or chain's) own price on a date, not the chain's or the default: null if none or ended. */
export function ownPriceOn(prices: PriceRow[], productId: string, customerId: string, date: string): PriceRow | null {
  return priceFor(
    prices.filter((p) => p.customer_id === customerId),
    productId,
    customerId,
    date,
  );
}

/** The customers and chains with a price of their own on a date, for any of these products. */
export function customersWithOwnPrices(prices: PriceRow[], productIds: string[], date: string): string[] {
  const ids = new Set(prices.map((p) => p.customer_id).filter((c): c is string => !!c));
  return [...ids].filter((c) => productIds.some((p) => ownPriceOn(prices, p, c, date)));
}

/** A stretch of time one customer paid one price. */
export type PricePeriod = {
  from: string;
  /** The last day; null: still today. */
  to: string | null;
  /** null: no price then (Price needed). */
  row: PriceRow | null;
};

/**
 * Every price a customer paid for a product, newest first: their own, their
 * chain's or the default, whichever applied, up to `today`. The answer to
 * "what was Newport paying for sirloin in October?".
 */
export function customerPeriods(
  prices: PriceRow[],
  productId: string,
  customerId: string,
  chainId: string | null,
  today: string,
): PricePeriod[] {
  const mine = prices.filter(
    (p) => p.product_id === productId && (p.customer_id === null || p.customer_id === customerId || p.customer_id === chainId),
  );
  const dates = [
    ...new Set(mine.flatMap((p) => [p.effective_from, ...(p.ends_on ? [addDays(p.ends_on, 1)] : [])])),
  ]
    .filter((d) => d <= today)
    .sort();
  const out: PricePeriod[] = [];
  for (const d of dates) {
    const row = priceFor(mine, productId, customerId, d, chainId);
    const last = out[out.length - 1];
    const same =
      last &&
      ((last.row === null && row === null) ||
        (last.row && row && last.row.customer_id === row.customer_id && priceValue(last.row.price) === priceValue(row.price)));
    if (same) continue;
    if (last) last.to = addDays(d, -1);
    if (!last && !row) continue;
    out.push({ from: d, to: null, row });
  }
  return out.reverse();
}

/** An invoice line as the report sees it (public.price_report_lines()). */
export type ReportLine = {
  invoice_id: string;
  number: string | null;
  status: string;
  invoice_date: string;
  customer_id: string;
  product_id: string;
  kind: string;
  /** Its own price: set when finalized (or typed); blank on a draft. */
  line_price: number | string | null;
  /** The price list's for its date and customer. */
  list_price: number | string | null;
};

export type PriceCount = {
  /** null: no price (Price needed). */
  price: number | string | null;
  finalized: number;
  draft: number;
};

/**
 * How many invoice lines of a product were billed at each price, highest
 * first: finalized ones at their own price, drafts at the price list's.
 */
export function linesByPrice(lines: ReportLine[], productId: string): PriceCount[] {
  const m = new Map<string, PriceCount>();
  for (const l of lines) {
    if (l.product_id !== productId) continue;
    const price = l.line_price ?? l.list_price;
    const k = price == null ? "none" : priceValue(price);
    const c = m.get(k) ?? { price, finalized: 0, draft: 0 };
    if (l.status === "draft") c.draft++;
    else c.finalized++;
    m.set(k, c);
  }
  return [...m.values()].sort((a, b) => {
    if (a.price == null) return 1;
    if (b.price == null) return -1;
    const d = toFixedInt(b.price, 4) - toFixedInt(a.price, 4);
    return d > BigInt(0) ? 1 : d < BigInt(0) ? -1 : 0;
  });
}

/** Lines with a price of their own that isn't the price list's for their date and customer. Listed, never changed. */
export function mismatchedLines(lines: ReportLine[]): ReportLine[] {
  return lines
    .filter((l) => l.line_price != null && (l.list_price == null || priceValue(l.line_price) !== priceValue(l.list_price)))
    .sort((a, b) => b.invoice_date.localeCompare(a.invoice_date) || (a.number ?? "").localeCompare(b.number ?? ""));
}
