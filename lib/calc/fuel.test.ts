import { describe, expect, it } from "vitest";
import { chargesLate, estimateFor, fuelCategory, fuelComparison, fuelSentence, likelyDuplicates, type FuelCharge } from "./fuel";
import type { CategoryRate, ExpenseCategory } from "./pnl";

const B = (n: number) => BigInt(n);
const FUEL = { id: "f", name: "Truck fuel (estimate)", method: "fixed_weekly", truck_part: "fuel", skip_no_processing: true, active: true, sort: 120, note: "" } as unknown as ExpenseCategory;
const rate = (from: string, amount: number) => ({ id: from, category_id: "f", effective_from: from, amount: null, percent: null, parts: [{ label: "", amount, per: "week" }], note: "", created_at: from }) as unknown as CategoryRate;
const R175 = rate("2026-10-08", 175);
const c = (charge_date: string, amount: number, vehicle: "truck" | "other" = "truck") => ({ charge_date, amount, vehicle });
const run = (charges: Pick<FuelCharge, "charge_date" | "amount" | "vehicle">[], x: Partial<Parameters<typeof fuelComparison>[0]> = {}) =>
  fuelComparison({ category: FUEL, rates: [R175], noProcessing: new Set(), closed: new Map(), charges, start: null, ...x });

// The nine on the statements (SPEC 33).
const REAL = [c("2026-10-08", 289), c("2026-10-14", 306.62), c("2026-10-27", 175), c("2026-11-03", 175), c("2026-11-10", 175), c("2026-11-17", 161.94), c("2026-11-17", 175), c("2026-12-01", 133.66), c("2026-12-01", 175)];

describe("fuel estimate against actual", () => {
  it("two charges in one week and none the next: both weeks are $175, and both charges count", () => {
    const f = run([c("2026-10-08", 100), c("2026-10-13", 50.1), c("2026-10-23", 20)])!;
    expect(f.weeks.map((w) => [w.week, w.estimated, w.actual])).toEqual([["2026-10-12", B(17500), B(15010)], ["2026-10-19", B(17500), B(0)], ["2026-10-26", B(17500), B(2000)]]);
    expect(f.total).toMatchObject({ estimated: B(52500), actual: B(17010), weeks: 3 });
  });
  it("a new amount from a later week leaves the earlier weeks alone", () => {
    const rates = [R175, rate("2026-10-26", 190)];
    expect(run([c("2026-10-08", 1), c("2026-10-28", 1)], { rates })!.weeks.map((w) => w.estimated)).toEqual([B(17500), B(17500), B(19000)]);
    expect(estimateFor({ week: "2026-10-19", category: FUEL, rates, noProcessing: false })).toBe(B(17500));
  });
  it("leaves out an Other charge, even as the latest, and a refund lowers actual", () => {
    const base = run([c("2026-10-08", 200)])!;
    expect(run([c("2026-10-08", 200), c("2026-11-20", 80, "other")])).toEqual(base);
    expect(run([c("2026-10-08", 200), c("2026-10-09", -30)])!.total.actual).toBe(B(17000));
  });
  it("a week with no processing has no estimate and isn't in the average; its charges still count", () => {
    const f = run(REAL, { noProcessing: new Set(["2026-11-23"]) })!;
    expect(f.weeks.find((w) => w.week === "2026-11-23")).toMatchObject({ noProcessing: true, estimated: B(0) });
    expect(f.total).toEqual({ estimated: B(122500), actual: B(176622), diff: B(54122), percent: 44.2, weeks: 7, average: B(25232) });
    expect([f.from, f.through]).toEqual(["2026-10-08", "2026-12-01"]);
    expect(fuelSentence(f)).toBe("Since 10/8: estimated $1,225, actual $1,766. Actual is $541 over (44%). That averages $252 a week.");
  });
  it("shows the last 4, last 13, the year and everything", () => {
    const f = run(REAL)!;
    expect(f.ranges.map((r) => [r.label, r.estimated, r.actual])).toEqual([
      ["Last 4 weeks", B(70000), B(82060)], ["Last 13 weeks", B(140000), B(176622)], ["2026 so far", B(140000), B(176622)], ["Since we started", B(140000), B(176622)],
    ]);
  });
  it("starts where it's told, and has nothing with no truck charge", () => {
    expect(run(REAL, { start: "2026-11-03" })!.weeks[0].week).toBe("2026-11-02");
    expect(run([])).toBeNull();
    expect(run([c("2026-10-08", 5, "other")])).toBeNull();
    expect(run(REAL, { start: "2027-02-01" })).toBeNull();
    expect(run([c("2026-10-01", 40), c("2026-10-14", 10)])!.weeks[0].week).toBe("2026-10-12"); // before the estimate began
  });
  it("a closed week keeps the estimate it was closed with", () => {
    expect(run([c("2026-10-08", 1)], { closed: new Map([["2026-10-12", B(16000)]]) })!.total.estimated).toBe(B(16000));
  });
  it("uses only the weekly fuel line", () => {
    expect(fuelCategory([{ ...FUEL, method: "per_truck_run" }])).toBeNull();
    expect(fuelCategory([FUEL])).toBe(FUEL);
  });
});

describe("entering charges", () => {
  it("says when a date and amount are in already, or twice in one go", () => {
    expect(likelyDuplicates([{ date: "2026-11-03", amount: "175" }, { date: "2026-11-04", amount: "175" }], [c("2026-11-03", 175)])).toEqual([{ date: "2026-11-03", amount: B(17500) }]);
    expect(likelyDuplicates([{ date: "2026-11-04", amount: "20" }, { date: "2026-11-04", amount: "20.00" }], [])).toHaveLength(1);
  });
  it("reminds after three weeks with no truck charge", () => {
    expect(chargesLate(REAL, "2026-12-21")).toBe(false);
    expect(chargesLate(REAL, "2026-12-22")).toBe(true);
    expect(chargesLate([...REAL, c("2026-12-20", 9, "other")], "2026-12-29")).toBe(true);
    expect(chargesLate([], "2026-12-29")).toBe(true);
  });
});
