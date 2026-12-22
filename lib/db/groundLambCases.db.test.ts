// Ground lamb by the case (migration 20261227000100), on a local Postgres with
// every migration applied (PGlite): the three items, boxes counting as the
// case nearest their weight, billing at the pack item's price, freezer stock,
// and the undo.

import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const WEEK = "2099-09-21";
const cust = (n: number) => `00000000-0000-4000-8000-0000000cc0${n}0`;
const ord = (n: number) => `00000000-0000-4000-8000-0000000cd0${n}0`;
const G1 = "cp-ground-1";
const G5 = "cp-ground-5";
const C18 = "cp-ground-1-18";
const C36 = "cp-ground-1-36";
const C30 = "cp-ground-5-30";

const q = async <T>(sql: string) => (await db.query<T>(sql)).rows;

beforeAll(async () => {
  db = await migratedDb();
  // The pack items as they are live, then the migration's own item rows again (they need the pack items there).
  await db.exec(`
    delete from public.products where id in ('${C18}', '${C36}', '${C30}', '${G1}', '${G5}');
    insert into public.parts (id, name, per_lamb, unit) values ('trim', 'Trim', 5, 'lb') on conflict (id) do nothing;
    insert into public.products (id, name, unit, alt_unit, group_name, price_unit, lb_per_unit, bill_by_pack_size, sort) values
      ('${G1}', 'Ground Lamb 1 lb', 'pack', null, 'Ground and trim', 'lb', 1, true, 600),
      ('${G5}', 'Ground Lamb 5 lb', 'pack', 'lb', 'Ground and trim', 'lb', 5, true, 610);
    insert into public.product_part_uses (product_id, part_id, qty) values ('${G1}', 'trim', 1), ('${G5}', 'trim', 5);
  `);
  const mig = readFileSync("supabase/migrations/20261227000100_ground_lamb_cases.sql", "utf8").replace(/\r\n/g, "\n");
  await db.exec(mig.slice(mig.indexOf("-- The items, copied from")));
  const n = [1, 2, 3, 4, 5, 6, 7];
  await db.exec(`
    insert into public.weeks (id) values ('${WEEK}');
    insert into public.customers (id, name) values ${n.map((i) => `('${cust(i)}', 'GC store ${i}')`).join(", ")};
    insert into public.orders (id, week_id, customer_id, status) values ${n.map((i) => `('${ord(i)}', '${WEEK}', '${cust(i)}', 'ordered')`).join(", ")};
    insert into public.prices (product_id, customer_id, price, effective_from) values
      ('${G1}', null, 9.5, '2020-01-01'), ('${G5}', null, 8.75, '2020-01-01'), ('${G5}', '${cust(2)}', 8, '2020-01-01');
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

const boxes = (i: number) =>
  q<{ product_id: string; label_product_id: string | null; off_order: boolean }>(
    `select product_id, label_product_id, off_order from public.packing_weights where order_id = '${ord(i)}' order by weight`,
  );
const lines = async (i: number) =>
  (
    await q<{ product_id: string; description: string; ordered_qty: string; ordered_unit: string; boxes: number; quantity: string | null; detail: string }>(
      `select product_id, description, ordered_qty::text, ordered_unit, boxes, quantity::text, detail from public.invoice_lines_from_packing('${WEEK}', '${cust(i)}') order by product_id`,
    )
  ).map((l) => ({ ...l, quantity: l.quantity == null ? null : Number(l.quantity) }));
const price = async (p: string, i: number) => Number((await q<{ p: string }>(`select public.price_on('${p}', '${cust(i)}', '${WEEK}') p`))[0].p);

describe("the items", () => {
  test("three cases, the same meat per pound as the pack items; the pack items are hidden from new orders, still on", async () => {
    const r = await q<{ id: string; name: string; unit: string; lb: number; trim: number; group_name: string }>(
      `select p.id, p.name, p.unit, p.lb_per_unit::float lb, u.qty::float trim, p.group_name from public.products p
       join public.product_part_uses u on u.product_id = p.id where p.case_of is not null order by p.sort`,
    );
    expect(r).toEqual([
      { id: C18, name: "Ground Lamb 1 lb, 18 lb case", unit: "case", lb: 18, trim: 18, group_name: "Ground and trim" },
      { id: C36, name: "Ground Lamb 1 lb, 36 lb case", unit: "case", lb: 36, trim: 36, group_name: "Ground and trim" },
      { id: C30, name: "Ground Lamb 5 lb, 30 lb case", unit: "case", lb: 30, trim: 30, group_name: "Ground and trim" },
    ]);
    expect(await q(`select active, hide_from_orders from public.products where id in ('${G1}', '${G5}')`)).toEqual([
      { active: true, hide_from_orders: true },
      { active: true, hide_from_orders: true },
    ]);
  });

  test("one price: the pack item's, a store's own included; none can be saved on a case", async () => {
    expect(18 * (await price(C18, 1))).toBe(171);
    expect(36 * (await price(C36, 1))).toBe(342);
    expect(30 * (await price(C30, 1))).toBe(262.5);
    expect(30 * (await price(C30, 2))).toBe(240);
    await expect(db.exec(`insert into public.prices (product_id, price, effective_from) values ('${C30}', 9, '2099-01-01')`)).rejects.toThrow(/uses the price of Ground Lamb 5 lb/);
  });
});

describe("boxes and billing", () => {
  test("3 cases of 36 lb: Mohawk's 1 lb barcode counts as the case, and 3 cases bill 108 lb whatever the boxes weigh", async () => {
    await db.exec(`
      insert into public.order_lines (order_id, product_id, qty) values ('${ord(1)}', '${C36}', 3);
      insert into public.packing_weights (order_id, product_id, weight, lot) values ('${ord(1)}', '${G1}', 36.4, '1'), ('${ord(1)}', '${G1}', 36.9, '1'), ('${ord(1)}', '${G1}', 37.1, '1');
    `);
    expect(await boxes(1)).toEqual(Array(3).fill({ product_id: C36, label_product_id: G1, off_order: false }));
    expect(await lines(1)).toEqual([
      { product_id: C36, description: "Ground Lamb 1 lb, 36 lb case", ordered_qty: "3", ordered_unit: "case", boxes: 3, quantity: 108, detail: "3 cases of 36 lb" },
    ]);
  });

  test("5 lb at 30 and at 60: one case and two", async () => {
    await db.exec(`
      insert into public.order_lines (order_id, product_id, qty) values ('${ord(2)}', '${C30}', 1), ('${ord(3)}', '${C30}', 2);
      insert into public.packing_weights (order_id, product_id, weight, lot) values
        ('${ord(2)}', '${G5}', 30.35, '1'), ('${ord(3)}', '${G5}', 30.2, '1'), ('${ord(3)}', '${G5}', 30.6, '1');
    `);
    expect((await lines(2))[0]).toMatchObject({ product_id: C30, quantity: 30, detail: "1 case of 30 lb" });
    expect((await lines(3))[0]).toMatchObject({ product_id: C30, quantity: 60, detail: "2 cases of 30 lb" });
  });

  test("both 18 and 36 lb on one order: each box goes to the case nearest its weight; two of three packed bills two", async () => {
    await db.exec(`
      insert into public.order_lines (order_id, product_id, qty) values ('${ord(4)}', '${C18}', 1), ('${ord(4)}', '${C36}', 3);
      insert into public.packing_weights (order_id, product_id, weight, lot) values ('${ord(4)}', '${G1}', 18.3, '1'), ('${ord(4)}', '${G1}', 36.2, '1'), ('${ord(4)}', '${G1}', 36.6, '1');
    `);
    expect((await boxes(4)).map((b) => b.product_id)).toEqual([C18, C36, C36]);
    expect((await lines(4)).map((l) => [l.product_id, l.quantity])).toEqual([[C18, 18], [C36, 72]]);
  });

  test("an 18 lb box on an order for 36 lb cases isn't taken as one: it shows as not on order", async () => {
    await db.exec(`
      insert into public.order_lines (order_id, product_id, qty) values ('${ord(5)}', '${C36}', 1);
      insert into public.packing_weights (order_id, product_id, weight, lot) values ('${ord(5)}', '${G1}', 18.2, '1');
    `);
    expect(await boxes(5)).toEqual([{ product_id: G1, label_product_id: null, off_order: true }]);
  });

  test("an order that still has packs works as before; changed to cases, its boxes follow", async () => {
    await db.exec(`
      insert into public.order_lines (order_id, product_id, qty, unit) values ('${ord(6)}', '${G5}', 60, 'lb');
      insert into public.packing_weights (order_id, product_id, weight, lot) values ('${ord(6)}', '${G5}', 30.3, '1'), ('${ord(6)}', '${G5}', 30.4, '1');
    `);
    expect((await lines(6))[0]).toMatchObject({ product_id: G5, quantity: 60, detail: "12 packs of 5 lb" });
    await db.exec(`
      delete from public.order_lines where order_id = '${ord(6)}';
      insert into public.order_lines (order_id, product_id, qty) values ('${ord(6)}', '${C30}', 2);
    `);
    expect(await boxes(6)).toEqual(Array(2).fill({ product_id: C30, label_product_id: G5, off_order: false }));
    expect((await lines(6))[0]).toMatchObject({ product_id: C30, quantity: 60 });
    // And back.
    await db.exec(`
      delete from public.order_lines where order_id = '${ord(6)}';
      insert into public.order_lines (order_id, product_id, qty) values ('${ord(6)}', '${G5}', 12);
    `);
    expect(await boxes(6)).toEqual(Array(2).fill({ product_id: G5, label_product_id: null, off_order: false }));
  });

  test("a freezer box typed in as a case is kept as 6 packs of 5 lb, valued at the pack item's price", async () => {
    await db.exec(`insert into public.freezer_boxes (product_id, qty, qty_left, weight_lb, count_in_box, added_on, client_id, source)
      values ('${C30}', 1, 1, 30, 1, '2020-02-03', gen_random_uuid(), 'scan')`);
    expect(await q(`select product_id, qty::float qty, qty_left::float qty_left, count_in_box::float n from public.freezer_boxes`)).toEqual([
      { product_id: G5, qty: 6, qty_left: 6, n: 6 },
    ]);
  });
});

test("the undo refuses while cases are in use, then puts everything back", async () => {
  const undo = readFileSync("supabase/rollback/20261227000100_revert.sql", "utf8");
  await expect(db.exec(`begin; ${undo} commit;`)).rejects.toThrow(/Case items are in use/);
  await db.exec("rollback;");
  await db.exec(`delete from public.packing_weights; delete from public.order_lines;`);
  await db.exec(undo);
  expect(await q(`select id from public.products where id like 'cp-ground%' order by id`)).toEqual([{ id: G1 }, { id: G5 }]);
  await db.exec(`
    insert into public.order_lines (order_id, product_id, qty) values ('${ord(7)}', '${G5}', 6);
    insert into public.packing_weights (order_id, product_id, weight, lot) values ('${ord(7)}', '${G5}', 30.3, '1');
  `);
  expect((await lines(7))[0]).toMatchObject({ product_id: G5, quantity: 30, detail: "6 packs of 5 lb" });
  expect(await price(G5, 7)).toBe(8.75);
});
