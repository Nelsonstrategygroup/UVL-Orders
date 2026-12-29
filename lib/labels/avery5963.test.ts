// Avery 5963 label sheets (change request 10/23/26).

import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { alignmentPdf, headingLine, labelsPdf, PAGE, parseRange, placeLabels, placeSections, slotBox, type PrintLabel } from "./avery5963";

const label = (n: number): PrintLabel => ({ number: n, name: "PCC", location: "#02 Kirkland", qty: "6", unit: "", product: "BLS Legs", boxNo: 1, boxCount: 2, boxType: "MVM" });

describe("sheet geometry", () => {
  it("position 1 is 0.15625\" from the left and 0.5\" from the top; 4\" x 2\"", () => {
    const b = slotBox(1);
    expect(b.x).toBeCloseTo(0.15625 * 72);
    expect(PAGE.h - (b.y + b.h)).toBeCloseTo(0.5 * 72);
    expect([b.w, b.h]).toEqual([288, 144]);
  });

  it("position 2 is across a 0.1875\" gap; position 10 is bottom right, no vertical gaps", () => {
    expect(slotBox(2).x).toBeCloseTo((0.15625 + 4 + 0.1875) * 72);
    const b = slotBox(10);
    expect(b.x).toBeCloseTo((0.15625 + 4 + 0.1875) * 72);
    expect(PAGE.h - (b.y + b.h)).toBeCloseTo((0.5 + 4 * 2) * 72);
    expect(slotBox(3).y + slotBox(3).h).toBeCloseTo(slotBox(1).y);
  });

  it("the printer offset moves every label (+x right, +y down)", () => {
    const b = slotBox(1, { x: 0.05, y: -0.03 });
    expect(b.x).toBeCloseTo((0.15625 + 0.05) * 72);
    expect(PAGE.h - (b.y + b.h)).toBeCloseTo((0.5 - 0.03) * 72);
  });
});

describe("start at label", () => {
  it("print selected from position 7 fills 7 to 10, then starts a new sheet at 1", () => {
    expect(placeLabels(6, 7)).toEqual([
      { page: 0, slot: 7 },
      { page: 0, slot: 8 },
      { page: 0, slot: 9 },
      { page: 0, slot: 10 },
      { page: 1, slot: 1 },
      { page: 1, slot: 2 },
    ]);
  });

  it("from position 1, twelve labels fill one sheet and two on the next", () => {
    const p = placeLabels(12, 1);
    expect(p[9]).toEqual({ page: 0, slot: 10 });
    expect(p[11]).toEqual({ page: 1, slot: 2 });
  });
});

describe("each category on its own sheets (Kathy, 11/29/26)", () => {
  it("each category starts at position 1 of a new sheet; the rest of its last sheet is blank", () => {
    const { places, headings, blanks } = placeSections([
      { name: "Legs", count: 12 },
      { name: "Shoulders", count: 0 },
      { name: "Loins", count: 3 },
      { name: "Misc", count: 10 },
    ]);
    expect(places).toHaveLength(25);
    expect(places[0]).toEqual({ page: 0, slot: 1 });
    expect(places[11]).toEqual({ page: 1, slot: 2 }); // Legs ends partway down sheet 2: positions 3 to 10 blank
    expect(places[12]).toEqual({ page: 2, slot: 1 }); // Shoulders has none: skipped, no empty page. Loins starts top left.
    expect(places[14]).toEqual({ page: 2, slot: 3 });
    expect(places[15]).toEqual({ page: 3, slot: 1 }); // Misc fills a sheet exactly: no blanks
    expect(places[24]).toEqual({ page: 3, slot: 10 });
    expect(blanks).toBe(8 + 7);
    expect(headings).toEqual([
      { page: 0, name: "Legs", pageNo: 1, pageCount: 2 },
      { page: 1, name: "Legs", pageNo: 2, pageCount: 2 },
      { page: 2, name: "Loins", pageNo: 1, pageCount: 1 },
      { page: 3, name: "Misc", pageNo: 1, pageCount: 1 },
    ]);
  });

  it("the heading sits in the top margin, off the labels: 'Legs · page 1 of 2'", () => {
    const h = headingLine({ page: 0, name: "Legs", pageNo: 1, pageCount: 2 });
    expect(h.text).toBe("Legs · page 1 of 2");
    const top = slotBox(1).y + slotBox(1).h; // top edge of the first label row
    expect(h.y - 0.207 * h.size).toBeGreaterThan(top); // descenders stay above the labels
    expect(PAGE.h - (h.y + 0.718 * h.size)).toBeGreaterThan(0.2 * 72); // clear of the paper's edge
  });

  it("the PDF has one page per category sheet, and every label once", async () => {
    const labels = Array.from({ length: 15 }, (_, i) => label(i + 1));
    const doc = await PDFDocument.load(await labelsPdf(labels, { start: 7, sections: [{ name: "Legs", count: 12 }, { name: "Loins", count: 3 }] }));
    expect(doc.getPageCount()).toBe(3);
    await expect(labelsPdf(labels, { sections: [{ name: "Legs", count: 2 }] })).rejects.toThrow();
  });
});

