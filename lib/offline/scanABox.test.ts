// Scan a box with no signal (12/29/26): what the phone shows, straight away.
import { describe, expect, test } from "vitest";
import { boxStatus, type TakenBox } from "../calc/boxStatus";
import { NO_SCAN_COPY, type FreezerBoxRow, type FreezerBundle, type ScanCopy } from "../db/freezer";
import { applyFreezerQueue } from "./freezerQueue";
import type { Action, Queued } from "./outbox";

const AT = "2026-12-28T16:00:00Z";
const box = (serial: string, lb: number, o: Partial<FreezerBoxRow> = {}): FreezerBoxRow =>
  ({ id: `b${serial}`, client_id: null, product_id: "trim", qty: 1, qty_left: 1, weight_lb: lb, count_in_box: null, gtin: "1", serial, lot: "121426", pack_date: "2026-12-14", added_on: "2026-12-14", week_id: "2026-12-14", counts_as_income: true, created_at: "2026-12-14T18:00:00Z", reason: "added_manually", source: "scan", ...o }) as FreezerBoxRow;
const FOUR = [box("1", 48.95), box("2", 37.35), box("3", 37.05), box("4", 18.35, { counts_as_income: false })];
const bundle = (scan: Partial<ScanCopy> = {}, o: Partial<FreezerBundle> = {}): FreezerBundle => ({
  products: [], gtins: [], lots: [], boxes: FOUR, onHand: { trim: 4 }, held: [], count: null, items: [], devices: [], people: {},
  scan: { ...NO_SCAN_COPY, orders: { o1: { customer: "Emerson", week: "2026-12-28" } }, ...scan }, ...o,
});
let n = 0;
const q = (a: Action): Queued => ({ seq: ++n, action: a, queuedAt: AT, tries: 0 });
const pull = (b: FreezerBoxRow): Queued => q({ type: "freezer-take", client_id: `take${b.serial}`, box: b, reason: "combined", note: "", lot: null, grind: { id: "g", into: "Ground Lamb", note: "" }, release: false, by: "Chris", at: AT });
const back = (take: TakenBox): Queued => q({ type: "freezer-put-back", client_id: `back${take.box.serial}`, take, at: AT });
const kind = (r: ReturnType<typeof applyFreezerQueue>, serial: string) => boxStatus({ gtin: "1", serial }, { boxes: r.boxes, takes: r.scan.takes, held: r.held, loose: r.scan.loose }, "2026-12-28").kind;

describe("with no signal", () => {
  test("pull four, put four back: the phone shows exactly what it did before", () => {
    const pulls = FOUR.map(pull);
    const out = applyFreezerQueue(bundle(), pulls);
    expect(out.boxes).toEqual([]);
    expect(out.onHand.trim).toBe(0);
    expect(out.scan.takes.map((t) => t.into)).toEqual(Array(4).fill("Ground Lamb"));
    expect(out.scan.grinds).toHaveLength(1);
    expect(kind(out, "1")).toBe("out");
    const again = applyFreezerQueue(bundle(), [...pulls, ...out.scan.takes.map(back)]);
    expect(again.boxes).toEqual(FOUR);
    expect(again.onHand.trim).toBe(4);
    expect(again.scan.takes).toEqual([]);
  });

  test("uploaded already, and still in the queue for a moment: counted once", () => {
    const take = applyFreezerQueue(bundle(), [pull(FOUR[0])]).scan.takes[0];
    const server = bundle({ takes: [{ ...take, id: "real" }] }, { boxes: FOUR.slice(1), onHand: { trim: 3 } });
    expect(applyFreezerQueue(server, [pull(FOUR[0])])).toMatchObject({ onHand: { trim: 3 }, scan: { takes: [{ id: "real" }] } });
    const done = applyFreezerQueue(bundle(), [back(take)]);
    expect(done.boxes).toHaveLength(4);
    expect(done.onHand.trim).toBe(4);
  });

  test("a sold box that came back is a new record, never income", () => {
    const sold = { ...applyFreezerQueue(bundle(), [pull(FOUR[0])]).scan.takes[0], reason: "sold" };
    const r = applyFreezerQueue(bundle({ takes: [sold] }, { boxes: FOUR.slice(1), onHand: { trim: 3 } }), [back(sold)]);
    expect(r.boxes.at(-1)).toMatchObject({ id: "local:back1", reason: "returned", counts_as_income: false });
    expect(kind(r, "1")).toBe("in");
  });

  test("packed on this phone, then taken off its store, then put back", () => {
    const packed = q({ type: "box", box: { client_id: "c", order_id: "o1", product_id: "trim", weight: 48.95, lot: "121426", source: "scan", gtin: "1", serial: "1", scanned_at: AT } } as unknown as Action);
    const r = applyFreezerQueue(bundle(), [packed]);
    expect(kind(r, "1")).toBe("packed");
    expect(r.held[0].customer).toBe("Emerson");
    const off = applyFreezerQueue(bundle(), [packed, q({ type: "weight-remove", order_id: "o1", client_id: "c" } as Action)]);
    expect(kind(off, "1")).toBe("in");
    expect(off.onHand.trim).toBe(4);
  });

  test("a freezer box in Not assigned goes back as its own record", () => {
    const take: TakenBox = { ...applyFreezerQueue(bundle(), [pull(FOUR[3])]).scan.takes[0], id: "t", reason: "packed", packing_weight_id: "w" };
    const loose = { weightId: "w", clientId: null, gtin: "1", serial: "4", productId: "trim", weight: 18.35, lot: null, packDate: null, caseNo: null, week: "2026-12-28", at: AT };
    const b = bundle({ takes: [take], loose: [loose] }, { boxes: FOUR.slice(0, 3), onHand: { trim: 3 } });
    expect(kind(applyFreezerQueue(b, []), "4")).toBe("loose");
    const r = applyFreezerQueue(b, [q({ type: "box-to-freezer", weight_id: "w", box: { client_id: "z", product_id: "trim", qty: 1 } } as unknown as Action)]);
    expect(r.boxes).toHaveLength(4);
    expect(r.boxes.at(-1)).toMatchObject({ id: "b4", counts_as_income: false });
  });

  test("a phone's older copy, from before this, still opens", () => {
    const old = bundle();
    delete old.scan;
    expect(applyFreezerQueue(old, []).scan).toEqual(NO_SCAN_COPY);
  });
});
