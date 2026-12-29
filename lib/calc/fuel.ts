// Truck fuel: the weekly estimate against the real card charges (Lucas,
// 12/29/26; SPEC 33). The Weekly P&L only ever uses the estimate; charges are
// compared with it here and never change a week's profit. One fill-up can
// cover parts of two weeks, so only running totals are compared, never a
// single week. Money is exact (BigInt cents). ai.fuel_weeks does the same
// working out for Ask (lib/db/fuel.db.test.ts checks they agree).

import { addDays, packingMonday, weekDays } from "../dates";
import { rateOn, weeklyFromParts, type CategoryRate, type ExpenseCategory } from "./pnl";
import { divRound, dollars } from "./pnlTrends";

const ZERO = BigInt(0);

export type FuelVehicle = "truck" | "other";
export type FuelCharge = {
  id: string;
  charge_date: string;
  /** Only the week was known; fix the date from the statement. */
  date_approximate: boolean;
  /** Negative: a refund. */
  amount: string | number;
  vehicle: FuelVehicle;
  station: string;
  gallons: string | number | null;
  card: string;
  note: string;
  receipt_bucket: string;
  receipt_path: string | null;
  receipt_name: string;
  created_by_name: string;
  created_at: string;
};

export const chargeCents = (v: string | number) => BigInt(Math.round(Number(v) * 100));

/** The P&L's truck fuel line. */
export const fuelCategory = (categories: ExpenseCategory[]): ExpenseCategory | null =>
  categories.filter((c) => c.truck_part === "fuel" && c.method === "fixed_weekly").sort((a, b) => Number(b.active) - Number(a.active) || a.sort - b.sort)[0] ?? null;

/** Charges with the same date and amount, among those given (a likely double entry; allowed). */
export function likelyDuplicates(next: { date: string; amount: string | number }[], existing: { charge_date: string; amount: string | number }[]): { date: string; amount: bigint }[] {
  const key = (d: string, a: string | number) => `${d}|${chargeCents(a)}`;
  const seen = new Set(existing.map((c) => key(c.charge_date, c.amount)));
  const out: { date: string; amount: bigint }[] = [];
  for (const n of next) {
    const k = key(n.date, n.amount);
    if (seen.has(k)) out.push({ date: n.date, amount: chargeCents(n.amount) });
    seen.add(k);
  }
  return out;
}

export type FuelWeek = { week: string; noProcessing: boolean; estimated: bigint; actual: bigint; runEstimated: bigint; runActual: bigint };
export type FuelTotal = {
  estimated: bigint;
  actual: bigint;
  /** Actual less estimated: more than 0 is over. */
  diff: bigint;
  /** The difference as a percent of the estimate, to a tenth; null with no estimate. */
  percent: number | null;
  /** Weeks with an estimate (a week with no processing has none). */
  weeks: number;
  /** Actual ÷ those weeks; null with none. */
  average: bigint | null;
};
export type FuelRange = FuelTotal & { key: "last4" | "last13" | "year" | "all"; label: string };
export type FuelComparison = {
  /** The Thursday the first week starts. */
  from: string;
  /** The latest truck charge: nothing after its week is compared, so missing entries don't look like savings. */
  through: string;
  weeks: FuelWeek[];
  total: FuelTotal;
  ranges: FuelRange[];
};

export function fuelTotal(weeks: FuelWeek[]): FuelTotal {
  const estimated = weeks.reduce((s, w) => s + w.estimated, ZERO);
  const actual = weeks.reduce((s, w) => s + w.actual, ZERO);
  const n = weeks.filter((w) => w.estimated > ZERO).length;
  const diff = actual - estimated;
  return {
    estimated,
    actual,
    diff,
    percent: estimated > ZERO ? Number(divRound(diff * BigInt(1000), estimated)) / 10 : null,
    weeks: n,
    average: n ? divRound(actual, BigInt(n)) : null,
  };
}

