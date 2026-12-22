import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { describe, expect, test } from "vitest";
import type { CheckOffColumn, CheckOffDoc } from "../calc/shippingDocs";
import { checkOffExcelName, checkOffXlsx } from "../checkOffXlsx";
import type { ShipContext } from "../db/shippingDocs";
import { drawCheckOff } from "./checkOff";
import { PdfWriter } from "./layout";

const ctx: ShipContext = { week: "2026-12-07", inv: "3006", company: "Umpqua Valley Lamb", shipFrom: "", contacts: [{ name: "Adele", phone: "555-0100", email: "" }], routeColor: new Map() };
const sum = (l: (number | null)[]) => Math.round(l.reduce<number>((s, x) => s + (x ?? 0), 0) * 100) / 100;
const col = (n: number, cases: number): CheckOffColumn => {
  const weights = Array.from({ length: cases }, (_, i) => Math.round((40 - i * 0.55 + n / 100) * 100) / 100);
  return { customerId: `s${n}`, storeNumber: String(n).padStart(2, "0"), store: "Central District", weights, lb: sum(weights) };
};
/** Pallets of stores, each given as its number of cases. */
function sheet(pallets: number[][], otherCases = 0): CheckOffDoc {
  let n = 0;
  const groups = pallets.map((p, i) => {
    const columns = p.map((c) => col(++n, c));
    return { palletId: `P${i + 1}`, tag: `P${i + 1}`, n: i + 1, of: pallets.length, columns, cases: p.reduce((a, b) => a + b, 0), lb: sum(columns.map((c) => c.lb)), otherCases: i ? 0 : otherCases };
  });
  return {
    kind: "check_off", key: "co:PP:PCC", routeId: "PP", routeName: "Plymouth", chainId: "PCC", chain: "PCC", shipDate: "2026-12-08", deliveryDates: ["2026-12-12"],
    stops: ["Heritage", "Peterson", "Plymouth Poultry"].map((name) => ({ name, here: false })),
    groups, cases: groups.reduce((s, g) => s + g.cases, 0), lb: sum(groups.map((g) => g.lb)), pallets: groups.length, missing: 0, offRoute: 0,
  };
}
async function draw(doc: CheckOffDoc) {
  const pdf = await PdfWriter.create("t");
  const sizes: number[] = [];
  const spy = pdf.text.bind(pdf);
  pdf.text = (s, x, top, o = {}) => {
    sizes.push(o.size ?? 10);
    // Nothing runs off the page.
    expect(top + (o.size ?? 10)).toBeLessThanOrEqual(pdf.bottom + 1);
    if (o.width != null) expect(pdf.width(s, o.size ?? 10, o.bold), s).toBeLessThanOrEqual(o.width + 0.5);
    spy(s, x, top, o);
  };
  drawCheckOff(pdf, doc, ctx);
  const file = await PDFDocument.load(await pdf.save());
  return { pages: pdf.pages.map((p) => p.text), sizes, file };
}
const weightsOf = (doc: CheckOffDoc) => doc.groups.flatMap((g) => g.columns.flatMap((c) => c.weights.map((w) => w!.toFixed(2)))).sort();
const drawn = (pages: string[][], doc: CheckOffDoc) => {
  const want = new Set(weightsOf(doc));
  return pages.flat().filter((t) => want.has(t)).sort();
};

describe("the check-off sheet's page", () => {
  test("week 3006's shape (16 stores, 17 cases in one) fits one landscape page", async () => {
    const doc = sheet([[5, 17, 12, 6, 9], [7, 6, 7, 6, 16, 7], [7, 11, 8, 10, 7]], 7);
    const { pages, sizes, file } = await draw(doc);
    expect(pages).toHaveLength(1);
    expect(file.getPage(0).getSize()).toEqual({ width: 792, height: 612 });
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(9);
    expect(drawn(pages, doc)).toEqual(weightsOf(doc));
    const text = pages[0].join(" ");
    for (const t of ["PCC check-off sheet - Inv 3006", "Ship Tue 12/8/26", "Deliver Sat 12/12/26", "Heritage > Peterson > Plymouth Poultry", "Net weight (lb) of each case. Cross off each case as you find it.", "PALLET 1 of 3", "(+ 7 non-PCC cases not listed)", "All here", "PCC total: 141 cases", "on 3 pallets", "Cases counted", "Missing / extra", "Notes", "Checked by", "Date / time", "UVL contact: Adele 555-0100"])
      expect(text).toContain(t);
    expect(text).not.toContain("$");
    // No row numbers: "1" to "17" would each be on the page more than the store numbers and box counts.
    expect(pages[0]).not.toContain("Case");
    expect(pages[0]).not.toContain("1");
  });

  test.each([18, 20, 21])("%i cases in one store still fits one page", async (n) => {
    expect((await draw(sheet([[n, 4], [6]]))).pages).toHaveLength(1);
  });

  test.each([22, 23, 24, 26, 27, 30, 45, 60])("%i cases carries on to another page, every case once", async (n) => {
    const doc = sheet([[n, 4], [6]]);
    const { pages, sizes } = await draw(doc);
    expect(pages.length).toBeGreaterThan(1);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(9);
    expect(drawn(pages, doc)).toEqual(weightsOf(doc));
    for (const p of pages) expect(p).toContain("PALLET 1 of 2");
    // Totals and the sign-off once, at the end.
    expect(pages.map((p) => p.includes("All here"))).toEqual(pages.map((_, i) => i === pages.length - 1));
  });

  test("a pallet with one store, and 18 stores on a page", async () => {
    const doc = sheet([[3], Array(17).fill(13)], 12);
    const { pages, sizes } = await draw(doc);
    expect(pages).toHaveLength(1);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(9);
  });

  test("more than 18 stores go on to the next page", async () => {
    const doc = sheet([Array(12).fill(4), Array(12).fill(5)]);
    const { pages } = await draw(doc);
    expect(pages).toHaveLength(2);
    expect(drawn(pages, doc)).toEqual(weightsOf(doc));
  });
});

describe("the check-off sheet's Excel file", () => {
  test("weights are numbers in the same layout, with the same totals", async () => {
    const doc = sheet([[2, 3], [1]], 7);
    doc.groups[1].columns[0].weights[0] = null;
    const zip = await JSZip.loadAsync(await checkOffXlsx(doc, ctx));
    const s = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    const cell = (ref: string) => new RegExp(`<c r="${ref}"[^>]*?(?:/>|>(.*?)</c>)`).exec(s)?.[1]?.replace(/<[^>]+>/g, "") ?? "";
    expect([cell("A1"), cell("B5"), cell("C5"), cell("D5"), cell("B6")]).toEqual(["PCC check-off sheet - Inv 3006", "01", "02", "03", "Central District"]);
    expect(["B7", "B8", "B9", "C7", "C8", "C9"].map(cell)).toEqual(["40.01", "39.46", "", "40.02", "39.47", "38.92"]);
    expect(cell("D7")).toBe("______");
    expect(["A4", "A7", "A8"].map(cell)).toEqual(["", "", ""]);
    expect(["A10", "B10", "C10", "A11", "B11", "C11", "A12"].map(cell)).toEqual(["Boxes", "2", "3", "lb", "79.47", "118.41", "All here"]);
    expect(cell("A14")).toContain("PCC total: 6 cases");
    expect(s).toContain('<mergeCell ref="B4:C4"/>');
    expect(s).toContain('orientation="landscape"');
    expect(s).not.toContain("$");
    expect(checkOffExcelName("3006", doc)).toBe("Inv 3006 - PCC check-off sheet - 2026-12-08.xlsx");
  });
});
