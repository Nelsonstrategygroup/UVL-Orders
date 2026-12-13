import { describe, expect, test } from "vitest";
import { byOldest, countText, daysIn, freeText, freezerRows, freezerTotals, heldText, isBulkLine, type ViewBox, type ViewProduct } from "./freezerView";

const P: ViewProduct[] = [
  { id: "racks", name: "Racks", unit: "each", sort: 1, active: true, fresh_only: false },
  { id: "ground", name: "Ground Lamb 5 lb", unit: "pack", sort: 2, active: true, fresh_only: false },
  { id: "tender", name: "Tenderloin", unit: "lb", sort: 3, active: true, fresh_only: false },
  { id: "heart", name: "Heart", unit: "pack", sort: 4, active: true, fresh_only: false, packed_with: "HLK" },
  { id: "liver", name: "Liver", unit: "pack", sort: 5, active: true, fresh_only: false, packed_with: "HLK" },
  { id: "kidney", name: "Kidney", unit: "pack", sort: 6, active: true, fresh_only: false, packed_with: "HLK" },
  { id: "legs", name: "BNLS Legs", unit: "each", sort: 7, active: true, fresh_only: false },
  { id: "fresh", name: "Fresh only", unit: "each", sort: 8, active: true, fresh_only: true },
];

let n = 0;
const box = (b: Partial<ViewBox> & Pick<ViewBox, "product_id">): ViewBox => ({
  id: `b${++n}`,
  qty: 1,
  qty_left: 1,
  weight_lb: 30,
  count_in_box: null,
  gtin: null,
  serial: null,
  lot: null,
  pack_date: null,
  added_on: "2026-11-17",
  reason: "added_manually",
  source: "manual",
  created_at: `2026-11-17T00:00:0${n % 10}Z`,
  ...b,
});

