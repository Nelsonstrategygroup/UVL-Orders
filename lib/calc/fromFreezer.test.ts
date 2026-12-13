import { describe, expect, it } from "vitest";
import { checkFreezer, cutSheetFreezerLines, freezerPart, packingFreezerNote, freshPart, holdTotals, orderHolds, splitLines } from "./fromFreezer";
import { firmLines, willGetLines, extraLines } from "../weekCalc";
import { freezerRows, type ViewBox, type ViewProduct } from "./freezerView";
import type { Order } from "../db/types";

const order = (o: Partial<Order>): Order => ({ id: "o1", customer_id: "c1", status: "ordered", notes: "", lines: {}, units: {}, ...o });

describe("fresh and freezer parts", () => {
  it("fresh is the line less its freezer part, never below 0", () => {
    expect(freshPart(5, 2)).toBe(3);
    expect(freshPart(5, null)).toBe(5);
    expect(freshPart(2, 5)).toBe(0);
    expect(freezerPart(2, 5)).toBe(2);
  });
  it("splits an order's lines", () => {
    expect(splitLines({ racks: 3, ground: 4 }, { racks: 2 })).toEqual({ fresh: { racks: 1, ground: 4 }, frozen: { racks: 2 } });
    expect(splitLines({ racks: 2 }, { racks: 2 })).toEqual({ fresh: {}, frozen: { racks: 2 } });
  });
});

describe("the lamb count leaves the freezer part out", () => {
  it("counts only the fresh part of a firm line", () => {
    expect(firmLines(order({ lines: { racks: 5, legs: 4 }, freezer: { racks: 2 } }))).toEqual({ racks: 3, legs: 4 });
  });
  it("a line all from the freezer doesn't count at all", () => {
    expect(firmLines(order({ lines: { racks: 2 }, freezer: { racks: 2 } }))).toEqual({});
  });
  it("no freezer parts: exactly as before", () => {
    const o = order({ lines: { racks: 5 } });
    expect(firmLines(o)).toBe(o.lines);
  });
  it("an only-if-extra line's freezer part is firm: it goes out, but isn't counted", () => {
    const o = order({ lines: { racks: 5 }, extra: { racks: { fill: 1, chosen: null, locked: false } }, freezer: { racks: 2 } });
    expect(firmLines(o)).toEqual({});
    expect(willGetLines(o).lines).toEqual({ racks: 3 });
  });
  it("only-if-extra: extras fill only the fresh part", () => {
    const data = { orders: new Map([["c1", order({ lines: { racks: 5 }, extra: { racks: { fill: null, chosen: null, locked: false } }, freezer: { racks: 2 } })]]) };
    const lines = extraLines(data, { productById: new Map([["racks", { id: "racks", unit: "each", lb_per_unit: null } as never]]) });
    expect(lines.map((l) => l.asked)).toEqual([3]);
  });
  it("an only-if-extra line all from the freezer asks extras for nothing", () => {
    const data = { orders: new Map([["c1", order({ lines: { racks: 2 }, extra: { racks: { fill: null, chosen: null, locked: false } }, freezer: { racks: 2 } })]]) };
    expect(extraLines(data, { productById: new Map() })).toEqual([]);
  });
  it("a firm line still goes out in full", () => {
    const o = order({ lines: { racks: 5 }, freezer: { racks: 2 } });
    expect(willGetLines(o).lines).toEqual({ racks: 5 });
  });
});

