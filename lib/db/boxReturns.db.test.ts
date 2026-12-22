// Return to inventory (migration 20261228000100), on a local Postgres with
// every migration applied (PGlite): a shipped box goes back into freezer stock
// and ships again; the first order, box, invoice stay as they were.

import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const PACKER = "00000000-0000-0000-0000-0000000000b2";
const VIEWER = "00000000-0000-0000-0000-0000000000c3";
const W1 = "2020-01-06";
const W2 = "2020-01-13";
const A = "00000000-0000-4000-8000-0000000ca010";
const B = "00000000-0000-4000-8000-0000000ca020";
const O1 = "00000000-0000-4000-8000-0000000cb010";
const O2 = "00000000-0000-4000-8000-0000000cb020";
const GTIN = "10698746488816";
let n = 0;
const uuid = () => `00000000-0000-4000-9000-${String(++n).padStart(12, "0")}`;

async function as<T>(user: string, sql: string, params: unknown[] = []): Promise<T[]> {
  await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}
const q = async <T>(sql: string) => (await db.query<T>(sql)).rows;
const record = async (order: string, serial: string, at: string, product = "rt-rack", weight = 22.5) =>
  (
    await as<{ r: { status: string; id: string; customer?: string } }>(PACKER, "select public.record_box($1::jsonb) r", [
      JSON.stringify({ client_id: uuid(), order_id: order, product_id: product, weight, lot: "010620", gtin: GTIN, serial, pack_date: "2020-01-06", scanned_at: at }),
    ])
  )[0].r;
const giveBack = async (user: string, weight: string, extra: Record<string, unknown> = {}) =>
  (
    await as<{ id: string }>(user, "select public.return_box_to_inventory($1::jsonb) id", [
      JSON.stringify({ client_id: uuid(), weight_id: weight, at: "2020-01-14T20:00:00Z", ...extra }),
    ])
  )[0].id;

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${PACKER}'), ('${VIEWER}');
    insert into public.profiles (id, display_name, role) values ('${ADMIN}', 'Lucas', 'admin'), ('${PACKER}', 'Chris', 'packing'), ('${VIEWER}', 'Vi', 'viewer');
    insert into public.products (id, name, unit, group_name, price_unit) values ('rt-rack', 'Rt Racks', 'each', 'Racks', 'lb'), ('rt-tend', 'Rt Tenderloin', 'lb', 'Loins', 'lb');
    insert into public.prices (product_id, customer_id, price, effective_from) values ('rt-rack', null, 10, '2019-01-01');
    insert into public.freezer_value_rates (effective_from, percent) values ('2019-01-01', 90);
    insert into public.weeks (id, invoice_number) values ('${W1}', 9001), ('${W2}', 9002);
    insert into public.customers (id, name) values ('${A}', 'Test Store A'), ('${B}', 'Test Store B');
    insert into public.orders (id, week_id, customer_id, status) values ('${O1}', '${W1}', '${A}', 'ordered'), ('${O2}', '${W2}', '${B}', 'ordered');
    insert into public.order_lines (order_id, product_id, qty) values ('${O1}', 'rt-rack', 4), ('${O2}', 'rt-rack', 4);
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

const bills = (w: string, c: string) => q(`select * from public.invoice_lines_from_packing('${w}', '${c}')`);

