import { describe, expect, it } from "vitest";
import { invoiceLots, lotCounts, mostCommonLot, weekStandardLot } from "./invoiceLots";
import { keptRequirements, resolveRequirements } from "./invoiceRequirements";

const lines = [
  { id: "legs", kind: "packed", product_id: "bi-legs" },
  { id: "organs", kind: "packed", product_id: "heart" },
  { id: "racks", kind: "inventory", product_id: "racks" },
  { id: "freight", kind: "freight", product_id: null },
];
// Liver is billed under Heart (packed together).
const lead = (p: string) => (p === "liver" ? "heart" : p);
const box = (product_id: string, lot: string | null, pack_date: string | null = "2026-12-14") => ({ product_id, lot, pack_date });

describe("the week's standard lot", () => {
  it("is the lot on the most boxes", () => {
    const week = [box("bi-legs", "121126"), box("heart", "121126"), box("racks", "111526"), box("bi-legs", "121126")];
    expect(weekStandardLot(null, week)).toEqual({ lot: "121126", typed: false });
  });
  it("a tie goes to the lot packed most recently, then the first in order", () => {
    expect(mostCommonLot([box("a", "111526", "2026-11-16"), box("a", "121126", "2026-12-14")])).toBe("121126");
    expect(mostCommonLot([box("a", "121226"), box("a", "121126")])).toBe("121126");
  });
  it("an admin's typed lot wins", () => {
    expect(weekStandardLot(" 121226 ", [box("a", "121126")])).toEqual({ lot: "121226", typed: true });
  });
  it("is blank before any box has a lot", () => {
    expect(weekStandardLot(null, [])).toEqual({ lot: "", typed: false });
    expect(weekStandardLot("", [box("a", null), box("a", "  ")])).toEqual({ lot: "", typed: false });
  });
  it("counts the week's boxes by lot, most first", () => {
    expect(lotCounts([box("a", "1"), box("a", "2"), box("a", "2"), box("a", null)])).toEqual([
      { lot: "2", boxes: 2 },
      { lot: "1", boxes: 1 },
    ]);
  });
});

describe("invoice lots: header, lines only when different (the default)", () => {
  it("every box from the standard lot: the header has it, no line has a lot", () => {
    const r = invoiceLots(lines, [box("bi-legs", "121126"), box("liver", "121126")], lead, "header", "121126");
    expect(r.header).toBe("121126");
    expect(r.byLine.size).toBe(0);
  });
  it("freezer stock from another lot: printed on that line only", () => {
    const r = invoiceLots(lines, [box("bi-legs", "121126"), box("racks", "111526"), box("racks", "121126")], lead, "header", "121126");
    expect(r.header).toBe("121126");
    expect([...r.byLine.entries()]).toEqual([["racks", ["111526"]]]);
  });
  it("a line with several lots lists only the ones that differ, in order", () => {
    const r = invoiceLots(lines, [box("bi-legs", "121126"), box("bi-legs", "120426"), box("bi-legs", "111526")], lead, "header", "121126");
    expect(r.byLine.get("legs")).toEqual(["111526", "120426"]);
  });
  it("no box from the standard lot: the invoice's own most common lot goes in the header", () => {
    const r = invoiceLots(lines, [box("bi-legs", "111526"), box("liver", "111526"), box("racks", "100926")], lead, "header", "121126");
    expect(r.header).toBe("111526");
    expect([...r.byLine.entries()]).toEqual([["racks", ["100926"]]]);
  });
  it("no standard lot for the week: no header lot", () => {
    const r = invoiceLots(lines, [], lead, "header", "");
    expect(r.header).toBe("");
    expect(r.byLine.size).toBe(0);
  });
  it("a sale with no boxes: nothing", () => {
    const r = invoiceLots([{ id: "x", kind: "manual", product_id: null }], [], lead, "header", "121126");
    expect(r).toEqual({ header: "", byLine: new Map() });
  });
});

describe("invoice lots: the other settings", () => {
  const boxes = [box("bi-legs", "121126"), box("racks", "111526")];
  it("Every line: each line lists all its lots, the header still prints", () => {
    const r = invoiceLots(lines, boxes, lead, "every_line", "121126");
    expect(r.header).toBe("121126");
    expect([...r.byLine.entries()]).toEqual([
      ["legs", ["121126"]],
      ["racks", ["111526"]],
    ]);
  });
  it("None: no lots anywhere", () => {
    expect(invoiceLots(lines, boxes, lead, "none", "121126")).toEqual({ header: "", byLine: new Map() });
  });
  it("finalized before 12/15/26 (legacy): one lot in the header, several on each line, as sent", () => {
    const one = invoiceLots(lines, [box("bi-legs", "120426"), box("liver", "120426")], lead, "legacy", "");
    expect(one.header).toBe("120426");
    expect(one.byLine.size).toBe(0);
    const two = invoiceLots(lines, [box("bi-legs", "120426"), box("liver", "120430")], lead, "legacy", "121126");
    expect(two.header).toBe("");
    expect(two.byLine.get("organs")).toEqual(["120430"]);
    expect(two.byLine.get("legs")).toEqual(["120426"]);
  });
});

describe("the lot setting on the customer", () => {
  const row = (customer_id: string, lot_mode: "header" | "every_line" | "none" | null) =>
    ({
      customer_id,
      use_item_codes: null,
      vendor_number: null,
      print_store: null,
      store_name: null,
      store_number: null,
      origin_on: null,
      origin_text: null,
      origin_highlight: null,
      show_cases: null,
      rounding: null,
      supplier: null,
      received_by: null,
      bill_to_name: null,
      lot_mode,
    }) as const;
  it("defaults to header; a store uses its chain's; its own wins", () => {
    expect(resolveRequirements(new Map(), [], "x", null).lot_mode).toBe("header");
    const rows = new Map([
      ["chain", row("chain", "none")],
      ["store", row("store", null)],
    ]);
    expect(resolveRequirements(rows, [], "store", "chain").lot_mode).toBe("none");
    rows.set("store", row("store", "every_line"));
    expect(resolveRequirements(rows, [], "store", "chain").lot_mode).toBe("every_line");
  });
  it("a finalized invoice keeps its setting and the week's standard lot; one finalized before keeps the old way", () => {
    const k = keptRequirements({ supplier: "UVL", lot_mode: "header", standard_lot: "121126", codes: {} });
    expect(k.lot_mode).toBe("header");
    expect(k.standard_lot).toBe("121126");
    expect(keptRequirements({ supplier: "UVL", codes: {} }).lot_mode).toBe("legacy");
  });
});
