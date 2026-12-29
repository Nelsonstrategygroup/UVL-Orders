import { describe, expect, it } from "vitest";
import type { TrendLine, TrendWeek } from "./pnlTrends";
import { csvRows, freezerWeeks, rowFlags, signed, subtitle, tenWeeks, weekFlags } from "./tenWeeks";
import { short, tenGraphs } from "./tenWeeksChart";
import { freezerBalance } from "./freezer";
import { addDays } from "../dates";

const B = (n: number) => BigInt(n);
const cost = (name: string, dollars: number, freezer = false): TrendLine => ({ key: freezer ? "freezer_out" : `category:${name}`, name, side: "expense", bar: "delivery", freezer, cents: B(dollars * 100) });

/** A week in dollars: sales, what went in and out of the freezer, and its costs. */
function week(id: string, x: { inv?: number | null; lambs?: number; lb?: number; sales?: number; fIn?: number; fOut?: number; costs?: TrendLine[]; checks?: string[]; noNet?: boolean }): TrendWeek {
  const fIn = B((x.fIn ?? 0) * 100);
  const fOut = B((x.fOut ?? 0) * 100);
  const lines = [...(x.costs ?? [cost("Processing, Mohawk", 500), cost("Truck, fuel", 100)]), ...(x.fOut ? [cost("Out of freezer", x.fOut, true)] : [])];
  const income = B((x.sales ?? 1000) * 100) + fIn;
  const expense = x.noNet ? null : lines.reduce((s, l) => s + l.cents, B(0));
  return {
    week: id, inv: x.inv === undefined ? 3001 : x.inv, status: "open", draft: true, checks: x.checks ?? [], lambs: x.lambs ?? 10, carcassLb: B((x.lb ?? 640) * 100), noProcessing: false,
    income, expense, net: expense == null ? null : income - expense, sales: income - fIn, otherIncome: B(0), freightIncome: B(0), oneOffIncome: B(0), freezerIn: fIn, freezerOut: fOut, netFreezer: fIn - fOut, lines, salesDetail: [],
  };
}
const run = (weeks: TrendWeek[], current = "2027-06-07", fuelNotes: Parameters<typeof tenWeeks>[0]["fuelNotes"] = [], freezer: Parameters<typeof tenWeeks>[0]["freezer"] = { weeks: [], noValue: 0 }) => tenWeeks({ weeks, kills: [{ week_id: "2026-10-26", kill_date: "2026-10-23" }, { week_id: "2026-10-26", kill_date: "2026-10-23" }], fuelNotes, freezer, current });
const many = (n: number, x: (i: number) => Parameters<typeof week>[1] = () => ({})) => Array.from({ length: n }, (_, i) => week(addDays("2026-10-26", i * 7), { inv: 3001 + i, ...x(i) }));