describe("held for orders", () => {
  const products = new Map([
    ["racks", { unit: "case" }],
    ["chops", { unit: "each", lb_per_unit: 2 }],
  ]);
  it("holds each line's freezer part in the product's unit, less freezer boxes already packed", () => {
    const holds = orderHolds(
      [
        { id: "o1", customer: "Emerson", lines: { racks: 3 }, freezer: { racks: 2 } },
        { id: "o2", customer: "Key City", lines: { racks: 1, chops: 10 }, units: { chops: "lb" }, freezer: { racks: 1, chops: 10 } },
      ],
      products,
      new Map([["o1", { racks: 1 }]]),
    );
    expect(holds).toEqual([
      { orderId: "o1", productId: "racks", customer: "Emerson", qty: 1 },
      { orderId: "o2", productId: "racks", customer: "Key City", qty: 1 },
      { orderId: "o2", productId: "chops", customer: "Key City", qty: 5 },
    ]);
    expect(holdTotals(holds)).toEqual({ racks: 2, chops: 5 });
  });
  it("nothing held once it's all packed", () => {
    expect(orderHolds([{ id: "o1", customer: "E", lines: { racks: 2 }, freezer: { racks: 2 } }], products, new Map([["o1", { racks: 2 }]]))).toEqual([]);
  });
  it("Freezer: order holds come off Free and name who", () => {
    const p: ViewProduct = { id: "racks", name: "Racks", unit: "case", sort: 1, active: true, fresh_only: false };
    const box = (id: string, count: number | null): ViewBox => ({
      id, product_id: "racks", qty: count ?? 1, qty_left: count ?? 1, weight_lb: 30, count_in_box: count,
      gtin: null, serial: id, lot: null, pack_date: null, added_on: "2026-12-01", reason: "added", source: "", created_at: "2026-12-01",
    });
    const rows = freezerRows({
      products: [p], boxes: [box("a", 1), box("b", 1), box("c", 1)], need: {}, onHand: { racks: 3 }, showAll: false,
      orderHolds: [{ productId: "racks", customer: "Emerson", qty: 2 }],
    });
    expect(rows[0]).toMatchObject({ held: 2, heldOrders: 2, heldFor: ["Emerson"], free: 1 });
  });
});

describe("asking for more than is free", () => {
  it("is fine within what's free", () => expect(checkFreezer(2, 3)).toEqual({ kind: "ok" }));
  it("says how much is short", () => expect(checkFreezer(3, 1)).toEqual({ kind: "short", free: 1, short: 2 }));
  it("nothing free at all", () => expect(checkFreezer(2, -1)).toEqual({ kind: "short", free: 0, short: 2 }));
  it("can't compare when the count isn't known", () => expect(checkFreezer(2, null)).toEqual({ kind: "unknown" }));
});

describe("the cut sheet's From freezer lines", () => {
  it("one line per product, amounts in the line's unit, with who", () => {
    const products = new Map([
      ["racks", { name: "Racks", unit: "case", sort: 2 }],
      ["ground", { name: "Ground Lamb 1 lb", unit: "case", sort: 5 }],
    ]);
    expect(
      cutSheetFreezerLines(
        [
          { customer: "Emerson", lines: { racks: 2, ground: 4 }, freezer: { racks: 2, ground: 3 } },
          { customer: "Key City", lines: { racks: 1 }, freezer: { racks: 1 } },
          { customer: "Bothell", lines: { racks: 5 } },
        ],
        products,
      ),
    ).toEqual(["From freezer (not cut): Racks 3 cases (Emerson, Key City)", "From freezer (not cut): Ground Lamb 1 lb 3 cases (Emerson)"]);
  });
});

describe("Packing's note on a line", () => {
  it("says how much is from the freezer and what's packed", () => {
    expect(packingFreezerNote(3, 2, "case", 1, 1)).toBe("From freezer: 2 cases · 1 box from the freezer packed");
    expect(packingFreezerNote(2, 2, "case", 2, 0)).toBe("All from freezer · 2 boxes from the freezer packed");
  });
  it("notes a box on the other part", () => {
    expect(packingFreezerNote(2, 2, "case", 1, 1)).toBe("All from freezer · 1 box from the freezer packed · 1 box fresh packed instead");
    expect(packingFreezerNote(3, undefined, "case", 1, 2)).toBe("1 box from the freezer on a fresh line");
    expect(packingFreezerNote(3, undefined, "case", 0, 2)).toBeNull();
  });
});
