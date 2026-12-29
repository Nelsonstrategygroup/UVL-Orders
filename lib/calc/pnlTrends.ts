// P&L Trends (Lucas, 12/10/26; plan in docs/pnl-trends-plan.md, section E).
//
// Everything here reads a week's P&L as the Weekly P&L worked it out (WeekPnl,
// from lib/pnl/weekResult.ts). It never has its own copy of the math, so the
// two pages can't disagree. Money is in cents (bigint) and is never rounded
// until a division (per lamb, per lb, the volume part) needs it.
//
// - weekFigures(): one week as lines, each assigned to a waterfall bar.
//   Income lines add up to the week's income, expense lines to its expense.
// - Periods: a week lands in exactly one month, quarter and year: those of
//   its packing Monday. A period adds up its weeks' cents.
// - Measures: totals, per lamb, per carcass lb, with or without net freezer.
// - Outliers: the average of the prior N periods ± band × standard deviation.
// - Waterfall: prior net → this net in nine bars that add up exactly.
// - Drivers: the three biggest bars in plain words.

import type { InvoiceIncome, WeekPnl } from "./pnl";

const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);
const HUNDRED = BigInt(100);

/** Divide, rounding half away from zero. */
export function divRound(a: bigint, b: bigint): bigint {
  if (b === ZERO) throw new Error("divide by zero");
  const neg = a < ZERO !== b < ZERO;
  const x = a < ZERO ? -a : a;
  const y = b < ZERO ? -b : b;
  const q = (x * TWO + y) / (y * TWO);
  return neg ? -q : q;
}
const abs = (v: bigint) => (v < ZERO ? -v : v);

// ---------------------------------------------------------------------------
// One week
// ---------------------------------------------------------------------------

export type BarKey = "volume" | "sales" | "freezer" | "other_income" | "producer" | "processing" | "delivery" | "operating" | "adjustments";

export const BARS: { key: BarKey; name: string }[] = [
  { key: "volume", name: "Volume" },
  { key: "sales", name: "Sales price and mix" },
  { key: "freezer", name: "Into and out of freezer" },
  { key: "other_income", name: "Other income" },
  { key: "producer", name: "Producer pay" },
  { key: "processing", name: "Processing" },
  { key: "delivery", name: "Delivery" },
  { key: "operating", name: "Operating" },
  { key: "adjustments", name: "Adjustments" },
];
export const barName = (k: BarKey) => BARS.find((b) => b.key === k)!.name;

export type TrendLine = {
  /** Stable across weeks: "sales", "category:<id>", "adj:category:<id>", ... */
  key: string;
  name: string;
  side: "income" | "expense";
  bar: Exclude<BarKey, "volume">;
  /** Part of net freezer change (left out when freezer is off). */
  freezer: boolean;
  /** Always as the Weekly P&L shows it: income and expense both positive when they add. */
  cents: bigint;
};

export type WeekStatus = "open" | "reviewed" | "closed";

/** Sales for one customer location and product (or a group's leftover, product null). */
export type SalesPiece = {
  customerId: string | null;
  customer: string;
  chainId: string | null;
  group: string;
  productId: string | null;
  product: string;
  /** Pounds sold, in hundredths (lines priced by the lb only). */
  lb: bigint;
  cents: bigint;
};

export type TrendWeek = {
  week: string;
  inv: number | null;
  status: WeekStatus;
  /** Open, or any completeness check failing. */
  draft: boolean;
  checks: string[];
  lambs: number;
  /** Carcass lb, in hundredths. */
  carcassLb: bigint;
  noProcessing: boolean;
  income: bigint;
  /** Null while the Weekly P&L can't work it out (no carcass weights). */
  expense: bigint | null;
  /** Null unless there's both income and expense (as the Weekly P&L). */
  net: bigint | null;
  sales: bigint;
  otherIncome: bigint;
  freightIncome: bigint;
  oneOffIncome: bigint;
  freezerIn: bigint;
  /** Less what was put back for a closed week (12/29/26). */
  freezerOut: bigint;
  /** Into − Out, with their adjustments. */
  netFreezer: bigint;
  /** Donated product at normal prices (12/14/26): not income, in no total. */
  donated?: bigint;
  /** Sales (with freight charged) + Donated product: the week's full output. Not income. */
  productMoved?: bigint;
  lines: TrendLine[];
  /** Sales pieces only: a donation is never in here. */
  salesDetail: SalesPiece[];
};

