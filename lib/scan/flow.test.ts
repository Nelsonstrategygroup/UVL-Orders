// SPEC 11.3 to 11.5: what happens after a label is read.

import { describe, expect, it } from "vitest";
import { decideScan, lotKey, weightWarning, type ScanContext } from "./flow";

const RACK = "0110698746488816112610143202002215212628710066"; // French rack, 22.15 lb, packed 10/14
const FAT = "0110698746489288112610143202000240212628720063"; // lamb fat, 2.40 lb

const ctx = (over: Partial<ScanContext> = {}): ScanContext => ({
  gtinMap: new Map([["10698746488816", "rack"]]),
  lots: new Map(),
  known: new Map(),
  today: "2026-10-19", // the boxes below were packed 10/14: not fresh
  dayLot: "101626",
  onOrder: new Set(["rack"]),
  products: new Map([
    ["rack", { id: "rack", name: "French Rack", box_lb_min: 18, box_lb_max: 26 }],
    ["fat", { id: "fat", name: "Lamb Fat" }],
  ]),
  ...over,
});

describe("a scan, step by step", () => {
  it("a misread asks for a rescan", () => {
    expect(decideScan("0110698746488817112610143202002215212628710066", ctx())).toMatchObject({ kind: "misread" });
  });

  it("a box already scanned is refused, naming who has it", () => {
    const s = decideScan(RACK, ctx({ known: new Map([["10698746488816:2628710066", "PCC: Kirkland"]]) }));
    expect(s).toMatchObject({ kind: "duplicate" });
    expect(s.kind === "duplicate" && s.message).toContain("PCC: Kirkland");
  });

  it("a label used in an earlier week stops before any store is chosen (11/17/26)", () => {
    const s = decideScan(RACK, ctx({ usedBefore: new Map([["10698746488816:2628710066", "Emerson, packing Mon Nov 9"]]) }));
    expect(s.kind).toBe("used-before");
    expect(s.kind === "used-before" && s.message).toBe("This label was already used for Emerson, packing Mon Nov 9. This scan was not saved.");
  });

  it("an unknown GTIN warns first and offers a rescan", () => {
    const s = decideScan(FAT, ctx());
    expect(s.kind).toBe("unknown-gtin");
    expect(s.kind === "unknown-gtin" && s.message).toMatch(/scan again/);
  });

  it("once the packer says which product it is, it carries on", () => {
    expect(decideScan(FAT, ctx({ onOrder: new Set(["rack", "fat"]) }), { productId: "fat" })).toMatchObject({ kind: "need-lot", productId: "fat" });
  });

  it("a product not on the order asks before adding it", () => {
    expect(decideScan(RACK, ctx({ onOrder: new Set() }))).toMatchObject({ kind: "off-order", productId: "rack" });
    expect(decideScan(RACK, ctx({ onOrder: new Set() }), { addOffOrder: true }).kind).toBe("need-lot");
  });

  it("with no lot known, it asks for the 6-digit lot from the label", () => {
    const s = decideScan(RACK, ctx());
    expect(s).toMatchObject({ kind: "need-lot" });
    expect(decideScan(RACK, ctx(), { lot: "12345" }).kind).toBe("need-lot"); // not 6 digits
    expect(decideScan(RACK, ctx(), { lot: " 528801 " })).toMatchObject({ kind: "ready", lot: "528801", lotFrom: "typed" });
  });

  it("a lot known for the same GTIN and pack date fills in by itself", () => {
    const lots = new Map([[lotKey("10698746488816", "2026-10-14"), "528801"]]);
    expect(decideScan(RACK, ctx({ lots }))).toMatchObject({ kind: "ready", lot: "528801", lotFrom: "known", warnings: [] });
    // A different pack date isn't the same lot.
    const other = new Map([[lotKey("10698746488816", "2026-10-13"), "528800"]]);
    expect(decideScan(RACK, ctx({ lots: other })).kind).toBe("need-lot");
  });

  it("a lot in the barcode (AI 10) wins over the one on file", () => {
    // AI 10 = 654321, ended by GS, then the serial.
    const withLot = "0110698746488816112610143202002215" + "10654321" + "\u001d" + "212628710066";
    const lots = new Map([[lotKey("10698746488816", "2026-10-14"), "528801"]]);
    expect(decideScan(withLot, ctx({ lots }))).toMatchObject({ kind: "ready", lot: "654321", lotFrom: "label" });
  });

  it("the lot is never the scan or pack date", () => {
    const s = decideScan(RACK, ctx());
    expect(s.kind).toBe("need-lot");
  });
});

