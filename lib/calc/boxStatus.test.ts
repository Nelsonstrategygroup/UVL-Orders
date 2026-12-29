import { describe, expect, test } from "vitest";
import { boxStatus, grindText, grindTotals, heldFor, olderBox, setAsideFor, takeWhy, type BoxRecords, type LooseBox, type TakenBox } from "./boxStatus";
import type { FreezerBoxRow, HeldBox } from "../db/freezer";

const TODAY = "2026-12-29";
const L = { gtin: "1", serial: "s" };
const box = (o: Partial<FreezerBoxRow> = {}): FreezerBoxRow =>
  ({ id: "b", client_id: null, product_id: "trim", qty: 1, qty_left: 1, weight_lb: 48.95, count_in_box: null, gtin: "1", serial: "s", lot: null, pack_date: "2026-12-14", added_on: "2026-12-14", created_at: "2026-12-14T18:00:00Z", reason: "added_manually", source: "scan", ...o }) as FreezerBoxRow;
const take = (o: Partial<TakenBox> = {}): TakenBox =>
  ({ id: "t", client_id: null, reason: "combined", note: "", qty: 1, taken_on: "2026-12-28", created_at: "2026-12-28T16:00:00Z", by: "Chris", packing_weight_id: null, half_whole_order_id: null, source_log_id: null, grind_id: "g", into: "Ground Lamb", box: box({ qty_left: 0 }), ...o });
const held = (at: string, o: Partial<HeldBox> = {}): HeldBox => ({ gtin: "1", serial: "s", customer: "Emerson", week_id: "2026-12-28", weightId: "w", productId: "trim", weight: 48.95, at, ...o });
const loose: LooseBox = { weightId: "w", clientId: null, gtin: "1", serial: "s", productId: "trim", weight: 48.95, lot: null, packDate: null, caseNo: null, week: "2026-12-28", at: "2026-12-29T17:00:00Z" };
const kind = (r: Partial<BoxRecords>) => boxStatus(L, { boxes: [], takes: [], held: [], loose: [], ...r }, TODAY).kind;

describe("where a scanned box is", () => {
  test("every row of the table", () => {
    expect(kind({ boxes: [box()] })).toBe("in");
    for (const reason of ["combined", "used", "discarded", "not_found", "other", "taken_out"]) expect(kind({ takes: [take({ reason })] }), reason).toBe("out");
    expect(kind({ takes: [take({ reason: "sold", note: "McClendon's" })] })).toBe("sold");
    expect(kind({ takes: [take({ reason: "half_whole" })] })).toBe("fixed");
    expect(kind({ takes: [take({ reason: "sold", source_log_id: "l" })] })).toBe("fixed");
    expect(kind({ held: [held("2026-12-29T17:00:00Z")] })).toBe("packed");
    expect(kind({ held: [held("2026-12-28T17:00:00Z")] })).toBe("shipped");
    expect(boxStatus(L, { boxes: [], takes: [], held: [], loose: [loose] }, TODAY)).toMatchObject({ kind: "loose", take: null });
    expect(boxStatus(L, { boxes: [], takes: [take({ reason: "packed", packing_weight_id: "w" })], held: [], loose: [loose] }, TODAY)).toMatchObject({ kind: "loose", take: { id: "t" } });
    expect(kind({})).toBe("none");
  });
  test("more than one record: the freezer first, then a store that still has it, then the newest take-out", () => {
    expect(kind({ boxes: [box()], takes: [take()], held: [held("2026-12-01T17:00:00Z")] })).toBe("in");
    expect(kind({ takes: [take()], held: [held("2026-12-29T17:00:00Z")] })).toBe("packed");
    expect(kind({ takes: [take({ reason: "sold", created_at: "2026-11-01T00:00:00Z" }), take()] })).toBe("out");
    expect(kind({ boxes: [box({ qty_left: 0 })] })).toBe("none");
  });
  test("no serial on the label: the app can't tell which box it is", () => {
    expect(boxStatus({ gtin: "1", serial: null }, { boxes: [box({ serial: null })], takes: [], held: [], loose: [] }, TODAY).kind).toBe("none");
  });
  test("what it was taken out for", () => {
    expect(takeWhy(take())).toBe(" for Ground Lamb");
    expect(takeWhy(take({ reason: "used", note: "Ground lamb" }))).toBe(" for Ground lamb");
    expect(takeWhy(take({ reason: "discarded" }))).toBe(" as discarded");
  });
});

describe("grind or combine", () => {
  const x = { boxes: [box(), box({ id: "b2", serial: "2" })], pulls: [], holds: [], needs: {}, onHand: { trim: 2 }, unit: "pack" };
  const hold = { orderId: "o", productId: "trim", customer: "Emerson", qty: 1 };
  test("named on a From freezer label, and the line still needs a box: asks", () => {
    const pulls = [{ box_id: "b", order_id: "o", product_id: "trim", customer: "Emerson" }];
    expect(setAsideFor(box(), { ...x, pulls, holds: [hold] })).toEqual({ who: "Emerson", named: true });
    // Packed already: that label is done.
    expect(setAsideFor(box(), { ...x, pulls })).toBeNull();
  });
  test("held with none to spare asks; with one to spare it doesn't", () => {
    const counted = [box({ count_in_box: 1 }), box({ id: "b2", serial: "2", count_in_box: 1 })];
    expect(setAsideFor(counted[0], { ...x, boxes: counted, holds: [hold] })).toBeNull();
    expect(setAsideFor(counted[0], { ...x, boxes: counted, holds: [{ ...hold, qty: 2 }] })).toEqual({ who: "Emerson", named: false });
    expect(setAsideFor(counted[0], { ...x, boxes: counted, needs: { trim: 2 } })).toEqual({ who: "a half or whole order", named: false });
  });
  test("boxes not counted: it can't be told, so it asks", () => {
    expect(setAsideFor(box(), { ...x, holds: [hold] })).toEqual({ who: "Emerson", named: false });
    expect(setAsideFor(box(), x)).toBeNull();
  });
  test("an older box is named; the oldest one isn't", () => {
    const old = box({ id: "old", serial: "9", pack_date: "2026-10-19" });
    expect(olderBox(box(), [box(), old])?.id).toBe("old");
    expect(olderBox(old, [box(), old])).toBeNull();
    expect(olderBox(box(), [box(), box({ id: "same", serial: "0" })])).toBeNull();
  });
  test("the bar's boxes and pounds", () => {
    const g = grindTotals([take(), take({ id: "t2", box: box({ weight_lb: 37.35 }) }), take({ id: "t3", grind_id: "x" })], "g");
    expect(grindText(g)).toBe("2 boxes, 86.3 lb");
    expect(heldFor("trim", [hold], { trim: 1 })).toEqual(["Emerson", "half and whole orders"]);
  });
});
