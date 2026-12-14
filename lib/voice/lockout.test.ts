import { describe, expect, it } from "vitest";
import { callUsedUp, minutesLeft, numberLockedUntil } from "./lockout";

const t = (min: number) => new Date(Date.UTC(2026, 11, 13, 18, 0) + min * 60_000);

describe("PIN lockout", () => {
  it("locks a number for 15 minutes after 5 wrong tries within 15 minutes", () => {
    const fails = [0, 1, 2, 3, 4].map((m) => t(m));
    expect(numberLockedUntil(fails.slice(0, 4), null, t(5))).toBeNull();
    expect(numberLockedUntil(fails, null, t(5))?.toISOString()).toBe(t(19).toISOString());
    expect(numberLockedUntil(fails, null, t(18.9))).not.toBeNull();
    expect(numberLockedUntil(fails, null, t(19))).toBeNull();
  });

  it("doesn't lock when the 5 tries are spread over more than 15 minutes", () => {
    const fails = [0, 4, 8, 12, 16].map((m) => t(m));
    expect(numberLockedUntil(fails, null, t(16.5))).toBeNull();
  });

  it("an admin unlock wipes the earlier tries", () => {
    const fails = [0, 1, 2, 3, 4].map((m) => t(m));
    expect(numberLockedUntil(fails, t(6), t(7))).toBeNull();
    expect(numberLockedUntil([...fails, t(8)], t(6), t(9))).toBeNull();
  });

  it("ends the call after 3 wrong tries", () => {
    expect(callUsedUp(2)).toBe(false);
    expect(callUsedUp(3)).toBe(true);
    expect(minutesLeft(t(10), t(0))).toBe("about 10 minutes");
    expect(minutesLeft(t(0.2), t(0))).toBe("about a minute");
  });
});
