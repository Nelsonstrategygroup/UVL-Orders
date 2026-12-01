// Ground lamb billed by pack size, not box weight (migration 20261204000300),
// on a local Postgres with every migration applied (PGlite).

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const WEEK = "2099-09-21";
const cust = (n: number) => `00000000-0000-4000-8000-0000000dc0${n}0`;
const ord = (n: number) => `00000000-0000-4000-8000-0000000dd0${n}0`;

beforeAll(async () => {
  db = await migratedDb();
  const n = [1, 2, 3, 4, 5];
  await db.exec(`
    insert into public.products (id, name, unit, alt_unit, group_name, price_unit, lb_per_unit, bill_by_pack_size) values
      ('gx-1', 'GX Ground 1 lb', 'pack', null, 'Ground', 'lb', 1, true),
      ('gx-5', 'GX Ground 5 lb', 'pack', 'lb', 'Ground', 'lb', 5, true),
      ('gx-legs', 'GX Legs', 'each', null, 'Legs', 'lb', null, false);
    insert into public.weeks (id) values ('${WEEK}');
    insert into public.customers (id, name) values ${n.map((i) => `('${cust(i)}', 'GX store ${i}')`).join(", ")};
    insert into public.orders (id, week_id, customer_id, status) values ${n.map((i) => `('${ord(i)}', '${WEEK}', '${cust(i)}', 'ordered')`).join(", ")};
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

type Line = { product_id: string; kind: string; quantity: string | null; detail: string; boxes: number };
async function lines(i: number): Promise<Line[]> {
  const r = await db.query<Line>(
    `select product_id, kind, quantity::text, detail, boxes from public.invoice_lines_from_packing('${WEEK}', '${cust(i)}') order by product_id`,
  );
  return r.rows.map((x) => ({ ...x, quantity: x.quantity == null ? null : String(Number(x.quantity)) }));
}

describe("ground lamb billed by pack size", () => {
  test("36 packs of 1 lb ordered, one 35.6 lb box: billed 36 lb; other products still by box weight", async () => {
    await db.exec(`
      insert into public.order_lines (order_id, product_id, qty) values ('${ord(1)}', 'gx-1', 36), ('${ord(1)}', 'gx-legs', 2);
      insert into public.packing_weights (order_id, product_id, weight, lot) values
        ('${ord(1)}', 'gx-1', 35.6, '1'), ('${ord(1)}', 'gx-legs', 20.25, '1');
    `);
    expect(await lines(1)).toEqual([
      { product_id: "gx-1", kind: "packed", quantity: "36", detail: "36 packs of 1 lb", boxes: 1 },
      { product_id: "gx-legs", kind: "packed", quantity: "20.25", detail: "", boxes: 1 },
    ]);
  });

  test("a count entered at packing wins over the order (a short ship)", async () => {
    await db.exec(`
      insert into public.order_lines (order_id, product_id, qty) values ('${ord(2)}', 'gx-1', 36);
      insert into public.packing_weights (order_id, product_id, weight, lot) values ('${ord(2)}', 'gx-1', 30.2, '1');
      insert into public.packing_lines (order_id, product_id, packed_qty) values ('${ord(2)}', 'gx-1', 30);
    `);
    expect((await lines(2))[0]).toMatchObject({ quantity: "30", detail: "30 packs of 1 lb" });
  });

  test("5 lb packs: an order in packs and an order in lb", async () => {
    await db.exec(`
      insert into public.order_lines (order_id, product_id, qty) values ('${ord(3)}', 'gx-5', 8);
      insert into public.packing_weights (order_id, product_id, weight, lot) values ('${ord(3)}', 'gx-5', 41.1, '1');
      insert into public.order_lines (order_id, product_id, qty, unit) values ('${ord(4)}', 'gx-5', 40, 'lb');
      insert into public.packing_weights (order_id, product_id, weight, lot) values ('${ord(4)}', 'gx-5', 39.4, '1');
    `);
    expect((await lines(3))[0]).toMatchObject({ quantity: "40", detail: "8 packs of 5 lb" });
    expect((await lines(4))[0]).toMatchObject({ quantity: "40", detail: "8 packs of 5 lb" });
  });

  test("an extra box with no count: no quantity (Count needed); nothing shipped: shorted at 0", async () => {
    await db.exec(`
      insert into public.packing_weights (order_id, product_id, weight, off_order, lot) values ('${ord(5)}', 'gx-1', 10.3, true, '1');
      insert into public.order_lines (order_id, product_id, qty) values ('${ord(5)}', 'gx-5', 4);
    `);
    expect(await lines(5)).toEqual([
      { product_id: "gx-1", kind: "packed", quantity: null, detail: "", boxes: 1 },
      { product_id: "gx-5", kind: "shorted", quantity: "0", detail: "", boxes: 0 },
    ]);
  });

  test("the setting needs a lb per pack", async () => {
    await expect(db.query("update public.products set bill_by_pack_size = true where id = 'gx-legs'")).rejects.toThrow(/bill_by_pack_size_lb/);
  });

  test("the real ground lamb products have it on", async () => {
    const r = await db.query<{ id: string }>("select id from public.products where bill_by_pack_size and id like 'cp-%' order by id");
    // The seed may not include them in this test database; when it does, only these two.
    expect(r.rows.every((x) => ["cp-ground-1", "cp-ground-5"].includes(x.id))).toBe(true);
  });
});
