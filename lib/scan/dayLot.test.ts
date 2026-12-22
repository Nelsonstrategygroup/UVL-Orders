// The day's lot (Lucas, 12/21/26): which row counts, and the one-tap offer.

import { describe, expect, it } from "vitest";
import { currentDayLot, dayLotLog, nextDayLot, otherLotToday, type DayLotRow } from "./dayLot";
import { lotKey } from "./flow";

const DAY = "2026-12-21";
const row = (id: string, lot: string, set_at: string, over: Partial<DayLotRow> = {}): DayLotRow => ({ id, day: DAY, lot, old_lot: null, set_at, by: "Chris", ...over });

describe("the day's lot", () => {
  it("resets each morning", () => {
    expect(currentDayLot([row("a", "121126", "2026-12-14T16:00:00Z", { day: "2026-12-14" })], DAY)).toBeNull();
  });

  it("is the one set last, whatever order they arrive in", () => {
    const rows = [row("b", "121826", "2026-12-21T17:00:00Z"), row("a", "121286", "2026-12-21T16:00:00+00:00")];
    expect(currentDayLot(rows, DAY)?.lot).toBe("121826");
    expect(currentDayLot([...rows].reverse(), DAY)?.lot).toBe("121826");
  });

  it("a row still waiting on the phone and its uploaded copy count once", () => {
    expect(dayLotLog([row("a", "121826", "2026-12-21T16:00:00Z"), row("a", "121826", "2026-12-21T16:00:00Z", { by: null })], DAY)).toHaveLength(1);
  });

  it("a change keeps the old lot, and comes last even on a phone whose clock is slow", () => {
    const rows = [row("a", "121286", "2026-12-21T16:00:00.000Z")];
    const n = nextDayLot(rows, DAY, "121826", "b", new Date("2026-12-21T15:00:00Z"));
    expect(n).toMatchObject({ old_lot: "121286", lot: "121826", set_at: "2026-12-21T16:00:00.001Z" });
    expect(currentDayLot([...rows, n], DAY)?.lot).toBe("121826");
  });
});

describe("the last box of this product had another lot (12/21/26 ground lamb)", () => {
  const box = { gtin: "10698746489103", packDate: DAY };
  const key = lotKey(box.gtin, DAY);
  const day = [row("a", "121826", "2026-12-21T16:00:00Z")];

  it("offers 121626 for the next one", () => {
    expect(otherLotToday(box, DAY, day, new Map(), new Map([[key, "121626"]]))).toBe("121626");
    expect(otherLotToday(box, DAY, day, new Map([[key, "121626"]]), new Map())).toBe("121626"); // from another phone
  });

  it("stops once a box of it takes the day's lot", () => {
    expect(otherLotToday(box, DAY, day, new Map([[key, "121626"]]), new Map([[key, "121826"]]))).toBeNull();
  });

  it("doesn't offer the day's old lot after a change, or anything for a box packed another day", () => {
    const changed = [...day, row("b", "121926", "2026-12-21T17:00:00Z")];
    expect(otherLotToday(box, DAY, changed, new Map([[key, "121826"]]), new Map())).toBeNull();
    expect(otherLotToday({ ...box, packDate: "2026-12-14" }, DAY, day, new Map([[lotKey(box.gtin, "2026-12-14"), "121126"]]), new Map())).toBeNull();
  });
});
