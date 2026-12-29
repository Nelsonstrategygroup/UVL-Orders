import { describe, expect, test } from "vitest";
import { addKey, GAP_MS, isScan, NO_BURST } from "./catcher";

const type = (text: string, every: number) => {
  let b = NO_BURST;
  let t = 1000;
  for (const c of text) b = addKey(b, c, (t += every));
  return { b, t };
};
const LABEL = "0110698746488816112612143201004895212634810233";

describe("telling the scanner from a person", () => {
  test("a label, fast or on a slow scanner, is a scan", () => {
    for (const ms of [2, 20, 90]) {
      const { b, t } = type(LABEL, ms);
      expect(isScan(b, t + ms), `${ms} ms`).toBe(true);
    }
  });
  test("a note, a lot or an amount typed by hand isn't", () => {
    for (const [text, ms] of [["Kathy's legs, about 40 lb", 110], ["121426", 130], ["McClendon's", 60]] as const) {
      const { b, t } = type(text, ms);
      expect(isScan(b, t + 80), text).toBe(false);
    }
  });
  test("Enter alone, or long after typing, isn't a scan", () => {
    expect(isScan(NO_BURST, 5000)).toBe(false);
    const { b, t } = type(LABEL, 5);
    expect(isScan(b, t + GAP_MS + 1)).toBe(false);
  });
  test("a scan right after typing starts over at the pause", () => {
    let { b, t } = type("40 lb", 100);
    t += GAP_MS + 50;
    for (const c of LABEL) b = addKey(b, c, (t += 5));
    expect(b.text).toBe(LABEL);
  });
});
