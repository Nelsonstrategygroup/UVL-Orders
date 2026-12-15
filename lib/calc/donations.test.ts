// Donated product (Lucas, 12/14-15/26): never income, its own grey lines
// under Sales, a $0 receipt, cost basis at freezer value.

import { describe, expect, it } from "vitest";
import { centsText, weekPay } from "./lambCost";
import { donationDue, DONATION_LINE } from "./invoice";
import { invoiceIncome, weekPnl, type PackedLine } from "./pnl";
import { boxCost, donatedBoxes, freezerPercentOn } from "./donations";
import { pnlDetails } from "./pnlDetail";
import { weekFigures } from "./pnlTrends";
import { quickbooksLinesTable, type IssuedInvoice } from "../reports";

const W = "2026-12-14";
const price = (product_id: string, v: string, customer_id: string | null = null, effective_from = "2026-11-26") => ({
  id: `${product_id}-${customer_id}-${effective_from}`,
  product_id,
  customer_id,
  price: v,
  effective_from,
  note: "",
});
// Defaults as on 12/14/26 (Hind Shanks $7.80, BNLS Legs $10.85, BNLS Loins $14.30 a lb).
const prices = [price("shanks", "7.80"), price("legs", "10.85"), price("loins", "14.30"), price("racks", "16.15")];
const packed = (customer_id: string, product_id: string, quantity: string): PackedLine => ({
  customer_id,
  kind: "packed",
  product_id,
  description: product_id,
  ordered_qty: "1",
  ordered_unit: null,
  boxes: 1,
  quantity,
  price_unit: "lb",
  not_on_order: false,
  sort: 1,
  detail: null,
});
const locations = [
  { id: "emerson", name: "Emerson", chainId: null },
  { id: "osga", name: "OSGA", chainId: null },
];

describe("the receipt (donationDue)", () => {
  it("shows the value, takes it off as Donated, no charge, and owes $0", () => {
    expect(donationDue(BigInt(156935), true)).toEqual({ valueCents: BigInt(156935), noChargeCents: BigInt(-156935), dueCents: BigInt(0) });
    expect(DONATION_LINE).toBe("Donated, no charge");
  });
  it("leaves a normal invoice alone", () => {
    expect(donationDue(BigInt(5000), false)).toEqual({ valueCents: BigInt(5000), noChargeCents: BigInt(0), dueCents: BigInt(5000) });
  });
});

describe("P&L: a donation is not income", () => {
  // The OSGA donation as packed: 80 lb shanks, 41 lb legs, 35 lb loins.
  const projected = invoiceIncome({
    week: W,
    locations,
    invoices: [],
    packed: [packed("emerson", "racks", "10"), packed("osga", "shanks", "80"), packed("osga", "legs", "41"), packed("osga", "loins", "35")],
    prices,
    charges: [],
    productName: (id) => id,
    donations: new Set(["osga"]),
  });
  it("keeps the donation out of Sales and the counts, and gives it at normal prices as Donated", () => {
    expect(projected.packedCents).toBe(BigInt(16150)); // Emerson only: 10 × 16.15
    expect(projected.packedCount).toBe(1);
    expect(projected.donatedCents).toBe(BigInt(156935)); // 624.00 + 444.85 + 500.50
    expect(projected.donatedProjected).toBe(true);
    expect(projected.rows.find((r) => r.customerId === "osga")).toMatchObject({ donation: true, status: "packed" });
  });

  it("uses donated_value once the receipt is finalized ($0 total)", () => {
    const fin = invoiceIncome({
      week: W,
      locations,
      invoices: [
        { id: "e", customer_id: "emerson", status: "finalized", total: "161.50", invoice_date: "2026-12-15" },
        { id: "d", number: "3007-OSGA-D", customer_id: "osga", status: "finalized", total: "0.00", invoice_date: "2026-12-15", donation: true, donated_value: "1569.35" },
      ],
      packed: [],
      prices,
      charges: [],
      productName: (id) => id,
    });
    expect(fin.finalizedCents).toBe(BigInt(16150));
    expect(fin.finalizedCount).toBe(1);
    expect(fin.donatedCents).toBe(BigInt(156935));
    expect(fin.donatedProjected).toBe(false);
    expect(fin.projected).toBe(false);
  });

  const pay = weekPay([]);
  const p = weekPnl({ week: W, pay, income: [], expenses: [], categories: [], rates: [], invoices: projected });
  it("puts Donated product and Total product moved beside Sales, in no total", () => {
    expect(p.salesCents).toBe(BigInt(16150));
    expect(p.incomeCents).toBe(BigInt(16150));
    expect(p.donatedCents).toBe(BigInt(156935));
    expect(p.productMovedCents).toBe(BigInt(16150 + 156935));
  });

  it("a week with only a donation has no income", () => {
    const only = invoiceIncome({
      week: W,
      locations: [locations[1]],
      invoices: [],
      packed: [packed("osga", "shanks", "80")],
      prices,
      charges: [],
      productName: (id) => id,
      donations: new Set(["osga"]),
    });
    const q = weekPnl({ week: W, pay, income: [], expenses: [], categories: [], rates: [], invoices: only });
    expect(q.hasIncome).toBe(false);
    expect(q.incomeCents).toBe(BigInt(0));
    expect(q.donatedCents).toBe(BigInt(62400));
  });

  it("P&L detail: Sales leaves it out; Donated product traces it to its boxes with cost basis", () => {
    const d = pnlDetails({
      p,
      ii: projected,
      pay,
      pays: [],
      settings: [],
      income: [],
      expenses: [],
      categories: [],
      rates: [],
      prices,
      charges: [],
      boxes: [],
      producerName: (id) => id,
      lead: (id) => id,
      userName: () => "",
      week: W,
      donations: [
        {
          customerId: "osga",
          note: "OSGA convention 2026",
          costCents: BigInt(56160),
          missing: 0,
          boxes: donatedBoxes({
            boxes: [{ id: "b1", product_id: "shanks", weight: "80", serial: "2634110999", lot: "L1", pack_date: "2026-12-14" }],
            lines: [{ product_id: "shanks", price: "7.80", price_unit: "lb" }],
            lead: (id) => id,
            date: "2026-12-15",
            prices,
            rates: [{ effective_from: "2026-10-08", percent: "90" }],
            freezerOut: new Map(),
          }).boxes,
        },
      ],
    });
    const donated = d.find((l) => l.key === "donated")!;
    expect(donated.amount).toBe("$1,569.35");
    expect(donated.items[0].label).toBe("Donated to OSGA");
    expect(donated.items[0].math?.join(" ")).toContain("Cost basis (freezer value): $561.60");
    expect(donated.items[0].items?.[0]?.label).toBe("shanks · serial 2634110999");
    expect(d.find((l) => l.key === "moved")!.amount).toBe(centsText(BigInt(16150 + 156935)));
    const sales = d.find((l) => l.key === "income")!;
    expect(JSON.stringify(sales)).not.toContain("OSGA");
  });

  it("P&L Trends: Sales by customer leaves it out; donated is its own figure", () => {
    const t = weekFigures({
      week: W,
      inv: 3007,
      p,
      carcass: BigInt(0),
      status: "open",
      checks: [],
      ii: projected,
      product: (id) => ({ name: id, group: "Shanks" }),
      customerName: (id) => id,
    });
    expect(t.salesDetail.map((s) => s.customer)).toEqual(["Emerson"]);
    expect(t.sales).toBe(BigInt(16150));
    expect(t.donated).toBe(BigInt(156935));
    expect(t.productMoved).toBe(BigInt(16150 + 156935));
  });
});