describe("range box", () => {
  it("reads 14-20 and single numbers", () => {
    expect([...parseRange("14-20, 25")]).toEqual([14, 15, 16, 17, 18, 19, 20, 25]);
    expect([...parseRange("3 1")].sort()).toEqual([1, 3]);
    expect(parseRange("abc").size).toBe(0);
  });
});

describe("the PDF", () => {
  it("is exactly US Letter, one page per ten labels from the start position", async () => {
    const doc = await PDFDocument.load(await labelsPdf([1, 2, 3, 4, 5].map(label), { start: 8 }));
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
  });

  it("a very long customer name still makes a PDF (it shrinks to fit)", async () => {
    const long = { ...label(1), name: "Jalapeno Honey Pepper Sticks Wholesale Distribution Company of Southern Oregon" };
    const doc = await PDFDocument.load(await labelsPdf([long]));
    expect(doc.getPageCount()).toBe(1);
  });

  it("the alignment test is one Letter page", async () => {
    const doc = await PDFDocument.load(await alignmentPdf());
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
  });
});

describe("the label layout (10/24/26)", async () => {
  // Measure with the fonts the PDF uses.
  const { PDFDocument: Doc, StandardFonts } = await import("pdf-lib");
  const { layoutLabel, LAYOUT } = await import("./avery5963");
  const doc = await Doc.create();
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const m = { bold: (t: string, s: number) => bold.widthOfTextAtSize(t, s), regular: (t: string, s: number) => regular.widthOfTextAtSize(t, s) };
  const inner = 288 - 2 * 0.18 * 72;
  const L = (over: Partial<PrintLabel>) => layoutLabel({ ...label(14), ...over }, m);

  it("customer and location print together on one bold line, at 22 pt when it fits", () => {
    const l = L({ name: "PCC", location: "#10 Issaquah" });
    expect(l.dest.map((d) => d.text)).toEqual(["PCC #10 Issaquah"]);
    expect(l.dest[0].size).toBe(22);
    expect(L({ name: "Port Townsend", location: "" }).dest.map((d) => d.text)).toEqual(["Port Townsend"]);
  });

  it("a long destination wraps to two lines (before shrinking) without overlapping the rule", () => {
    const l = L({ name: "Preservation Meat Collective", location: "Portland" });
    expect(l.dest.length).toBe(2);
    expect(l.dest[0].size).toBeGreaterThanOrEqual(14); // two lines would reach the top line (the pallet and INV#): it fits below them
    for (const d of l.dest) expect(m.bold(d.text, d.size)).toBeLessThanOrEqual(inner);
    const last = l.dest[l.dest.length - 1];
    expect(last.y + last.size * 0.207).toBeLessThan(l.ruleY); // descenders stay above the rule
    expect(l.dest[0].y - l.dest[0].size * 0.718).toBeGreaterThanOrEqual(0.18 * 72 - 0.5); // and below the top padding
  });

  it("the destination sits in the same spot on every label (just above the rule)", () => {
    expect(L({ name: "Key City", location: "" }).ruleY).toBe(L({ name: "Preservation Meat Collective", location: "Portland" }).ruleY);
  });

  it("a long product name fits in two lines inside the green band", () => {
    const l = L({ product: "Bone-In Shoulder Chops" });
    expect(l.productLines.length).toBeLessThanOrEqual(2);
    expect(l.productLines[0].size).toBeGreaterThanOrEqual(LAYOUT.productMin);
    for (const p of l.productLines) {
      expect(p.x + m.bold(p.text, p.size)).toBeLessThanOrEqual(l.band!.x + l.band!.w);
      expect(p.y - p.size * 0.718).toBeGreaterThanOrEqual(l.band!.y);
      expect(p.y).toBeLessThanOrEqual(l.band!.y + l.band!.h);
    }
    expect(l.band!.x - (l.qtyBox!.x + l.qtyBox!.w)).toBeCloseTo(0.07 * 72);
    expect(l.band!.x + l.band!.w).toBeCloseTo(288 - 0.18 * 72);
    expect([l.qtyBox!.w, l.qtyBox!.h, l.band!.h]).toEqual([0.85 * 72, 0.66 * 72, 0.66 * 72]);
  });

  it("the quantity fits its box: '10' with 'lb' underneath", () => {
    const l = L({ qty: "10", unit: "lb" });
    expect(l.qtyLines.map((q) => q.text)).toEqual(["10", "lb"]);
    for (const q of l.qtyLines) expect(m.bold(q.text, q.size)).toBeLessThanOrEqual(l.qtyBox!.w - 8 + 0.01);
  });

  it("the write-in label: a line for each of Heart, Liver, Kidney with what was ordered and Sent: ____ beside it, Box ___ of ___ (Kathy, 11/11/26)", () => {
    const writeIn = [
      { name: "Heart", ordered: "0 pk" },
      { name: "Liver", ordered: "12 pk" },
      { name: "Kidney", ordered: "8 pk" },
    ];
    const l = L({ qty: "", unit: "", product: "Heart, Liver, Kidney", boxType: "", writeIn });
    expect(l.qtyBox).toBeNull();
    expect(l.typeTag).toBeNull();
    expect(l.band!.h).toBeCloseTo(0.86 * 72);
    expect(l.band!.x + l.band!.w).toBeCloseTo(288 - 0.18 * 72);
    // Each line: the name, then "Sent:"; every one of them, ordered or not.
    expect(l.writeText.map((t) => t.text)).toEqual(["Heart", "Sent:", "Liver", "Sent:", "Kidney", "Sent:"]);
    expect(l.orderedText.map((t) => t.text)).toEqual(["ordered 0 pk", "ordered 12 pk", "ordered 8 pk"]);
    expect(l.writeBoxes).toHaveLength(3);
    for (const [i, b] of l.writeBoxes.entries()) {
      const name = l.writeText[2 * i];
      const sent = l.writeText[2 * i + 1];
      const ordered = l.orderedText[i];
      expect(b.w).toBeCloseTo(0.95 * 72); // room for a 2 to 3 digit number
      expect(b.h).toBeGreaterThanOrEqual(0.2 * 72);
      // One line, left to right: name, ordered, Sent:, the box; inside the band.
      expect(name.x + m.bold(name.text, name.size)).toBeLessThan(ordered.x);
      expect(ordered.x + m.regular(ordered.text, ordered.size)).toBeLessThan(sent.x);
      expect(sent.x + m.bold(sent.text, sent.size)).toBeLessThanOrEqual(b.x);
      expect(b.x + b.w).toBeLessThanOrEqual(l.band!.x + l.band!.w);
      expect(name.y).toBeGreaterThan(b.y);
      expect(name.y).toBeLessThan(b.y + b.h);
      expect(b.y).toBeGreaterThanOrEqual(l.band!.y);
      expect(b.y + b.h).toBeLessThanOrEqual(l.band!.y + l.band!.h);
      if (i) expect(b.y).toBeGreaterThan(l.writeBoxes[i - 1].y + l.writeBoxes[i - 1].h);
    }
    expect(l.writeText[0].size).toBeGreaterThanOrEqual(12);
    // The customer still reads large above the rule, under the pallet number and INV#.
    expect(L({ name: "PCC", location: "#10 Issaquah", writeIn, inv: "3001" }).dest[0].size).toBeGreaterThanOrEqual(16);
    expect(l.boxText.text).toBe("Box");
    expect(l.boxMore.map((t) => t.text)).toEqual(["of"]);
    expect(l.blanks).toHaveLength(2);
    expect(l.blanks[1].x + l.blanks[1].w).toBeLessThan(l.labelNo!.x);
    expect(l.boxText.y).toBeGreaterThan(l.band!.y + l.band!.h);
  });

  it("the write-in label makes a PDF", async () => {
    const doc = await PDFDocument.load(await labelsPdf([{ ...label(3), writeIn: [{ name: "Hearts", ordered: "4 pk" }] }]));
    expect(doc.getPageCount()).toBe(1);
  });

  it("the week's INV# sits alone in the top right corner, bold 12 pt, inside the padding; a blank when not set (10/31/26)", () => {
    const l = L({ inv: "3001" });
    expect(l.inv.text).toBe("INV# 3001");
    expect(l.inv.size).toBeGreaterThanOrEqual(12);
    expect(l.inv.x + l.inv.w).toBeCloseTo(288 - 0.18 * 72);
    expect(l.inv.y - l.inv.size * 0.718).toBeCloseTo(0.18 * 72);
    expect(L({ inv: null }).inv.text).toBe("INV# ______");
    // Only once: not with the label number any more.
    expect(l.labelNo!.text).not.toContain("INV");
  });

  // The longest customer and location in the system (PCC #24 Central District), and longer, on both kinds of label.
  const names: [string, string][] = [
    ["PCC", "#24 Central District"],
    ["PCC", "#22 Madison Valley"],
    ["Windy River Livestock", ""],
    ["Preservation Meat Collective", "Portland"],
    ["Jalapeno Honey Pepper Sticks Wholesale Distribution Company", "Southern Oregon"],
  ];
  const writeIn = [
    { name: "Hearts", ordered: "4 pk" },
    { name: "Livers", ordered: "4 pk" },
    { name: "Kidneys", ordered: "4 pk" },
  ];
  for (const [name, location] of names)
    for (const kind of ["box", "organs"] as const)
      it(`the INV# never touches the customer: ${name} ${location} (${kind} label)`, () => {
        const l = L({ name, location, inv: "______", ...(kind === "organs" ? { writeIn } : {}) });
        const invBox = { left: l.inv.x, top: l.inv.y - l.inv.size * 0.718, bottom: l.inv.y + l.inv.size * 0.207 };
        for (const d of l.dest) {
          const top = d.y - d.size * 0.718;
          const bottom = d.y + d.size * 0.207;
          const right = d.x + m.bold(d.text, d.size);
          const besideIt = top < invBox.bottom && bottom > invBox.top;
          if (besideIt) expect(right).toBeLessThan(invBox.left - 4);
          expect(bottom).toBeLessThan(l.ruleY);
        }
      });

  for (const [name, location] of names)
    for (const kind of ["box", "organs"] as const)
      it.each(["P3", "P12", null])(`the pallet number (%s) never touches the customer: ${name} ${location} (${kind} label)`, (pallet) => {
        const l = L({ name, location, inv: "3002", pallet, ...(kind === "organs" ? { writeIn } : {}) });
        // A number has nothing below its baseline; the blank's line does.
        const tag = { right: l.pallet.x + l.pallet.w, bottom: l.pallet.y + (pallet ? 0 : l.pallet.size * 0.15) };
        for (const d of l.dest) {
          const top = d.y - d.size * 0.718;
          // Below the pallet number, or beside it; inside the label either way.
          if (d.x < tag.right) expect(top).toBeGreaterThan(tag.bottom + 2);
          else expect(d.x).toBeGreaterThan(tag.right + 6);
          expect(d.x + m.bold(d.text, d.size)).toBeLessThanOrEqual(288 - 0.18 * 72 + 0.01);
          expect(d.y + d.size * 0.207).toBeLessThan(l.ruleY);
        }
        expect(tag.right).toBeLessThan(l.inv.x - 20);
      });

  it("the planned pallet sits top left, large and bold (12/22/26), inside the padding; none planned prints P___", () => {
    const l = L({ pallet: "P3", inv: "3002" });
    expect(l.pallet.text).toBe("P3");
    expect(l.pallet.x).toBeCloseTo(0.18 * 72);
    expect(l.pallet.y - l.pallet.size * 0.718).toBeCloseTo(0.18 * 72); // its top lines up with the INV#'s
    expect(l.pallet.size).toBe(28);
    expect(L({ pallet: null }).pallet.text).toBe("P___");
    expect(L({ pallet: "  " }).pallet.text).toBe("P___");
  });

  it("a name that fits on one line keeps its size and place", () => {
    const l = L({ name: "PCC", location: "#24 Central District", inv: "3001" });
    expect(l.dest).toHaveLength(1);
    expect(l.dest[0].size).toBe(22);
  });

  it("the red box tag and the ROLL STOCK tag don't overlap the label number", () => {
    const l = L({ number: 168, boxNo: 10, boxCount: 12, boxType: "Roll Stock", inv: "3001" });
    expect(l.boxTag).not.toBeNull();
    expect(l.boxText.text).toBe("BOX 10 OF 12");
    expect(l.typeText!.text).toBe("ROLL STOCK");
    expect(l.labelNo!.text).toBe("label 168");
    expect(l.boxTag!.x + l.boxTag!.w).toBeLessThan(l.labelNo!.x);
    expect(l.labelNo!.x + l.labelNo!.w).toBeLessThan(l.typeTag!.x);
  });

  it("a single-box label never shows the red tag", () => {
    const l = L({ boxNo: 1, boxCount: 1 });
    expect(l.boxTag).toBeNull();
    expect(l.boxText.text).toBe("Box 1 of 1");
    expect(l.boxText.size).toBe(9);
  });

  it("a label never shows a question mark: an unknown box type leaves the tag off", () => {
    const l = L({ boxType: "?" });
    expect(l.typeTag).toBeNull();
    expect(l.typeText).toBeNull();
    const all = [...l.dest, ...l.qtyLines, ...l.productLines, l.boxText, l.labelNo!].map((x) => x.text).join(" ");
    expect(all).not.toContain("?");
  });
});

