import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { DEFAULT_REQUIREMENTS } from "../calc/invoiceRequirements";
import { describe, expect, test } from "vitest";
import type { InvoiceSheetProps } from "@/app/(app)/invoices/InvoiceSheet";
import { priceLines, type InvoiceLineRow } from "../calc/invoice";
import { invoiceFiles } from "../calc/invoiceFiles";
import type { InvoiceRow } from "../db/invoices";
import { invoicesPdf } from "./invoices";

const WEEK = "2026-12-07";
function sheet(id: string, customer_id: string, name: string, qty: number, price: number | null, status: InvoiceRow["status"] = "draft"): InvoiceSheetProps {
  const line: InvoiceLineRow = {
    id: `l-${id}`,
    invoice_id: id,
    kind: "packed",
    product_id: "racks",
    description: "Racks",
    ordered_qty: 1,
    ordered_unit: "box",
    boxes: 1,
    quantity: qty,
    price_unit: "lb",
    unit_price: price,
    discount_kind: null,
    discount: null,
    not_on_order: false,
    note: "",
    sort: 1,
  };
  const invoice = { id, week_id: WEEK, customer_id, number: `3006-${id.toUpperCase()}`, sale_no: null, status, invoice_date: "2026-12-08", memo: "", payments: [], void_reason: "" } as unknown as InvoiceRow;
  return {
    invoice,
    lines: priceLines([line], [], customer_id, "2026-12-08"),
    customerName: name,
    billTo: "",
    terms: 15,
    due: "2026-12-23",
    settings: { business_name: "Umpqua Valley Lamb", business_address: "Box 1\nOakland OR", business_phone: "", business_email: "", remit_to: "", default_terms_days: 15, invoice_note: "" },
    boxes: null,
    boxWeights: new Map([[`l-${id}`, [qty]]]),
    productName: (x) => x,
    requirements: DEFAULT_REQUIREMENTS,
    lots: { header: "", byLine: new Map() },
  };
}
const c = (id: string, name: string, parent: string | null = null, bills = false) => ({ id, name, active: true, call_day: null, parent_customer_id: parent, bills_for_locations: bills });
const byId = new Map([c("pcc", "PCC", null, true), c("p05", "PCC #05 View Ridge", "pcc"), c("p10", "PCC #10 Issaquah", "pcc"), c("nw", "Newport Ave")].map((x) => [x.id, x]));
const sheets = new Map(
  [sheet("p05", "p05", "PCC: PCC #05 View Ridge", 12.4, 10.25), sheet("p10", "p10", "PCC: PCC #10 Issaquah", 10, 9.5), sheet("nw", "nw", "Newport Ave", 5, 10)].map((s) => [s.invoice.id, s]),
);
const files = invoiceFiles([...sheets.values()].map((s) => s.invoice), byId);
const words = (p: { text: string[] }) => p.text.join(" ");

describe("the clover mark (Lucas 12/22/26)", () => {
  test("prints on every invoice, its shape stored once in the file", async () => {
    const out = await invoicesPdf("PCC", [files[0]], sheets, { week: WEEK, inv: "3006" });
    const doc = await PDFDocument.load(out.bytes);
    const marks = doc.getPages().map((p) => p.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict)?.values().map(String) ?? []);
    // Two stores' invoices, then the summary page (no mark).
    expect(marks.map((m) => m.length)).toEqual([1, 1, 0]);
    expect(marks[0]).toEqual(marks[1]);
  });
});

describe("invoice PDFs (Lucas 12/8/26)", () => {
  test("PCC: each store's invoice, then the summary page with each store's total and the grand total", async () => {
    const out = await invoicesPdf("PCC", [files[0]], sheets, { week: WEEK, inv: "3006" });
    expect(out.pages).toHaveLength(3);
    expect(words(out.pages[0])).toContain("PCC #05 View Ridge");
    expect(words(out.pages[1])).toContain("PCC #10 Issaquah");
    const sum = words(out.pages[2]);
    expect(sum).toContain("INVOICE SUMMARY");
    expect(sum).toMatch(/PCC #05 View Ridge 3006-P05 \$127\.10/);
    expect(sum).toMatch(/PCC #10 Issaquah 3006-P10 \$95\.00/);
    expect(sum).toContain("Total $222.10");
    expect(sum).toContain("DRAFT");
    // Totals only: nothing about payments.
    expect(sum).not.toMatch(/Paid|Balance/);
    expect((await PDFDocument.load(out.bytes)).getPageCount()).toBe(3);
  });
  test("a store not in a chain: its invoice only, no summary", async () => {
    const out = await invoicesPdf("Newport", [files[1]], sheets, { week: WEEK, inv: "3006" });
    expect(out.pages).toHaveLength(1);
    expect(words(out.pages[0])).not.toContain("SUMMARY");
  });
  test("finalized: no DRAFT on the summary; a missing price says so", async () => {
    const s2 = new Map([["p05", sheet("p05", "p05", "PCC: PCC #05 View Ridge", 12.4, null, "finalized")]]);
    const f = invoiceFiles([s2.get("p05")!.invoice], byId);
    const out = await invoicesPdf("PCC", f, s2, { week: WEEK, inv: "3006" });
    const sum = words(out.pages[out.pages.length - 1]);
    expect(sum).not.toContain("DRAFT");
    expect(sum).toContain("Total so far");
  });
  test("an invoice the person can't see is skipped; nothing at all still gives a page", async () => {
    const out = await invoicesPdf("PCC", [files[0]], new Map(), { week: WEEK, inv: "3006" });
    expect(out.skipped).toHaveLength(2);
    expect(out.pages).toHaveLength(1);
  });
});
