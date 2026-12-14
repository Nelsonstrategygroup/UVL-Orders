import { describe, expect, it } from "vitest";
import { rollup, type TrendWeek } from "./pnlTrends";
import { comparison, DEFAULT_PREFS, hasLastYear, lastWithValue, onScreen, parsePrefs, periodTitle, series, ticks, weeksToRefresh } from "./pnlTrendsView";

const B = (n: number) => BigInt(n);

/** A week with net = income − expense (cents) and some lambs. */
function wk(week: string, net: number | null, lambs = 10, inv: number | null = null): TrendWeek {
  const income = B(100000);
  const expense = net == null ? null : income - B(net);
  return {
    week,
    inv,
    status: "open",
    draft: true,
    checks: [],
    lambs: net == null ? 0 : lambs,
    carcassLb: net == null ? B(0) : B(lambs * 6000),
    noProcessing: false,
    income: net == null ? B(0) : income,
    expense,
    net: net == null ? null : B(net),
    sales: income,
    otherIncome: B(0),
    freightIncome: B(0),
    oneOffIncome: B(0),
    freezerIn: B(0),
    freezerOut: B(0),
    netFreezer: B(0),
    lines: [],
    salesDetail: [],
  };
}

describe("prefs", () => {
  it("keeps good choices and puts anything else back to the default", () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs({ kind: "month", measure: "totals", lambs: true, compare: "last_year" })).toEqual({ ...DEFAULT_PREFS, kind: "month", measure: "totals", lambs: true, compare: "last_year" });
    expect(parsePrefs({ kind: "decade", measure: 3, freezer: "no" })).toEqual(DEFAULT_PREFS);
  });
});

describe("series", () => {
  const weeks = ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16"].map((w, i) =>
    wk(w, [1000, 1100, 900, 1000, 1050, null, 9000][i]),
  );
  const periods = rollup(weeks, "week");

  it("per lamb: net ÷ lambs; a week with no net has no value and says why", () => {
    const s = series(periods, "per_lamb", true);
    expect(s.map((p) => p.cents)).toEqual([B(100), B(110), B(90), B(100), B(105), null, B(900)]);
    expect(s[5].missing).toBe("nothing this period");
  });

  it("a normal range once 4 prior periods have a value; a jump is flagged", () => {
    const s = series(periods, "totals", true);
    expect(s[3].low).toBeNull();
    expect(s[4].low).not.toBeNull();
    expect(s[4].outlier).toBeNull();
    expect(s[6].outlier).toBe("above");
  });

  it("the default range is the last 13 weeks; all shows every one", () => {
    const many = Array.from({ length: 20 }, (_, i) => i);
    expect(onScreen(many, "week", false)).toHaveLength(13);
    expect(onScreen(many, "week", true)).toHaveLength(20);
    expect(onScreen(many, "year", false)).toHaveLength(20);
  });

  it("the last point with a value", () => {
    expect(lastWithValue([{ cents: B(1) }, { cents: null }])).toBe(0);
    expect(lastWithValue([{ cents: null }])).toBe(-1);
  });
});

describe("comparison", () => {
  const weeks = [wk("2025-12-08", 500), wk("2026-11-30", 700), wk("2026-12-07", 800, 10, 3006)];
  const periods = rollup(weeks, "week");

  it("the week before, by default", () => {
    const c = comparison(periods, 2, "prior");
    expect(c.prior?.key).toBe("2026-11-30");
    expect(c.words).toBe("the week before");
  });

  it("the same week last year (52 weeks back) when it's there; otherwise the period before", () => {
    expect(hasLastYear(periods, 2)).toBe(true);
    const c = comparison(periods, 2, "last_year");
    expect(c.prior?.key).toBe("2025-12-08");
    expect(c.words).toBe("the same week last year");
    expect(hasLastYear(periods, 1)).toBe(false);
    expect(comparison(periods, 1, "last_year").prior?.key).toBe("2025-12-08");
    expect(comparison(periods, 1, "last_year").lastYear).toBe(false);
  });

  it("titles", () => {
    expect(periodTitle(periods[2])).toBe("Week of Dec 7 · INV# 3006");
    const months = rollup([wk("2026-11-02", 1, 1, 3002), wk("2026-11-16", 1, 1, 3004)], "month");
    expect(periodTitle(months[0])).toBe("Nov 2026 · INV# 3002–3004");
  });
});

describe("ticks", () => {
  it("round steps that cover the range and include zero", () => {
    const t = ticks(-12, 47);
    expect(t[0]).toBeLessThanOrEqual(-12);
    expect(t[t.length - 1]).toBeGreaterThanOrEqual(47);
    expect(t).toContain(0);
  });
  it("one value still gets a range", () => {
    expect(ticks(5, 5).length).toBeGreaterThan(1);
  });
});

describe("weeks to work out again", () => {
  const now = new Date("2026-12-13T20:00:00Z");
  const fresh = "2026-12-13T19:59:00Z";
  const old = "2026-12-13T19:00:00Z";
  const weeks = ["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07"];

  it("missing, stale open, reopened and newly closed weeks; not fresh open or still-closed weeks", () => {
    const saved = [
      { week_id: "2026-11-16", status: "closed", computed_at: old }, // still closed
      { week_id: "2026-11-23", status: "closed", computed_at: old }, // reopened since
      { week_id: "2026-11-30", status: "open", computed_at: fresh }, // fresh
    ];
    expect(weeksToRefresh(weeks, saved, new Set(["2026-11-16"]), now, 120_000)).toEqual(["2026-11-23", "2026-12-07"]);
    // Closed since it was saved.
    expect(weeksToRefresh(["2026-11-30"], saved, new Set(["2026-11-30"]), now, 120_000)).toEqual(["2026-11-30"]);
    // Refresh now: every week that isn't closed.
    expect(weeksToRefresh(weeks, saved, new Set(["2026-11-16"]), now, 120_000, true)).toEqual(["2026-11-23", "2026-11-30", "2026-12-07"]);
  });
});
