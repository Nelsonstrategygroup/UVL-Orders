// P&L Trends, stage 3 (12/13/26): what the screens show, worked out from the
// stage 2 figures (pnlTrends.ts). Pure, so it can be tested: the series on the
// chart, its normal range, which period to compare with, and which weeks the
// server works out again.

import {
  beforeWords,
  DEFAULT_RANGE,
  outliers,
  periodValues,
  sameLastYear,
  type Measure,
  type PeriodKind,
  type TrendPeriod,
} from "./pnlTrends";

// ---------------------------------------------------------------------------
// Each person's choices (pl_trends_prefs.prefs)
// ---------------------------------------------------------------------------

export type Compare = "prior" | "last_year";

export type TrendPrefs = {
  kind: PeriodKind;
  measure: Measure;
  /** Lambs as bars behind the line. */
  lambs: boolean;
  /** Freezer on: income includes the net freezer change (as the Weekly P&L). */
  freezer: boolean;
  /** Every period, not just the default range. */
  all: boolean;
  /** More detail open. */
  detail: boolean;
  /** Adjustment and reopen reasons shown with the notes (faint on the chart). */
  reasons: boolean;
  compare: Compare;
};

export const DEFAULT_PREFS: TrendPrefs = { kind: "week", measure: "per_lamb", lambs: false, freezer: true, all: false, detail: false, reasons: false, compare: "prior" };

const KINDS: PeriodKind[] = ["week", "month", "quarter", "year"];
const MEASURES: Measure[] = ["totals", "per_lamb", "per_lb"];

/** Saved choices, with anything missing or unknown back to the default. */
export function parsePrefs(x: unknown): TrendPrefs {
  const o = x && typeof x === "object" ? (x as Record<string, unknown>) : {};
  const bool = (k: keyof TrendPrefs) => (typeof o[k] === "boolean" ? (o[k] as boolean) : (DEFAULT_PREFS[k] as boolean));
  return {
    kind: KINDS.includes(o.kind as PeriodKind) ? (o.kind as PeriodKind) : DEFAULT_PREFS.kind,
    measure: MEASURES.includes(o.measure as Measure) ? (o.measure as Measure) : DEFAULT_PREFS.measure,
    lambs: bool("lambs"),
    freezer: bool("freezer"),
    all: bool("all"),
    detail: bool("detail"),
    reasons: bool("reasons"),
    compare: o.compare === "last_year" ? "last_year" : "prior",
  };
}

// ---------------------------------------------------------------------------
// The chart's series
// ---------------------------------------------------------------------------

export type Point = {
  period: TrendPeriod;
  /** Net profit in the chosen measure, in cents; null when it can't be worked out. */
  cents: bigint | null;
  /** The same, in dollars, for drawing. */
  value: number | null;
  /** Why there's no value. */
  missing: string | null;
  /** Normal range (dollars) from the prior periods, when there were enough. */
  low: number | null;
  high: number | null;
  outlier: "above" | "below" | null;
};

/**
 * Net profit for every period, with each one's normal range from the periods
 * before it (all of them, so the first periods on screen still get a range).
 */
export function series(periods: TrendPeriod[], measure: Measure, freezer: boolean, window = 8, band = 1.5): Point[] {
  const vals = periods.map((p) => {
    if (p.net == null) return { cents: null, missing: p.lambs > 0 || p.income > BigInt(0) ? "not worked out yet" : "nothing this period" };
    const v = periodValues(p, measure, freezer);
    return { cents: v.net, missing: v.net == null ? (v.missing ?? "not worked out yet") : null };
  });
  const nums = vals.map((v) => (v.cents == null ? null : Number(v.cents) / 100));
  const ranges = outliers(nums, window, band);
  return periods.map((period, i) => ({
    period,
    cents: vals[i].cents,
    value: nums[i],
    missing: vals[i].missing,
    low: ranges[i].low,
    high: ranges[i].high,
    outlier: ranges[i].outlier,
  }));
}