describe("freezerRows", () => {
  // The 11/30/26 freezer, as the top table should show it.
  const boxes = [
    box({ product_id: "racks", weight_lb: 39.85 }),
    box({ product_id: "racks", weight_lb: 37.65 }),
    box({ product_id: "racks", weight_lb: 39.2 }),
    box({ product_id: "racks", weight_lb: 29.6, added_on: "2026-11-30", serial: "1" }),
    box({ product_id: "racks", weight_lb: 30.8, added_on: "2026-11-30", serial: "2" }),
    box({ product_id: "ground", qty: 40, qty_left: 40, weight_lb: 200, count_in_box: 40 }),
    box({ product_id: "tender", qty: 2.65, qty_left: 2.65, weight_lb: 2.65, added_on: "2026-11-30" }),
    box({ product_id: "kidney", weight_lb: 29.45 }),
    box({ product_id: "heart", weight_lb: 17.35 }),
  ];
  const onHand = { racks: 5, ground: 40, tender: 2.65, kidney: 1, heart: 1 };
  const rows = freezerRows({ products: P, boxes, need: {}, onHand, showAll: false });
  const get = (k: string) => rows.find((r) => r.key === k)!;

  test("boxes and pounds; nothing-on-hand products hidden", () => {
    expect(rows.map((r) => r.key)).toEqual(["racks", "ground", "tender", "group:HLK"]);
    expect(get("racks").boxes.length).toBe(5);
    expect(get("racks").totalLb).toBe(177.1);
    expect(freezerTotals(rows)).toEqual({ boxes: 9, lb: 426.55, noWeight: 0 });
  });

  test("count: known, not counted, blank for pounds", () => {
    expect(countText(get("racks"))).toBe("Not counted");
    expect(countText(get("ground"))).toBe("40 packs");
    expect(countText(get("tender"))).toBe("");
  });

  test("HLK is one row, named for its products", () => {
    const h = get("group:HLK");
    expect(h.name).toBe("HLK (Heart, Liver, Kidney)");
    expect(h.boxes.length).toBe(2);
    expect(h.totalLb).toBe(46.8);
  });

  test("oldest first", () => {
    expect(get("racks").boxes.map((b) => b.added_on)).toEqual(["2026-11-17", "2026-11-17", "2026-11-17", "2026-11-30", "2026-11-30"]);
  });

  test("oldest first matches the pull order: pack date, then date in, then serial (12/13/26)", () => {
    const b = [
      box({ product_id: "racks", id: "a", added_on: "2026-11-30", pack_date: null, serial: "1" }),
      box({ product_id: "racks", id: "b", added_on: "2026-12-07", pack_date: "2026-10-19", serial: "9" }),
      box({ product_id: "racks", id: "c", added_on: "2026-11-17", pack_date: "2026-10-26", serial: "2" }),
      box({ product_id: "racks", id: "d", added_on: "2026-12-07", pack_date: "2026-10-19", serial: "5" }),
    ].sort(byOldest);
    expect(b.map((x) => x.id)).toEqual(["d", "b", "c", "a"]);
  });

  test("some counted: what's known plus the boxes not counted", () => {
    const r = freezerRows({
      products: P,
      boxes: [box({ product_id: "legs", count_in_box: 12, qty: 12, qty_left: 12 }), box({ product_id: "legs", count_in_box: 12, qty: 12, qty_left: 12 }), box({ product_id: "legs" }), box({ product_id: "legs" })],
      need: {},
      onHand: { legs: 26 },
      showAll: false,
    })[0];
    expect(countText(r)).toBe("24 pcs + 2 boxes not counted");
    expect(r.free).toBeNull();
    expect(freeText(r)).toBe("at least 24 pcs (2 boxes not counted)");
    // Held for orders (12/13/26): taken off what the counted boxes hold.
    const held = freezerRows({
      products: P,
      boxes: [box({ product_id: "legs", count_in_box: 12, qty: 12, qty_left: 12 }), box({ product_id: "legs", count_in_box: 12, qty: 12, qty_left: 12 }), box({ product_id: "legs" })],
      need: {},
      onHand: { legs: 25 },
      showAll: false,
      orderHolds: [{ productId: "legs", customer: "Store", qty: 8 }],
    })[0];
    expect(freeText(held)).toBe("at least 16 pcs (1 box not counted)");
    // Holds use up the counted boxes: no "at least 0".
    const over = freezerRows({
      products: P,
      boxes: [box({ product_id: "legs", count_in_box: 4, qty: 4, qty_left: 4 }), box({ product_id: "legs" })],
      need: {},
      onHand: { legs: 5 },
      showAll: false,
      orderHolds: [{ productId: "legs", customer: "Store", qty: 6 }],
    })[0];
    expect(freeText(over)).toBe("Count unknown (1 box not counted)");
  });

  test("held and free in the count's unit; by boxes when the count isn't known", () => {
    const counted = freezerRows({ products: P, boxes: [box({ product_id: "ground", qty: 40, qty_left: 40, count_in_box: 40, weight_lb: 200 })], need: { ground: 6 }, onHand: { ground: 40 }, showAll: false })[0];
    expect(heldText(counted)).toBe("6 packs");
    expect(freeText(counted)).toBe("34 packs");
    const notCounted = freezerRows({ products: P, boxes: [box({ product_id: "racks" }), box({ product_id: "racks" })], need: { racks: 2 }, onHand: { racks: 2 }, showAll: false })[0];
    expect(heldText(notCounted)).toBe("2 pcs");
    expect(freeText(notCounted)).toBe("Count unknown (2 boxes not counted)");
    const lb = freezerRows({ products: P, boxes: [box({ product_id: "tender", qty: 5, qty_left: 5, weight_lb: 5 })], need: { tender: 2 }, onHand: { tender: 5 }, showAll: false })[0];
    expect(freeText(lb)).toBe("3 lb");
  });

  test("a box partly taken out shows what's left", () => {
    const r = freezerRows({ products: P, boxes: [box({ product_id: "ground", qty: 40, qty_left: 30, count_in_box: 40, weight_lb: 200 })], need: {}, onHand: { ground: 30 }, showAll: false })[0];
    expect(r.totalLb).toBe(150);
    expect(countText(r)).toBe("30 packs");
  });

  test("Show all lists every product the old table did, and log-only amounts", () => {
    const all = freezerRows({ products: P, boxes: [], need: {}, onHand: { legs: 3 }, showAll: true });
    expect(all.map((r) => r.key)).toEqual(["racks", "ground", "tender", "group:HLK", "legs"]);
    expect(all.find((r) => r.key === "legs")!.notInBox).toBe(3);
    const some = freezerRows({ products: P, boxes: [], need: {}, onHand: { legs: 3 }, showAll: false });
    expect(some.map((r) => r.key)).toEqual(["legs"]);
  });
});

test("daysIn", () => {
  expect(daysIn("2026-11-17", "2026-11-30")).toBe(13);
  expect(daysIn("2026-11-30", "2026-11-30")).toBe(0);
});

test("isBulkLine: a typed-in line with several in it", () => {
  expect(isBulkLine({ serial: null, qty: 40, qty_left: 40, count_in_box: 40 })).toBe(true);
  expect(isBulkLine({ serial: null, qty: 1, qty_left: 1, count_in_box: null })).toBe(false);
  expect(isBulkLine({ serial: "1", qty: 40, qty_left: 40, count_in_box: 40 })).toBe(false);
  expect(isBulkLine({ serial: null, qty: 40, qty_left: 30, count_in_box: 40 })).toBe(false);
});
