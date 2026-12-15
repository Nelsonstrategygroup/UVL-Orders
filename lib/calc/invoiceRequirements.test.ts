import { describe, expect, it } from "vitest";
import { invoiceTotals, lbText, priceLines, type InvoiceLineRow } from "./invoice";
import {
  cleanItemCode,
  DEFAULT_REQUIREMENTS,
  invoiceLots,
  keptRequirements,
  lineItem,
  missingCodeWarnings,
  resolveRequirements,
  storeLine,
  termsLine,
  type ItemCodeRow,
  type RequirementsRow,
} from "./invoiceRequirements";
import type { PriceRow } from "./prices";

const CHAIN = "chain";
const STORE = "store09";
const OTHER = "newport";

const row = (customer_id: string, p: Partial<RequirementsRow>): RequirementsRow => ({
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
  ...p,
});
const code = (customer_id: string, product_id: string, item_no: string, item_name: string, active = true): ItemCodeRow => ({
  id: `${customer_id}-${product_id}-${item_no}`,
  customer_id,
  product_id,
  item_no,
  item_name,
  active,
});

// PCC's settings (SPEC: Customer invoice requirements > PCC).
const rows = new Map([
  [
    CHAIN,
    row(CHAIN, {
      use_item_codes: true,
      vendor_number: "212689",
      print_store: true,
      origin_on: true,
      origin_text: "C.O. USA",
      origin_highlight: true,
      show_cases: true,
      rounding: "line",
      supplier: "UVL",
      received_by: true,
      bill_to_name: "PCC MARKETS",
    }),
  ],
  [STORE, row(STORE, { store_name: "GREENLAKE", store_number: "009" })],
]);
const codes = [
  code(CHAIN, "bi-legs", "3006", "UVL B/I LAMB LEG"),
  code(CHAIN, "front-shanks", "3001", "UVL LAMB FRONT SHANKS"),
  code(CHAIN, "heart", "3042", "UVL LAMB Kidney/Heart/Liver"),
  code(CHAIN, "le-trim", "3030", "UVL LAMB LETRIM"),
  code(CHAIN, "whole-loin", "3020", "UVL LAMB WHOLE LOIN"),
  code(CHAIN, "racks", "3099", "OLD RACK", false),
];

describe("resolveRequirements", () => {
  it("a store uses its chain's settings, with its own store name and number", () => {
    const r = resolveRequirements(rows, codes, STORE, CHAIN);
    expect(r.use_item_codes).toBe(true);
    expect(r.vendor_number).toBe("212689");
    expect(r.origin_text).toBe("C.O. USA");
    expect(r.bill_to_name).toBe("PCC MARKETS");
    expect(storeLine(r)).toEqual({ name: "GREENLAKE", number: "009" });
    expect(Object.keys(r.codes).sort()).toEqual(["bi-legs", "front-shanks", "heart", "le-trim", "whole-loin"]);
  });

  it("a customer with no settings gets the default: all off, each line, supplier UVL", () => {
    const r = resolveRequirements(rows, codes, OTHER, null);
    expect(r).toEqual(DEFAULT_REQUIREMENTS);
    expect(r.supplier).toBe("UVL");
    expect(r.rounding).toBe("line");
    expect(storeLine(r)).toBeNull();
  });

  it("a store's own setting and code win over the chain's", () => {
    const mine = new Map(rows);
    mine.set(STORE, row(STORE, { origin_highlight: false, supplier: "  ", store_number: "009" }));
    const r = resolveRequirements(mine, [...codes, code(STORE, "bi-legs", "0042", "STORE LEG")], STORE, CHAIN);
    expect(r.origin_highlight).toBe(false);
    expect(r.supplier).toBe("UVL");
    expect(r.codes["bi-legs"]).toEqual({ no: "0042", name: "STORE LEG" });
  });

  it("keeps a finalized invoice's copy; none kept is the default", () => {
    expect(keptRequirements(null)).toEqual(DEFAULT_REQUIREMENTS);
    const kept = keptRequirements({ ...resolveRequirements(rows, codes, STORE, CHAIN) });
    expect(kept.codes["le-trim"].no).toBe("3030");
  });
});

