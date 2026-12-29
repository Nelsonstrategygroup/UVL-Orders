// The ten-week trend's and What's missing's routes give nothing to someone who can't see P&L Trends
// (Chris, once it's Owners only): not the figures, the PDF or the CSV.
import { beforeEach, describe, expect, it, vi } from "vitest";

const access = vi.hoisted(() => ({ show: false }));
const db = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/pnl/trendsAccess", () => ({ getTrendsAccess: async () => access }));
vi.mock("@/lib/supabase/server", () => ({ createClient: db }));

import { GET } from "@/app/api/pnl-trends/ten-weeks/route";
import { GET as missing } from "@/app/api/pnl-trends/whats-missing/route";

describe("ten-week trend route", () => {
  beforeEach(() => db.mockReset());
  it.each(["", "?saved=1", "?as=pdf", "?as=csv"])("refuses %s before reading anything", async (q) => {
    const res = await GET(new Request(`http://localhost/api/pnl-trends/ten-weeks${q}`));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Profit trends aren't available for your account." });
    expect(db).not.toHaveBeenCalled();
  });
});

describe("What's missing route", () => {
  beforeEach(() => db.mockReset());
  it.each(["", "?as=pdf"])("refuses %s before reading anything", async (q) => {
    const res = await missing(new Request(`http://localhost/api/pnl-trends/whats-missing${q}`));
    expect(res.status).toBe(403);
    expect(db).not.toHaveBeenCalled();
  });
});
