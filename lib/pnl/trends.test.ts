import { describe, expect, it } from "vitest";
import type { TrendWeek } from "@/lib/calc/pnlTrends";
import { fromSummaryRow, toSummaryRow, weekStatus } from "./trends";

const B = BigInt;
const week: TrendWeek = {
  week: "2026-12-07",
  inv: 3006,
  status: "open",
  draft: true,
  checks: ["2 locations packed, not finalized."],
  lambs: 84,
  carcassLb: B(389745),
  noProcessing: false,
  income: B(4249260),
  expense: B(4207813),
  net: B(41447),
  sales: B(4093559),
  otherIncome: B(0),
  freightIncome: B(9000),
  oneOffIncome: B(0),
  freezerIn: B(144701),
  freezerOut: B(-5),
  netFreezer: B(144706),
  // Donated product (12/14/26): not income; moved = sales + freight + donated.
  donated: B(12345),
  productMoved: B(4093559 + 9000 + 12345),
  lines: [
    { key: "sales", name: "Sales (invoices)", side: "income", bar: "sales", freezer: false, cents: B(4093559) },
    { key: "adj:income", name: "Adjustments to income", side: "income", bar: "adjustments", freezer: false, cents: B(-5) },
  ],
  salesDetail: [{ customerId: "c1", customer: "PCC Fremont", chainId: "pcc", group: "Racks", productId: "rack", product: "Rack", lb: B(4050), cents: B(100000) }],
};

describe("pnl_week_summaries rows", () => {
  it("round-trip to the cent, negatives and all", () => {
    const row = toSummaryRow(week);
    expect(row).toMatchObject({ week_id: "2026-12-07", invoice_number: "3006", income: "42492.60", net: "414.47", freezer_out: "-0.05", carcass_lb: "3897.45", source: "live" });
    expect(fromSummaryRow(row)).toEqual(week);
  });
  it("a week with no net yet saves null", () => {
    const row = toSummaryRow({ ...week, expense: null, net: null });
    expect(row.net).toBeNull();
    expect(fromSummaryRow(row).net).toBeNull();
  });
  it("status as the Weekly P&L shows it", () => {
    expect(weekStatus({ closed: null, reviews: [] })).toBe("open");
    expect(weekStatus({ closed: null, reviews: [{ user_id: "u", name: "Kathy", reviewed_at: "" }] })).toBe("reviewed");
    expect(weekStatus({ closed: { week_id: "w" } as never, reviews: [] })).toBe("closed");
  });
});
