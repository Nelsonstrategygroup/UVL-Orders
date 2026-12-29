import { describe, expect, it } from "vitest";
import { addDays } from "../dates";
import { whatsMissingPdf } from "../pdf/whatsMissing";
import type { CategoryLine } from "./pnl";
import type { TrendLine, TrendWeek } from "./pnlTrends";
import { checkedNow, openSections, weeksText, whatsMissing, type CheckedRow, type MissInput, type MissWeek } from "./whatsMissing";

const B = (n: number) => BigInt(n);
const cost = (name: string, c: number): TrendLine => ({ key: name, name, side: "expense", bar: "delivery", freezer: false, cents: B(c) });
const cat = (id: string, name: string, method: CategoryLine["method"], total: number, rate: Partial<NonNullable<CategoryLine["rate"]>> | null = null): CategoryLine => ({
  categoryId: id, name, group: "Operating", method, active: true, calc: B(total), base: null, entries: 0, entered: B(0), adj: B(0), total: B(total), projected: false, waiting: null,
  rate: rate && { id: `r-${id}`, category_id: id, effective_from: "2026-10-08", amount: null, percent: null, parts: [], note: "", ...rate },
});
const CATS = [
  cat("sup", "Supplies", "entered", 0),
  cat("oth", "Other", "entered", 0),
  cat("moh", "Processing, Mohawk", "entered", 0),
  cat("mnt", "Truck, maintenance", "per_truck_run", 0, { amount: 50 }),
  cat("fuel", "Truck, fuel", "per_truck_run", 0),
  cat("drv", "Truck, driver pay", "fixed_weekly", 18000, { parts: [{ label: "", amount: 180, per: "week" }] }),
  cat("ply", "Freight, Plymouth", "freight_weight", 16407, { amount: 0.058, per_box_lb: 0, per_pallet_lb: 0 }),
];
const tw = (i: number, x: Partial<TrendWeek> = {}): TrendWeek => ({
  week: addDays("2026-10-26", i * 7), inv: 3001 + i, status: "open", draft: true, checks: [], lambs: 70, carcassLb: B(450000), noProcessing: false, income: B(3000000), expense: B(2500000), net: B(500000),
  sales: B(3000000), otherIncome: B(0), freightIncome: B(0), oneOffIncome: B(0), freezerIn: B(0), freezerOut: B(0), netFreezer: B(0), lines: [cost("Processing, Mohawk", 560000), cost("Truck, fuel", 17500)], salesDetail: [], ...x,
});
const week = (t: TrendWeek, x: Partial<MissWeek> = {}): MissWeek => ({ t, killDates: [addDays(t.week, -3)], checks: [], noPrice: [], noPriceBoxes: [], categories: CATS, pallets: [], notPacked: [], orderedBy: ["em"], ...x });
const run = (weeks: MissWeek[], x: Partial<MissInput> = {}) =>
  whatsMissing({
    weeks, fuelNotes: [], prices: [], priceAs: (id) => ({ id, name: id }), watch: [{ id: "em", name: "Emerson", ids: ["em"] }], categoryName: (id) => id, baseOf: () => [], current: "2027-06-07", today: "2027-06-07", ...x,
  });
const items = (m: ReturnType<typeof run>, id: string) => m.sections.find((s) => s.id === id)!.items;
const checkRow = (key: string): CheckedRow => ({ id: key, item_key: key, label: key, checked_by_name: "Lucas Nelson", checked_at: "2026-12-29T18:00:00Z" });

describe("what's missing: the weeks", () => {
  it("is the last ten finished weeks and this one, never a later one", () => {
    const weeks = Array.from({ length: 14 }, (_, i) => week(tw(i, { lines: [] })));
    const m = run(weeks, { current: addDays("2026-10-26", 12 * 7) });
    expect(items(m, "mohawk").map(weeksText)).toEqual(Array.from({ length: 11 }, (_, i) => String(3003 + i)));
    expect(m.span).toBe("INV# 3003 to 3013");
  });
  it("asks about a week with costs and no sales", () => {
    const gap = tw(1, { inv: null, lambs: 0, income: B(0), expense: B(64786), noProcessing: true, lines: [cost("Other", 64786)] });
    const q = items(run([week(tw(0)), week(gap), week(tw(2))]), "questions");
    expect(q).toHaveLength(1);
    expect(q[0].what).toContain("$647.86 of costs");
  });
  it("copes with no weeks at all", () => {
    expect(openSections(run([]), [])).toEqual([]);
  });
});