describe("a box that shipped, came back and shipped again", () => {
  let first: string;
  let fz: string;
  let before: unknown[];
  test("goes into freezer stock with its own serial, lot, pack date and weight, and the record says where from", async () => {
    first = (await record(O1, "2000610001", "2020-01-06T18:00:00Z")).id;
    const snap = async () => [await q(`select to_jsonb(w) w from public.packing_weights w where id = '${first}'`), await q(`select to_jsonb(o) o from public.orders o where id = '${O1}'`), await bills(W1, A), await q(`select to_jsonb(i) i from public.invoices i order by id`), await q("select to_jsonb(l) l from public.invoice_lines l order by id")];
    before = await snap();
    fz = await giveBack(PACKER, first, { count_in_box: 6 });
    expect(await snap()).toEqual(before);
    const b = (await q<Record<string, unknown>>(`select product_id, qty::float qty, count_in_box::float c, weight_lb::float lb, gtin, serial, lot, pack_date::text, added_on::text, reason, counts_as_income inc, note from public.freezer_boxes where id = '${fz}'`))[0];
    expect(b).toMatchObject({ product_id: "rt-rack", qty: 6, c: 6, lb: 22.5, gtin: GTIN, serial: "2000610001", lot: "010620", pack_date: "2020-01-06", added_on: "2020-01-14", reason: "returned", inc: false });
    expect(b.note).toMatch(/^From Test Store A, INV .*Returned by Chris$/);
    const r = (await q<Record<string, unknown>>(`select packing_weight_id, customer_name, week_id::text, lot, returned_by_name, invoice_number from public.box_returns where freezer_box_id = '${fz}'`))[0];
    expect(r).toMatchObject({ packing_weight_id: first, customer_name: "Test Store A", week_id: W1, lot: "010620", returned_by_name: "Chris" });
    expect(String(r.invoice_number)).toMatch(/9001/);
    // 22.5 lb x $10 x 90%.
    expect((await q<{ v: number }>(`select value::float v from public.freezer_box_values where box_id = '${fz}'`))[0].v).toBe(202.5);
  });

  test("once: a second return is refused, and a retry of the same one saves once", async () => {
    await expect(giveBack(PACKER, first)).rejects.toThrow(/already returned/);
    const c = (await q<{ client_id: string }>(`select client_id from public.box_returns where freezer_box_id = '${fz}'`))[0].client_id;
    expect(await giveBack(PACKER, first, { client_id: c })).toBe(fz);
    expect(await q("select 1 from public.box_returns")).toHaveLength(1);
  });

  test("the shipment it came from can't lose the box", async () => {
    await expect(db.query(`delete from public.packing_weights where id = '${first}'`)).rejects.toThrow(/stays as it was/);
    await expect(db.query(`update public.packing_weights set order_id = '${O2}' where id = '${first}'`)).rejects.toThrow(/stays as it was/);
  });

  test("ships again: a second packing row, out of the freezer at its value; the first shipment is unchanged", async () => {
    const r = await record(O2, "2000610001", "2020-01-15T18:00:00Z");
    expect(r.status).toBe("saved");
    expect(await q(`select return_no from public.packing_weights where serial = '2000610001' order by return_no`)).toEqual([{ return_no: 0 }, { return_no: 1 }]);
    expect(await q(`select reason, week_id::text, counts_in_pnl from public.freezer_takes where box_id = '${fz}'`)).toEqual([{ reason: "packed", week_id: W2, counts_in_pnl: true }]);
    expect((await q<{ l: number }>(`select qty_left::float l from public.freezer_boxes where id = '${fz}'`))[0].l).toBe(0);
    expect(await bills(W1, A)).toEqual(before[2]);
    // Scanned twice for the new store: refused, naming that store.
    expect(await record(O2, "2000610001", "2020-01-15T19:00:00Z")).toMatchObject({ status: "duplicate", customer: "Test Store B" });
    // Its freezer box can't be taken back now, so the return stands.
    await expect(as(ADMIN, "select public.remove_freezer_box($1)", [fz])).rejects.toThrow(/taken out/);
    // And it can come back a second time.
    await giveBack(ADMIN, r.id, { at: "2020-01-17T20:00:00Z" });
    expect(await q("select 1 from public.box_returns")).toHaveLength(2);
  });
});

