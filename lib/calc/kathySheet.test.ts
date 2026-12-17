import { describe, expect, it } from "vitest";
import { blankLines, orderSheetWeeks, recentProducts, type RecentOrder } from "./kathySheet";

const o = (customer_id: string, week: string, lines: Record<string, number>, extra: Partial<RecentOrder> = {}): RecentOrder => ({
  customer_id,
  week,
  status: "ordered",
  lines,
  ...extra,
});

describe("Kathy's Order Sheets: which products show", () => {
  const week = "2026-12-14";
  const orders = [
    o("pcc", "2026-12-07", { chops: 12 }), // last week
    o("pcc", "2026-09-21", { legs: 6 }), // exactly 12 weeks before: counts
    o("pcc", "2026-09-14", { racks: 4 }), // 13 weeks before: too old
    o("pcc", "2026-12-14", { trim: 40 }), // the week printed: not "before"
    o("pcc", "2026-11-30", { shanks: 2 }, { status: "callback" }), // not an order
    o("osga", "2026-12-07", { chops: 5 }, { donation: true }), // donations don't count
    o("key", "2026-11-23", { chops: 0, legs: 3 }), // zero doesn't count
  ];

  it("lists what the location ordered in the 12 weeks before the week printed", () => {
    expect([...recentProducts(orders, "pcc", week, 12)].sort()).toEqual(["chops", "legs"]);
  });

  it("follows the setting", () => {
    expect([...recentProducts(orders, "pcc", week, 1)]).toEqual(["chops"]);
    expect([...recentProducts(orders, "pcc", week, 13)].sort()).toEqual(["chops", "legs", "racks"]);
  });

  it("adds what's already on this week's order", () => {
    expect([...recentProducts(orders, "pcc", week, 12, { trim: 40, bones: 0 })].sort()).toEqual(["chops", "legs", "trim"]);
  });

  it("leaves out donations, zero lines, and weeks not marked ordered", () => {
    expect(recentProducts(orders, "osga", week, 12).size).toBe(0);
    expect([...recentProducts(orders, "key", week, 12)]).toEqual(["legs"]);
  });

  it("is empty for a new location", () => {
    expect(recentProducts(orders, "new", week, 12).size).toBe(0);
  });
});

describe("the weeks setting", () => {
  it("is 1 to 26 whole weeks, 12 when missing", () => {
    expect(orderSheetWeeks(undefined)).toBe(12);
    expect(orderSheetWeeks(0)).toBe(12);
    expect(orderSheetWeeks(8.4)).toBe(8);
    expect(orderSheetWeeks(40)).toBe(26);
  });
});

describe("blank lines to the bottom of the page", () => {
  it("fills the rest of one page", () => {
    expect(blankLines({ used: 400, page: 1000, row: 25 })).toEqual({ lines: 24, pages: 1 });
  });

  it("gives a new location a full page", () => {
    expect(blankLines({ used: 200, page: 1000, row: 25 })).toEqual({ lines: 32, pages: 1 });
  });

  it("runs to a second page and fills it when the list is too long", () => {
    expect(blankLines({ used: 1300, page: 1000, row: 25, perExtraPage: 50 })).toEqual({ lines: 26, pages: 2 });
  });

  it("starts another page rather than leave one or no line at the bottom", () => {
    expect(blankLines({ used: 980, page: 1000, row: 25 })).toEqual({ lines: 40, pages: 2 });
  });
});
