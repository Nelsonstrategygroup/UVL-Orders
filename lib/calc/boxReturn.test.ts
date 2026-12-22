import { describe, expect, it } from "vitest";
import { applyFreezerQueue } from "../offline/freezerQueue";
import type { FreezerBundle } from "../db/freezer";
import type { Queued } from "../offline/outbox";
import { sourceOf } from "../offline/outbox";
import { byPullOrder } from "./freezerPull";
import { asksCount, hasShipped, returnQty } from "./boxReturn";

describe("Return to inventory", () => {
  it("a box packed on an earlier day has shipped; one packed today hasn't (Pacific time)", () => {
    expect(hasShipped("2026-12-21T20:00:00Z", "2026-12-22")).toBe(true);
    // 11 PM on Dec 21 in Oregon.
    expect(hasShipped("2026-12-22T07:00:00Z", "2026-12-21")).toBe(false);
  });

  it("pounds use the weight, a case is one case, and pieces can be counted or skipped", () => {
    expect([asksCount({ unit: "lb" }), asksCount({ unit: "case", case_of: "cp-ground-1" }), asksCount({ unit: "each" })]).toEqual([false, false, true]);
    expect([returnQty({ unit: "lb" }, 11.2, null), returnQty({ unit: "each" }, 22.5, 6), returnQty({ unit: "each" }, 22.5, null)]).toEqual([11.2, 6, 1]);
  });

  it("with no signal: in the freezer straight away with its own lot and pack date, and no longer held for the customer", () => {
    const bundle: FreezerBundle = {
      products: [], gtins: [], lots: [], boxes: [], onHand: { rack: 2 },
      held: [{ gtin: "g", serial: "s1", customer: "Test Store", week_id: "2026-12-14", weightId: "w1" }, { gtin: "g", serial: "s2", customer: "Test Store", week_id: "2026-12-14", weightId: "w2" }],
      count: null, items: [], devices: [], people: {},
    };
    const action = {
      type: "box-return" as const, client_id: "c1", count_in_box: 6, qty: 6, at: "2026-12-22T20:00:00Z",
      box: { weightId: "w1", productId: "rack", gtin: "g", serial: "s1", weight: 22.5, lot: "121426", packDate: "2026-12-14", customer: "Test Store", week: "2026-12-14", at: "2026-12-14T20:00:00Z" },
    };
    const q: Queued = { seq: 1, queuedAt: "2026-12-22T20:00:00Z", tries: 0, action };
    const out = applyFreezerQueue(bundle, [q]);
    expect(out.held.map((h) => h.serial)).toEqual(["s2"]);
    expect(out.boxes).toHaveLength(1);
    expect(out.boxes[0]).toMatchObject({ serial: "s1", lot: "121426", pack_date: "2026-12-14", weight_lb: 22.5, qty_left: 6, reason: "returned", counts_as_income: false, added_on: "2026-12-22" });
    expect(out.onHand.rack).toBe(8);
    expect(bundle.held).toHaveLength(2);
    expect(sourceOf(action)).toBe("returned to inventory");
  });

  it("first in, first out by its original pack date, though it came back last", () => {
    const b = (id: string, pack_date: string, added_on: string) => ({ id, pack_date, added_on, serial: id, product_id: "rack", qty_left: 1 }) as Parameters<typeof byPullOrder>[0];
    expect([b("newer", "2026-12-15", "2026-12-15"), b("returned", "2026-12-07", "2026-12-22")].sort(byPullOrder).map((x) => x.id)).toEqual(["returned", "newer"]);
  });
});
