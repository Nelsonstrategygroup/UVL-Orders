// Order lines filled from the freezer (migration 20261213000100), on a local
// Postgres with every migration applied (PGlite).

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const PACKER = "00000000-0000-0000-0000-0000000000b2";
const WEEK = "2099-10-05";
const NEXT = "2099-10-12";
const cust = (n: number) => `00000000-0000-4000-8000-0000000fc0${n}0`;
const ord = (n: number) => `00000000-0000-4000-8000-0000000fd0${n}0`;
const SET = "00000000-0000-4000-8000-0000000fe010";

beforeAll(async () => {
  db = await migratedDb();
  const n = [1, 2, 3, 4];
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${PACKER}');
    insert into public.profiles (id, display_name, role) values ('${ADMIN}', 'Raven', 'admin'), ('${PACKER}', 'Chris', 'packing');
    insert into public.cut_specs (id, text, use_type) values ('fx-spec-rack', 'FX Rack, frenched', 'rack');
    insert into public.products (id, name, unit, group_name, price_unit) values
      ('fx-racks', 'FX Racks', 'case', 'Racks', 'case'),
      ('fx-ground', 'FX Ground', 'pack', 'Ground', 'lb');
    insert into public.product_cut_specs (product_id, cut_spec_id, units_per_cut) values ('fx-racks', 'fx-spec-rack', 1);
    insert into public.weeks (id) values ('${WEEK}');
    insert into public.customers (id, name) values ${n.map((i) => `('${cust(i)}', 'FX store ${i}')`).join(", ")};
    insert into public.orders (id, week_id, customer_id, status) values ${n.map((i) => `('${ord(i)}', '${WEEK}', '${cust(i)}', 'ordered')`).join(", ")};
    insert into public.cut_sheets (week_id) values ('${WEEK}');
    insert into public.cut_sets (id, week_id, name, lambs, sort) values ('${SET}', '${WEEK}', 'FX set', 0, 0);
    insert into public.cut_set_customers (set_id, customer_id) values ('${SET}', '${cust(1)}');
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

async function line(n: number, product = "fx-racks", week = WEEK) {
  const r = await db.query<{ qty: string; freezer_qty: string | null }>(
    `select l.qty::text, l.freezer_qty::text from public.order_lines l join public.orders o on o.id = l.order_id
     where o.customer_id = '${cust(n)}' and o.week_id = '${week}' and l.product_id = '${product}'`,
  );
  return r.rows[0] ? { qty: Number(r.rows[0].qty), freezer: r.rows[0].freezer_qty == null ? null : Number(r.rows[0].freezer_qty) } : null;
}

describe("the freezer part of a line", () => {
  test("is set by someone who changes orders, kept within the line, and taken down with it", async () => {
    await db.exec(`insert into public.order_lines (order_id, product_id, qty) values ('${ord(1)}', 'fx-racks', 5)`);
    expect(await as(ADMIN, `select public.set_order_freezer('${WEEK}', '${cust(1)}', '{"fx-racks": 2}')`)).toBeNull();
    expect(await line(1)).toEqual({ qty: 5, freezer: 2 });
    await as(ADMIN, `select public.set_order_freezer('${WEEK}', '${cust(1)}', '{"fx-racks": 9}')`);
    expect(await line(1)).toEqual({ qty: 5, freezer: 5 });
    await db.exec(`update public.order_lines set qty = 3 where order_id = '${ord(1)}'`);
    expect(await line(1)).toEqual({ qty: 3, freezer: 3 });
    await as(ADMIN, `select public.set_order_freezer('${WEEK}', '${cust(1)}', '{"fx-racks": 2}')`);
  });

  test("packing can't set it", async () => {
    expect(await as(PACKER, `select public.set_order_freezer('${WEEK}', '${cust(1)}', '{"fx-racks": 1}')`)).toMatch(/permission/);
    expect(await line(1)).toEqual({ qty: 3, freezer: 2 });
  });

  test("Put these on this set cuts only the fresh part", async () => {
    expect(await as(ADMIN, `select public.fill_cut_set('${SET}')`)).toBeNull();
    const r = await db.query<{ qty: string }>(`select qty::text from public.cut_set_lines where set_id = '${SET}' and cut_spec_id = 'fx-spec-rack'`);
    expect(r.rows.map((x) => Number(x.qty))).toEqual([1]);
  });

  test("the invoice still has the whole line; an only-if-extra line's freezer part is ordered too", async () => {
    await db.exec(`
      insert into public.order_lines (order_id, product_id, qty, only_if_extra, fill_qty, freezer_qty) values ('${ord(2)}', 'fx-racks', 4, true, 0, 2);
      insert into public.order_lines (order_id, product_id, qty) values ('${ord(3)}', 'fx-racks', 3);
    `);
    const inv = async (n: number) =>
      (await db.query<{ ordered_qty: string | null }>(`select ordered_qty::text from public.invoice_lines_from_packing('${WEEK}', '${cust(n)}') where product_id = 'fx-racks'`)).rows.map(
        (x) => Number(x.ordered_qty),
      );
    expect(await inv(1)).toEqual([3]);
    expect(await inv(2)).toEqual([2]);
    const onOrder = await db.query<{ on: boolean }>(`select public.box_on_order('${ord(2)}', 'fx-racks') as on`);
    expect(onOrder.rows[0].on).toBe(true);
  });

  test("a draft's fingerprint changes with the freezer part; a line without one reads as before", async () => {
    const fp = async (n: number) => (await db.query<{ f: string }>(`select public.invoice_fingerprint('${WEEK}', '${cust(n)}') as f`)).rows[0].f;
    const before3 = await fp(3);
    const before1 = await fp(1);
    await as(ADMIN, `select public.set_order_freezer('${WEEK}', '${cust(1)}', '{"fx-racks": 1}')`);
    expect(await fp(1)).not.toBe(before1);
    expect(await fp(3)).toBe(before3);
    await as(ADMIN, `select public.set_order_freezer('${WEEK}', '${cust(1)}', '{"fx-racks": 2}')`);
  });

  test("Move to next week carries it, and confirming puts it back", async () => {
    expect(await as(ADMIN, `select public.move_line_to_next_week('${WEEK}', '${cust(1)}', 'fx-racks')`)).toBeNull();
    const q = await db.query<{ id: string; freezer_qty: string }>(`select id, freezer_qty::text from public.order_requests where customer_id = '${cust(1)}'`);
    expect(Number(q.rows[0].freezer_qty)).toBe(2);
    expect(await as(ADMIN, `select public.confirm_request('${q.rows[0].id}', null)`)).toBeNull();
    expect(await line(1, "fx-racks", NEXT)).toEqual({ qty: 3, freezer: 2 });
  });

  test("Undo a move puts the freezer part back too", async () => {
    await db.exec(`insert into public.order_lines (order_id, product_id, qty, freezer_qty) values ('${ord(4)}', 'fx-ground', 6, 4)`);
    await as(ADMIN, `select public.move_line_to_next_week('${WEEK}', '${cust(4)}', 'fx-ground')`);
    const q = await db.query<{ id: string }>(`select id from public.order_requests where customer_id = '${cust(4)}'`);
    expect(await as(ADMIN, `select public.undo_move_line('${q.rows[0].id}')`)).toBeNull();
    expect(await line(4, "fx-ground")).toEqual({ qty: 6, freezer: 4 });
  });

  test("Same as last week replaces every freezer part; 0 means all fresh", async () => {
    await as(ADMIN, `select public.set_order_freezer('${WEEK}', '${cust(4)}', '{}', true)`);
    expect(await line(4, "fx-ground")).toEqual({ qty: 6, freezer: null });
    await as(ADMIN, `select public.set_order_freezer('${WEEK}', '${cust(4)}', '{"fx-ground": 3}')`);
    await as(ADMIN, `select public.set_order_freezer('${WEEK}', '${cust(4)}', '{"fx-ground": 0}')`);
    expect(await line(4, "fx-ground")).toEqual({ qty: 6, freezer: null });
  });
});