describe("tenWeeks", () => {
  it("splits the freezer out of income and expenses, and net still adds up", () => {
    const [r] = run([week("2026-10-26", { fIn: 300, fOut: 50 })]).rows;
    expect([r.income, r.expense, r.freezer, r.net]).toEqual([B(100000), B(60000), B(25000), B(65000)]);
    expect(r.income - r.expense! + r.freezer).toBe(r.net);
    expect(r.killDates).toEqual(["2026-10-23"]);
    expect(r.lines.map((l) => l.name)).toEqual(["Processing, Mohawk", "Truck, fuel"]);
  });

  it("shows the last ten finished weeks from INV# 3001 on, not this week", () => {
    const t = run([week("2026-10-19", { inv: 3000 }), ...many(12)], addDays("2026-10-26", 77));
    expect(t.rows.map((r) => r.inv)).toEqual([3002, 3003, 3004, 3005, 3006, 3007, 3008, 3009, 3010, 3011]);
    expect(subtitle(run(many(8)))).toContain("8 finished weeks so far");
  });

  it("averages across all the lambs, not across the weeks", () => {
    const t = run([week("2026-10-26", { lambs: 10, lb: 600 }), week("2026-11-02", { lambs: 30, lb: 2100, sales: 2000 })]);
    expect(t.average!.avgCarcass).toBe(B(675)); // 2700 / 40
    expect(t.average!.netPerLamb).toBe(B(4500)); // $1,800 / 40
    expect(t.total.net).toBe(t.total.income - t.total.expense + t.total.freezer);
  });

  it("flags what's missing instead of counting it as zero", () => {
    const t = run([week("2026-10-26", { costs: [cost("Producer pay", 400)], checks: ["3 invoices not finalized: income below is projected from packed weights.", "No Processing, Mohawk cost entered."] })]);
    expect(rowFlags(t.rows[0])).toEqual(["Mohawk cost not entered", "Fuel not entered", "Income estimated: 3 invoices not finalized"]);
    expect(t.incomplete).toBe(true);
    expect(t.notes).toContain("Income estimated from packed weights, invoices not finalized: 3001 (3).");
    expect(run([week("2026-10-26", {})]).incomplete).toBe(false);
  });

  it("keeps a week with no carcass weights on the report, out of the totals", () => {
    const t = run([week("2026-10-26", {}), week("2026-11-02", { inv: 3002, lambs: 0, lb: 0, noNet: true })]);
    expect(t.rows).toHaveLength(2);
    expect(rowFlags(t.rows[1])).toContain("Carcass weights missing");
    expect(t.total.income).toBe(B(100000));
    expect(t.notes[0]).toBe("Not in the totals, because net can't be worked out yet: 3002.");
  });

  it("fuel: missing, estimated in another category, or in twice", () => {
    const note = [{ week_id: "2026-10-26", amount: "175.00", note: "Fuel cost estimated at a flat $175/week." }];
    const none = week("2026-10-26", { costs: [cost("Processing, Mohawk", 1)] });
    expect(weekFlags(none, []).map((f) => f.row)).toEqual(["Fuel not entered"]);
    expect(weekFlags(none, note).map((f) => f.row)).toEqual(["Fuel estimated"]);
    expect(weekFlags(week("2026-10-26", {}), note)[0]).toMatchObject({ row: "Fuel may be in twice", detail: "$100.00 and $175.00" });
  });

  it("reads each of the Weekly P&L's checks", () => {
    const w = week("2026-10-26", {
      checks: [
        "1 location with orders not packed: Emerson.",
        "Price needed: Rough trim (Emerson).",
        "The carcass weights have 69 lambs; This week's lamb count is 70.",
        "Pallet P4 (Newport Ave): no truck run, and no freight carrier covers it.",
        "Pallet P5 (Emerson): no truck run, and no freight carrier covers it.",
        "Freezer box with no price: Kidney. It's left out of the freezer lines until it has a default price.",
        "Freezer box with no price: Kidney. It's left out of the freezer lines until it has a default price.",
        "Freight, Plymouth: 4 boxes aren't on a pallet, so not counted.",
        "Donation receipt not finalized (OSGA): Donated product is projected from packed weights.",
        "Something new.",
      ],
    });
    const t = run([w]);
    expect(rowFlags(t.rows[0])).toEqual(["Ordered, nothing packed: Emerson", "Price needed: Rough trim", "69 lambs weighed, 70 on This week", "Freezer boxes with no price: Kidney", "Freight, Plymouth: boxes not on a pallet", "Something new."]);
    expect(t.notes).toContain("Pallets with no truck run or freight carrier: 3001 (P4, P5).");
  });

  it("says what a week with no invoices cost", () => {
    const t = run([week("2026-10-26", {}), week("2026-11-02", { inv: null, lambs: 0, lb: 0, sales: 0, noNet: true }), week("2026-11-09", { inv: 3002 })]);
    expect(t.rows).toHaveLength(2);
    expect(t.notes.at(-1)).toMatch(/had no invoices\. Its \$600\.00 of costs isn't in the table\./);
  });

  it("CSV: a row per week, then Total and Average", () => {
    const rows = csvRows(run(many(3)));
    expect(rows.map((r) => r["INV#"])).toEqual([3001, 3002, 3003, "Total", "Average", "Freezer now"]);
    expect(rows[3]).toMatchObject({ Income: "3000.00", Expenses: "1800.00", Net: "1200.00", "Expense: Truck, fuel": "300.00" });
    expect(rows[4]).toMatchObject({ Income: "1000.00", "Net per lamb": "40.00", "Average carcass (lb)": "64.0" });
  });

  it("Mohawk: the charge and its cost per lamb, only for the weeks that have it", () => {
    const t = run([week("2026-10-26", { lambs: 10 }), week("2026-11-02", { inv: 3002, lambs: 30, costs: [cost("Producer pay", 400)] }), week("2026-11-09", { inv: 3003, lambs: 40 })]);
    expect(t.rows.map((r) => r.mohawk)).toEqual([B(50000), null, B(50000)]);
    expect(t.rows.map((r) => r.mohawkPerLamb)).toEqual([B(5000), null, B(1250)]);
    expect(t.mohawk).toEqual({ weeks: 2, total: B(100000), perLamb: B(2000) }); // $1,000 / 50 lambs, not 80
  });

  it("freezer value: what was in it when each week ended, and now", () => {
    const box = (id: string, week_id: string, value: number | null, income = true, qty = 1, left = qty) =>
      ({ id, product_id: "p", qty, qty_left: left, weight_lb: 10, added_on: week_id, week_id, counts_as_income: income, reason: "", serial: null, price: 1, price_unit: "lb", percent: 90, value, note: "" });
    const boxes = [box("a", "2026-10-26", 100), box("b", "2026-11-02", 60, true, 3, 2), box("old", "2026-11-02", 500.55, false), box("none", "2026-11-02", null), box("d", "2026-11-16", 7)];
    const f = freezerWeeks(boxes, [{ box_id: "a", qty: 1, week_id: "2026-11-02" }, { box_id: "b", qty: 1, week_id: "2026-11-09" }]);
    const t = run([week("2026-10-26", {}), week("2026-11-02", { inv: 3002 }), week("2026-11-09", { inv: 3003 })], "2026-11-16", [], f);
    expect(t.rows.map((r) => r.freezerValue)).toEqual([B(10000), B(56055), B(54055)]);
    expect(t.freezerNow).toBe(B(54755)); // this week's box too
    expect(t.freezerNow).toBe(freezerBalance(boxes.map((b) => (b.id === "a" ? { ...b, qty_left: 0 } : b))).cents);
    expect(t.notes).toContain("Freezer value also went up when boxes you already had were added to the app: 3002 ($500.55). That isn't in freezer change or net.");
    expect(t.notes).toContain("Not in the freezer value now: 1 box with no price.");
  });

  it("graphs: six, every number finite, minus weeks bold, missing said, and a Now bar", () => {
    const t = run([week("2026-10-26", {}), week("2026-11-02", { inv: 3002, sales: 100, costs: [cost("Truck, fuel", 600)] }), week("2026-11-09", { inv: 3003, lambs: 0, lb: 0, noNet: true })]);
    const g = tenGraphs(t);
    expect(g.map((x) => x.key)).toEqual(["money", "perlamb", "carcass", "mohawk", "change", "value"]);
    const all = g.map((x) => x.shapes(350, 140, 7));
    expect(JSON.stringify(all)).not.toMatch(/null|NaN|Infinity/);
    const has = (i: number, s: string, more = {}) => expect(all[i]).toContainEqual(expect.objectContaining({ t: "text", s, ...more }));
    has(0, "-$500", { bold: true });
    has(0, "no net");
    has(0, "3002*"); // something's missing, so it will change
    has(3, "missing");
    has(5, "Now");
    for (const x of g) expect(x.tips).toHaveLength(x.key === "value" ? 4 : 3);
    expect(tenGraphs(run([])).length).toBe(6);
    expect(signed(B(-513114))).toBe("-$5,131.14");
    expect([99949, -123456, 2000000, 9996000, 17291054].map((c) => short(B(c)))).toEqual(["$999", "-$1.2k", "$20k", "$100k", "$173k"]);
  });
});