describe("freezer labels (12/13/26, Option A)", async () => {
  const { PDFDocument: Doc, StandardFonts } = await import("pdf-lib");
  const { layoutLabel } = await import("./avery5963");
  const doc = await Doc.create();
  const bf = await doc.embedFont(StandardFonts.HelveticaBold);
  const rf = await doc.embedFont(StandardFonts.Helvetica);
  const measure = { bold: (t: string, s: number) => bf.widthOfTextAtSize(t, s), regular: (t: string, s: number) => rf.widthOfTextAtSize(t, s) };
  const L = (over: Partial<PrintLabel>) => layoutLabel({ ...label(14), ...over }, measure);
  const pull = "Pull 2629210156 · packed 10/19/26 · lot 111326";

  it("nothing above the bottom line moves or shrinks against a fresh label", () => {
    for (const name of ["Emerson", "PCC #24 Central District, Seattle"]) {
      const fresh = L({ name, location: "", inv: "3006", pallet: "P3" });
      const frozen = L({ name, location: "", inv: "3006", pallet: "P3", fromFreezer: true, pull });
      expect(frozen.dest).toEqual(fresh.dest);
      expect(frozen.qtyBox).toEqual(fresh.qtyBox);
      expect(frozen.band).toEqual(fresh.band);
      expect(frozen.productLines).toEqual(fresh.productLines);
      expect(frozen.inv).toEqual(fresh.inv);
      expect(frozen.pallet).toEqual(fresh.pallet);
    }
  });

  it("the box to pull sits in the top middle, clear of the pallet and INV#, and above the customer", () => {
    for (const pallet of ["P3", "P___", "P12"]) {
      const l = L({ fromFreezer: true, pull, inv: "3006", pallet, name: "PCC", location: "#24 Central District" });
      const p = l.pullLine!;
      const more = l.pullMore!;
      // Two lines beside the large pallet number, at full size.
      expect([p.text, more.text]).toEqual(["Pull 2629210156", "packed 10/19/26 · lot 111326"]);
      for (const t of [p, more]) {
        expect(t.size).toBe(7.5);
        expect(t.x).toBeGreaterThan(l.pallet.x + l.pallet.w);
        expect(t.x + measure.regular(t.text, t.size)).toBeLessThan(l.inv.x);
        for (const d of l.dest) expect(d.y - d.size * 0.718).toBeGreaterThan(t.y + 2);
      }
    }
  });

  it("a name too long to go under the pallet number: the box to pull stays on one line, above it", () => {
    const l = L({ fromFreezer: true, pull, inv: "3006", pallet: "P12", name: "Preservation Meat Collective", location: "Portland" });
    const p = l.pullLine!;
    expect(l.pullMore).toBeUndefined();
    expect(p.text).toBe(pull);
    expect(p.x).toBeGreaterThan(l.pallet.x + l.pallet.w);
    expect(p.x + measure.regular(p.text, p.size)).toBeLessThan(l.inv.x);
    for (const d of l.dest) expect(d.y - d.size * 0.718).toBeGreaterThan(p.y + 2);
  });

  it("the snowflake and PREVIOUSLY FROZEN fit between the box count and the box type, even the widest", () => {
    const l = L({ fromFreezer: true, pull, number: 168, boxNo: 10, boxCount: 12, boxType: "Roll Stock" });
    const m = l.freezerMark!;
    expect(m.text.text).toBe("PREVIOUSLY FROZEN");
    expect(m.text.size).toBeGreaterThanOrEqual(7.5);
    expect(m.cx - m.r).toBeGreaterThan(l.boxTag!.x + l.boxTag!.w);
    const end = l.labelNo ? l.labelNo.x + l.labelNo.w : m.text.x + measure.bold(m.text.text, m.text.size);
    expect(end).toBeLessThan(l.typeTag!.x);
    expect(m.r * 2).toBeLessThanOrEqual(0.21 * 72);
    // A simple label keeps its number.
    const s = L({ fromFreezer: true, pull, boxNo: 1, boxCount: 1, boxType: "MVM" });
    expect(s.labelNo?.text).toBe("label 14");
    expect(s.freezerMark!.text.size).toBe(10);
  });

  it("a short label says so where the box would be, and NOT IN FREEZER", () => {
    const l = L({ fromFreezer: true, short: "Short: 4 racks not in freezer" });
    expect(l.pullLine).toMatchObject({ text: "Short: 4 racks not in freezer", bold: true });
    expect(l.freezerMark!.text.text).toBe("NOT IN FREEZER");
  });

  it("fresh labels don't change: no edge, no snowflake, no pull line", () => {
    const l = L({});
    expect(l.edge).toBeUndefined();
    expect(l.freezerMark).toBeUndefined();
    expect(l.pullLine).toBeUndefined();
  });

  it("freezer labels make a PDF, with the Freezer pull heading", async () => {
    const pdf = await labelsPdf([{ ...label(1), fromFreezer: true, pull }, { ...label(2), fromFreezer: true, short: "Short: 2 not in freezer" }], {
      sections: [{ name: "Freezer pull · Racks", count: 2 }],
    });
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
  });

  it("a section can start part way down a sheet, and one with no name has no heading", () => {
    const { places, headings, blanks } = placeSections([
      { name: "", count: 4, start: 8 },
      { name: "Freezer pull", count: 2 },
    ]);
    expect(places).toEqual([
      { page: 0, slot: 8 },
      { page: 0, slot: 9 },
      { page: 0, slot: 10 },
      { page: 1, slot: 1 },
      { page: 2, slot: 1 },
      { page: 2, slot: 2 },
    ]);
    expect(headings).toEqual([{ page: 2, name: "Freezer pull", pageNo: 1, pageCount: 1 }]);
    expect(blanks).toBe(9 + 8);
  });
});