describe("lineItem", () => {
  const pcc = resolveRequirements(rows, codes, STORE, CHAIN);
  it("prints the customer's number and name, never our product name", () => {
    expect(lineItem(pcc, { kind: "packed", product_id: "heart", description: "Heart, Liver, Kidney" })).toEqual({
      itemNo: "3042",
      item: "UVL LAMB Kidney/Heart/Liver",
      missing: false,
    });
  });
  it("a product with no code prints our name for now, and is missing", () => {
    expect(lineItem(pcc, { kind: "packed", product_id: "hind-shanks", description: "Hind Shanks" })).toEqual({
      itemNo: "",
      item: "Hind Shanks",
      missing: true,
    });
  });
  it("charges, freight and added lines print as typed", () => {
    expect(lineItem(pcc, { kind: "charge", product_id: "heart", description: "Kill fee" }).item).toBe("Kill fee");
    expect(lineItem(pcc, { kind: "freight", product_id: null, description: "Freight" }).missing).toBe(false);
  });
  it("codes off: our name, never missing", () => {
    expect(lineItem(DEFAULT_REQUIREMENTS, { kind: "packed", product_id: "heart", description: "Heart" })).toEqual({ itemNo: "", item: "Heart", missing: false });
  });
});

describe("missingCodeWarnings", () => {
  it("names the customer, store and product, once per product", () => {
    const req = (id: string) => resolveRequirements(rows, codes, id, id === OTHER ? null : CHAIN);
    const w = missingCodeWarnings(
      [
        { customerId: STORE, kind: "packed", product_id: "hind-shanks", description: "Hind Shanks" },
        { customerId: STORE, kind: "packed", product_id: "hind-shanks", description: "Hind Shanks" },
        { customerId: STORE, kind: "packed", product_id: "bi-legs", description: "BI Legs" },
        { customerId: STORE, kind: "shorted", product_id: "racks", description: "Racks" },
        { customerId: OTHER, kind: "packed", product_id: "hind-shanks", description: "Hind Shanks" },
      ],
      req,
      (id) => (id === STORE ? "PCC · #09 Green Lake" : "Newport Ave"),
      (id) => (id === "hind-shanks" ? "Hind Shanks" : id),
    );
    expect(w).toEqual([
      {
        key: `${STORE}:hind-shanks`,
        customerId: STORE,
        productId: "hind-shanks",
        message: "Invoice line with no customer item code: PCC · #09 Green Lake, Hind Shanks.",
      },
    ]);
  });
});

describe("PCC shanks all bill as 3001 (12/15/26)", () => {
  const shankCodes = [
    ...codes,
    code(CHAIN, "hind-shanks", "3001", "UVL LAMB FRONT SHANKS"),
    code(CHAIN, "mixed-shanks", "3001", "UVL LAMB FRONT SHANKS"),
  ];
  const pcc = resolveRequirements(rows, shankCodes, STORE, CHAIN);
  const lines = [
    { kind: "packed", product_id: "front-shanks", description: "Front Shanks" },
    { kind: "packed", product_id: "hind-shanks", description: "Hind Shanks" },
    { kind: "packed", product_id: "mixed-shanks", description: "Mixed Shanks" },
  ];

  it("each shank line prints 3001 UVL LAMB FRONT SHANKS, one line per our product", () => {
    expect(lines.map((l) => lineItem(pcc, l))).toEqual([
      { itemNo: "3001", item: "UVL LAMB FRONT SHANKS", missing: false },
      { itemNo: "3001", item: "UVL LAMB FRONT SHANKS", missing: false },
      { itemNo: "3001", item: "UVL LAMB FRONT SHANKS", missing: false },
    ]);
  });
  it("no missing code warning for them", () => {
    const w = missingCodeWarnings(
      lines.map((l) => ({ customerId: STORE, ...l })),
      () => pcc,
      () => "PCC · #09 Green Lake",
      (id) => id,
    );
    expect(w).toEqual([]);
  });
  it("other customers still print our names", () => {
    const other = resolveRequirements(rows, shankCodes, OTHER, null);
    expect(lines.map((l) => lineItem(other, l).item)).toEqual(["Front Shanks", "Hind Shanks", "Mixed Shanks"]);
  });
});

