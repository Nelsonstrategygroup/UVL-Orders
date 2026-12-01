import { describe, expect, test } from "vitest";
import { freezerBoxFor, maybeFreezerBoxes, needsFreezerAsk, type ScanFreezerBox } from "./freezerOut";

const products = new Map([
  ["racks", { id: "racks" }],
  ["heart", { id: "heart", packed_with: "HLK" }],
  ["kidney", { id: "kidney", packed_with: "HLK" }],
]);
const b = (x: Partial<ScanFreezerBox> & Pick<ScanFreezerBox, "id" | "product_id">): ScanFreezerBox => ({
  gtin: null,
  serial: null,
  lot: "111326",
  weight_lb: 30,
  count_in_box: null,
  added_on: "2026-11-17",
  ...x,
});
const freezer = [
  b({ id: "r1", product_id: "racks", weight_lb: 39.85 }),
  b({ id: "r2", product_id: "racks", weight_lb: 37.65 }),
  b({ id: "r3", product_id: "racks", weight_lb: 39.2 }),
  b({ id: "r4", product_id: "racks", weight_lb: 29.6, gtin: "106", serial: "2633410116", lot: "112726" }),
  b({ id: "h1", product_id: "kidney", weight_lb: 29.45 }),
];

describe("a freezer box on Scan boxes", () => {
  test("its label: found", () => {
    expect(freezerBoxFor(freezer, "106", "2633410116")?.id).toBe("r4");
    expect(freezerBoxFor(freezer, "106", "999")).toBeNull();
    expect(freezerBoxFor(freezer, "106", null)).toBeNull();
  });

  test("a typed-in box with the same product and lot: closest weight first", () => {
    expect(maybeFreezerBoxes(freezer, { productId: "racks", lot: "111326", weightLb: 39.3 }, products).map((x) => x.id)).toEqual(["r3", "r1", "r2"]);
  });

  test("a different lot, or no lot: no match", () => {
    expect(maybeFreezerBoxes(freezer, { productId: "racks", lot: "112726", weightLb: 29.6 }, products)).toEqual([]);
    expect(maybeFreezerBoxes(freezer, { productId: "racks", lot: null, weightLb: 39.85 }, products)).toEqual([]);
  });

  test("HLK: a Heart label matches a box recorded as Kidney", () => {
    expect(maybeFreezerBoxes(freezer, { productId: "heart", lot: "111326", weightLb: 29.45 }, products).map((x) => x.id)).toEqual(["h1"]);
  });

  test("ask only for a freezer box going to an order without the product", () => {
    expect(needsFreezerAsk(true, false)).toBe(true);
    expect(needsFreezerAsk(true, true)).toBe(false);
    expect(needsFreezerAsk(false, false)).toBe(false);
  });
});
