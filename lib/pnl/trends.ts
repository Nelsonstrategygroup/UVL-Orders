// P&L Trends' weeks, from the Weekly P&L's own result (lib/pnl/weekResult.ts),
// and the row saved for each in pnl_week_summaries (for Trends and Ask).

import type { SupabaseClient } from "@supabase/supabase-js";
import { displayName } from "@/lib/calc/customers";
import { weekFigures, type SalesPiece, type TrendLine, type TrendWeek, type WeekStatus } from "@/lib/calc/pnlTrends";
import { loadPnlShared, loadPnlWeekResult, type PnlShared, type PnlWeekResult, type PnlWeekStatusData } from "./weekResult";

/** Open, Reviewed or Closed, the same rule as the Weekly P&L's week bar. */
export function weekStatus(s: Pick<PnlWeekStatusData, "closed" | "reviews">): WeekStatus {
  return s.closed ? "closed" : s.reviews.length ? "reviewed" : "open";
}

/** One week's Trends figures from its Weekly P&L result. */
export function trendWeekFrom(week: string, r: PnlWeekResult, status: PnlWeekStatusData, shared: Pick<PnlShared, "catalog" | "customers">): TrendWeek {
  return weekFigures({
    week,
    inv: r.data.inv,
    p: r.p,
    carcass: r.pay.carcass,
    ii: r.ii,
    checks: r.checks,
    status: weekStatus(status),
    product: (id) => {
      const p = shared.catalog.productById.get(id);
      return p ? { group: p.group_name || "Other", name: p.name } : null;
    },
    customerName: (id) => {
      const c = shared.customers.byId.get(id);
      return c ? displayName(c, shared.customers.byId) : "Unknown customer";
    },
  });
}

/** Load and work out many weeks, sharing what they all read. */
export async function loadTrendWeeks(db: SupabaseClient, weeks: string[], shared?: PnlShared): Promise<TrendWeek[]> {
  const s = shared ?? (await loadPnlShared(db));
  return Promise.all(
    weeks.map(async (w) => {
      const { status, result } = await loadPnlWeekResult(db, w, s);
      return trendWeekFrom(w, result, status, s);
    }),
  );
}

// ---------------------------------------------------------------------------
// pnl_week_summaries rows: dollars as numeric text, lines as JSON.
// ---------------------------------------------------------------------------

const ZERO = BigInt(0);
const usd = (c: bigint | null): string | null => {
  if (c == null) return null;
  const neg = c < ZERO;
  const a = neg ? -c : c;
  return `${neg ? "-" : ""}${a / BigInt(100)}.${(a % BigInt(100)).toString().padStart(2, "0")}`;
};
const cents = (v: string | number | null | undefined): bigint | null => {
  if (v == null || v === "") return null;
  const s = String(v);
  const neg = s.startsWith("-");
  const [w, f = ""] = (neg ? s.slice(1) : s).split(".");
  const c = BigInt(w || "0") * BigInt(100) + BigInt((f + "00").slice(0, 2));
  return neg ? -c : c;
};

export type SummaryRow = {
  week_id: string;
  invoice_number: string | null;
  status: WeekStatus;
  draft: boolean;
  checks: string[];
  lambs: number;
  carcass_lb: string;
  no_processing: boolean;
  income: string | null;
  expense: string | null;
  net: string | null;
  sales: string | null;
  other_income: string | null;
  freight_income: string | null;
  one_off_income: string | null;
  freezer_in: string | null;
  freezer_out: string | null;
  net_freezer: string | null;
  /** Donated product and Total product moved (12/14/26): not income. Missing on a row saved before. */
  donated?: string | null;
  product_moved?: string | null;
  lines: { key: string; name: string; side: string; bar: string; freezer: boolean; amount: string }[];
  sales_detail: { customer_id: string | null; customer: string; chain_id: string | null; group: string; product_id: string | null; product: string; lb: string; amount: string }[];
  source: "closed snapshot" | "live";
};

export function toSummaryRow(w: TrendWeek): SummaryRow {
  return {
    week_id: w.week,
    invoice_number: w.inv == null ? null : String(w.inv),
    status: w.status,
    draft: w.draft,
    checks: w.checks,
    lambs: w.lambs,
    carcass_lb: usd(w.carcassLb)!,
    no_processing: w.noProcessing,
    income: usd(w.income),
    expense: usd(w.expense),
    net: usd(w.net),
    sales: usd(w.sales),
    other_income: usd(w.otherIncome),
    freight_income: usd(w.freightIncome),
    one_off_income: usd(w.oneOffIncome),
    freezer_in: usd(w.freezerIn),
    freezer_out: usd(w.freezerOut),
    net_freezer: usd(w.netFreezer),
    donated: usd(w.donated ?? ZERO),
    product_moved: usd(w.productMoved ?? w.sales + w.freightIncome),
    lines: w.lines.map((l) => ({ key: l.key, name: l.name, side: l.side, bar: l.bar, freezer: l.freezer, amount: usd(l.cents)! })),
    sales_detail: w.salesDetail.map((s) => ({
      customer_id: s.customerId,
      customer: s.customer,
      chain_id: s.chainId,
      group: s.group,
      product_id: s.productId,
      product: s.product,
      lb: usd(s.lb)!,
      amount: usd(s.cents)!,
    })),
    source: w.status === "closed" ? "closed snapshot" : "live",
  };
}

export function fromSummaryRow(r: SummaryRow): TrendWeek {
  return {
    week: r.week_id,
    inv: r.invoice_number == null ? null : Number(r.invoice_number),
    status: r.status,
    draft: r.draft,
    checks: r.checks ?? [],
    lambs: r.lambs,
    carcassLb: cents(r.carcass_lb) ?? ZERO,
    noProcessing: r.no_processing,
    income: cents(r.income) ?? ZERO,
    expense: cents(r.expense),
    net: cents(r.net),
    sales: cents(r.sales) ?? ZERO,
    otherIncome: cents(r.other_income) ?? ZERO,
    freightIncome: cents(r.freight_income) ?? ZERO,
    oneOffIncome: cents(r.one_off_income) ?? ZERO,
    freezerIn: cents(r.freezer_in) ?? ZERO,
    freezerOut: cents(r.freezer_out) ?? ZERO,
    netFreezer: cents(r.net_freezer) ?? ZERO,
    donated: cents(r.donated ?? null) ?? ZERO,
    productMoved: cents(r.product_moved ?? null) ?? (cents(r.sales) ?? ZERO) + (cents(r.freight_income) ?? ZERO),
    lines: (r.lines ?? []).map(
      (l): TrendLine => ({ key: l.key, name: l.name, side: l.side as TrendLine["side"], bar: l.bar as TrendLine["bar"], freezer: l.freezer, cents: cents(l.amount) ?? ZERO }),
    ),
    salesDetail: (r.sales_detail ?? []).map(
      (s): SalesPiece => ({
        customerId: s.customer_id,
        customer: s.customer,
        chainId: s.chain_id,
        group: s.group,
        productId: s.product_id,
        product: s.product,
        lb: cents(s.lb) ?? ZERO,
        cents: cents(s.amount) ?? ZERO,
      }),
    ),
  };
}
