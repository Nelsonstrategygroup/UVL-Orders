import { describe, expect, it } from "vitest";
import { weekPay, sheetPay, type KillSheet } from "./lambCost";
import { weekPnl, type CategoryRate, type ExpenseCategory, type InvoiceIncome, type PnlAdjustment } from "./pnl";
import {
  beforeWords,
  categoryBar,
  dollars,
  drivers,
  lineChanges,
  money,
  outliers,
  pct,
  periodKey,
  periodValues,
  rollup,
  sameLastYear,
  waterfall,
  weekFigures,
  type TrendLine,
  type TrendWeek,
} from "./pnlTrends";

const B = (n: number | string) => BigInt(n);
const ZERO = B(0);

// ---------------------------------------------------------------------------
// A week built by the Weekly P&L's own weekPnl()
// ---------------------------------------------------------------------------

const WEEK = "2026-11-16";
const sheet: KillSheet = { id: "s1", producer_id: "p1", kill_date: "2026-11-13", week_id: WEEK, base_rate: "3.0000", live_factor: "2.0200", rate_source: "base", notes: "" };
// 60 + 64 = 124 carcass lb → 250.48 live lb × $3 = $751.44
const pay = weekPay([sheetPay(sheet, [{ id: "a", sheet_id: "s1", position: 1, carcass_lb: "60" }, { id: "b", sheet_id: "s1", position: 2, carcass_lb: "64" }], [])]);
const cat = (id: string, name: string, group: ExpenseCategory["group_name"], method: ExpenseCategory["method"], sort: number): ExpenseCategory => ({
  id,
  name,
  active: true,
  sort,
  group_name: group,
  method,
  income_base: "all",
  base_category_ids: [],
  note: "",
});
const categories = [
  cat("prod", "Producer pay", "Cost of product", "weigh_sheets", 10),
  cat("moh", "Processing, Mohawk", "Cost of product", "entered", 20),
  cat("fr", "Freight, other carriers", "Delivery", "entered", 200),
  cat("mkt", "Marketing", "Operating", "percent_income", 300),
  cat("alb", "ALB/OSC assessments", "Operating", "per_lamb", 310),
];
const rates: CategoryRate[] = [
  { id: "r1", category_id: "alb", effective_from: "2026-10-01", amount: "1.8000", percent: null, parts: [], note: "" },
  { id: "r2", category_id: "mkt", effective_from: "2026-10-01", amount: null, percent: "4.0000", parts: [], note: "" },
];
const adj = (id: string, kind: PnlAdjustment["kind"], line_key: string | null, side: PnlAdjustment["side"], amount: string): PnlAdjustment => ({
  id,
  week_id: WEEK,
  kind,
  line_key,
  side,
  label: kind === "one_off" ? "One-off" : "",
  amount,
  reason: "x",
  attachment_path: null,
  attachment_name: "",
  created_by_name: "Kathy",
  created_at: "2026-11-17T00:00:00Z",
  voided_at: null,
  voided_by_name: "",
  void_reason: "",
});
const line = (product_id: string | null, kind: string, quantity: string, price_unit: string | null, total: number) =>
  ({ product_id, kind, quantity, price_unit, description: product_id ?? kind, totalCents: B(total) }) as unknown as InvoiceIncome["rows"][number]["lines"][number];
const ii: InvoiceIncome = {
  rows: [
    {
      customerId: "pcc-fremont",
      name: "PCC Fremont",
      status: "finalized",
      cents: B(150000),
      unpackedLines: 0,
      priceNeeded: [],
      invoiceId: "i1",
      number: "3004-1",
      date: "2026-11-17",
      chainId: "pcc",
      lines: [line("rack", "packed", "40.5", "lb", 100000), line("leg", "packed", "60", "lb", 45000), line(null, "freight", "1", null, 6000)],
    },
  ],
  finalizedCents: B(150000),
  packedCents: ZERO,
  projected: false,
  finalizedCount: 1,
  packedCount: 0,
  notPacked: [],
  priceNeeded: [],
  freightCents: B(6000),
};
const freezer = {
  in: { cents: B(50000), rows: [{}], noValue: [] },
  out: { cents: B(-20000), rows: [{}], noValue: [] },
} as unknown as Parameters<typeof weekPnl>[0]["freezer"];

