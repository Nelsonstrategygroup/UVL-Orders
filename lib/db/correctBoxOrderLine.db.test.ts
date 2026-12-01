// Changing a box's product can also fix the order line (migration
// 20261204000100), on a local Postgres with every migration applied (PGlite).

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const PACKER = "00000000-0000-0000-0000-0000000000b2";
const WEEK = "2099-09-14";
// One order per test, so each starts clean.
const cust = (n: number) => `00000000-0000-4000-8000-0000000cc0${n}0`;
const ord = (n: number) => `00000000-0000-4000-8000-0000000cd0${n}0`;
const box = (n: number, i = 1) => `00000000-0000-4000-8000-0000000ce0${n}${i}`;

beforeAll(async () => {
  db = await migratedDb();
  const orders = [1, 2, 3, 4, 5, 6, 7];
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${PACKER}');
    insert into public.profiles (id, display_name, role) values ('${ADMIN}', 'Raven', 'admin'), ('${PACKER}', 'Chris', 'packing');
    insert into public.products (id, name, unit, group_name, price_unit) values
      ('cx-chops', 'CX Chops 4 pk', 'pack', 'Loins', 'lb'),
      ('cx-labeled', 'CX Labeled Chops', 'pack', 'Loins', 'lb'),
      ('cx-racks', 'CX Racks', 'each', 'Racks', 'lb'),
      ('cx-bylb', 'CX Chops by lb', 'lb', 'Loins', 'lb');
    insert into public.weeks (id) values ('${WEEK}');
    insert into public.customers (id, name) values ${orders.map((n) => `('${cust(n)}', 'CX store ${n}')`).join(", ")};
    insert into public.orders (id, week_id, customer_id, status) values
      ${orders.map((n) => `('${ord(n)}', '${WEEK}', '${cust(n)}', 'ordered')`).join(", ")};
    insert into public.order_lines (order_id, product_id, qty) values
      ${orders.map((n) => `('${ord(n)}', 'cx-chops', 15)`).join(", ")};
    insert into public.packing_weights (id, order_id, product_id, weight, slot, lot) values
      ${orders.map((n) => `('${box(n)}', '${ord(n)}', 'cx-chops', 25.55, 1, '1')`).join(", ")};
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

/** Run as a signed-in person; returns the error message, or null. */
async function as(user: string, sql: string): Promise<string | null> {
  try {
    await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
    await db.query(sql);
    return null;
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

const correct = (n: number, product: string, orderLine: boolean, i = 1) =>
  `select public.correct_box_product('${box(n, i)}', '${product}', 'wrong item selected', ${orderLine})`;

async function lines(n: number) {
  const r = await db.query<{ product_id: string; qty: number }>(
    `select product_id, qty from public.order_lines where order_id = '${ord(n)}' order by product_id`,
  );
  return r.rows.map((x) => `${x.product_id} ${Number(x.qty)}`);
}

async function theBox(n: number, i = 1) {
  const r = await db.query<{ product_id: string; label_product_id: string | null; weight: string; off_order: boolean }>(
    `select product_id, label_product_id, weight::text, off_order from public.packing_weights where id = '${box(n, i)}'`,
  );
  return r.rows[0];
}

describe("change a box's product and the order line", () => {
  test("the box only, as before: the box is an extra and the order keeps its line", async () => {
    expect(await as(ADMIN, correct(1, "cx-labeled", false))).toBeNull();
    expect(await theBox(1)).toEqual({ product_id: "cx-labeled", label_product_id: "cx-chops", weight: "25.55", off_order: true });
    expect(await lines(1)).toEqual(["cx-chops 15"]);
  });

  test("the order too: the line becomes the new product, same quantity, and the box fills it", async () => {
    expect(await as(ADMIN, correct(2, "cx-labeled", true))).toBeNull();
    expect(await theBox(2)).toEqual({ product_id: "cx-labeled", label_product_id: "cx-chops", weight: "25.55", off_order: false });
    expect(await lines(2)).toEqual(["cx-labeled 15"]);
  });

  test("a short mark on the old line is dropped; a flag moves with the line", async () => {
    await db.exec(`insert into public.packing_lines (order_id, product_id, shorted) values ('${ord(3)}', 'cx-chops', true)`);
    expect(await as(ADMIN, correct(3, "cx-labeled", true))).toBeNull();
    const short = await db.query(`select 1 from public.packing_lines where order_id = '${ord(3)}'`);
    expect(short.rows.length).toBe(0);

    await db.exec(`insert into public.packing_lines (order_id, product_id, flagged, flag_note) values ('${ord(4)}', 'cx-chops', true, 'check')`);
    expect(await as(ADMIN, correct(4, "cx-labeled", true))).toBeNull();
    const flag = await db.query<{ product_id: string; flagged: boolean }>(
      `select product_id, flagged from public.packing_lines where order_id = '${ord(4)}'`,
    );
    expect(flag.rows).toEqual([{ product_id: "cx-labeled", flagged: true }]);
  });

  test("refused when another box is packed for the old line, or the order already has the new product", async () => {
    await db.exec(`insert into public.packing_weights (id, order_id, product_id, weight, slot, lot) values ('${box(5, 2)}', '${ord(5)}', 'cx-chops', 20, 2, '1')`);
    expect(await as(ADMIN, correct(5, "cx-labeled", true))).toMatch(/Other boxes are packed/);
    expect(await lines(5)).toEqual(["cx-chops 15"]);
    expect((await theBox(5)).product_id).toBe("cx-chops");

    await db.exec(`insert into public.order_lines (order_id, product_id, qty) values ('${ord(6)}', 'cx-racks', 2)`);
    expect(await as(ADMIN, correct(6, "cx-racks", true))).toMatch(/already has that product/);
    expect(await lines(6)).toEqual(["cx-chops 15", "cx-racks 2"]);
  });

  test("changing the order needs Change on Orders; the packing role can still change the box", async () => {
    expect(await as(PACKER, correct(6, "cx-labeled", true))).toMatch(/permission to change orders/);
    expect(await lines(6)).toEqual(["cx-chops 15", "cx-racks 2"]);
    expect(await as(PACKER, correct(6, "cx-labeled", false))).toBeNull();
    expect((await theBox(6)).product_id).toBe("cx-labeled");
  });

  test("refused when the new product isn't ordered in the line's unit; the box isn't changed", async () => {
    expect(await as(ADMIN, correct(7, "cx-bylb", true))).toMatch(/The order is in packs/);
    expect(await lines(7)).toEqual(["cx-chops 15"]);
    expect((await theBox(7)).product_id).toBe("cx-chops");
  });

  test("the line keeps its unit: packs stay packs when the new product can be ordered in packs", async () => {
    await db.exec("update public.products set alt_unit = 'pack' where id = 'cx-bylb'");
    expect(await as(ADMIN, correct(7, "cx-bylb", true))).toBeNull();
    const r = await db.query<{ product_id: string; unit: string | null }>(
      `select product_id, unit from public.order_lines where order_id = '${ord(7)}'`,
    );
    expect(r.rows).toEqual([{ product_id: "cx-bylb", unit: "pack" }]);
  });

  test("the three-argument call still works (the box only)", async () => {
    expect(await as(ADMIN, `select public.correct_box_product('${box(6)}', 'cx-chops', 'back to the label')`)).toBeNull();
    expect((await theBox(6)).product_id).toBe("cx-chops");
  });
});
