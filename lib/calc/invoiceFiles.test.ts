import { describe, expect, test } from "vitest";
import { priceLines, type InvoiceLineRow } from "./invoice";
import { billedTo, chainSummary, invoiceFileName, invoiceFiles } from "./invoiceFiles";

const cust = (id: string, name: string, parent: string | null = null, bills = false) => ({
  id,
  name,
  active: true,
  call_day: null,
  parent_customer_id: parent,
  bills_for_locations: bills,
});
const world = (bills: boolean) =>
  new Map(
    [
      cust("pcc", "PCC", null, bills),
      cust("p10", "PCC #10 Issaquah", "pcc"),
      cust("p05", "PCC #05 View Ridge", "pcc"),
      cust("nw", "Newport Ave"),
      cust("em", "Emerson"),
    ].map((c) => [c.id, c]),
  );
const inv = (id: string, customer_id: string, status = "draft", sale_no: number | null = null) => ({ id, customer_id, status, number: `3006-${id}`, sale_no });
const week = [inv("a", "nw"), inv("b", "p10"), inv("c", "em"), inv("d", "p05"), inv("e", "nw", "void")];

describe("invoice files (Lucas 12/8/26)", () => {
  test("a chain that pays for its stores gets one file, everyone else their own", () => {
    const files = invoiceFiles(week, world(true));
    expect(files.map((f) => [f.name, f.chain, f.invoices.map((i) => i.id)])).toEqual([
      ["PCC", true, ["d", "b"]],
      ["Emerson", false, ["c"]],
      ["Newport Ave", false, ["a"]],
    ]);
  });
  test("without Bills for all locations, each store is on its own", () => {
    const files = invoiceFiles(week, world(false));
    expect(files.map((f) => f.name)).toEqual(["PCC: PCC #05 View Ridge", "PCC: PCC #10 Issaquah", "Emerson", "Newport Ave"]);
    expect(files.every((f) => !f.chain)).toBe(true);
  });
  test("void invoices are left out", () => {
    expect(invoiceFiles(week, world(true)).flatMap((f) => f.invoices.map((i) => i.id))).not.toContain("e");
  });
  test("billed to the chain, or the location", () => {
    expect(billedTo("p10", world(true))?.id).toBe("pcc");
    expect(billedTo("p10", world(false))?.id).toBe("p10");
    expect(billedTo("nw", world(true))?.id).toBe("nw");
  });
  test("file names", () => {
    const [pcc, em] = invoiceFiles(week, world(true));
    expect(invoiceFileName("3006", pcc, "2026-12-07")).toBe("Inv 3006 - PCC - Invoices - 2026-12-07.pdf");
    expect(invoiceFileName("3006", em, "2026-12-07", true)).toBe("Inv 3006 - Emerson - Invoice - 2026-12-07 - Revised.pdf");
  });
});

function line(id: string, quantity: number, unit_price: number | null): InvoiceLineRow {
  return {
    id,
    invoice_id: id,
    kind: "packed",
    product_id: "racks",
    description: "Racks",
    ordered_qty: 1,
    ordered_unit: "box",
    boxes: 1,
    quantity,
    price_unit: "lb",
    unit_price,
    discount_kind: null,
    discount: null,
    not_on_order: false,
    note: "",
    sort: 1,
  };
}
const sheet = (i: ReturnType<typeof inv>, name: string, qty: number, price: number | null) => ({
  invoice: i,
  customerName: name,
  lines: priceLines([line(i.id, qty, price)], [], i.customer_id, "2026-12-08"),
});

describe("the chain's summary page", () => {
  test("each store, its invoice number and total, and the grand total", () => {
    const s = chainSummary([sheet(inv("d", "p05"), "PCC: PCC #05 View Ridge", 12.4, 10.25), sheet(inv("b", "p10"), "PCC: PCC #10 Issaquah", 10, 9.5)], "PCC");
    expect(s.rows.map((r) => [r.store, r.number, r.totalCents])).toEqual([
      ["PCC #05 View Ridge", "3006-d", BigInt(12710)],
      ["PCC #10 Issaquah", "3006-b", BigInt(9500)],
    ]);
    expect(s.totalCents).toBe(BigInt(22210));
    expect(s.complete).toBe(true);
    expect(s.draft).toBe(true);
  });
  test("a missing price makes the total incomplete", () => {
    const s = chainSummary([sheet(inv("d", "p05", "finalized"), "PCC #05 View Ridge", 12.4, null)], "PCC");
    expect(s.complete).toBe(false);
    expect(s.draft).toBe(false);
  });
});