const p = weekPnl({
  week: WEEK,
  pay,
  income: [{ id: "e1", entry_date: WEEK, week_id: WEEK, customer_id: "raven", customer_name: "Raven", amount: "250", note: "" }],
  expenses: [
    { id: "x1", entry_date: WEEK, week_id: WEEK, category_id: "moh", amount: "300", note: "" },
    { id: "x2", entry_date: WEEK, week_id: WEEK, category_id: "fr", amount: "120", note: "" },
  ],
  categories,
  rates,
  invoices: ii,
  adjustments: [
    adj("1", "adjustment", "income", "income", "-40"),
    adj("2", "adjustment", "category:moh", "expense", "25"),
    adj("3", "one_off", null, "income", "75"),
    adj("4", "one_off", null, "expense", "12.50"),
    adj("5", "adjustment", "freezer_in", "income", "10"),
  ],
  freezer,
});
const products: Record<string, { group: string; name: string }> = { rack: { group: "Racks", name: "Rack" }, leg: { group: "Legs", name: "BI Legs" } };
const fig = weekFigures({ week: WEEK, inv: 3004, p, carcass: pay.carcass, ii, checks: [], status: "open", product: (id) => products[id] ?? null, customerName: (id) => id });

const sumSide = (w: Pick<TrendWeek, "lines">, side: TrendLine["side"]) => w.lines.filter((l) => l.side === side).reduce((s, l) => s + l.cents, ZERO);

describe("truck fuel is the same amount everywhere (12/29/26)", () => {
  const fuel = { ...cat("fuel", "Truck fuel (estimate)", "Delivery", "fixed_weekly", 120), truck_part: "fuel" as const, delivery_kind: "truck" as const, skip_no_processing: true };
  const fuelRates: CategoryRate[] = [
    ...rates,
    { id: "f1", category_id: "fuel", effective_from: "2026-10-08", amount: null, percent: null, parts: [{ label: "", amount: 175, per: "week" }], note: "" },
    { id: "f2", category_id: "fuel", effective_from: "2026-11-30", amount: null, percent: null, parts: [{ label: "", amount: 190, per: "week" }], note: "" },
  ];
  const week = (id: string, noProcessing = false) => {
    const wp = weekPnl({ week: id, pay, income: [{ id: "i", entry_date: id, week_id: id, customer_id: null, customer_name: "Cash", amount: "2000", note: "" } as never], expenses: [], categories: [...categories, fuel], rates: fuelRates, noProcessing });
    return { wp, t: weekFigures({ week: id, inv: 3004, p: wp, carcass: pay.carcass, ii, checks: [], status: "open", product: () => null, customerName: (x) => x }) };
  };
  it("the Weekly P&L, Trends by week and Trends by month agree, a later rate leaves earlier weeks alone, and no processing is /usr/bin/bash", () => {
    const all = [week("2026-11-09"), week("2026-11-16"), week("2026-11-23", true), week("2026-11-30")];
    const want = [17500, 17500, 0, 19000].map(B);
    expect(all.map((w) => w.wp.categories.find((l) => l.categoryId === "fuel")!.total)).toEqual(want);
    expect(all.map((w) => w.t.lines.find((l) => l.key === "category:fuel")?.cents ?? ZERO)).toEqual(want);
    const [nov] = rollup(all.map((w) => w.t), "month");
    expect(nov.lines.find((l) => l.key === "category:fuel")!.cents).toBe(want.reduce((a, b) => a + b, ZERO));
  });
});

