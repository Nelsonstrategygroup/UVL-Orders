import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import type { TrendLine, TrendWeek } from "../calc/pnlTrends";
import { tenWeeks } from "../calc/tenWeeks";
import { addDays } from "../dates";
import { LETTER } from "./layout";
import { tenWeeksPdf } from "./tenWeeks";

const B = (n: number) => BigInt(n);
const line = (name: string, c: number): TrendLine => ({ key: name, name, side: "expense", bar: "delivery", freezer: false, cents: B(c) });

/** Ten weeks, each with as much wrong as the worst live week, and more. */
const busy = (i: number): TrendWeek => ({
  week: addDays("2026-10-26", i * 7), inv: 3001 + i, status: "open", draft: true, lambs: 147, carcassLb: B(915900), noProcessing: false,
  checks: [
    "20 invoices not finalized: income below is projected from packed weights.",
    "2 locations with orders not packed: Emerson, Childers Meat Co..",
    "Price needed: Jalapeno Honey Pepper Sticks (PCC: #11 Fremont, PCC: #12 Redmond, PCC: #17 Burien).",
    "The carcass weights have 69 lambs; This week's lamb count is 70.",
    "Pallet EMERSON (Emerson): no truck run, and no freight carrier covers it.",
    "Pallet P4 (Newport Ave): no truck run, and no freight carrier covers it.",
    "Freezer box with no price: Lamb kabob (serial 2636210104). It's left out of the freezer lines until it has a default price.",
  ],
  income: B(17291054), expense: B(17512831), net: B(-221777), sales: B(17291054), otherIncome: B(0), freightIncome: B(0), oneOffIncome: B(0), freezerIn: B(0), freezerOut: B(0), netFreezer: B(0),
  lines: [line("Producer pay", 17512831)], salesDetail: [],
});

describe("the ten-week PDF", () => {
  it("is one Letter page with ten weeks, however much is flagged, and nothing runs off it", async () => {
    const t = tenWeeks({ weeks: Array.from({ length: 10 }, (_, i) => busy(i)), kills: [], fuelNotes: [], current: "2027-06-07" });
    expect(t.rows).toHaveLength(10);
    const { bytes, pages, end, limit } = await tenWeeksPdf(t, "2027-01-08");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getSize()).toEqual({ width: LETTER.w, height: LETTER.h });
    expect(end).toBeLessThanOrEqual(limit);
    const said = pages[0].text.join("\n");
    for (const w of ["3001", "3010", "Total", "Average", "incomplete", "Page 1 of 1"]) expect(said).toContain(w);
    expect(said).not.toContain("?");
  });
});