describe("the weeks in words", () => {
  it("shortens three or more in a row", () => {
    const say = (...n: number[]) => weeksText({ parts: n.map((x) => ({ key: "", inv: String(x), label: "" })) } as never);
    expect([say(3001, 3002, 3003, 3006), say(3001, 3002), say(3005, 3008)]).toEqual(["3001 to 3003, 3006", "3001, 3002", "3005, 3008"]);
  });
});

describe("what's missing: costs", () => {
  it("estimates a missing Mohawk cost from the weeks entered, as a guide, and can't be checked away", () => {
    const m = run([week(tw(0, { lines: [cost("Truck, fuel", 17500)] })), week(tw(1))]);
    const [i] = items(m, "mohawk");
    // $5,600 for 70 lambs is $80 a lamb.
    expect(i.now).toBe("Missing. Estimate: about $5,600");
    expect(i.canCheck).toBe(false);
    expect(openSections(m, [checkRow(i.parts[0].key)])[0].items).toHaveLength(1);
  });
  it("gives no estimate when no week has a Mohawk cost", () => {
    expect(items(run([week(tw(0, { lines: [] }))]), "mohawk")[0].now).toBe("Missing");
  });
  it("lists fuel missing, in twice and estimated, and nothing for a week that has it", () => {
    const none = [cost("Processing, Mohawk", 560000)];
    const m = run([week(tw(0)), week(tw(1)), week(tw(2, { lines: none })), week(tw(3, { lines: none }))], {
      fuelNotes: [{ week_id: tw(1).week, amount: "175", note: "Fuel cost estimated" }, { week_id: tw(3).week, amount: "175", note: "Fuel cost estimated" }],
    });
    expect(items(m, "fuel").map((i) => [weeksText(i), i.canCheck])).toEqual([["3002", true], ["3003", false], ["3004", true]]);
  });
  it("lists lines at $0 in every week, not Mohawk, fuel or Other, and not one with a single entry", () => {
    expect(items(run([week(tw(0))]), "zero").map((i) => i.what)).toEqual(["Supplies", "Truck, maintenance"]);
    const bought = CATS.map((c) => (c.categoryId === "sup" ? { ...c, total: B(4000), entries: 1 } : c));
    expect(items(run([week(tw(0), { categories: bought }), week(tw(1))]), "zero").map((i) => i.what)).toEqual(["Truck, maintenance"]);
  });
  it("says the set amounts in words", () => {
    const m = items(run([week(tw(0))]), "set");
    expect(m.map((i) => i.now)).toEqual(["$180.00 a week", "$0.058 a lb. The weight of the boxes and pallets themselves is set to 0."]);
  });
});

describe("what's missing: prices", () => {
  const stick = (location: string) => ({ productId: "jal", product: "Pepper Sticks", customerId: location, chainId: "pcc", location, quantity: "1", unit: "case" as const, boxes: 1 });
  it("one line per product, with every place, and what a later price would add", () => {
    const m = run([week(tw(0), { noPrice: [stick("Fremont"), stick("Burien")] }), week(tw(1), { noPrice: [stick("Bellevue")] })], {
      prices: [{ id: "p", product_id: "jal", customer_id: null, price: "230", effective_from: "2026-11-30", note: "" }],
    });
    const [i] = items(m, "prices");
    expect(i.what).toBe("Pepper Sticks, 3 cases: Fremont, Burien (3001); Bellevue (3002)");
    expect(i.now).toBe("$230.00/case, but only from 11/30/26. At that price, income goes up $690.00.");
    expect(i.canCheck).toBe(false);
  });
  it("a freezer box uses the price of the product it's packed with", () => {
    const m = run([week(tw(0), { noPriceBoxes: [{ productId: "kid", product: "Kidney", lb: 29.45 }, { productId: "kid", product: "Kidney", lb: 17.35 }] })], { priceAs: () => ({ id: "heart", name: "Heart" }) });
    expect(items(m, "prices")[0]).toMatchObject({ what: "Kidney in the freezer, 2 boxes, 46.8 lb", now: "Uses Heart's price: None" });
  });
});