describe("the day's lot (Lucas, 12/21/26)", () => {
  const RACK_KEY = "10698746488816:2628710066";
  const both = { onOrder: null, gtinMap: new Map([["10698746488816", "rack"], ["10698746489288", "fat"]]), today: "2026-10-14" };

  it("is asked once, then fills in every product packed today", () => {
    expect(decideScan(RACK, ctx({ ...both, dayLot: null })).kind).toBe("need-day-lot");
    const set = ctx({ ...both, dayLot: "101226" });
    expect(decideScan(RACK, set)).toMatchObject({ kind: "ready", productId: "rack", lot: "101226", lotFrom: "day" });
    expect(decideScan(FAT, set)).toMatchObject({ kind: "ready", productId: "fat", lot: "101226", lotFrom: "day" });
  });

  it("a freezer box in the same session keeps its own lot, whatever its pack date", () => {
    const freezerLots = new Map([[RACK_KEY, "092426"]]);
    expect(decideScan(RACK, ctx({ ...both, freezerLots }))).toMatchObject({ lot: "092426", lotFrom: "freezer" });
    expect(decideScan(RACK, ctx({ ...both, freezerLots, dayLot: null }))).toMatchObject({ lot: "092426", lotFrom: "freezer" });
    expect(decideScan(RACK, ctx({ ...both, freezerLots }), { lot: "111111" })).toMatchObject({ lot: "092426", lotFrom: "freezer" });
    expect(decideScan(FAT, ctx({ ...both, freezerLots }))).toMatchObject({ lot: "101626", lotFrom: "day" });
  });

  it("the day's lot wins over one remembered for today's boxes, so a change reaches the next box", () => {
    const lots = new Map([[lotKey("10698746488816", "2026-10-14"), "101226"]]);
    expect(decideScan(RACK, ctx({ ...both, lots, dayLot: "101326" }))).toMatchObject({ lot: "101326", lotFrom: "day" });
  });

  it("a box packed another day never takes the day's lot: remembered, or asked for, saying when it was packed", () => {
    const s = decideScan(RACK, ctx());
    expect(s.kind === "need-lot" && s.message).toContain("packed Oct 14, not today");
  });

  it("a different lot typed for one box is that box's", () => {
    expect(decideScan(RACK, ctx(both), { lot: "121626" })).toMatchObject({ lot: "121626", lotFrom: "typed" });
    expect(decideScan(RACK, ctx(both))).toMatchObject({ lot: "101626", lotFrom: "day" });
  });
});

describe("box weight", () => {
  it("outside the normal range is a warning, never a block", () => {
    const light = "0110698746488816112610143202000990212628710070"; // 9.90 lb
    const lots = new Map([[lotKey("10698746488816", "2026-10-14"), "528801"]]);
    const s = decideScan(light, ctx({ lots }));
    expect(s.kind).toBe("ready");
    expect(s.kind === "ready" && s.warnings[0]).toMatch(/light for French Rack/);
  });

  it("no range set: no warning", () => {
    expect(weightWarning(2.4, { id: "fat", name: "Lamb Fat" })).toBeNull();
    expect(weightWarning(30, { id: "r", name: "R", box_lb_max: 26 })).toMatch(/heavy/);
  });
});
