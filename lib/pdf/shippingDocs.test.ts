import { PDFDocument } from "pdf-lib";
import { DEFAULT_REQUIREMENTS } from "../calc/invoiceRequirements";
import { describe, expect, test, vi } from "vitest";
import type { InvoiceSheetProps } from "@/app/(app)/invoices/InvoiceSheet";
import { priceLines, type InvoiceLineRow } from "../calc/invoice";
import type { Route } from "../calc/routes";
import { shippingPackages, weekDocs, type SdBox, type SdInput, type SdParty, type ShipPackage } from "../calc/shippingDocs";
import type { InvoiceRow } from "../db/invoices";
import type { ShippingWeek } from "../db/shippingDocs";
import { pagesHash } from "../db/documentPackages";
import { PdfWriter } from "./layout";
import { LABEL_COPIES, shippingPdf, type InvoiceSheets } from "./shippingDocs";

// Week 3006 in miniature: Plymouth route Heritage -> Peterson -> Plymouth
// Poultry (P1, P2), Corfini route (P3), Emerson Direct (P4).
const WEEK = "2026-12-07";
const party = (id: string, name: string): [string, SdParty] => [id, { id, name, shortName: name, address: "", contacts: [], active: true }];
const leg = (route: string, n: number, to: string, role: "cross_dock" | "carrier" | "distributor", day: "Tuesday" | null) => ({
  id: `${route}-${n}`,
  route_id: route,
  leg_no: n,
  to_party_id: to,
  role,
  ship_weekday: day,
  ship_days_after: null,
  freight_category_id: null,
  note: "",
});
const ROUTES: Route[] = [
  { id: "PP", name: "Plymouth", code: "PP", short_name: "Plymouth", color: "#1F4E79", sort: 1, active: true, note: "", legs: [leg("PP", 1, "HER", "cross_dock", "Tuesday"), leg("PP", 2, "PET", "carrier", "Tuesday"), leg("PP", 3, "PLY", "distributor", null)] },
  { id: "CG", name: "Corfini", code: "CG", short_name: "Corfini", color: "#7A1F1F", sort: 2, active: true, note: "", legs: [leg("CG", 1, "COR", "carrier", "Tuesday")] },
];
let n = 0;
const box = (customerId: string | null, palletId: string | null, lb: number | null, product = "Racks"): SdBox => ({
  id: `b${++n}`,
  customerId,
  palletId,
  product,
  boxId: `26341100${String(n).padStart(2, "0")}`,
  lot: "120726",
  lb,
  at: "2026-12-07T18:00:00Z",
  packDate: "2026-12-07",
});

function week(boxes?: SdBox[]): ShippingWeek {
  n = 0;
  const input: SdInput = {
    week: WEEK,
    inv: "3006",
    routes: ROUTES,
    parties: new Map([party("HER", "Heritage"), party("PET", "Peterson"), party("PLY", "Plymouth Poultry"), party("COR", "Corfini Gourmet")]),
    locations: [
      { id: "s2", name: "PCC #02 Kirkland", labelName: "PCC", labelLocation: "#02 Kirkland", chainId: "PCC", routeId: "PP", deliveryDay: "Saturday" },
      { id: "s10", name: "PCC #10 Issaquah", labelName: "PCC", labelLocation: "#10 Issaquah", chainId: "PCC", routeId: "PP", deliveryDay: "Saturday" },
      { id: "kc", name: "Key City", labelName: "Key City", labelLocation: "", routeId: "PP", deliveryDay: "Saturday" },
      { id: "nw", name: "Newport Ave", labelName: "Newport Ave", labelLocation: "", routeId: "CG", deliveryDay: "Thursday" },
      { id: "em", name: "Emerson", labelName: "Emerson", labelLocation: "", routeId: null, deliveryDay: null },
    ],
    boxes: boxes ?? [
      box("s10", "P1", 40),
      box("s10", "P1", 41.5, "BNLS Legs"),
      box("kc", "P1", 20.25),
      box("s2", "P2", 30),
      box("s2", "P2", null),
      box("nw", "P3", 12.4),
      box("em", "P4", 43.85),
    ],
    pallets: [
      { id: "P1", tag: "P1", shipDate: null, shipKeys: ["route:PP"] },
      { id: "P2", tag: "P2", shipDate: null, shipKeys: ["route:PP"] },
      { id: "P3", tag: "P3", shipDate: null, shipKeys: ["route:CG"] },
      { id: "P4", tag: "P4", shipDate: null, shipKeys: ["customer:em"] },
    ],
    invoices: ["s2", "s10", "kc", "nw", "em"].map((c) => ({ id: `i-${c}`, customerId: c, number: `3006-${c.toUpperCase()}`, status: "draft" })),
    choices: [{ partyId: "PET", customerId: null, kind: "pallet_labels", gets: true, reason: "" }],
  };
  return {
    input,
    ctx: {
      week: WEEK,
      inv: "3006",
      company: "Umpqua Valley Lamb",
      shipFrom: "",
      contacts: [{ name: "Adele", phone: "", email: "" }],
      routeColor: new Map(ROUTES.map((r) => [r.id, r.color])),
    },
  };
}

