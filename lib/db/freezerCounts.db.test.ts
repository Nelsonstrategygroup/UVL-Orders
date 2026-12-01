// Freezer box counts, labels and splits (migration 20261130000100), on a
// local Postgres with every migration applied (PGlite).

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const PACKER = "00000000-0000-0000-0000-0000000000b2";

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${PACKER}');
    insert into public.profiles (id, display_name, role) values ('${ADMIN}', 'Admin', 'admin'), ('${PACKER}', 'Chris', 'packing');
    insert into public.products (id, name, unit, group_name) values
      ('t-racks', 'Test Racks', 'each', 'Racks'),
      ('t-ground', 'Test Ground', 'each', 'Ground and trim'),
      ('t-tender', 'Test Tenderloin', 'lb', 'Loins')
    on conflict (id) do nothing;
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

/** Run as a signed-in person; returns the error message, or null. */
async function as(user: string, sql: string, params: unknown[] = []): Promise<string | null> {
  try {
    await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
    await db.query(sql, params);
    return null;
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

async function add(user: string, p: Record<string, unknown>): Promise<string> {
  await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
  try {
    const r = await db.query<{ id: string }>("select public.add_to_freezer($1::jsonb) as id", [JSON.stringify(p)]);
    return r.rows[0].id;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

async function box(id: string) {
  const r = await db.query<{ qty: string; qty_left: string; weight_lb: string | null; count_in_box: string | null; gtin: string | null; serial: string | null; product_id: string; note: string }>(
    "select qty, qty_left, weight_lb, count_in_box, gtin, serial, product_id, note from public.freezer_boxes where id = $1",
    [id],
  );
  return r.rows[0];
}

describe("count in box", () => {
  test("a count is kept apart from qty; no count stays blank", async () => {
    const a = await add(PACKER, { product_id: "t-racks", qty: 1, weight_lb: 30.8, source: "manual", added_on: "2026-11-30" });
    const b = await add(PACKER, { product_id: "t-racks", qty: 6, count_in_box: 6, weight_lb: 39.2, source: "manual", added_on: "2026-11-30" });
    expect((await box(a)).count_in_box).toBeNull();
    expect(Number((await box(b)).count_in_box)).toBe(6);
    expect(Number((await box(b)).qty)).toBe(6);
  });

  test("set_freezer_box_count: packing can set and clear it; qty and the log don't change", async () => {
    const id = await add(PACKER, { product_id: "t-racks", qty: 1, weight_lb: 29.6, source: "manual", added_on: "2026-11-30" });
    expect(await as(PACKER, "select public.set_freezer_box_count($1, 5)", [id])).toBeNull();
    expect(Number((await box(id)).count_in_box)).toBe(5);
    expect(Number((await box(id)).qty)).toBe(1);
    const log = await db.query<{ qty: string }>("select qty from public.freezer_log where freezer_box_id = $1", [id]);
    expect(Number(log.rows[0].qty)).toBe(1);
    expect(await as(PACKER, "select public.set_freezer_box_count($1, null)", [id])).toBeNull();
    expect((await box(id)).count_in_box).toBeNull();
  });

  test("a product sold by the pound has no count", async () => {
    const id = await add(PACKER, { product_id: "t-tender", qty: 2.65, weight_lb: 2.65, source: "manual", added_on: "2026-11-30" });
    expect(await as(PACKER, "select public.set_freezer_box_count($1, 3)", [id])).toMatch(/by the pound/);
  });
});

describe("label a typed-in box", () => {
  test("gets the scanned label once; a box with a label can't get another", async () => {
    const id = await add(PACKER, { product_id: "t-racks", qty: 1, weight_lb: 39.85, lot: "111326", source: "manual", added_on: "2026-11-17" });
    const p = { box_id: id, gtin: "10698746488700", serial: "2632210001", pack_date: "2026-11-13", lot: "999999" };
    expect(await as(PACKER, "select public.label_freezer_box($1::jsonb)", [JSON.stringify(p)])).toBeNull();
    const b = await box(id);
    expect(b.gtin).toBe(p.gtin);
    expect(b.serial).toBe(p.serial);
    // Sent twice (the phone's queue): fine.
    expect(await as(PACKER, "select public.label_freezer_box($1::jsonb)", [JSON.stringify(p)])).toBeNull();
    expect(await as(PACKER, "select public.label_freezer_box($1::jsonb)", [JSON.stringify({ ...p, serial: "2632210002" })])).toMatch(/already has a label/);
    // The lot it had stays.
    const lot = await db.query<{ lot: string }>("select lot from public.freezer_boxes where id = $1", [id]);
    expect(lot.rows[0].lot).toBe("111326");
  });
});

describe("split a typed-in line", () => {
  test("admin splits 40 packs / 200 lb into boxes; the line keeps its record", async () => {
    const id = await add(ADMIN, { product_id: "t-ground", qty: 40, count_in_box: 40, weight_lb: 200, lot: "111326", source: "manual", reason: "put_away", added_on: "2026-11-17", counts_as_income: true });
    const parts = [
      { weight_lb: 100, count_in_box: 20 },
      { weight_lb: 100, count_in_box: 20 },
    ];
    expect(await as(PACKER, "select public.split_freezer_box($1, $2::jsonb, '')", [id, JSON.stringify(parts)])).toMatch(/Only an admin/);
    expect(await as(ADMIN, "select public.split_freezer_box($1, $2::jsonb, '')", [id, JSON.stringify(parts)])).toBeNull();
    const first = await box(id);
    expect(Number(first.weight_lb)).toBe(100);
    expect(Number(first.count_in_box)).toBe(20);
    expect(Number(first.qty)).toBe(20);
    expect(first.note).toMatch(/Split from one line of 200 lb, 40 counted into 2 boxes/);
    const all = await db.query<{ n: string; lb: string; inc: boolean }>(
      "select count(*) n, sum(weight_lb) lb, bool_and(counts_as_income) inc from public.freezer_boxes where lot = '111326' and product_id = 't-ground'",
    );
    expect(Number(all.rows[0].n)).toBe(2);
    expect(Number(all.rows[0].lb)).toBe(200);
    expect(all.rows[0].inc).toBe(true);
    const onHand = await db.query<{ q: string }>("select sum(qty) q from public.freezer_log where product_id = 't-ground'");
    expect(Number(onHand.rows[0].q)).toBe(40);
  });

  test("a different total needs a reason; a scanned box can't be split", async () => {
    const id = await add(ADMIN, { product_id: "t-ground", qty: 40, count_in_box: 40, weight_lb: 200, source: "manual", added_on: "2026-11-17" });
    const less = [{ weight_lb: 40, count_in_box: 8 }];
    expect(await as(ADMIN, "select public.split_freezer_box($1, $2::jsonb, '')", [id, JSON.stringify(less)])).toMatch(/Say why/);
    expect(await as(ADMIN, "select public.split_freezer_box($1, $2::jsonb, 'Only 40 lb found')", [id, JSON.stringify(less)])).toBeNull();
    expect(Number((await box(id)).weight_lb)).toBe(40);
    const scanned = await add(ADMIN, { product_id: "t-racks", qty: 1, weight_lb: 30, gtin: "10698746488700", serial: "2632210099", source: "scan", added_on: "2026-11-30" });
    expect(await as(ADMIN, "select public.split_freezer_box($1, $2::jsonb, 'x')", [scanned, JSON.stringify(less)])).toMatch(/single scanned box/);
  });
});

describe("re-pricing when a price is entered later (11/30/26)", () => {
  const value = async (id: string) => {
    const r = await db.query<{ value: string | null; note: string }>("select value, note from public.freezer_box_values where box_id = $1", [id]);
    return { value: r.rows[0].value == null ? null : Number(r.rows[0].value), note: r.rows[0].note };
  };
  test("a backdated price reaches boxes from its start date on, not older ones; a closed week holds", async () => {
    await db.exec(`insert into public.products (id, name, unit, group_name) values ('t-loin', 'Test Loin', 'each', 'Loins') on conflict (id) do nothing;`);
    const old = await add(ADMIN, { product_id: "t-loin", qty: 1, weight_lb: 40, source: "manual", added_on: "2026-11-17", counts_as_income: true });
    const late = await add(ADMIN, { product_id: "t-loin", qty: 1, weight_lb: 40, source: "manual", added_on: "2026-11-30", counts_as_income: true });
    expect((await value(old)).value).toBeNull();

    // A price from 11/1, entered after both boxes went in: both get it (40 x 10 x 90%).
    await db.exec(`insert into public.prices (product_id, price, effective_from) values ('t-loin', 10, '2026-11-01')`);
    expect((await value(old)).value).toBe(360);
    expect((await value(late)).value).toBe(360);

    // A new price from 11/26: only the box that went in after it.
    await db.exec(`insert into public.prices (product_id, price, effective_from) values ('t-loin', 12, '2026-11-26')`);
    expect((await value(old)).value).toBe(360);
    expect((await value(late)).value).toBe(432);

    // The week of Nov 16 closed: the 11/1 price corrected, the old box is held back with a note.
    await db.exec(`insert into public.pnl_closed_weeks (week_id, snapshot) values ('2026-11-16', '{}')`);
    await db.exec(`update public.prices set price = 11 where product_id = 't-loin' and effective_from = '2026-11-01'`);
    const held = await value(old);
    expect(held.value).toBe(360);
    expect(held.note).toMatch(/closed/);
    // Reopened: priced again.
    await db.exec(`delete from public.pnl_closed_weeks where week_id = '2026-11-16'`);
    expect(await value(old)).toEqual({ value: 396, note: "" });
    expect((await value(late)).value).toBe(432);
  });
});