/** The periods on screen: the default range for the period kind (13 weeks, 12 months, 8 quarters, every year), or all. */
export function onScreen<T>(points: T[], kind: PeriodKind, all: boolean): T[] {
  const n = DEFAULT_RANGE[kind];
  return all || n == null ? points : points.slice(-n);
}

/** The last point with a value, or -1. */
export function lastWithValue(points: Pick<Point, "cents">[]): number {
  for (let i = points.length - 1; i >= 0; i--) if (points[i].cents != null) return i;
  return -1;
}

// ---------------------------------------------------------------------------
// What to compare a period with
// ---------------------------------------------------------------------------

export type Comparison = { prior: TrendPeriod | null; words: string; lastYear: boolean };

/**
 * The period before, or the same period last year when asked for and it's in
 * the data (otherwise the period before, said so).
 */
export function comparison(periods: TrendPeriod[], i: number, mode: Compare): Comparison {
  const p = periods[i];
  if (mode === "last_year") {
    const key = sameLastYear(p.key, p.kind);
    const found = periods.find((q) => q.key === key) ?? null;
    if (found) return { prior: found, words: beforeWords(p.kind, true), lastYear: true };
  }
  return { prior: i > 0 ? periods[i - 1] : null, words: beforeWords(p.kind, false), lastYear: false };
}

/** Whether the same period last year is in the data (to offer it). */
export function hasLastYear(periods: TrendPeriod[], i: number): boolean {
  const key = sameLastYear(periods[i].key, periods[i].kind);
  return periods.some((q) => q.key === key);
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

export function measureTitle(measure: Measure): string {
  return measure === "totals" ? "Net profit" : measure === "per_lamb" ? "Net profit per lamb" : "Net profit per carcass lb";
}

export const KIND_WORD: Record<PeriodKind, { one: string; many: string }> = {
  week: { one: "week", many: "weeks" },
  month: { one: "month", many: "months" },
  quarter: { one: "quarter", many: "quarters" },
  year: { one: "year", many: "years" },
};

/** "Week of Dec 7 · INV# 3006", "Nov 2026 · INV# 3003–3005". */
export function periodTitle(p: TrendPeriod): string {
  const inv = p.invFrom == null ? "" : p.invFrom === p.invTo ? ` · INV# ${p.invFrom}` : ` · INV# ${p.invFrom}–${p.invTo}`;
  return `${p.kind === "week" ? `Week of ${p.label}` : p.label}${inv}`;
}

// ---------------------------------------------------------------------------
// Chart scale
// ---------------------------------------------------------------------------

/** Round tick values covering lo..hi (always including 0 when it's in range). */
export function ticks(lo: number, hi: number, count = 5): number[] {
  if (!(hi > lo)) {
    const pad = Math.abs(lo) > 0 ? Math.abs(lo) * 0.5 : 1;
    lo -= pad;
    hi += pad;
  }
  const raw = (hi - lo) / Math.max(1, count - 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  if (out[out.length - 1] < hi) out.push(out[out.length - 1] + step);
  return out;
}

// ---------------------------------------------------------------------------
// Which weeks the server works out again
// ---------------------------------------------------------------------------

export type SummaryState = { week_id: string; status: string; computed_at: string };

/**
 * Weeks to work out again: any with no saved figures, any not closed whose
 * figures are older than `maxAgeMs` (entries can change any time), a week
 * saved as closed that has since been reopened, and a week closed since it
 * was saved. `force`: every week that isn't closed.
 */
export function weeksToRefresh(weeks: string[], saved: SummaryState[], closed: Set<string>, now: Date, maxAgeMs: number, force = false): string[] {
  const by = new Map(saved.map((s) => [s.week_id, s]));
  return weeks.filter((w) => {
    const s = by.get(w);
    if (!s) return true;
    const isClosed = closed.has(w);
    if ((s.status === "closed") !== isClosed) return true;
    if (isClosed) return false;
    return force || now.getTime() - new Date(s.computed_at).getTime() > maxAgeMs;
  });
}
