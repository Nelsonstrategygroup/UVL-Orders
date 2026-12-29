import { describe, expect, test } from "vitest";
import { addKey, GAP_MS, LATE_MS, NO_BURST, scanned } from "./catcher";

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
      expect(scanned(b, t + ms)?.text, `${ms} ms`).toBe(LABEL);
    }
  });
  test("a note, a lot or an amount typed by hand isn't", () => {
    for (const [text, ms] of [["Kathy's legs, about 40 lb", 110], ["121426", 130], ["McClendon's", 60]] as const) {
      const { b, t } = type(text, ms);
      expect(scanned(b, t + 80), text).toBeNull();
    }
  });
  test("Enter alone, or long after, isn't a scan; a label's late Enter still is", () => {
    expect(scanned(NO_BURST, 5000)).toBeNull();
    const { b, t } = type(LABEL, 5);
    expect(scanned(b, t + GAP_MS + 1)?.text).toBe(LABEL);
    expect(scanned(b, t + LATE_MS + 1)).toBeNull();
  });
  test("a scan right after typing starts over at the pause", () => {
    let { b, t } = type("40 lb", 100);
    t += GAP_MS + 50;
    for (const c of LABEL) b = addKey(b, c, (t += 5));
    expect(b.text).toBe(LABEL);
  });
  test("a label scanned while someone was still typing: the note keeps what they typed", () => {
    const { b, t } = type("about 40 lb" + LABEL, 5);
    expect(scanned(b, t + 5)).toEqual({ text: LABEL, typed: "about 40 lb" });
  });
});