/** Which waterfall bar a category goes in, by its group and method (not its name). */
export function categoryBar(group: string, method: string): TrendLine["bar"] {
  if (group === "Cost of product") return method === "weigh_sheets" ? "producer" : "processing";
  if (group === "Delivery") return "delivery";
  return "operating";
}

export type WeekFiguresInput = {
  week: string;
  inv: number | null;
  p: WeekPnl;
  /** Carcass lb from the week's pay (hundredths). */
  carcass: bigint;
  ii: InvoiceIncome;
  checks: { text: string }[];
  status: WeekStatus;
  /** A product's group (products.group_name) and name. */
  product: (id: string) => { group: string; name: string } | null;
  /** A location's or chain's name. */
  customerName: (id: string) => string;
};

/** One week as Trends sees it. Every number comes from the Weekly P&L's own result. */
export function weekFigures(x: WeekFiguresInput): TrendWeek {
  const { p } = x;
  const lines: TrendLine[] = [];
  const add = (l: TrendLine) => {
    if (l.cents !== ZERO) lines.push(l);
  };
  const freezerInAdj = p.freezerIn?.adj ?? ZERO;
  const freezerOutAdj = p.freezerOut?.adj ?? ZERO;
  const fIn = (p.freezerIn?.total ?? ZERO) - freezerInAdj;
  const fOut = (p.freezerOut?.total ?? ZERO) - freezerOutAdj;

  // Income: Sales, Other income, Freight, one-off, Into freezer, adjustments.
  add({ key: "sales", name: "Sales (invoices)", side: "income", bar: "sales", freezer: false, cents: p.salesCents });
  add({ key: "other_entered", name: "Income entered by hand", side: "income", bar: "sales", freezer: false, cents: p.otherCents });
  add({ key: "freight_income", name: "Freight charged", side: "income", bar: "other_income", freezer: false, cents: p.freightIncome });
  add({ key: "one_off_income", name: "One-off income", side: "income", bar: "other_income", freezer: false, cents: p.oneOffIncomeCents });
  add({ key: "freezer_in", name: "Into freezer", side: "income", bar: "freezer", freezer: true, cents: fIn });
  add({ key: "adj:income", name: "Adjustments to income", side: "income", bar: "adjustments", freezer: false, cents: p.incomeAdj });
  add({ key: "adj:freezer_in", name: "Adjustments to Into freezer", side: "income", bar: "adjustments", freezer: true, cents: freezerInAdj });

  // Expenses: each category before its adjustments; the adjustments apart.
  // A category the P&L can't work out yet counts 0, adjustments too (as its total).
  for (const l of p.categories) {
    const bar = categoryBar(l.group, l.method);
    const before = l.total == null ? ZERO : l.total - l.adj;
    const a = l.total == null ? ZERO : l.adj;
    add({ key: `category:${l.categoryId}`, name: l.name, side: "expense", bar, freezer: false, cents: before });
    add({ key: `adj:category:${l.categoryId}`, name: `Adjustments to ${l.name}`, side: "expense", bar: "adjustments", freezer: false, cents: a });
  }
  add({ key: "freezer_out", name: "Out of freezer", side: "expense", bar: "freezer", freezer: true, cents: fOut });
  add({ key: "freezer_back", name: "Put back in the freezer", side: "expense", bar: "freezer", freezer: true, cents: -(p.freezerBack?.cents ?? ZERO) });
  add({ key: "adj:freezer_out", name: "Adjustments to Out of freezer", side: "expense", bar: "adjustments", freezer: true, cents: freezerOutAdj });
  add({ key: "one_off_expense", name: "One-off expenses", side: "expense", bar: "adjustments", freezer: false, cents: p.oneOffExpenseCents });

  // Sales by location and product. Each location's leftover (discounts,
  // charges with no product) goes in "Other" so the pieces add up to Sales.
  const salesDetail: SalesPiece[] = [];
  for (const r of x.ii.rows) {
    // A donation isn't a sale (12/14/26).
    if (r.status === "not_packed" || r.cents == null || r.donation) continue;
    const chainId = r.chainId;
    let left = r.cents;
    for (const l of r.lines) {
      const c = l.totalCents ?? ZERO;
      left -= c;
      if (l.kind === "freight") continue; // freight is its own income line
      const prod = l.product_id ? x.product(l.product_id) : null;
      const lb = l.price_unit === "lb" && l.quantity != null && l.quantity !== "" ? toHundredths(l.quantity) : ZERO;
      salesDetail.push({
        customerId: r.customerId,
        customer: r.name,
        chainId,
        group: prod?.group ?? "Other",
        productId: prod ? l.product_id : null,
        product: prod?.name ?? (l.description || "Other"),
        lb,
        cents: c,
      });
    }
    if (left !== ZERO)
      salesDetail.push({ customerId: r.customerId, customer: r.name, chainId, group: "Other", productId: null, product: "Discounts and other", lb: ZERO, cents: left });
  }
  for (const e of p.income) {
    if (e.cents === ZERO) continue;
    const id = e.key.startsWith("name:") ? null : e.key;
    salesDetail.push({ customerId: id, customer: e.name, chainId: null, group: "Other", productId: null, product: "Entered by hand", lb: ZERO, cents: e.cents });
  }

  const checks = x.checks.map((c) => c.text);
  return {
    week: x.week,
    inv: x.inv,
    status: x.status,
    draft: x.status === "open" || checks.length > 0,
    checks,
    lambs: p.head,
    carcassLb: x.carcass,
    noProcessing: p.noProcessing,
    income: p.incomeCents,
    expense: p.totalExpense,
    net: p.profit,
    sales: p.salesCents,
    otherIncome: p.otherCents,
    freightIncome: p.freightIncome,
    oneOffIncome: p.oneOffIncomeCents,
    freezerIn: p.freezerIn?.total ?? ZERO,
    freezerOut: (p.freezerOut?.total ?? ZERO) - (p.freezerBack?.cents ?? ZERO),
    netFreezer: p.freezerCents ?? ZERO,
    donated: p.donatedCents ?? ZERO,
    productMoved: p.productMovedCents ?? p.salesCents + p.freightIncome + (p.donatedCents ?? ZERO),
    lines,
    salesDetail,
  };
}

