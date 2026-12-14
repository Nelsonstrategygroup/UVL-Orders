import { describe, expect, it } from "vitest";
import { cleanPhone, cleanPin, firstName, hashPin, pinMatches, pinProblem, showPhone } from "./pin";

describe("staff phone PINs", () => {
  it("takes 4 to 6 digits", () => {
    expect(pinProblem("123")).toMatch(/4 to 6 digits/);
    expect(pinProblem("1234567")).toMatch(/4 to 6 digits/);
    expect(pinProblem("12a4")).toMatch(/4 to 6 digits/);
    expect(pinProblem("2580")).toBeNull();
    expect(pinProblem("739154")).toBeNull();
  });

  it("refuses easy PINs: repeated or counting digits", () => {
    for (const p of ["0000", "1111", "999999", "1212", "121212", "123123", "1234", "4321", "0123", "56789", "987654"]) {
      expect(pinProblem(p), p).toMatch(/too easy/);
    }
    for (const p of ["1235", "1243", "9081", "112233"]) expect(pinProblem(p), p).toBeNull();
  });

  it("reads a spoken PIN as digits", () => {
    expect(cleanPin("25 80")).toBe("2580");
    expect(cleanPin("2-5-8-0")).toBe("2580");
    expect(cleanPin(2580)).toBe("2580");
    expect(cleanPin(undefined)).toBe("");
  });

  it("hashes with a salt and checks without keeping the PIN", async () => {
    const a = await hashPin("2580");
    const b = await hashPin("2580");
    expect(a).not.toBe(b);
    expect(a).not.toContain("2580");
    expect(a.startsWith("scrypt$")).toBe(true);
    expect(await pinMatches("2580", a)).toBe(true);
    expect(await pinMatches("2581", a)).toBe(false);
    expect(await pinMatches("2580", null)).toBe(false);
    expect(await pinMatches("2580", "junk")).toBe(false);
  });

  it("reads US phone numbers", () => {
    expect(cleanPhone("+1 (541) 555-0100")).toBe("5415550100");
    expect(cleanPhone("541.555.0100")).toBe("5415550100");
    expect(cleanPhone("555-0100")).toBe("");
    expect(cleanPhone(null)).toBe("");
    expect(showPhone("5415550100")).toBe("(541) 555-0100");
    expect(firstName("Kathy Panner")).toBe("Kathy");
  });
});
