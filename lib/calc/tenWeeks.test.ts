import { describe, expect, it } from "vitest";
import type { TrendLine, TrendWeek } from "./pnlTrends";
import { csvRows, rowFlags, signed, subtitle, tenWeeks, weekFlags } from "./tenWeeks";
import { carcassChart, moneyChart } from "./tenWeeksChart";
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
const run = (weeks: TrendWeek[], current = "2027-06-07", fuelNotes: Parameters<typeof tenWeeks>[0]["fuelNotes"] = []) => tenWeeks({ weeks, kills: [{ week_id: "2026-10-26", kill_date: "2026-10-23" }, { week_id: "2026-10-26", kill_date: "2026-10-23" }], fuelNotes, current });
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
    expect(rows.map((r) => r["INV#"])).toEqual([3001, 3002, 3003, "Total", "Average"]);
    expect(rows[3]).toMatchObject({ Income: "3000.00", Expenses: "1800.00", Net: "1200.00", "Expense: Truck, fuel": "300.00" });
    expect(rows[4]).toMatchObject({ Income: "1000.00", "Net per lamb": "40.00", "Average carcass (lb)": "64.0" });
  });

  it("charts: every number finite, minus weeks bold, a gap for a missing week", () => {
    const rows = run([week("2026-10-26", {}), week("2026-11-02", { sales: 100 }), week("2026-11-09", { lambs: 0, lb: 0, noNet: true })]).rows;
    const shapes = [...moneyChart(rows, 540, 200, 8), ...carcassChart(rows, 540, 80, 8)];
    expect(JSON.stringify(shapes)).not.toMatch(/null|NaN/);
    expect(shapes).toContainEqual(expect.objectContaining({ t: "text", s: "-$500", bold: true }));
    expect(shapes).toContainEqual(expect.objectContaining({ t: "text", s: "no net yet" }));
    expect(signed(B(-513114))).toBe("-$5,131.14");
  });
});