describe("weekFigures: the Weekly P&L's numbers, as lines", () => {
  it("income lines add up to income, expense lines to expense, and net is the P&L's profit", () => {
    expect(fig.income).toBe(p.incomeCents);
    expect(fig.expense).toBe(p.totalExpense);
    expect(fig.net).toBe(p.profit);
    expect(sumSide(fig, "income")).toBe(p.incomeCents);
    expect(sumSide(fig, "expense")).toBe(p.totalExpense);
  });

  it("keeps adjustments apart from their category", () => {
    const moh = fig.lines.find((l) => l.key === "category:moh")!;
    const a = fig.lines.find((l) => l.key === "adj:category:moh")!;
    expect(moh.cents).toBe(B(30000));
    expect(a).toMatchObject({ cents: B(2500), bar: "adjustments" });
    expect(fig.lines.find((l) => l.key === "adj:income")).toMatchObject({ cents: B(-4000), bar: "adjustments" });
    expect(fig.lines.find((l) => l.key === "one_off_expense")).toMatchObject({ cents: B(1250), bar: "adjustments" });
    expect(fig.lines.find((l) => l.key === "one_off_income")).toMatchObject({ cents: B(7500), bar: "other_income" });
  });

  it("puts each line in its bar", () => {
    const bar = (k: string) => fig.lines.find((l) => l.key === k)?.bar;
    expect(bar("sales")).toBe("sales");
    expect(bar("other_entered")).toBe("sales");
    expect(bar("freight_income")).toBe("other_income");
    expect(bar("freezer_in")).toBe("freezer");
    expect(bar("freezer_out")).toBe("freezer");
    expect(bar("category:prod")).toBe("producer");
    expect(bar("category:moh")).toBe("processing");
    expect(bar("category:fr")).toBe("delivery");
    expect(bar("category:mkt")).toBe("operating");
    expect(categoryBar("Cost of product", "entered")).toBe("processing");
  });

  it("freezer: in, out and net match the P&L", () => {
    expect(fig.freezerIn).toBe(B(51000));
    expect(fig.freezerOut).toBe(B(20000));
    expect(fig.netFreezer).toBe(p.freezerCents);
  });

  it("sales by location and product add up to Sales (freight left out)", () => {
    const s = fig.salesDetail.filter((x) => x.product !== "Entered by hand").reduce((t, x) => t + x.cents, ZERO);
    expect(s).toBe(p.salesCents);
    expect(fig.salesDetail.find((x) => x.productId === "rack")).toMatchObject({ group: "Racks", lb: B(4050), chainId: "pcc" });
    expect(fig.salesDetail.find((x) => x.product === "Discounts and other")?.cents).toBe(B(-1000));
  });

  it("a week is a draft when open or with any warning", () => {
    expect(fig.draft).toBe(true);
    const closedOk = weekFigures({ week: WEEK, inv: 3004, p, carcass: pay.carcass, ii, checks: [], status: "closed", product: () => null, customerName: (id) => id });
    expect(closedOk.draft).toBe(false);
    const closedWarn = weekFigures({ week: WEEK, inv: 3004, p, carcass: pay.carcass, ii, checks: [{ text: "Missing" }], status: "closed", product: () => null, customerName: (id) => id });
    expect(closedWarn.draft).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Small hand-made weeks
// ---------------------------------------------------------------------------

function wk(week: string, o: { lambs?: number; lb?: number; status?: TrendWeek["status"]; draft?: boolean; lines: [string, TrendLine["side"], TrendLine["bar"], number, boolean?][] }): TrendWeek {
  const lines: TrendLine[] = o.lines.map(([key, side, bar, c, freezer]) => ({ key, name: key, side, bar, freezer: !!freezer, cents: B(c) }));
  const income = sumSide({ lines }, "income");
  const expense = sumSide({ lines }, "expense");
  const fin = lines.filter((l) => l.freezer && l.side === "income").reduce((s, l) => s + l.cents, ZERO);
  const fout = lines.filter((l) => l.freezer && l.side === "expense").reduce((s, l) => s + l.cents, ZERO);
  return {
    week,
    inv: null,
    status: o.status ?? "open",
    draft: o.draft ?? true,
    checks: [],
    lambs: o.lambs ?? 0,
    carcassLb: B(Math.round((o.lb ?? 0) * 100)),
    noProcessing: false,
    income,
    expense,
    net: income - expense,
    sales: ZERO,
    otherIncome: ZERO,
    freightIncome: ZERO,
    oneOffIncome: ZERO,
    freezerIn: fin,
    freezerOut: fout,
    netFreezer: fin - fout,
    lines,
    salesDetail: [],
  };
}

describe("periods", () => {
  it("a week belongs to the month, quarter and year of its packing Monday", () => {
    expect(periodKey("2026-09-28", "month")).toBe("2026-09");
    expect(periodKey("2026-09-28", "quarter")).toBe("2026-Q3");
    expect(periodKey("2026-10-05", "quarter")).toBe("2026-Q4");
    expect(periodKey("2026-12-28", "year")).toBe("2026");
    expect(sameLastYear("2026-11", "month")).toBe("2025-11");
    expect(sameLastYear("2026-Q4", "quarter")).toBe("2025-Q4");
    expect(sameLastYear("2026-11-16", "week")).toBe("2025-11-17");
  });

  it("every week is in exactly one month, and a month's totals are the sum of its weeks", () => {
    const weeks = ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07"].map((w, i) =>
      wk(w, { lambs: 50 + i, lb: 3000 + i, lines: [["sales", "income", "sales", 2000000 + i * 1000], ["category:prod", "expense", "producer", 1500000 + i * 7], ["freezer_in", "income", "freezer", 1000 * i, true]] }),
    );
    for (const kind of ["month", "quarter", "year"] as const) {
      const ps = rollup(weeks, kind);
      expect(ps.flatMap((x) => x.weeks).sort()).toEqual(weeks.map((w) => w.week).sort());
      for (const per of ps) {
        const ws = weeks.filter((w) => per.weeks.includes(w.week));
        expect(per.income).toBe(ws.reduce((s, w) => s + w.income, ZERO));
        expect(per.expense).toBe(ws.reduce((s, w) => s + w.expense!, ZERO));
        expect(per.net).toBe(ws.reduce((s, w) => s + w.net!, ZERO));
        expect(per.lambs).toBe(ws.reduce((s, w) => s + w.lambs, 0));
        expect(sumSide(per, "income")).toBe(per.income);
      }
    }
    const months = rollup(weeks, "month");
    expect(months.map((m) => [m.key, m.weeks.length])).toEqual([["2026-10", 1], ["2026-11", 5], ["2026-12", 1]]);
  });

  it("status: Closed only if every week is; draft if any week is", () => {
    const ps = rollup(
      [wk("2026-11-02", { status: "closed", draft: false, lines: [] }), wk("2026-11-09", { status: "reviewed", draft: false, lines: [] }), wk("2026-12-07", { status: "closed", draft: false, lines: [] })],
      "month",
    );
    expect(ps[0]).toMatchObject({ status: "reviewed", draft: false });
    expect(ps[1]).toMatchObject({ status: "closed", draft: false });
  });

  it("a week with no net yet is left out of its month's totals, named, and makes the month a draft", () => {
    const ok = wk("2026-11-16", { lambs: 10, status: "closed", draft: false, lines: [["sales", "income", "sales", 100000]] });
    const waiting = { ...wk("2026-11-30", { lambs: 5, status: "closed", draft: false, lines: [["sales", "income", "sales", 5000]] }), expense: null, net: null };
    const m = rollup([ok, waiting], "month")[0];
    expect(m).toMatchObject({ net: B(100000), income: B(100000), lambs: 10, notCounted: ["2026-11-30"], draft: true, draftWeeks: ["2026-11-30"] });
    expect(m.weeks).toEqual(["2026-11-16", "2026-11-30"]);
  });

  it("a week on its own with no net keeps its income and shows no net", () => {
    const waiting = { ...wk("2026-12-14", { lines: [["sales", "income", "sales", 5000]] }), expense: null, net: null };
    expect(rollup([waiting], "week")[0]).toMatchObject({ income: B(5000), expense: null, net: null, notCounted: ["2026-12-14"] });
  });
});

describe("measures", () => {
  const w = wk("2026-11-16", { lambs: 84, lb: 3897.4, lines: [["sales", "income", "sales", 4249260], ["freezer_in", "income", "freezer", 144701, true], ["category:prod", "expense", "producer", 4207813]] });
  it("per lamb and per carcass lb, rounded to the cent", () => {
    expect(periodValues(w, "per_lamb").net).toBe(divR(4249260 + 144701 - 4207813, 84));
    expect(periodValues(w, "per_lb").income).toBe(divR((4249260 + 144701) * 100, 389740));
  });
  it("without freezer, Into and Out of freezer are left out", () => {
    expect(periodValues(w, "totals", false).net).toBe(B(4249260 - 4207813));
    expect(periodValues(w, "totals", true).net! - periodValues(w, "totals", false).net!).toBe(B(144701));
  });
  it("no lambs: no per-lamb figures", () => {
    const none = wk("2026-11-23", { lines: [["sales", "income", "sales", 1000]] });
    expect(periodValues(none, "per_lamb")).toEqual({ income: null, expense: null, net: null, missing: "no lambs" });
    expect(periodValues(none, "totals").net).toBe(B(1000));
  });
});
function divR(a: number, b: number) {
  return B(Math.round(a / b));
}

describe("outliers", () => {
  it("nothing until 4 prior values; then mean ± band × SD of up to `window` prior values", () => {
    const pts = outliers([10, 12, 11, 13, 30, 12, 2], 8, 1.5);
    expect(pts.slice(0, 4).every((x) => x.low == null && x.outlier == null)).toBe(true);
    // prior 10,12,11,13: mean 11.5, sample SD 1.29
    expect(pts[4].mean).toBeCloseTo(11.5);
    expect(pts[4].outlier).toBe("above");
    expect(pts[5].outlier).toBeNull();
    expect(pts[6].outlier).toBe("below");
  });
  it("uses only the last `window` values with a value, skipping gaps", () => {
    const pts = outliers([100, 100, 1, 2, null, 3, 4, 3], 4, 1.5);
    expect(pts[7].mean).toBeCloseTo((2 + 3 + 4 + 1) / 4);
  });
  it("band and window come from settings", () => {
    expect(outliers([10, 12, 11, 13, 16], 8, 1.5)[4].outlier).toBe("above");
    expect(outliers([10, 12, 11, 13, 16], 8, 5)[4].outlier).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Waterfall
// ---------------------------------------------------------------------------

const prior = wk("2026-11-30", {
  lambs: 55,
  lines: [
    ["sales", "income", "sales", 2456343],
    ["freight_income", "income", "other_income", 12000],
    ["freezer_in", "income", "freezer", 238446, true],
    ["category:prod", "expense", "producer", 1611233],
    ["category:moh", "expense", "processing", 412500],
    ["category:fr", "expense", "delivery", 98034],
    ["category:mkt", "expense", "operating", 107854],
    ["adj:category:moh", "expense", "adjustments", 2500],
    ["freezer_out", "expense", "freezer", 15000, true],
  ],
});
const now = wk("2026-12-07", {
  lambs: 84,
  lines: [
    ["sales", "income", "sales", 4102559],
    ["freight_income", "income", "other_income", 9000],
    ["freezer_in", "income", "freezer", 144701, true],
    ["one_off_income", "income", "other_income", 7500],
    ["category:prod", "expense", "producer", 2523411],
    ["category:moh", "expense", "processing", 630000],
    ["category:fr", "expense", "delivery", 143219],
    ["category:mkt", "expense", "operating", 164104],
    ["one_off_expense", "expense", "adjustments", 1250],
  ],
});

describe("waterfall", () => {
  it("the bars add up exactly to the change in net profit", () => {
    const r = waterfall(now, prior);
    if (!r.ok) throw new Error(r.why);
    const w = r.waterfall;
    expect(w.bars.map((b) => b.key)).toEqual(["volume", "sales", "freezer", "other_income", "producer", "processing", "delivery", "operating", "adjustments"]);
    expect(w.bars.reduce((s, b) => s + b.cents, ZERO)).toBe(w.change);
    expect(w.change).toBe(now.net! - prior.net!);
  });

  it("volume is the change in lambs × prior net per lamb (to within rounding)", () => {
    const r = waterfall(now, prior);
    if (!r.ok) throw new Error(r.why);
    const exact = (29 * Number(prior.net)) / 55;
    expect(Math.abs(Number(r.waterfall.bars[0].cents) - exact)).toBeLessThanOrEqual(8);
  });

  it("each bar is its change less the part the change in lambs explains", () => {
    const r = waterfall(now, prior);
    if (!r.ok) throw new Error(r.why);
    const producer = r.waterfall.bars.find((b) => b.key === "producer")!;
    expect(producer.raw).toBe(B(2523411 - 1611233));
    expect(producer.volumePart).toBe(B(Math.round((29 * 1611233) / 55)));
    expect(producer.cents).toBe(-(producer.raw - producer.volumePart));
  });

  it("adds up exactly for many random weeks, freezer on or off", () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 48271) % 2147483647), seed % n);
    const keys: [string, TrendLine["side"], TrendLine["bar"], boolean?][] = [
      ["sales", "income", "sales"],
      ["other_entered", "income", "sales"],
      ["freezer_in", "income", "freezer", true],
      ["freight_income", "income", "other_income"],
      ["category:prod", "expense", "producer"],
      ["category:moh", "expense", "processing"],
      ["category:fr", "expense", "delivery"],
      ["category:mkt", "expense", "operating"],
      ["adj:income", "income", "adjustments"],
      ["freezer_out", "expense", "freezer", true],
    ];
    for (let i = 0; i < 300; i++) {
      const make = (w: string) =>
        wk(w, { lambs: rnd(4) === 0 ? 0 : 1 + rnd(140), lines: keys.filter(() => rnd(5) > 0).map(([k, s, b, f]) => [k, s, b, rnd(5000000) - (b === "adjustments" ? 2500000 : 0), f]) });
      const a = make("2026-12-07");
      const b = make("2026-11-30");
      for (const fz of [true, false]) {
        const r = waterfall(a, b, fz);
        if (!r.ok) throw new Error(r.why);
        expect(r.waterfall.bars.reduce((s, x) => s + x.cents, ZERO)).toBe(r.waterfall.change);
        if (a.lambs === 0 || b.lambs === 0) expect(r.waterfall.bars[0].cents).toBe(ZERO);
      }
    }
  });

  it("freezer off: the nets leave out net freezer change", () => {
    const r = waterfall(now, prior, false);
    if (!r.ok) throw new Error(r.why);
    expect(r.waterfall.net).toBe(now.net! - now.netFreezer);
    expect(r.waterfall.bars.find((b) => b.key === "freezer")!.cents).toBe(ZERO);
  });

  it("no waterfall when either period has no net yet", () => {
    expect(waterfall(now, { ...prior, net: null, expense: null })).toEqual({ ok: false, why: "The period before doesn't have a net profit yet." });
  });

  it("the line table: both periods, change and percent, largest change first", () => {
    const t = lineChanges(now, prior);
    expect(t[0].key).toBe("sales");
    expect(t.find((l) => l.key === "one_off_income")).toMatchObject({ prior: ZERO, now: B(7500), pctTenths: null });
    const prod = t.find((l) => l.key === "category:prod")!;
    expect(prod.pctTenths).toBe(B(Math.round(((2523411 - 1611233) / 1611233) * 1000)));
    expect(prod.nowPerLamb).toBe(divR(2523411, 84));
  });
});

describe("plain words", () => {
  it("formats money and percent", () => {
    expect(dollars(B(214049))).toBe("$2,140");
    expect(dollars(B(-180000))).toBe("-$1,800");
    expect(money(B(-123456789))).toBe("-$1,234,567.89");
    expect(money(B(5))).toBe("$0.05");
    expect(pct(B(125))).toBe("12.5%");
    expect(pct(B(-3))).toBe("-0.3%");
  });

  it("the three biggest bars, in plain sentences", () => {
    const r = waterfall(now, prior);
    if (!r.ok) throw new Error(r.why);
    const s = drivers(r.waterfall, beforeWords("week", false));
    expect(s).toHaveLength(3);
    for (const x of s) expect(x).toMatch(/\.$/);
    expect(s.join(" ")).toMatch(/29 more lambs were killed \(84, against 55\)/);
  });

  // 55 lambs → 77 lambs (22 more). Producer pay $20,785.71 → $29,100.00: per lamb the same, so all of it is the lambs.
  const a = wk("2026-12-07", {
    lambs: 77,
    lines: [["sales", "income", "sales", 7700000], ["category:prod", "expense", "producer", 2910000], ["category:moh", "expense", "processing", 900000], ["adj:x", "expense", "adjustments", 50000]],
  });
  const b = wk("2026-11-30", { lambs: 55, lines: [["sales", "income", "sales", 5600000], ["category:prod", "expense", "producer", 2078571], ["category:moh", "expense", "processing", 400000]] });
  const all = () => {
    const r = waterfall(a, b);
    if (!r.ok) throw new Error(r.why);
    return drivers(r.waterfall, "the week before", 9);
  };

  it("names the volume in lambs and money", () => {
    expect(all()[0]).toBe("22 more lambs were killed (77, against 55). That's about $12,486 more profit, at $568 profit per lamb the week before.");
  });
  it("a cost up only because more lambs were killed", () => {
    expect(all()).toContain("Producer pay was up $8,314 because 22 more lambs were killed.");
  });
  it("a cost up by more than the lambs explain says by how much", () => {
    expect(all()).toContain("Processing (Mohawk) was up $5,000, $3,400 more than expected with 22 more lambs.");
  });
  it("sales up, but by less than the lambs would explain", () => {
    expect(all()).toContain("Sales were up $21,000, $1,400 less than expected with 22 more lambs.");
  });
  it("fewer lambs", () => {
    const r = waterfall(b, a);
    if (!r.ok) throw new Error(r.why);
    const s = drivers(r.waterfall, "the week before", 9);
    expect(s.some((x) => x.startsWith("22 fewer lambs were killed (55, against 77). That's about $"))).toBe(true);
    // Producer pay moved exactly with the lambs: nothing left to explain, so it isn't listed.
    expect(s.some((x) => x.startsWith("Producer pay"))).toBe(false);
  });
  it("no change in lambs: just the change", () => {
    const c = { ...a, lambs: 55 };
    const r = waterfall(c, b);
    if (!r.ok) throw new Error(r.why);
    expect(drivers(r.waterfall, "the week before", 9)).toContain("Processing (Mohawk) was up $5,000.");
  });
  it("adjustments", () => {
    expect(all()).toContain("Adjustments took $500 off profit, compared with the week before.");
  });

  it("comparison words", () => {
    expect(beforeWords("week", false)).toBe("the week before");
    expect(beforeWords("month", true)).toBe("the same month last year");
  });
});
