import { describe, expect, it } from "vitest";
import { rollup, type SalesPiece, type TrendWeek } from "./pnlTrends";
import { OTHER_KEY, perLb, priceVolume, segments, stack, trendsRows } from "./pnlTrendsBreakdown";

const B = (n: number) => BigInt(n);
const Z = B(0);
const piece = (customer: string, chainId: string | null, group: string, product: string, cents: number, lb = 0): SalesPiece => ({
  customerId: `c-${customer}`,
  customer,
  chainId,
  group,
  productId: `p-${product}`,
  product,
  lb: B(lb),
  cents: B(cents),
});
const chainName = (id: string) => (id === "pcc" ? "PCC" : id);

function wk(week: string, pieces: SalesPiece[], net = 1000): TrendWeek {
  const sales = pieces.reduce((s, p) => s + p.cents, Z);
  return {
    week,
    inv: null,
    status: "open",
    draft: false,
    checks: [],
    lambs: 10,
    carcassLb: B(60000),
    noProcessing: false,
    income: sales,
    expense: sales - B(net),
    net: B(net),
    sales,
    otherIncome: Z,
    freightIncome: Z,
    oneOffIncome: Z,
    freezerIn: B(500),
    freezerOut: Z,
    netFreezer: B(500),
    lines: [
      { key: "sales", name: "Sales (invoices)", side: "income", bar: "sales", freezer: false, cents: sales - B(500) },
      { key: "freezer_in", name: "Into freezer", side: "income", bar: "freezer", freezer: true, cents: B(500) },
      { key: "category:x", name: "Producer pay", side: "expense", bar: "producer", freezer: false, cents: sales - B(net) },
    ],
    salesDetail: pieces,
  };
}

describe("segments", () => {
  const pieces = [
    piece("PCC Green Lake", "pcc", "Racks", "Rack", 30000, 2000),
    piece("PCC Fremont", "pcc", "Ground", "Ground 1 lb", 10000, 1500),
    piece("Newport Ave", null, "Racks", "Rack", 25000, 1500),
  ];
  it("by customer: a chain is one segment with its stores inside, biggest first", () => {
    const s = segments(pieces, "customer", chainName);
    expect(s.map((x) => [x.name, x.cents])).toEqual([
      ["PCC", B(40000)],
      ["Newport Ave", B(25000)],
    ]);
    expect(s[0].parts.map((p) => p.name)).toEqual(["PCC Green Lake", "PCC Fremont"]);
  });
  it("by group: products inside, lb added up", () => {
    const s = segments(pieces, "group", chainName);
    expect(s[0]).toMatchObject({ name: "Racks", cents: B(55000), lb: B(3500) });
    expect(s[0].parts).toHaveLength(1);
  });
});

describe("stack", () => {
  const names = ["A", "B", "C", "D", "E", "F", "G", "H"];
  const weeks = [
    wk("2026-11-02", names.map((n, i) => piece(n, null, "Racks", "Rack", (10 - i) * 1000))),
    wk("2026-11-09", names.map((n, i) => piece(n, null, "Loins", "Loin", (10 - i) * 1000))),
  ];
  const periods = rollup(weeks, "week");
  it("customers: the top 6 overall, the rest as Other customers; each period adds up to its sales", () => {
    const st = stack(periods, "customer", chainName);
    expect(st.keys.map((k) => k.name)).toEqual(["A", "B", "C", "D", "E", "F", "Other customers"]);
    expect(st.rows[0].values.get(OTHER_KEY)).toBe(B(3000 + 4000));
    for (const r of st.rows) expect([...r.values.values()].reduce((s, v) => s + v, Z)).toBe(r.total);
  });
  it("groups: every group, no Other", () => {
    expect(stack(periods, "group", chainName).keys.map((k) => k.name)).toEqual(["Loins", "Racks"]); // a tie: by name
  });
});

describe("price and volume", () => {
  it("volume at last period's $/lb, the rest is price; they add up", () => {
    // $10.00/lb on 100 lb, then 120 lb at $11.00/lb.
    const pv = priceVolume({ key: "r", name: "Racks", cents: B(132000), lb: B(12000) }, { key: "r", name: "Racks", cents: B(100000), lb: B(10000) })!;
    expect(pv.volume).toBe(B(20000));
    expect(pv.price).toBe(B(12000));
    expect(pv.volume + pv.price).toBe(pv.change);
  });
  it("nothing sold by the lb: no split", () => {
    expect(priceVolume({ key: "x", name: "x", cents: B(5), lb: Z }, { key: "x", name: "x", cents: B(5), lb: B(100) })).toBeNull();
    expect(perLb(B(1000), Z)).toBeNull();
    expect(perLb(B(1000), B(250))).toBe(B(400));
  });
});

describe("spreadsheet rows", () => {
  const periods = rollup([wk("2026-11-02", [piece("A", null, "Racks", "Rack", 10000)], 1200)], "week");
  it("one row per period: totals, per lamb, every line as a column", () => {
    const [r] = trendsRows(periods, true);
    expect(r).toMatchObject({ Period: "Nov 2", Lambs: 10, "Net profit": "12.00", "Net per lamb": "1.20", "Income: Into freezer": "5.00", "Expense: Producer pay": "88.00" });
  });
  it("freezer off: freezer lines left out, net without them", () => {
    const [r] = trendsRows(periods, false);
    expect(r["Income: Into freezer"]).toBeUndefined();
    expect(r["Net profit"]).toBe("7.00");
  });
});
