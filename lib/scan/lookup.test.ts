import { describe, expect, it } from "vitest";
import { COPY_DAYS, lookInTime, needsLookup, notCheckedNote, olderThanCopy } from "./lookup";

const today = "2026-12-29";
const never = () => new Promise<null>(() => undefined);

describe("asking the server about a label the phone doesn't know (12/29/26)", () => {
  it("a box packed today never waits; nor does one in the freezer, or one with no serial", () => {
    expect(needsLookup({ serial: "1", packDate: today }, { today, inFreezer: false })).toBe(false);
    expect(needsLookup({ serial: "1", packDate: "2026-06-12" }, { today, inFreezer: true })).toBe(false);
    expect(needsLookup({ serial: null, packDate: "2026-06-12" }, { today, inFreezer: false })).toBe(false);
  });

  it("any other box does, whatever its age, and one with no pack date", () => {
    for (const packDate of ["2026-12-28", "2026-10-27", "2026-06-12", null]) expect(needsLookup({ serial: "1", packDate }, { today, inFreezer: false })).toBe(true);
  });

  it("gives the server's answer: the box, or none", async () => {
    expect(await lookInTime(true, async () => "box")).toEqual({ checked: true, found: "box" });
    expect(await lookInTime(true, async () => null)).toEqual({ checked: true, found: null });
  });

  it("no signal: doesn't ask at all", async () => {
    let asked = 0;
    expect(await lookInTime(false, async () => ++asked)).toEqual({ checked: false });
    expect(asked).toBe(0);
  });

  it("slow or failed: carries on, and lets go of the request", async () => {
    let signal: AbortSignal | undefined;
    const t = Date.now();
    expect(
      await lookInTime(true, (s) => {
        signal = s;
        return never();
      }, 30),
    ).toEqual({ checked: false });
    expect(Date.now() - t).toBeLessThan(1000);
    expect(signal?.aborted).toBe(true);
    expect(await lookInTime(true, () => Promise.reject(new Error("Failed to fetch")))).toEqual({ checked: false });
  });

  it("not checked: says so only for a box older than the phone's copy", () => {
    expect(COPY_DAYS).toBe(120);
    expect([olderThanCopy("2026-08-31", today), olderThanCopy("2026-08-30", today), olderThanCopy(null, today)]).toEqual([false, true, false]);
    expect(notCheckedNote("2026-10-27", today)).toBeNull();
    expect(notCheckedNote("2026-06-12", today)).toMatch(/couldn't check if it shipped before.*scan it again when there's signal and tap Return to inventory/);
  });
});