describe("what's missing: questions", () => {
  it("asks about an order not packed, no order, and the lamb count, and never about invoices not finalized", () => {
    const w = week(tw(0), {
      orderedBy: [],
      notPacked: [{ customerId: "em", name: "Emerson", lines: [{ description: "Carcass Lamb", ordered_qty: "1", ordered_unit: null }] }],
      checks: [
        { key: "invoices", text: "20 invoices not finalized: income below is projected from packed weights." },
        { key: "notpacked", text: "1 location with orders not packed: Emerson." },
        { key: "lambs", text: "The carcass weights have 69 lambs; This week's lamb count is 70." },
        { key: "freezer:x", text: "Heart: no freezer value, no weight.", href: "/freezer", link: "Freezer" },
      ],
    });
    const q = items(run([w]), "questions");
    expect(q.map((i) => i.what)).toEqual([
      "Emerson ordered 1 Carcass Lamb. Nothing is recorded as packed. Was it sold, and for how much?",
      "Nothing is ordered for Emerson. Is that right?",
      "69 lambs were weighed. The app's count for the week is 70. Which did Mohawk bill for?",
      "Heart: no freezer value, no weight.",
    ]);
    expect(JSON.stringify(run([w]))).not.toMatch(/finalized/);
  });
});

describe("Checked, this is right", () => {
  const twice = (c: number) => run([week(tw(0, { lines: [cost("Processing, Mohawk", 560000), cost("Truck, fuel", c)] }))], { fuelNotes: [{ week_id: "2026-10-26", amount: "175", note: "fuel" }] });
  it("takes an item off, and it comes back when its amount changes", () => {
    const before = twice(30866);
    const key = items(before, "fuel")[0].parts[0].key;
    expect(openSections(before, [checkRow(key)]).some((s) => s.id === "fuel")).toBe(false);
    expect(checkedNow(before, [checkRow(key)])).toHaveLength(1);
    const after = twice(31000);
    expect(openSections(after, [checkRow(key)]).some((s) => s.id === "fuel")).toBe(true);
    expect(checkedNow(after, [checkRow(key)])).toHaveLength(0);
  });
  it("a new week of deliveries comes up on its own, without the weeks already checked", () => {
    const pallets = [{ tag: "P4", places: "Newport Ave" }];
    const m = run([week(tw(0), { pallets }), week(tw(1), { pallets })]);
    const place = (c: CheckedRow[]) => openSections(m, c).flatMap((s) => s.items).find((i) => i.id === "pallet:Newport Ave");
    expect(weeksText(place([])!)).toBe("3001, 3002");
    expect(weeksText(place([checkRow("pallet:2026-10-26:Newport Ave")])!)).toBe("3002");
  });
  it("every key fits the table's limit", () => {
    const w = week(tw(0), { notPacked: [{ customerId: "em", name: "Emerson", lines: Array.from({ length: 60 }, (_, i) => ({ description: `Product number ${i}`, ordered_qty: "1", ordered_unit: null })) }] });
    for (const i of run([w]).sections.flatMap((s) => s.items)) for (const p of i.parts) expect(p.key.length).toBeLessThanOrEqual(500);
  });
});

describe("the accountant's PDF", () => {
  it("has the open items with blanks, says what's checked, and prints every character", async () => {
    const m = run([week(tw(0, { lines: [] }), { orderedBy: [] }), week(tw(1))]);
    const { pages } = await whatsMissingPdf(m, [checkRow("zero:sup")], "2026-12-28");
    const said = pages.flatMap((p) => p.text).join("\n");
    for (const s of ["Mohawk processing cost", "Truck fuel", "Truck, maintenance", "Already checked", "Lucas Nelson", "Actual bill"]) expect(said).toContain(s);
    expect(said).not.toContain("Supplies");
  });
  it("still prints when nothing is missing", async () => {
    const { pages } = await whatsMissingPdf(run([]), [], "2026-12-28");
    expect(pages.flatMap((p) => p.text).join(" ")).toContain("Nothing is missing that the app can see");
  });
});
