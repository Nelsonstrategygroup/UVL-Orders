// Ground lamb by the case (Lucas, 12/22/26): labels, packing, freezer and prices.

import { describe, expect, test } from "vitest";
import { caseLineFor, orderable, stockOf, withCaseItems, withCasePrices } from "./caseItems";
import type { BoxSetup } from "./boxes";
import { labelList, type LabelOrder, type LabelProduct } from "./labels";
import { orderHolds } from "./fromFreezer";
import { assignPulls, lineKey, type PullBox } from "./freezerPull";
import { onOrderAs, productsOnOrder } from "./packTogether";
import { priceFor, type PriceRow } from "./prices";

const base = { group_name: "Ground and trim", active: true, fresh_only: false, packed_with: "", uses: [] };
const P = [
  { ...base, id: "g1", name: "Ground Lamb 1 lb", unit: "pack", lb_per_unit: 1, sort: 600, hide_from_orders: true },
  { ...base, id: "g1-18", name: "Ground Lamb 1 lb, 18 lb case", unit: "case", lb_per_unit: 18, sort: 601, case_of: "g1" },
  { ...base, id: "g1-36", name: "Ground Lamb 1 lb, 36 lb case", unit: "case", lb_per_unit: 36, sort: 602, case_of: "g1" },
  { ...base, id: "g5", name: "Ground Lamb 5 lb", unit: "pack", lb_per_unit: 5, sort: 610, hide_from_orders: true },
  { ...base, id: "g5-30", name: "Ground Lamb 5 lb, 30 lb case", unit: "case", lb_per_unit: 30, sort: 611, case_of: "g5" },
];
const byId = new Map(P.map((p) => [p.id, p]));
const types = [
  { id: "roll-stock", name: "Roll Stock", size_rank: 2 },
  { id: "white", name: "White", size_rank: 4 },
];
const only = (id: string) => types.map((t) => ({ box_type_id: t.id, max_count: t.id === id ? 1 : null, max_lb: null, status: t.id === id ? "ok" : "does_not_fit", note: "" }));
const setup = { types, capLb: 45, limits: new Map([["g1-18", only("white")], ["g1-36", only("roll-stock")], ["g5-30", only("roll-stock")]]) } as unknown as BoxSetup;
const labels = (lines: Record<string, number>) =>
  labelList([{ customer: "Store", sortKey: "1", lines } as LabelOrder], byId as unknown as Map<string, LabelProduct>, setup).tables.flatMap((t) => t.rows.map((r) => `${r.qty} ${r.unit} ${r.product} · ${r.boxType} ${r.ofN}`.trim()));

describe("on the order", () => {
  test("new orders offer the cases, not the packs", () => {
    expect(P.filter(orderable).map((p) => p.id)).toEqual(["g1-18", "g1-36", "g5-30"]);
    expect([...withCaseItems(["g5"], byId)]).toEqual(["g5", "g5-30"]);
  });
  test("3 cases of 36 lb: 3 labels, one box each", () => {
    expect(labels({ "g1-36": 3 })).toEqual([1, 2, 3].map((n) => `1 case Ground Lamb 1 lb, 36 lb case · Roll Stock ${n} of 3`));
  });
  test("5 lb at 30 lb is 1 label, at 60 lb 2; an 18 lb case goes in a White box", () => {
    expect(labels({ "g5-30": 1 })).toEqual(["1 case Ground Lamb 5 lb, 30 lb case · Roll Stock"]);
    expect(labels({ "g5-30": 2 })).toHaveLength(2);
    expect(labels({ "g1-18": 1 })).toEqual(["1 case Ground Lamb 1 lb, 18 lb case · White"]);
  });
});

describe("a scanned box", () => {
  const both = { "g1-18": 1, "g1-36": 3 };
  test("counts as the case nearest its weight, within a quarter of the case", () => {
    expect(onOrderAs("g1", both, byId, 18.3)).toBe("g1-18");
    expect(onOrderAs("g1", both, byId, 36.9)).toBe("g1-36");
    expect(onOrderAs("g1", { "g1-36": 1 }, byId, 18.3)).toBeNull();
    expect(onOrderAs("g1", { "g1-18": 1 }, byId, 15.35)).toBe("g1-18");
    expect(caseLineFor("g5", both, byId, 30)).toBeNull();
  });
  test("an order's own pack line comes first; the barcode's product shows as on the order", () => {
    expect(onOrderAs("g1", { g1: 36, "g1-36": 1 }, byId, 36)).toBe("g1");
    expect(productsOnOrder({ "g5-30": 1 }, byId)).toEqual(new Set(["g5-30", "g5"]));
  });
});

describe("freezer stock stays the pack item's", () => {
  test("3 cases of 5 lb hold 18 packs, less what's packed", () => {
    expect(stockOf("g5-30", byId)).toEqual({ id: "g5", per: 6 });
    expect(stockOf("g5", byId)).toEqual({ id: "g5", per: 1 });
    const o = [{ id: "o1", customer: "Store", lines: { "g5-30": 3 }, freezer: { "g5-30": 3 } }];
    expect(orderHolds(o, byId)).toEqual([{ orderId: "o1", productId: "g5", customer: "Store", qty: 18 }]);
    expect(orderHolds(o, byId, new Map([["o1", { "g5-30": 6 }]]))[0].qty).toBe(12);
  });
  test("a case line pulls the pack item's boxes", () => {
    const box: PullBox = { id: "b", product_id: "g5", gtin: null, serial: null, lot: null, pack_date: null, added_on: "2026-11-17", weight_lb: 200, qty: 40, qty_left: 40, count_in_box: 40 };
    const lp = assignPulls([{ orderId: "o1", productId: "g5-30", stockId: "g5", customer: "Store", need: 18 }], [box], [], () => "pack").get(lineKey("o1", "g5-30"))!;
    expect(lp).toMatchObject({ short: 0, pulls: [{ covers: 18 }] });
  });
});

test("a case is billed at its pack item's price, a store's own included", () => {
  const row = (customer_id: string | null, price: number): PriceRow => ({ id: `${customer_id}`, product_id: "g5", customer_id, price, effective_from: "2026-11-26", note: "" });
  const prices = withCasePrices([row(null, 8.75), row("emerson", 8.25)], P);
  expect(priceFor(prices, "g5-30", "keyc", "2026-12-22")?.price).toBe(8.75);
  expect(priceFor(prices, "g5-30", "emerson", "2026-12-22")?.price).toBe(8.25);
  expect(priceFor(prices, "g1-36", "keyc", "2026-12-22")).toBeNull();
});