describe("termsLine, cleanItemCode, invoiceLots", () => {
  it("terms in words", () => {
    expect(termsLine(7)).toBe("Payment is due 7 days after receipt of invoice.");
    expect(termsLine(1)).toBe("Payment is due 1 day after receipt of invoice.");
    expect(termsLine(0)).toBe("Payment is due on receipt of invoice.");
  });
  it("keeps leading zeros and PCC's spelling; trims stray spaces", () => {
    expect(cleanItemCode(" 03111 ", "  UVL SNACK STICKS -  JALEPENO ")).toEqual({ no: "03111", name: "UVL SNACK STICKS - JALEPENO" });
    expect(cleanItemCode("", "X")).toBeNull();
  });
  it("one lot goes in the header; several are listed on each line", () => {
    const lines = [
      { id: "a", kind: "packed", product_id: "bi-legs" },
      { id: "b", kind: "packed", product_id: "heart" },
    ];
    const lead = (p: string) => (p === "liver" ? "heart" : p);
    const one = invoiceLots(lines, [{ product_id: "bi-legs", lot: "120426" }, { product_id: "liver", lot: "120426" }], lead);
    expect(one.header).toBe("120426");
    expect(one.byLine.size).toBe(0);
    const two = invoiceLots(lines, [{ product_id: "bi-legs", lot: "120426" }, { product_id: "liver", lot: "120430" }], lead);
    expect(two.header).toBe("");
    expect(two.byLine.get("b")).toEqual(["120430"]);
  });
});

// SPEC: Customer invoice requirements > PCC > test case (week 3006, Green Lake).
describe("PCC test case, Green Lake 009, week 3006", () => {
  const l = (id: string, product_id: string, description: string, quantity: string, sort: number): InvoiceLineRow => ({
    id,
    invoice_id: "3006-PCC09",
    kind: "packed",
    product_id,
    description,
    ordered_qty: null,
    ordered_unit: "",
    boxes: 1,
    quantity,
    price_unit: "lb",
    unit_price: null,
    discount_kind: null,
    discount: null,
    not_on_order: false,
    note: "",
    sort,
  });
  const p = (product_id: string, price: string): PriceRow => ({ id: product_id, product_id, customer_id: null, price, effective_from: "2026-10-01", note: "" });
  const lines = priceLines(
    [
      l("1", "bi-legs", "BI Legs", "35.000", 1),
      l("2", "front-shanks", "Front Shanks", "3.850", 2),
      l("3", "heart", "Heart, Liver, Kidney", "10.300", 3),
      l("4", "le-trim", "Le Trim", "38.100", 4),
      l("5", "whole-loin", "Whole Loin", "16.850", 5),
    ],
    [p("bi-legs", "9.00"), p("front-shanks", "7.80"), p("heart", "4.00"), p("le-trim", "8.85"), p("whole-loin", "12.50")],
    STORE,
    "2026-12-08",
    CHAIN,
  );
  const req = resolveRequirements(rows, codes, STORE, CHAIN);

  it("prints PCC's item numbers and names", () => {
    expect(lines.map((x) => lineItem(req, x).itemNo)).toEqual(["3006", "3001", "3042", "3030", "3020"]);
    expect(lines.every((x) => !lineItem(req, x).missing)).toBe(true);
  });

  it("each line to the cent; total due $934.05 (Raven's unrounded $934.04)", () => {
    expect(lines.map((x) => Number(x.totalCents))).toEqual([31500, 3003, 4120, 33719, 21063]);
    const t = invoiceTotals(lines);
    expect(t.totalCents).toBe(BigInt(93405));
    expect(t.boxes).toBe(5);
    expect(lbText(t.lbThousandths)).toBe("104.10");
  });
});