/** "12.5" or 12.5 → 1250 (hundredths, half up). */
function toHundredths(v: number | string): bigint {
  const s = String(v).trim();
  const neg = s.startsWith("-");
  const [w, f = ""] = (neg ? s.slice(1) : s).split(".");
  const frac = (f + "000").slice(0, 3);
  let n = BigInt(w || "0") * HUNDRED + BigInt(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) n += ONE;
  return neg ? -n : n;
}

// ---------------------------------------------------------------------------
// Periods
// ---------------------------------------------------------------------------

export type PeriodKind = "week" | "month" | "quarter" | "year";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The period a week (its packing Monday, YYYY-MM-DD) belongs to. */
export function periodKey(week: string, kind: PeriodKind): string {
  const [y, m] = week.split("-");
  if (kind === "week") return week;
  if (kind === "month") return `${y}-${m}`;
  if (kind === "quarter") return `${y}-Q${Math.floor((Number(m) - 1) / 3) + 1}`;
  return y;
}

export function periodLabel(key: string, kind: PeriodKind): string {
  if (kind === "week") {
    const [, m, d] = key.split("-");
    return `${MON[Number(m) - 1]} ${Number(d)}`;
  }
  if (kind === "month") {
    const [y, m] = key.split("-");
    return `${MON[Number(m) - 1]} ${y}`;
  }
  if (kind === "quarter") {
    const [y, q] = key.split("-");
    return `${q} ${y}`;
  }
  return key;
}