/** The estimate the Weekly P&L uses for a week. */
export function estimateFor(x: { week: string; category: ExpenseCategory; rates: CategoryRate[]; noProcessing: boolean }): bigint {
  if (x.noProcessing && x.category.skip_no_processing) return ZERO;
  const r = rateOn(x.rates, x.category.id, x.week);
  return r ? weeklyFromParts(r.parts ?? []).cents : ZERO;
}

export function fuelComparison(x: {
  category: ExpenseCategory | null;
  rates: CategoryRate[];
  /** Weeks marked No processing this week. */
  noProcessing: Set<string>;
  /** Closed weeks: the fuel estimate as it was saved. */
  closed: Map<string, bigint>;
  charges: Pick<FuelCharge, "charge_date" | "amount" | "vehicle">[];
  /** The date set to start from; null: the first week with both an estimate and a charge. */
  start: string | null;
}): FuelComparison | null {
  const { category } = x;
  if (!category) return null;
  const mine = x.charges.filter((c) => c.vehicle === "truck").map((c) => ({ date: c.charge_date, week: packingMonday(c.charge_date), cents: chargeCents(c.amount) }));
  if (!mine.length) return null;
  const through = mine.reduce((m, c) => (c.date > m ? c.date : m), mine[0].date);
  const rated = mine.map((c) => c.week).filter((w) => rateOn(x.rates, category.id, w)).sort();
  const first = x.start ? packingMonday(x.start) : rated[0];
  const last = packingMonday(through);
  if (!first || first > last) return null;

  const weeks: FuelWeek[] = [];
  let runEstimated = ZERO;
  let runActual = ZERO;
  for (let week = first; week <= last; week = addDays(week, 7)) {
    const noProcessing = x.noProcessing.has(week);
    const estimated = x.closed.get(week) ?? estimateFor({ week, category, rates: x.rates, noProcessing });
    const actual = mine.filter((c) => c.week === week).reduce((s, c) => s + c.cents, ZERO);
    runEstimated += estimated;
    runActual += actual;
    weeks.push({ week, noProcessing, estimated, actual, runEstimated, runActual });
  }
  const year = last.slice(0, 4);
  return {
    from: weekDays(first)[0],
    through,
    weeks,
    total: fuelTotal(weeks),
    ranges: [
      { key: "last4", label: "Last 4 weeks", ...fuelTotal(weeks.slice(-4)) },
      { key: "last13", label: "Last 13 weeks", ...fuelTotal(weeks.slice(-13)) },
      { key: "year", label: `${year} so far`, ...fuelTotal(weeks.filter((w) => w.week.startsWith(year))) },
      { key: "all", label: "Since we started", ...fuelTotal(weeks) },
    ],
  };
}

/** "10/8" */
export const monthDay = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const abs = (v: bigint) => (v < ZERO ? -v : v);

/** "Since 10/8: estimated $2,100, actual $2,268. Actual is $168 over (8%). That averages $189 a week." */
export function fuelSentence(c: FuelComparison): string {
  const t = c.total;
  const pct = t.percent == null ? "" : ` (${Math.round(Math.abs(t.percent))}%)`;
  const diff = t.diff === ZERO ? "Actual matches the estimate." : `Actual is ${dollars(abs(t.diff))} ${t.diff > ZERO ? "over" : "under"}${pct}.`;
  return `Since ${monthDay(c.from)}: estimated ${dollars(t.estimated)}, actual ${dollars(t.actual)}. ${diff}${t.average == null ? "" : ` That averages ${dollars(t.average)} a week.`}`;
}

/** Three weeks or more since the latest truck charge (or none at all): some are probably waiting to be entered. */
export function chargesLate(charges: Pick<FuelCharge, "charge_date" | "vehicle">[], today: string): boolean {
  const last = charges.filter((c) => c.vehicle === "truck").map((c) => c.charge_date).sort().pop();
  return !last || addDays(last, 21) <= today;
}