const pkgOf = (w: ShippingWeek, id: string): ShipPackage => shippingPackages(w.input).find((p) => p.recipient.id === id)!;
const all = (pages: { text: string[] }[]) => pages.map((p) => p.text.join(" "));

/** An invoice sheet for Newport: one packed line, $10.25 / lb. */
function newportSheet(status: InvoiceRow["status"] = "draft"): InvoiceSheetProps {
  const line: InvoiceLineRow = {
    id: "l1",
    invoice_id: "i-nw",
    kind: "packed",
    product_id: "racks",
    description: "Racks",
    ordered_qty: 1,
    ordered_unit: "box",
    boxes: 1,
    quantity: 12.4,
    price_unit: "lb",
    unit_price: 10.25,
    discount_kind: null,
    discount: null,
    not_on_order: false,
    note: "",
    sort: 1,
  };
  const invoice = { id: "i-nw", week_id: WEEK, customer_id: "nw", number: "3006-NEWP", status, invoice_date: "2026-12-08", memo: "", payments: [], void_reason: "" } as unknown as InvoiceRow;
  return {
    invoice,
    lines: priceLines([line], [], "nw", "2026-12-08"),
    customerName: "Newport Ave",
    billTo: "1 Main St\nBend OR",
    terms: 7,
    due: "2026-12-15",
    settings: { business_name: "Umpqua Valley Lamb", business_address: "Box 1\nOakland OR", business_phone: "", business_email: "", remit_to: "", default_terms_days: 7, invoice_note: "" },
    boxes: null,
    boxWeights: new Map([["l1", [12.4]]]),
    productName: (id) => id,
    requirements: DEFAULT_REQUIREMENTS,
    lots: { header: "", byLine: new Map() },
  };
}

// The real drawing, for a test that only wants to see the sizes.
const real = PdfWriter.prototype.text;

