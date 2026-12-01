import { describe, expect, it } from "vitest";
import {
  changeGroups,
  customerPeriods,
  customersWithOwnPrices,
  eventReason,
  linesByPrice,
  mismatchedLines,
  priceEvents,
  priceValue,
  type HistoryRow,
  type ReportLine,
} from "./priceHistory";
import type { PriceRow } from "./prices";

const price = (
  id: string,
  product_id: string,
  customer_id: string | null,
  p: number | string,
  effective_from: string,
  more: Partial<PriceRow> = {},
): PriceRow => ({ id, product_id, customer_id, price: p, effective_from, note: "", ...more });

const hist = (r: PriceRow): HistoryRow => ({ ...r, key: r.product_id, value: priceValue(r.price) });

// Like the live data on 11/30/26: opening prices 10/8, Lucas's 11/26 repricing.
const prices: PriceRow[] = [
  price("d1", "sirloin", null, "12.9000", "2026-10-08"),
  price("d2", "sirloin", null, "13.5000", "2026-11-26", { reason: "Kathy repricing" }),
  price("n1", "sirloin", "newport", "11.0000", "2026-10-08"),
  price("p1", "sirloin", "pcc", "13.5000", "2026-10-08"),
  price("t1", "tongue", null, "9.8000", "2026-11-01"),
  price("t2", "tongue", null, "9.8000", "2026-11-26"),
  price("pt", "tongue", "pcc", "9.8000", "2026-10-08"),
  price("b1", "breast", null, "5.0000", "2026-11-30"),
];

describe("priceValue", () => {
  it("is the same for one price written different ways", () => {
    expect(priceValue(13.5)).toBe(priceValue("13.5000"));
    expect(priceValue("13.50")).not.toBe(priceValue("13.55"));
  });
});

describe("priceEvents", () => {
  const events = priceEvents(prices.map(hist));
  const ids = events.map((e) => `${e.kind}:${e.row.id}`);

  it("labels a product's first prices as opening, newest first", () => {
    expect(ids).toEqual([
      "opening:b1", // Lamb Breast, added 11/30: its first price is its opening price.
      "new:d2",
      "new:t1", // Tongue's default starts 11/1, after its PCC price: new, not opening.
      "opening:d1",
      "opening:n1",
      "opening:p1",
      "opening:pt",
    ]);
    // Tongue's 11/26 default is the same $9.80 as before: not shown.
    expect(ids).not.toContain("new:t2");
  });

  it("shows an ended customer price the day after, unless a new one starts then", () => {
    const ended = priceEvents(
      [
        price("n1", "sirloin", "newport", 11, "2026-10-08", { ends_on: "2026-11-30" }),
        price("k1", "sirloin", "keycity", 12, "2026-10-08", { ends_on: "2026-11-25" }),
        price("k2", "sirloin", "keycity", 12.5, "2026-11-26"),
      ].map(hist),
    );
    expect(ended.filter((e) => e.kind === "ended").map((e) => [e.row.id, e.effective])).toEqual([["n1", "2026-12-01"]]);
  });

  it("shows the same price again after an ended one", () => {
    const again = priceEvents(
      [
        price("n1", "sirloin", "newport", 11, "2026-10-08", { ends_on: "2026-10-31" }),
        price("n2", "sirloin", "newport", 11, "2026-11-15"),
      ].map(hist),
    );
    expect(again.map((e) => `${e.kind}:${e.row.id}`)).toEqual(["new:n2", "ended:n1", "opening:n1"]);
  });
});

describe("changeGroups", () => {
  it("groups by start date and reason, with plain names when no reason was typed", () => {
    const groups = changeGroups(priceEvents(prices.map(hist)));
    expect(groups.map((g) => [g.effective, g.reason, g.events.length])).toEqual([
      ["2026-11-30", "Opening price", 1],
      ["2026-11-26", "Kathy repricing", 1],
      ["2026-11-01", "No reason given", 1],
      ["2026-10-08", "Opening price", 4],
    ]);
  });
  it("names an ended price", () => {
    const [e] = priceEvents([hist(price("n1", "sirloin", "newport", 11, "2026-10-08", { ends_on: "2026-11-30" }))]).filter(
      (x) => x.kind === "ended",
    );
    expect(eventReason(e)).toBe("Customer price ended");
  });
});

describe("customersWithOwnPrices", () => {
  it("lists customers with a price of their own on the date, not ended ones", () => {
    const list = [...prices, price("e1", "sirloin", "emerson", 14, "2026-10-08", { ends_on: "2026-11-01" })];
    expect(customersWithOwnPrices(list, ["sirloin", "tongue"], "2026-11-30").sort()).toEqual(["newport", "pcc"]);
    expect(customersWithOwnPrices(list, ["sirloin"], "2026-10-15").sort()).toEqual(["emerson", "newport", "pcc"]);
  });
});

describe("customerPeriods", () => {
  it("answers what Newport paid for sirloin, and when", () => {
    const list = [...prices.filter((p) => p.id !== "n1"), price("n1", "sirloin", "newport", 11, "2026-10-08", { ends_on: "2026-11-30" })];
    expect(customerPeriods(list, "sirloin", "newport", null, "2026-12-05").map((p) => [p.from, p.to, p.row?.id])).toEqual([
      ["2026-12-01", null, "d2"],
      ["2026-10-08", "2026-11-30", "n1"],
    ]);
  });
  it("uses the chain's price for a store, and skips a repeat of the same price", () => {
    expect(customerPeriods(prices, "tongue", "pcc10", "pcc", "2026-12-05").map((p) => [p.from, p.to, p.row?.id])).toEqual([
      ["2026-10-08", null, "pt"],
    ]);
    expect(customerPeriods(prices, "tongue", "keycity", null, "2026-12-05").map((p) => [p.from, p.to, p.row?.id])).toEqual([
      ["2026-11-01", null, "t1"],
    ]);
  });
  it("stops at today", () => {
    expect(customerPeriods(prices, "sirloin", "keycity", null, "2026-11-20").map((p) => p.row?.id)).toEqual(["d1"]);
  });
});

describe("invoice lines", () => {
  const line = (status: string, line_price: string | null, list_price: string | null, product_id = "sirloin"): ReportLine => ({
    invoice_id: "i",
    number: "3004-NEWP",
    status,
    invoice_date: "2026-11-23",
    customer_id: "newport",
    product_id,
    kind: "packed",
    line_price,
    list_price,
  });
  const lines = [
    line("sent", "11.0000", "11.0000"),
    line("draft", null, "11.0000"),
    line("draft", null, "13.5000"),
    line("finalized", "12.0000", "11.0000"),
    line("draft", null, null),
    line("sent", "9.8000", "9.8000", "tongue"),
  ];
  it("counts lines at each price, finalized and drafts apart", () => {
    expect(linesByPrice(lines, "sirloin")).toEqual([
      { price: "13.5000", finalized: 0, draft: 1 },
      { price: "12.0000", finalized: 1, draft: 0 },
      { price: "11.0000", finalized: 1, draft: 1 },
      { price: null, finalized: 0, draft: 1 },
    ]);
  });
  it("lists lines whose own price isn't the price list's", () => {
    expect(mismatchedLines(lines).map((l) => l.line_price)).toEqual(["12.0000"]);
  });
});