test("not shipped, or no store: refused", async () => {
  const r = await record(O2, "2001410002", "2020-01-14T18:00:00Z");
  await expect(giveBack(PACKER, r.id)).rejects.toThrow(/packed today/);
  await db.exec(`update public.packing_weights set order_id = null, week_id = '${W2}' where id = '${r.id}'`);
  await expect(giveBack(PACKER, r.id, { at: "2020-01-15T20:00:00Z" })).rejects.toThrow(/isn't on a store/);
});

test("a mistake: taking the freezer box back undoes the return, and the box is with its store again", async () => {
  const r = await record(O1, "2000610003", "2020-01-06T18:00:00Z", "rt-tend", 11.2);
  const f = await giveBack(ADMIN, r.id);
  expect((await q<{ q: number }>(`select qty::float q from public.freezer_boxes where id = '${f}'`))[0].q).toBe(11.2);
  await as(ADMIN, "select public.remove_freezer_box($1)", [f]);
  expect(await q(`select undone_at is not null u, undone_by from public.box_returns where packing_weight_id = '${r.id}'`)).toEqual([{ u: true, undone_by: ADMIN }]);
  expect(await record(O2, "2000610003", "2020-01-15T18:00:00Z")).toMatchObject({ status: "duplicate", customer: "Test Store A" });
  await expect(as(ADMIN, "select public.add_to_freezer($1::jsonb)", [JSON.stringify({ product_id: "rt-tend", qty: 11.2, gtin: GTIN, serial: "2000610003", source: "scan" })])).rejects.toThrow(/packed for Test Store A/);
});

test("never freezer income, even for an admin and a box packed this week", async () => {
  const r = await record(O1, "2000610004", "2020-01-06T18:00:00Z");
  const f = await giveBack(ADMIN, r.id, { at: "2020-01-07T20:00:00Z" });
  expect(await q(`select counts_as_income c from public.freezer_boxes where id = '${f}'`)).toEqual([{ c: false }]);
  await expect(as(ADMIN, "select public.set_freezer_income($1, true)", [f])).rejects.toThrow(/doesn't count as freezer income/);
});

test("a closed week's box can come back, and its week isn't touched", async () => {
  const r = await record(O1, "2000610005", "2020-01-06T18:00:00Z");
  await db.exec(`insert into public.pnl_closed_weeks (week_id, snapshot) values ('${W1}', '{}')`);
  await giveBack(PACKER, r.id);
  await db.exec(`delete from public.pnl_closed_weeks where week_id = '${W1}'`);
});

test("a ground lamb case goes back as its packs", async () => {
  await db.exec(`
    insert into public.products (id, name, unit, group_name, price_unit, lb_per_unit, active) values ('rt-g1', 'Rt Ground 1 lb', 'pack', 'Ground and trim', 'lb', 1, true);
    insert into public.products (id, name, unit, group_name, price_unit, lb_per_unit, bill_by_pack_size, active, case_of) values ('rt-g36', 'Rt Ground 36 lb case', 'case', 'Ground and trim', 'lb', 36, true, true, 'rt-g1');
    insert into public.order_lines (order_id, product_id, qty) values ('${O1}', 'rt-g36', 1);
  `);
  const r = await record(O1, "2000610006", "2020-01-06T18:00:00Z", "rt-g1", 36.4);
  expect(await q(`select product_id from public.packing_weights where id = '${r.id}'`)).toEqual([{ product_id: "rt-g36" }]);
  const f = await giveBack(PACKER, r.id);
  expect(await q(`select product_id, qty::float q, count_in_box::float c, weight_lb::float w from public.freezer_boxes where id = '${f}'`)).toEqual([{ product_id: "rt-g1", q: 36, c: 36, w: 36.4 }]);
});

test("who: packing and freezer people; others can't, and nobody edits the record", async () => {
  const r = await record(O1, "2000610007", "2020-01-06T18:00:00Z");
  await expect(giveBack(VIEWER, r.id)).rejects.toThrow(/can't return boxes/);
  await expect(as(ADMIN, "delete from public.box_returns")).rejects.toThrow(/permission denied/);
  await expect(as(ADMIN, "update public.box_returns set lot = 'x'")).rejects.toThrow(/permission denied/);
});

test("the undo refuses once boxes have come back, and works before", async () => {
  const undo = readFileSync("supabase/rollback/20261228000100_revert.sql", "utf8").replace(/delete from supabase_migrations[^;]*;/, "");
  await expect(db.exec(undo)).rejects.toThrow(/would lose their records/);
  await db.exec("rollback").catch(() => undefined);
  await db.exec("delete from public.freezer_boxes where reason = 'returned'; truncate public.box_returns; delete from public.packing_weights where return_no > 0;");
  await db.exec(undo);
  await expect(db.query("select 1 from public.box_returns")).rejects.toThrow(/does not exist/);
  expect(await q("select indexdef d from pg_indexes where indexname = 'packing_weights_box_idx'")).toEqual([{ d: expect.stringContaining("(gtin, serial) WHERE") }]);
});