describe("a party's PDF", () => {
  test("Plymouth: its bill of lading, then each Plymouth location's packing list, no prices", async () => {
    const w = week();
    const out = await shippingPdf("Plymouth", pkgOf(w, "PLY").docs, w, new Map());
    const pages = all(out.pages);
    expect(pages).toHaveLength(4);
    expect(pages[0]).toContain("BILL OF LADING");
    expect(pages[0]).toContain("3006-PP-3");
    expect(pages[0]).toContain("Peterson");
    expect(pages[0]).toContain("Plymouth Poultry");
    expect(pages[0]).toContain("Pallets: 2");
    expect(pages[0]).toContain("Cases: 5");
    // Pallet order: P1 (Issaquah, Key City), then P2 (Kirkland).
    expect(pages.slice(1).map((p) => p.match(/PACKING LIST (PCC #\d+ \w+|Key City)/)?.[1])).toEqual(["PCC #10 Issaquah", "Key City", "PCC #02 Kirkland"]);
    expect(pages[1]).toContain("Store number: 10");
    expect(pages[1]).toContain("Delivery: Saturday, Dec 12");
    expect(pages[3]).toContain("No weight");
    for (const p of pages) expect(p).not.toMatch(/\$|Newport|Emerson|Invoice/);
    // A real PDF with those pages.
    const doc = await PDFDocument.load(out.bytes);
    expect(doc.getPageCount()).toBe(4);
    expect(doc.getTitle()).toBe("Plymouth");
  });

  test("Heritage: only its bill of lading (Umpqua Valley Lamb to Heritage)", async () => {
    const w = week();
    const pages = all((await shippingPdf("Heritage", pkgOf(w, "HER").docs, w, new Map())).pages);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain("3006-PP-1");
    expect(pages[0]).toContain("Shipped by (Umpqua Valley Lamb)");
    expect(pages[0]).toContain("Received by (Heritage)");
  });

  test("who it's for is the biggest thing on a bill of lading; with full addresses and six pallets it's still one page (12/22/26)", async () => {
    const w = week();
    const full = (name: string) => ({ name, address: "12345 Industrial Way NE, Building 7\nSomewhere Falls, WA 98000", contacts: [{ name: "Pat Longlastname", phone: "555-555-0100", email: "pat.longlastname@example.com" }] });
    for (const id of ["PET", "PLY"]) w.input.parties.set(id, { ...w.input.parties.get(id)!, ...full(id === "PET" ? "Peterson Refrigerated Freight Company" : "Plymouth Poultry") });
    for (let i = 5; i <= 8; i++) {
      w.input.pallets.push({ id: `P${i}`, tag: `P${i}`, shipDate: null, shipKeys: ["route:PP"] });
      w.input.boxes.push(box("s10", `P${i}`, 20));
    }
    const sizes = new Map<string, number>();
    const text = vi.spyOn(PdfWriter.prototype, "text").mockImplementation(function (this: PdfWriter, s, x, top, o) {
      if (!sizes.has(s)) sizes.set(s, o?.size ?? 10);
      return real.call(this, s, x, top, o);
    });
    try {
      const doc = weekDocs(w.input).bols.find((b) => b.toPartyId === "PLY")!;
      expect((await shippingPdf("BOL", [doc], w, new Map())).pages).toHaveLength(1);
    } finally {
      text.mockRestore();
    }
    expect(sizes.get("Plymouth Poultry")).toBe(48);
    expect(Math.max(...sizes.values())).toBe(48);
    expect(sizes.get("Somewhere Falls, WA 98000")).toBe(11);
  });

  test("Peterson: its bill of lading and pallet labels, two of each pallet", async () => {
    const w = week();
    const pages = all((await shippingPdf("Peterson", pkgOf(w, "PET").docs, w, new Map())).pages);
    expect(LABEL_COPIES).toBe(2);
    expect(pages).toHaveLength(1 + 2 * LABEL_COPIES);
    expect(pages[0]).toContain("3006-PP-2");
    expect(pages[1]).toContain("Peterson to Plymouth Poultry");
    expect(pages[1]).toContain("PALLET 1 of 2");
    expect(pages[3]).toContain("PALLET 2 of 2");
    expect(pages[1]).toContain("Ships Tuesday, Dec 8");
    for (const p of pages) expect(p).not.toContain("$");
  });

  test("one copy of each label when asked", async () => {
    const w = week();
    const pages = (await shippingPdf("Peterson", pkgOf(w, "PET").docs, w, new Map(), { labelCopies: 1 })).pages;
    expect(pages).toHaveLength(3);
  });

  test("Corfini: its bill of lading and Newport's packing list", async () => {
    const w = week();
    const pages = all((await shippingPdf("Corfini", pkgOf(w, "COR").docs, w, new Map())).pages);
    expect(pages).toHaveLength(2);
    expect(pages[0]).toContain("3006-CG-1");
    expect(pages[1]).toContain("PACKING LIST Newport Ave");
    expect(pages[1]).toContain("Delivery: Thursday, Dec 10");
  });
});

describe("a location's PDF", () => {
  test("its packing list, then its invoice with prices", async () => {
    const w = week();
    const sheets: InvoiceSheets = new Map([["i-nw", newportSheet()]]);
    const out = await shippingPdf("Newport", pkgOf(w, "nw").docs, w, sheets);
    const pages = all(out.pages);
    expect(pages).toHaveLength(2);
    expect(pages[0]).toContain("PACKING LIST");
    expect(pages[0]).not.toContain("$");
    expect(pages[1]).toContain("DRAFT INVOICE");
    expect(pages[1]).toContain("DRAFT");
    expect(pages[1]).toContain("$10.25 / lb");
    expect(pages[1]).toContain("TOTAL DUE $127.10");
    // The terms in words, as on the invoices customers know (12/9/26).
    expect(pages[1]).toContain("Payment is due 7 days after receipt of invoice.");
    expect(pages[1]).toContain("TOTAL DUE");
    expect(pages[1]).toContain("SUPPLIER UVL");
  });

  test("a finalized invoice has no DRAFT on it", async () => {
    const w = week();
    const out = await shippingPdf("Newport", pkgOf(w, "nw").docs, w, new Map([["i-nw", newportSheet("finalized")]]));
    expect(out.pages[1].text.join(" ")).not.toContain("DRAFT");
    expect(out.pages[1].text.join(" ")).toContain("INVOICE");
  });

  test("an invoice the person can't see is left out, and said so", async () => {
    const w = week();
    const out = await shippingPdf("Newport", pkgOf(w, "nw").docs, w, new Map());
    expect(out.pages).toHaveLength(1);
    expect(out.skipped).toEqual(["Newport Ave's invoice"]);
  });
});

test("a long packing list carries on to a second page with its headings", async () => {
  const many = Array.from({ length: 60 }, (_, i) => box("s10", "P1", 20 + i / 10, i % 2 ? "Racks" : "BNLS Legs"));
  const w = week(many);
  const list = weekDocs(w.input).lists[0];
  const pages = all((await shippingPdf("Issaquah", [list], w, new Map())).pages);
  const n = pages.length;
  expect(n).toBeGreaterThan(1);
  expect(pages[0]).toContain(`Page 1 of ${n}`);
  expect(pages[n - 1]).toContain(`Page ${n} of ${n}`);
  expect(pages[1]).toContain("Packing list for PCC #10 Issaquah (continued)");
  expect(pages[1]).toContain("Box ID");
  // Every box once, and the total at the end.
  expect(pages.join(" ").match(/2634110\d+/g)).toHaveLength(60);
  expect(pages[n - 1]).toContain("60 boxes");
});

test("text Helvetica can't draw doesn't break the PDF", async () => {
  const w = week();
  w.input.parties.set("PLY", { ...w.input.parties.get("PLY")!, name: "Plymouth → Poultry ✓", address: "Ünïcode Rd 🐑" });
  const out = await shippingPdf("x", pkgOf(w, "PLY").docs, w, new Map());
  expect(out.pages[0].text.join(" ")).toContain("Plymouth > Poultry x");
});

test("nothing to show: one page that says so, never an empty file", async () => {
  const w = week();
  const out = await shippingPdf("Empty", [], w, new Map());
  expect(out.pages).toHaveLength(1);
  expect(out.pages[0].text.join(" ")).toContain("No documents yet");
});

describe("saved copies: the fingerprint (stage D)", () => {
  test("the same pages give the same fingerprint; a change gives a new one", async () => {
    const w = week();
    const a = await pagesHash((await shippingPdf("Plymouth", pkgOf(w, "PLY").docs, w, new Map())).pages);
    const b = await pagesHash((await shippingPdf("Plymouth", pkgOf(w, "PLY").docs, w, new Map())).pages);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toBe(a);
    const w2 = week();
    w2.input.boxes = w2.input.boxes.slice(1);
    const c = await pagesHash((await shippingPdf("Plymouth", pkgOf(w2, "PLY").docs, w2, new Map())).pages);
    expect(c).not.toBe(a);
  });
});

describe("the weight summary page (12/21/26)", () => {
  const withSummary = (w: ShippingWeek) => {
    w.input.choices.push({ partyId: "PLY", customerId: null, kind: "weight_summary", gets: true, reason: "", onlyCustomerId: "PCC" });
    return w;
  };
  test("page 2 of Plymouth's PDF, one page, no products or prices", async () => {
    const w = withSummary(week());
    const pages = all((await shippingPdf("Plymouth", pkgOf(w, "PLY").docs, w, new Map())).pages);
    expect(pages[0]).toContain("BILL OF LADING");
    expect(pages[1]).toContain("PCC weight summary - Inv 3006 - 2026-12-08");
    expect(pages[1]).toContain("Page 1 of 1");
    expect(pages[1]).toContain("(not included)");
    expect(pages[1].match(/111\.50/g)).toHaveLength(2);
    expect(pages[1]).not.toMatch(/\$|Racks|Legs|Key City|Totals don't match/);
  });
  test("a mismatch is on the page", async () => {
    const w = withSummary(week());
    w.input.boxes.push(box("s2", null, 5.5));
    const pages = all((await shippingPdf("Plymouth", pkgOf(w, "PLY").docs, w, new Map())).pages);
    expect(pages[1]).toContain("Totals don't match by 5.50 lb (1 case)");
  });
});
