import { describe, expect, it } from "vitest";
import { placeSections } from "./avery5963";
import { printSections } from "./printSections";

const fresh = (category: string, n: number) => Array.from({ length: n }, () => ({ category }));
const frozen = (sub: string, n: number) => Array.from({ length: n }, () => ({ category: "Freezer pull", subCategory: sub, fromFreezer: true }));

describe("freezer labels on their own sheets (12/13/26)", () => {
  const rows = [...fresh("Legs", 12), ...fresh("Loins", 3), ...frozen("Legs", 2), ...frozen("Loins", 1)];

  it("each category on a new sheet: the freezer ones too, after every fresh one, by their own category", () => {
    expect(printSections(rows, true, 1)).toEqual([
      { name: "Legs", count: 12 },
      { name: "Loins", count: 3 },
      { name: "Freezer pull · Legs", count: 2 },
      { name: "Freezer pull · Loins", count: 1 },
    ]);
  });

  it("continuous: fresh from the start position, then the freezer ones from a new sheet, never sharing one", () => {
    const s = printSections(rows, false, 7)!;
    expect(s).toEqual([
      { name: "", count: 15, start: 7 },
      { name: "Freezer pull", count: 3 },
    ]);
    const { places, headings } = placeSections(s);
    const freshPages = new Set(places.slice(0, 15).map((p) => p.page));
    const frozenPages = new Set(places.slice(15).map((p) => p.page));
    expect([...frozenPages].some((p) => freshPages.has(p))).toBe(false);
    expect(headings.map((h) => h.name)).toEqual(["Freezer pull"]);
  });

  it("no freezer labels: as before", () => {
    expect(printSections(fresh("Legs", 3), false, 4)).toBeUndefined();
    expect(printSections(fresh("Legs", 3), true, 4)).toEqual([{ name: "Legs", count: 3 }]);
  });

  it("only freezer labels, continuous: from the start position", () => {
    expect(printSections(frozen("Racks", 2), false, 5)).toEqual([{ name: "Freezer pull", count: 2, start: 5 }]);
  });
});