describe("cost basis at freezer value (Lucas, 12/15/26)", () => {
  const rates = [
    { effective_from: "2026-01-01", percent: "80" },
    { effective_from: "2026-10-08", percent: "90" },
  ];
  it("uses the percent on the date", () => {
    expect(freezerPercentOn(rates, "2026-12-15")).toBe("90");
    expect(freezerPercentOn(rates, "2026-06-01")).toBe("80");
    expect(freezerPercentOn(rates, "2025-12-31")).toBeNull();
  });
  it("a fresh box: weight × default price × percent, to the cent", () => {
    // 41 lb × 10.85 × 90% = 400.365 → $400.37
    expect(boxCost({ weight: "41", priceUnit: "lb", defaultPrice: "10.85", percent: "90" })).toMatchObject({ cents: BigInt(40037), from: "fresh" });
  });
  it("a box from the freezer: the value it went in at", () => {
    expect(boxCost({ weight: "8.1", priceUnit: "lb", defaultPrice: "7.80", percent: "90", freezerCents: BigInt(5686) })).toMatchObject({
      cents: BigInt(5686),
      from: "freezer",
    });
  });
  it("adds the boxes up, freezer and fresh, and counts the ones it can't value", () => {
    const r = donatedBoxes({
      boxes: [
        { id: "f1", product_id: "shanks", weight: "8.1", serial: "1", lot: null, pack_date: "2026-11-02" },
        { id: "n1", product_id: "shanks", weight: "10", serial: "2", lot: null, pack_date: "2026-12-14" },
        { id: "x1", product_id: "mystery", weight: "5", serial: "3", lot: null, pack_date: "2026-12-14" },
      ],
      lines: [
        { product_id: "shanks", price: "7.80", price_unit: "lb" },
        { product_id: "mystery", price: null, price_unit: "lb" },
      ],
      lead: (id) => id,
      date: "2026-12-15",
      prices,
      rates,
      freezerOut: new Map([["f1", BigInt(5686)]]),
    });
    // 56.86 (freezer) + 10 × 7.80 × 90% = 70.20
    expect(r.costCents).toBe(BigInt(5686 + 7020));
    expect(r.missing).toBe(1);
    expect(r.boxes.find((b) => b.id === "n1")!.valueCents).toBe(BigInt(7800));
  });
});

describe("QuickBooks lines: a donation goes in at $0 (Lucas, 12/15/26)", () => {
  it("adds a Donated, no charge line taking the lines to $0", () => {
    const inv: IssuedInvoice = {
      number: "3007-OSGA-D",
      customer: "OSGA",
      invoiceDate: "2026-12-15",
      dueDate: "2026-12-15",
      termsDays: 0,
      memo: "",
      totalCents: BigInt(0),
      paidCents: BigInt(0),
      status: "Donation, finalized",
      donatedCents: BigInt(62400),
      lines: [{ kind: "packed", item: "Hind Shanks", description: "Hind Shanks", quantity: "80", rate: "7.80", grossCents: BigInt(62400), discountCents: BigInt(0), discountText: "" }],
    };
    const t = quickbooksLinesTable([inv]);
    expect(t.rows.map((r) => [r[6], r[10]])).toEqual([
      ["Hind Shanks", "624.00"],
      ["Donated, no charge", "-624.00"],
    ]);
  });
});
