import { describe, expect, it } from "vitest";
import { findCustomers, type MatchCustomer } from "./customerMatch";
import { digitsFromWords, joinSpelled, numberWords, spokenQty } from "./words";
import { resolveWeek } from "./weekRef";

const PCC = "pcc";
const stores: [string, string][] = [
  ["#05 View Ridge", "PCC05"], ["#09 Green Lake", "PCC09"], ["#14 GL Village", "PCC14"], ["#18 Ballard", "PCC18"],
  ["#22 Madison Valley", "PCC22"], ["#23 Kirkland", "PCC23"],
];
const ALL: MatchCustomer[] = [
  { id: PCC, name: "PCC", parent_customer_id: null, active: true },
  ...stores.map(([name, code], i) => ({ id: `s${i}`, name, parent_customer_id: PCC, active: true, code })),
  { id: "pt", name: "Port Townsend", parent_customer_id: null, active: true, code: "PTWN" },
  { id: "em", name: "Emerson", parent_customer_id: null, active: true },
  { id: "kc", name: "Key City", parent_customer_id: null, active: true },
  { id: "old", name: "Better Beef", parent_customer_id: null, active: false },
];
const names = (q: string) => findCustomers(q, ALL).map((h) => h.name);

describe("find_customer", () => {
  it("finds PCC Kirkland said letter by letter, or by store number (12/5 test 1)", () => {
    expect(names("p c c kirkland")).toEqual(["PCC #23 Kirkland"]);
    expect(names("PCC store twenty three")).toEqual(["PCC #23 Kirkland"]);
    expect(names("PCC 23")).toEqual(["PCC #23 Kirkland"]);
    expect(names("store number twenty-three")).toEqual(["PCC #23 Kirkland"]);
    expect(names("P.C.C. Kirkland")).toEqual(["PCC #23 Kirkland"]);
  });

  it("finds other locations by name and spoken store numbers with a zero", () => {
    expect(names("Port Townsend")).toEqual(["Port Townsend"]);
    expect(names("port")).toEqual(["Port Townsend"]);
    expect(names("PCC oh nine")).toEqual(["PCC #09 Green Lake"]);
    expect(names("green lake")).toEqual(["PCC #09 Green Lake", "PCC #14 GL Village"].slice(0, 1));
    expect(findCustomers("kirkland", ALL)[0]).toEqual({ location_id: "s5", name: "PCC #23 Kirkland", chain: "PCC" });
  });

  it("returns nothing rather than guessing; never a chain whose stores order, or a customer turned off", () => {
    expect(names("Safeway")).toEqual([]);
    expect(names("PCC")).toEqual([]);
    expect(names("Better Beef")).toEqual([]);
    expect(names("")).toEqual([]);
  });
});

describe("spoken words", () => {
  it("numbers both ways", () => {
    expect(numberWords(12)).toBe("twelve");
    expect(numberWords(23)).toBe("twenty-three");
    expect(numberWords(140)).toBe("one hundred forty");
    expect(numberWords(2.5)).toBe("two and a half");
    expect(numberWords(1.37)).toBe("1.37");
    expect(digitsFromWords("store twenty three")).toBe("store 23");
    expect(digitsFromWords("a dozen racks")).toBe("12 racks");
    expect(joinSpelled("p c c kirkland")).toBe("pcc kirkland");
    expect(spokenQty("twelve")).toBe(12);
    expect(spokenQty("2 and a half")).toBe(2.5);
    expect(spokenQty("lots")).toBeNull();
  });
});

describe("which week", () => {
  const now = new Date("2026-12-13T20:00:00Z"); // Sunday: the week packed Mon Dec 14
  const inv = (n: number) => (n === 3006 ? "2026-12-07" : null);
  it("current, next, last, INV number, or a date", () => {
    expect(resolveWeek("current", inv, now)).toEqual({ ok: true, week: "2026-12-14" });
    expect(resolveWeek(undefined, inv, now)).toEqual({ ok: true, week: "2026-12-14" });
    expect(resolveWeek("next", inv, now)).toEqual({ ok: true, week: "2026-12-21" });
    expect(resolveWeek("last week", inv, now)).toEqual({ ok: true, week: "2026-12-07" });
    expect(resolveWeek("INV 3006", inv, now)).toEqual({ ok: true, week: "2026-12-07" });
    expect(resolveWeek(3006, inv, now)).toEqual({ ok: true, week: "2026-12-07" });
    expect(resolveWeek("3099", inv, now)).toMatchObject({ ok: false });
    expect(resolveWeek("someday", inv, now)).toMatchObject({ ok: false });
  });
});