/** The same period a year earlier ("2026-11" → "2025-11"; a week: the Monday 52 weeks before). */
export function sameLastYear(key: string, kind: PeriodKind): string {
  if (kind === "week") {
    const d = new Date(`${key}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 364);
    return d.toISOString().slice(0, 10);
  }
  const y = Number(key.slice(0, 4)) - 1;
  return `${y}${key.slice(4)}`;
}

/** Default number of periods shown; null: all. */
export const DEFAULT_RANGE: Record<PeriodKind, number | null> = { week: 13, month: 12, quarter: 8, year: null };

export type TrendPeriod = {
  key: string;
  kind: PeriodKind;
  label: string;
  weeks: string[];
  invFrom: number | null;
  invTo: number | null;
  /** Closed only when every week is; Reviewed when every week is reviewed or closed; otherwise Open. */
  status: WeekStatus;
  /** Any week Open or with completeness warnings. */
  draft: boolean;
  /** Weeks still drafts, for the "still drafts" line. */
  draftWeeks: string[];
  /**
   * Weeks with no net profit yet (no carcass weights, or no income): left out
   * of the totals below, and named on the page, so one unfinished week doesn't
   * blank a whole month. Their figures count once their net is worked out.
   */
  notCounted: string[];
  /** The totals below are of the counted weeks (all of them, if none is). */
  lambs: number;
  carcassLb: bigint;
  income: bigint;
  /** Null when no week has a net yet. */
  expense: bigint | null;
  net: bigint | null;
  netFreezer: bigint;
  freezerIn: bigint;
  freezerOut: bigint;
  /** Donated product and Total product moved (12/14/26): not income. */
  donated: bigint;
  productMoved: bigint;
  /** Lines added up by key. */
  lines: TrendLine[];
  salesDetail: SalesPiece[];
};

/**
 * Add weeks up into periods (sorted by period). Every week lands in exactly
 * one. A period's totals are the sum of its weeks that have a net profit; the
 * others are listed in notCounted and make it a draft.
 */
export function rollup(weeks: TrendWeek[], kind: PeriodKind): TrendPeriod[] {
  const by = new Map<string, TrendWeek[]>();
  for (const w of [...weeks].sort((a, b) => a.week.localeCompare(b.week))) {
    const k = periodKey(w.week, kind);
    by.set(k, [...(by.get(k) ?? []), w]);
  }
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, ws]) => {
      const withNet = ws.filter((w) => w.net != null);
      const counted = withNet.length ? withNet : ws;
      // INV#s of the weeks counted (a week not worked out yet, like next week, doesn't widen the range).
      const invs = counted.map((w) => w.inv).filter((n): n is number => n != null);
      const notCounted = ws.filter((w) => w.net == null).map((w) => w.week);
      const sum = (f: (w: TrendWeek) => bigint) => counted.reduce((s, w) => s + f(w), ZERO);
      const lineMap = new Map<string, TrendLine>();
      for (const w of counted)
        for (const l of w.lines) {
          const cur = lineMap.get(l.key);
          lineMap.set(l.key, cur ? { ...cur, cents: cur.cents + l.cents } : { ...l });
        }
      const status: WeekStatus = ws.every((w) => w.status === "closed")
        ? "closed"
        : ws.every((w) => w.status !== "open")
          ? "reviewed"
          : "open";
      const expense = withNet.length ? sum((w) => w.expense!) : null;
      const income = sum((w) => w.income);
      return {
        key,
        kind,
        label: periodLabel(key, kind),
        weeks: ws.map((w) => w.week),
        invFrom: invs.length ? Math.min(...invs) : null,
        invTo: invs.length ? Math.max(...invs) : null,
        status,
        draft: ws.some((w) => w.draft) || notCounted.length > 0,
        draftWeeks: ws.filter((w) => w.draft || w.net == null).map((w) => w.week),
        notCounted,
        lambs: counted.reduce((s, w) => s + w.lambs, 0),
        carcassLb: sum((w) => w.carcassLb),
        income,
        expense,
        net: expense == null ? null : income - expense,
        netFreezer: sum((w) => w.netFreezer),
        freezerIn: sum((w) => w.freezerIn),
        freezerOut: sum((w) => w.freezerOut),
        donated: sum((w) => w.donated ?? ZERO),
        productMoved: sum((w) => w.productMoved ?? w.sales + w.freightIncome),
        lines: [...lineMap.values()],
        salesDetail: counted.flatMap((w) => w.salesDetail),
      };
    });
}

// ---------------------------------------------------------------------------
// Measures
// ---------------------------------------------------------------------------

export type Measure = "totals" | "per_lamb" | "per_lb";

export type PeriodValues = {
  income: bigint | null;
  expense: bigint | null;
  net: bigint | null;
  /** Why per-lamb or per-lb figures are missing. */
  missing: "no lambs" | "no carcass weights" | null;
};

/** Income, expense and net for a period, in cents (per lamb / per lb: rounded to the cent). Freezer off: Into and Out of freezer left out. */
export function periodValues(p: Pick<TrendPeriod, "income" | "expense" | "net" | "freezerIn" | "freezerOut" | "lambs" | "carcassLb">, measure: Measure, withFreezer = true): PeriodValues {
  const income = withFreezer ? p.income : p.income - p.freezerIn;
  const expense = p.expense == null ? null : withFreezer ? p.expense : p.expense - p.freezerOut;
  const net = p.net == null || expense == null ? null : income - expense;
  if (measure === "totals") return { income, expense, net, missing: null };
  if (measure === "per_lamb") {
    if (p.lambs <= 0) return { income: null, expense: null, net: null, missing: "no lambs" };
    const n = BigInt(p.lambs);
    return { income: divRound(income, n), expense: expense == null ? null : divRound(expense, n), net: net == null ? null : divRound(net, n), missing: null };
  }
  if (p.carcassLb <= ZERO) return { income: null, expense: null, net: null, missing: p.lambs > 0 ? "no carcass weights" : "no lambs" };
  // cents ÷ (lb in hundredths ÷ 100) = cents per lb
  const per = (v: bigint) => divRound(v * HUNDRED, p.carcassLb);
  return { income: per(income), expense: expense == null ? null : per(expense), net: net == null ? null : per(net), missing: null };
}

// ---------------------------------------------------------------------------
// Outliers
// ---------------------------------------------------------------------------

export type OutlierPoint = {
  value: number | null;
  /** Normal range, when there were enough prior periods. */
  low: number | null;
  high: number | null;
  mean: number | null;
  outlier: "above" | "below" | null;
};

/**
 * The normal range for each point: the average of the prior `window` periods
 * that have a value (drafts included, Lucas 12/10/26), ± `band` × their
 * standard deviation (sample, n − 1). Nothing until `minPrior` prior values.
 */
export function outliers(values: (number | null)[], window = 8, band = 1.5, minPrior = 4): OutlierPoint[] {
  return values.map((value, i) => {
    const prior: number[] = [];
    for (let j = i - 1; j >= 0 && prior.length < window; j--) if (values[j] != null) prior.push(values[j]!);
    if (prior.length < minPrior) return { value, low: null, high: null, mean: null, outlier: null };
    const mean = prior.reduce((s, v) => s + v, 0) / prior.length;
    const sd = Math.sqrt(prior.reduce((s, v) => s + (v - mean) ** 2, 0) / (prior.length - 1));
    const low = mean - band * sd;
    const high = mean + band * sd;
    const outlier = value == null ? null : value > high + 1e-9 ? "above" : value < low - 1e-9 ? "below" : null;
    return { value, low, high, mean, outlier };
  });
}

// ---------------------------------------------------------------------------
// Waterfall: prior net → this net
// ---------------------------------------------------------------------------

type Side = Pick<TrendPeriod, "lambs" | "net" | "lines" | "income" | "expense" | "freezerIn" | "freezerOut">;

export type Bar = {
  key: BarKey;
  name: string;
  /** Its effect on net profit, in cents (+ raises profit). */
  cents: bigint;
  /** The bar's lines: raw change (as the P&L shows them: an expense up is +), and the part the change in lambs explains. */
  raw: bigint;
  volumePart: bigint;
};

export type Waterfall = {
  priorNet: bigint;
  net: bigint;
  change: bigint;
  bars: Bar[];
  lambs: { prior: number; now: number };
  /** Prior net per lamb (cents), when the prior period had lambs. */
  priorPerLamb: bigint | null;
};

export type WaterfallResult = { ok: true; waterfall: Waterfall } | { ok: false; why: string };

const signed = (l: TrendLine) => (l.side === "income" ? l.cents : -l.cents);

/**
 * Bars that add up exactly to this net − prior net.
 * - Each of bars 2–9 = the change in its lines (income +, expense −) less the
 *   part the change in lambs explains: Δlambs × (its prior total ÷ prior lambs),
 *   rounded to the cent.
 * - Volume (bar 1) = the change in net less bars 2–9, which is Δlambs × prior net
 *   per lamb (to within the cents the other bars were rounded to).
 * - No lambs in either period: no volume bar; the bars are the plain changes.
 * Freezer off: Into and Out of freezer (and their adjustments) are left out of both nets.
 */
export function waterfall(now: Side, prior: Side, withFreezer = true): WaterfallResult {
  const nv = periodValues({ ...now, carcassLb: ZERO }, "totals", withFreezer).net;
  const pv = periodValues({ ...prior, carcassLb: ZERO }, "totals", withFreezer).net;
  if (pv == null) return { ok: false, why: "The period before doesn't have a net profit yet." };
  if (nv == null) return { ok: false, why: "This period doesn't have a net profit yet." };
  const keep = (l: TrendLine) => withFreezer || !l.freezer;
  const byBar = (s: Side) => {
    const m = new Map<BarKey, bigint>();
    for (const l of s.lines.filter(keep)) m.set(l.bar, (m.get(l.bar) ?? ZERO) + signed(l));
    return m;
  };
  const a = byBar(now);
  const b = byBar(prior);
  const dh = now.lambs - prior.lambs;
  const useVolume = prior.lambs > 0 && now.lambs > 0 && dh !== 0;
  const bars: Bar[] = [];
  let others = ZERO;
  for (const { key, name } of BARS) {
    if (key === "volume") continue;
    const delta = (a.get(key) ?? ZERO) - (b.get(key) ?? ZERO);
    const vol = useVolume ? divRound(BigInt(dh) * (b.get(key) ?? ZERO), BigInt(prior.lambs)) : ZERO;
    const cents = delta - vol;
    others += cents;
    // Raw change as the P&L shows the lines: expenses positive.
    const flip = key === "producer" || key === "processing" || key === "delivery" || key === "operating" ? -ONE : ONE;
    bars.push({ key, name, cents, raw: delta * flip, volumePart: vol * flip });
  }
  const change = nv - pv;
  const volume = change - others;
  bars.unshift({ key: "volume", name: barName("volume"), cents: volume, raw: volume, volumePart: volume });
  return {
    ok: true,
    waterfall: {
      priorNet: pv,
      net: nv,
      change,
      bars,
      lambs: { prior: prior.lambs, now: now.lambs },
      priorPerLamb: prior.lambs > 0 ? divRound(pv, BigInt(prior.lambs)) : null,
    },
  };
}

// ---------------------------------------------------------------------------
// The line table
// ---------------------------------------------------------------------------

export type LineChange = {
  key: string;
  name: string;
  side: "income" | "expense";
  bar: TrendLine["bar"];
  now: bigint;
  prior: bigint;
  change: bigint;
  /** Percent change to one decimal, as tenths (null when prior is 0). */
  pctTenths: bigint | null;
  nowPerLamb: bigint | null;
  priorPerLamb: bigint | null;
};

/** Every line in either period, sorted by the largest change (either way). */
export function lineChanges(now: Side, prior: Side, withFreezer = true): LineChange[] {
  const keep = (l: TrendLine) => withFreezer || !l.freezer;
  const all = new Map<string, TrendLine>();
  for (const l of [...prior.lines, ...now.lines].filter(keep)) all.set(l.key, l);
  const val = (s: Side, k: string) => s.lines.find((l) => l.key === k)?.cents ?? ZERO;
  return [...all.values()]
    .map((l) => {
      const n = val(now, l.key);
      const p = val(prior, l.key);
      return {
        key: l.key,
        name: l.name,
        side: l.side,
        bar: l.bar,
        now: n,
        prior: p,
        change: n - p,
        pctTenths: p === ZERO ? null : divRound((n - p) * BigInt(1000), abs(p)),
        nowPerLamb: now.lambs > 0 ? divRound(n, BigInt(now.lambs)) : null,
        priorPerLamb: prior.lambs > 0 ? divRound(p, BigInt(prior.lambs)) : null,
      };
    })
    .sort((x, y) => (abs(y.change) > abs(x.change) ? 1 : abs(y.change) < abs(x.change) ? -1 : x.name.localeCompare(y.name)));
}

// ---------------------------------------------------------------------------
// Plain words
// ---------------------------------------------------------------------------

/** "$2,140" (whole dollars, for sentences). */
export function dollars(c: bigint): string {
  const d = divRound(abs(c), HUNDRED).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${c < ZERO ? "-" : ""}$${d}`;
}

/** "$2,140.55", "-$12.00" (to the cent, for tables). */
export function money(c: bigint): string {
  const a = abs(c);
  const whole = (a / HUNDRED).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${c < ZERO ? "-" : ""}$${whole}.${(a % HUNDRED).toString().padStart(2, "0")}`;
}

/** "12.5%" from tenths. */
export function pct(tenths: bigint): string {
  const a = abs(tenths);
  return `${tenths < ZERO ? "-" : ""}${a / BigInt(10)}.${a % BigInt(10)}%`;
}

const SENTENCE_NAME: Record<Exclude<BarKey, "volume" | "adjustments">, { name: string; plural: boolean }> = {
  sales: { name: "Sales", plural: true },
  freezer: { name: "Net freezer change", plural: false },
  other_income: { name: "Other income", plural: false },
  producer: { name: "Producer pay", plural: false },
  processing: { name: "Processing (Mohawk)", plural: false },
  delivery: { name: "Delivery", plural: false },
  operating: { name: "Operating costs", plural: true },
};

/** "22 more lambs", "1 fewer lamb". */
const moreLambs = (dh: number) => `${Math.abs(dh)} ${dh > 0 ? "more" : "fewer"} ${Math.abs(dh) === 1 ? "lamb" : "lambs"}`;

/**
 * The biggest bars (by how much they moved profit), in plain words: the line's
 * own change, and how much of it the change in lambs explains.
 * `before` names the comparison: "the week before", "the month before", "the same month last year".
 */
export function drivers(w: Waterfall, before: string, n = 3): string[] {
  const dh = w.lambs.now - w.lambs.prior;
  const more = moreLambs(dh);
  const killed = dh === 1 || dh === -1 ? "was killed" : "were killed";
  return w.bars
    .filter((b) => b.cents !== ZERO)
    .sort((a, b) => (abs(b.cents) > abs(a.cents) ? 1 : abs(b.cents) < abs(a.cents) ? -1 : 0))
    .slice(0, n)
    .map((b) => {
      if (b.key === "volume") {
        const per = w.priorPerLamb == null ? "" : `, at ${dollars(w.priorPerLamb)} profit per lamb ${before}`;
        return `${more} ${killed} (${w.lambs.now}, against ${w.lambs.prior}). That's about ${dollars(abs(b.cents))} ${b.cents > ZERO ? "more" : "less"} profit${per}.`;
      }
      if (b.key === "adjustments") return `Adjustments ${b.cents > ZERO ? "added" : "took"} ${dollars(abs(b.cents))} ${b.cents > ZERO ? "to" : "off"} profit, compared with ${before}.`;
      const { name, plural } = SENTENCE_NAME[b.key];
      const verb = plural ? "were" : "was";
      const r = b.raw;
      const v = b.volumePart;
      const x = r - v;
      const head = r === ZERO ? `${name} ${verb} the same as ${before}` : `${name} ${verb} ${r > ZERO ? "up" : "down"} ${dollars(abs(r))}`;
      if (dh === 0 || v === ZERO) return `${head}.`;
      // All of it (to within 2%) from the lambs.
      if (abs(x) * BigInt(50) <= abs(r)) return `${head} because ${more} ${killed}.`;
      // Otherwise say what's beyond the lambs: that's the bar, and why it's here.
      return `${head}, ${dollars(abs(x))} ${x > ZERO ? "more" : "less"} than expected with ${more}.`;
    });
}

/** The words for the comparison period. */
export function beforeWords(kind: PeriodKind, lastYear: boolean): string {
  if (lastYear) return `the same ${kind} last year`;
  return kind === "week" ? "the week before" : `the ${kind} before`;
}
