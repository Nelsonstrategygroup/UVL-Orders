import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { assignPulls, type PullBox } from "@/lib/calc/freezerPull";
import { freezerPickListPdf, pickGroups } from "./freezerPickList";
import { previouslyFrozenPdf } from "./avery5963";

const box = (id: string, o: Partial<PullBox>): PullBox => ({
  id, product_id: "racks", gtin: "1", serial: id, lot: null, pack_date: null, added_on: "2026-12-07", weight_lb: 30, qty: 12, qty_left: 12, count_in_box: 6, ...o,
});
const products = new Map([
  ["racks", { name: "Racks", unit: "each", sort: 2 }],
  ["ground", { name: "Ground Lamb 5 lb", unit: "lb", sort: 1, lb_per_unit: null }],
]);

describe("freezer pick list", () => {
  const stock = [
    box("2629210156", { pack_date: "2026-10-19", added_on: "2026-12-07", weight_lb: 25.65 }),
    box("2633410114", { pack_date: "2026-11-30", added_on: "2026-11-30" }),
    box("bulk", { product_id: "ground", serial: null, lot: "111326", qty: 200, qty_left: 200, count_in_box: null, added_on: "2026-11-17", weight_lb: 200 }),
  ];
  const pulls = assignPulls(
    [
      { orderId: "o1", productId: "ground", customer: "Emerson", need: 40 },
      { orderId: "o1", productId: "racks", customer: "Emerson", need: 14 },
    ],
    stock,
    [],
    (p) => (p === "ground" ? "lb" : "each"),
  );
  const groups = pickGroups(pulls, () => "Emerson", products);

  it("groups by product, oldest box first, with the shortfall last", () => {
    expect(groups.map((g) => g.product)).toEqual(["Ground Lamb 5 lb", "Racks"]);
    expect(groups[1].lines.map((l) => l.box?.serial ?? l.short)).toEqual(["2629210156", "2633410114", "Short: 2 not in freezer"]);
  });

  it("prints the INV#, each box's details and days in the freezer; only what's known", async () => {
    const { bytes, pages } = await freezerPickListPdf({ week: "2026-12-14", inv: "3006", today: "2026-12-13", groups });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    const t = pages[0];
    expect(t).toContain("INV# 3006");
    expect(t).toEqual(expect.arrayContaining(["2629210156", "25.65", "10/19/26", "6", "Short: 2 not in freezer"]));
    // The record with no barcode: its lot and the pounds this order takes, pack date not recorded.
    expect(t).toEqual(expect.arrayContaining(["111326", "40", "not recorded", "26"]));
  });
});

describe("Previously Frozen labels", () => {
  it("fills from a start position and goes on to the next sheet", async () => {
    const doc = await PDFDocument.load(await previouslyFrozenPdf(12, 4));
    expect(doc.getPageCount()).toBe(2);
  });
});

describe("freezer pick list, pack products", () => {
  it("a record with no barcode shows the pounds this order takes, from the pounds per pack", async () => {
    const stock = [box("bulk", { product_id: "g5", serial: null, lot: "111326", qty: 40, qty_left: 40, count_in_box: null, weight_lb: 200 })];
    const pulls = assignPulls([{ orderId: "o1", productId: "g5", customer: "Emerson", need: 8 }], stock, [], () => "pack");
    const groups = pickGroups(pulls, () => "Emerson", new Map([["g5", { name: "Ground Lamb 5 lb", unit: "pack", sort: 1, lb_per_unit: 5 }]]));
    const { pages } = await freezerPickListPdf({ week: "2026-12-14", inv: null, today: "2026-12-13", groups });
    expect(pages[0]).toEqual(expect.arrayContaining(["40", "111326", "not recorded"]));
  });
});

describe("Previously Frozen frame", () => {
  it("the snowflake and words fit inside the frame with room to spare", async () => {
    const { PDFDocument: D, StandardFonts } = await import("pdf-lib");
    const { PF_FRAME, PF_ROOM } = await import("./avery5963");
    const bold = await (await D.create()).embedFont(StandardFonts.HelveticaBold);
    const inside = 288 - 2 * (PF_FRAME.inset + PF_FRAME.width / 2);
    const group = 2 * 24 + 12 + bold.widthOfTextAtSize("Previously", 32);
    expect(group).toBeLessThanOrEqual(PF_ROOM);
    expect((inside - group) / 2).toBeGreaterThanOrEqual(10);
  });
});
