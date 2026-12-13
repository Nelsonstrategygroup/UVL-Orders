import { describe, expect, test } from "vitest";
import { assignPulls, boxContents, byPullOrder, lineKey, pullText, pullsToSave, shortText, type PullBox, type SavedPull } from "./freezerPull";

const box = (id: string, o: Partial<PullBox> = {}): PullBox => ({
  id,
  product_id: "racks",
  gtin: "10000000000001",
  serial: id.toUpperCase(),
  lot: null,
  pack_date: null,
  added_on: "2026-12-07",
  weight_lb: 30,
  qty: 12,
  qty_left: 12,
  count_in_box: 12,
  ...o,
});
const unitOf = (p: string) => (p === "ground" ? "lb" : "each");

describe("oldest first", () => {
  test("pack date, then date in, then serial; no pack date last", () => {
    const list = [
      box("c", { pack_date: null, added_on: "2026-11-01" }),
      box("b", { pack_date: "2026-10-19", added_on: "2026-12-07", serial: "2" }),
      box("a", { pack_date: "2026-10-19", added_on: "2026-12-07", serial: "1" }),
      box("d", { pack_date: "2026-10-19", added_on: "2026-11-30", serial: "9" }),
      box("e", { pack_date: "2026-09-09" }),
    ].sort(byPullOrder);
    expect(list.map((b) => b.id)).toEqual(["e", "d", "a", "b", "c"]);
  });

  test("what's in a box: pounds left, or the count (less any taken out); null when not counted", () => {
    expect(boxContents(box("a", { qty: 40, qty_left: 40 }), "lb")).toBe(40);
    expect(boxContents(box("a", { qty: 12, qty_left: 6, count_in_box: 12 }), "each")).toBe(6);
    expect(boxContents(box("a", { count_in_box: null }), "each")).toBeNull();
  });
});

describe("assigning boxes to lines", () => {
  const stock = [
    box("new", { pack_date: "2026-12-07", count_in_box: 12 }),
    box("old", { pack_date: "2026-10-19", count_in_box: 6 }),
    box("mid", { pack_date: "2026-11-09", count_in_box: 8 }),
  ];

  test("the oldest boxes go first, until the line is covered; the next line gets the next oldest", () => {
    const r = assignPulls(
      [
        { orderId: "o1", productId: "racks", customer: "Emerson", need: 10 },
        { orderId: "o2", productId: "racks", customer: "PCC", need: 5 },
      ],
      stock,
      [],
      unitOf,
    );
    const a = r.get(lineKey("o1", "racks"))!;
    expect(a.pulls.map((p) => [p.box.id, p.covers])).toEqual([
      ["old", 6],
      ["mid", 4],
    ]);
    expect(a.short).toBe(0);
    expect(r.get(lineKey("o2", "racks"))!.pulls.map((p) => [p.box.id, p.covers])).toEqual([["new", 5]]);
  });

  test("not enough in the freezer: the rest is short", () => {
    const r = assignPulls([{ orderId: "o1", productId: "racks", customer: "Emerson", need: 30 }], stock, [], unitOf);
    expect(r.get(lineKey("o1", "racks"))!.short).toBe(4);
  });

  test("a box nobody counted covers the rest of the line", () => {
    const r = assignPulls(
      [{ orderId: "o1", productId: "racks", customer: "Emerson", need: 10 }],
      [box("u", { pack_date: "2026-10-01", count_in_box: null }), box("k", { pack_date: "2026-11-01" })],
      [],
      unitOf,
    );
    const a = r.get(lineKey("o1", "racks"))!;
    expect(a.pulls.map((p) => [p.box.id, p.covers, p.uncounted])).toEqual([["u", 10, true]]);
    expect(a.short).toBe(0);
  });

  test("pound products by weight; a bulk record with no serial covers part of itself", () => {
    const bulk = box("bulk", { product_id: "ground", serial: null, qty: 200, qty_left: 200, lot: "111326", count_in_box: null });
    const r = assignPulls([{ orderId: "o1", productId: "ground", customer: "Emerson", need: 40 }], [bulk], [], unitOf);
    expect(r.get(lineKey("o1", "ground"))!.pulls.map((p) => [p.box.id, p.covers])).toEqual([["bulk", 40]]);
  });

  test("saved boxes stay, even if an older one turns up; a saved box that left the freezer is replaced and marked changed", () => {
    const saved: SavedPull[] = [
      { order_id: "o1", product_id: "racks", box_id: "mid", position: 1, gone: false, box: stock[2] },
      { order_id: "o1", product_id: "racks", box_id: "new", position: 2, gone: false, box: stock[0] },
    ];
    const kept = assignPulls([{ orderId: "o1", productId: "racks", customer: "Emerson", need: 10 }], stock, saved, unitOf).get(lineKey("o1", "racks"))!;
    expect(kept.pulls.map((p) => p.box.id)).toEqual(["mid", "new"]);
    expect(kept.changed).toBe(false);

    const gone = assignPulls(
      [{ orderId: "o1", productId: "racks", customer: "Emerson", need: 10 }],
      stock.filter((b) => b.id !== "mid"),
      [{ ...saved[0], gone: true }, saved[1]],
      unitOf,
    ).get(lineKey("o1", "racks"))!;
    expect(gone.pulls.map((p) => p.box.id)).toEqual(["new"]);
    expect(gone.changed).toBe(true);
  });

  test("a saved box packed on the order still counts after it left the freezer", () => {
    const packed = { ...stock[1], qty_left: 0 };
    const r = assignPulls(
      [{ orderId: "o1", productId: "racks", customer: "Emerson", need: 6 }],
      stock.filter((b) => b.id !== "old"),
      [{ order_id: "o1", product_id: "racks", box_id: "old", position: 1, gone: false, box: packed }],
      unitOf,
    ).get(lineKey("o1", "racks"))!;
    expect(r.pulls.map((p) => [p.box.id, p.covers])).toEqual([["old", 6]]);
    expect(r.changed).toBe(false);
  });

  test("an order made smaller keeps only the saved boxes it still needs", () => {
    const saved: SavedPull[] = [
      { order_id: "o1", product_id: "racks", box_id: "old", position: 1, gone: false, box: stock[1] },
      { order_id: "o1", product_id: "racks", box_id: "mid", position: 2, gone: false, box: stock[2] },
    ];
    const r = assignPulls([{ orderId: "o1", productId: "racks", customer: "Emerson", need: 5 }], stock, saved, unitOf).get(lineKey("o1", "racks"))!;
    expect(r.pulls.map((p) => [p.box.id, p.covers])).toEqual([["old", 5]]);
  });

  test("saved in order for save_freezer_pulls", () => {
    const r = assignPulls([{ orderId: "o1", productId: "racks", customer: "Emerson", need: 10 }], stock, [], unitOf);
    expect(pullsToSave(r)).toEqual([{ order_id: "o1", product_id: "racks", box_ids: ["old", "mid"] }]);
  });
});

describe("label text", () => {
  test("only what we have", () => {
    expect(pullText({ serial: "2629210156", pack_date: "2026-10-19", lot: "111326" })).toBe("Pull 2629210156 · packed 10/19/26 · lot 111326");
    expect(pullText({ serial: "2629210156", pack_date: "2026-10-19", lot: null })).toBe("Pull 2629210156 · packed 10/19/26");
    expect(pullText({ serial: null, pack_date: null, lot: "111326" })).toBe("Pull from freezer · lot 111326");
    expect(shortText(4, "racks")).toBe("Short: 4 racks not in freezer");
  });
});
