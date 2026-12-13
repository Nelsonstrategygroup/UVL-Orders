// Freezer pulls (migration 20261214000100), on a local Postgres with every
// migration applied (PGlite).

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const PACKER = "00000000-0000-0000-0000-0000000000b2";
const NOBODY = "00000000-0000-0000-0000-0000000000c3";
const WEEK = "2099-10-05";
const cust = (n: number) => `00000000-0000-4000-8000-0000000ac0${n}0`;
const ord = (n: number) => `00000000-0000-4000-8000-0000000ad0${n}0`;
const box = (n: number) => `00000000-0000-4000-8000-0000000ae0${n}0`;
const CLIENT = "00000000-0000-4000-8000-0000000af010";

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${PACKER}'), ('${NOBODY}');
    insert into public.profiles (id, display_name, role) values ('${ADMIN}', 'Raven', 'admin'), ('${PACKER}', 'Chris', 'packing');
    insert into public.profiles (id, display_name, role, active) values ('${NOBODY}', 'Gone', 'packing', false);
    insert into public.products (id, name, unit, group_name, price_unit) values ('fp-racks', 'FP Racks', 'each', 'Racks', 'each');
    insert into public.weeks (id) values ('${WEEK}');
    insert into public.customers (id, name) values ('${cust(1)}', 'FP store 1'), ('${cust(2)}', 'FP store 2');
    insert into public.orders (id, week_id, customer_id, status) values
      ('${ord(1)}', '${WEEK}', '${cust(1)}', 'ordered'), ('${ord(2)}', '${WEEK}', '${cust(2)}', 'ordered');
    insert into public.freezer_boxes (id, product_id, qty, qty_left, gtin, serial, pack_date, week_id, source) values
      ('${box(1)}', 'fp-racks', 12, 12, '10000000000001', 'S1', '2099-08-01', '${WEEK}', 'scan'),
      ('${box(2)}', 'fp-racks', 12, 12, '10000000000001', 'S2', '2099-09-01', '${WEEK}', 'scan'),
      ('${box(3)}', 'fp-racks', 12, 12, '10000000000001', 'S3', '2099-09-15', '${WEEK}', 'scan');
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

/** Run as a signed-in person; returns the rows, or the error message. */
async function as<T>(user: string, sql: string): Promise<T[] | string> {
  try {
    await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
    return (await db.query<T>(sql)).rows;
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

const save = (lines: unknown) => `select public.save_freezer_pulls('${WEEK}', '${JSON.stringify(lines)}'::jsonb)`;
type Pull = { order_id: string; box_id: string; position: number; gone: boolean; serial: string };
const pulls = async () => (await as<Pull>(ADMIN, `select * from public.freezer_pulls_for_week('${WEEK}')`)) as Pull[];

describe("freezer pulls", () => {
  test("saving a line's boxes, in order, and reading them back with the box", async () => {
    expect(await as(PACKER, save([{ order_id: ord(1), product_id: "fp-racks", box_ids: [box(1), box(2)] }]))).not.toBeTypeOf("string");
    const p = await pulls();
    expect(p.map((r) => [r.order_id, r.serial, r.position, r.gone])).toEqual([
      [ord(1), "S1", 1, false],
      [ord(1), "S2", 2, false],
    ]);
  });

  test("saving again replaces the line, and a box moves to the line that takes it", async () => {
    await as(PACKER, save([{ order_id: ord(2), product_id: "fp-racks", box_ids: [box(2)] }]));
    await as(PACKER, save([{ order_id: ord(1), product_id: "fp-racks", box_ids: [box(1), box(3)] }]));
    const p = await pulls();
    expect(p.map((r) => [r.order_id, r.serial])).toEqual(
      [
        [ord(1), "S1"],
        [ord(1), "S3"],
        [ord(2), "S2"],
      ].sort((a, b) => a[0].localeCompare(b[0])),
    );
  });

  test("a box taken out by hand is gone; one packed on that order isn't", async () => {
    await db.exec(`
      insert into public.packing_weights (id, client_id, order_id, product_id, weight, lot, source, gtin, serial)
      values ('00000000-0000-4000-8000-0000000af020', '${CLIENT}', '${ord(1)}', 'fp-racks', 30, 'L', 'scan', '10000000000001', 'S1');
      insert into public.freezer_takes (box_id, qty, week_id, reason, note) values ('${box(3)}', 12, '${WEEK}', 'taken_out', '');
    `);
    const p = await pulls();
    expect(p.find((r) => r.serial === "S1")?.gone).toBe(false);
    expect(p.find((r) => r.serial === "S3")?.gone).toBe(true);
  });

  test("Use this one anyway: kept on the packing record, the named box let go", async () => {
    expect(await as(PACKER, `select public.record_freezer_skip('${CLIENT}', '${box(2)}')`)).not.toBeTypeOf("string");
    const w = await db.query<{ s: string }>(`select freezer_skipped_box_id::text as s from public.packing_weights where client_id = '${CLIENT}'`);
    expect(w.rows[0].s).toBe(box(2));
    expect((await pulls()).some((r) => r.serial === "S2")).toBe(false);
    expect(await as(PACKER, `select public.record_freezer_skip('00000000-0000-4000-8000-0000000af099', '${box(2)}')`)).toMatch(/isn't saved/);
  });

  test("only people who can change packing, the week or orders save pulls; nobody else reads them", async () => {
    expect(await as(NOBODY, save([{ order_id: ord(2), product_id: "fp-racks", box_ids: [box(2)] }]))).toMatch(/permission/);
    expect(await as(NOBODY, `select * from public.freezer_pulls`)).toEqual([]);
    expect(await as(NOBODY, `select public.record_freezer_skip('${CLIENT}', '${box(2)}')`)).toMatch(/permission/);
  });
});
