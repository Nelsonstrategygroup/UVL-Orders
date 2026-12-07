// Deleted records and restore (migration 20261207000100), on a local Postgres
// with every migration applied (PGlite).

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const PACKER = "00000000-0000-0000-0000-0000000000b2";
const OFFICE = "00000000-0000-0000-0000-0000000000c3";
const WEEK = "2099-12-07";
const CUST = "00000000-0000-4000-8000-0000000dd001";
const ORD = "00000000-0000-4000-8000-0000000dd101";
const PALLET = "00000000-0000-4000-8000-0000000dd201";
const box = (n: number) => `00000000-0000-4000-8000-0000000de00${n}`;
const GTIN = "10698746488809";

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${PACKER}'), ('${OFFICE}');
    insert into public.profiles (id, display_name, role) values
      ('${ADMIN}', 'Lucas', 'admin'), ('${PACKER}', 'Chris', 'packing'), ('${OFFICE}', 'Olive', 'office');
    insert into public.products (id, name, unit, group_name, price_unit) values
      ('dx-legs', 'DX BI Legs', 'each', 'Legs', 'lb'),
      ('dx-loin', 'DX Short Loin', 'each', 'Loins', 'lb');
    insert into public.weeks (id, invoice_number) values ('${WEEK}', 9006);
    insert into public.customers (id, name) values ('${CUST}', 'DX Emerson');
    insert into public.orders (id, week_id, customer_id, status) values ('${ORD}', '${WEEK}', '${CUST}', 'ordered');
    insert into public.order_lines (order_id, product_id, qty) values ('${ORD}', 'dx-legs', 10);
    insert into public.pallets (id, week_id, tag, status) values ('${PALLET}', '${WEEK}', 'P5', 'open');
  `);
  // Boxes saved the way a scan saves them: as Chris.
  await as(
    PACKER,
    `insert into public.packing_weights (id, client_id, order_id, product_id, weight, slot, box_no, lot, source, gtin, serial,
       serial_date, case_no, pack_date, raw_scan, pallet_id, scanned_at, route, offered, off_order) values
     ('${box(1)}', gen_random_uuid(), '${ORD}', 'dx-legs', 36.75, 1, 1, '120426', 'scan', '${GTIN}', '2634110018',
       '2026-12-07', '10018', '2026-12-07', 'raw1', '${PALLET}', '2026-12-07T20:40:00Z', 'picked', null, false),
     ('${box(2)}', gen_random_uuid(), '${ORD}', 'dx-loin', 43.85, 1, 7, '120426', 'scan', '${GTIN}', '2634110123',
       '2026-12-07', '10123', '2026-12-07', 'raw2', '${PALLET}', '2026-12-07T20:40:50.545Z', 'picked', 'Newport Ave, #11 Fremont', true),
     ('${box(3)}', gen_random_uuid(), '${ORD}', 'dx-loin', 20.65, 2, 8, '120426', 'scan', '${GTIN}', '2634110041',
       '2026-12-07', '10041', '2026-12-07', 'raw3', '${PALLET}', '2026-12-07T20:41:00Z', 'picked', null, true)`,
  );
}, 180_000);
afterAll(async () => {
  await db?.close();
});

/** Run as a signed-in person; returns the error message, or null. */
async function as(user: string | null, sql: string): Promise<string | null> {
  try {
    if (user) await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
    await db.query(sql);
    return null;
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

/** Inside a transaction that is rolled back: set up, then run as someone; returns the error message, or null. */
async function inRollback(setup: string, user: string, sql: string): Promise<string | null> {
  let err: string | null = null;
  await db.exec('begin');
  try {
    await db.exec(setup);
    await db.exec("select set_config('request.jwt.claim.sub', '" + user + "', true); set local role authenticated;");
    await db.query(sql);
  } catch (e) {
    err = (e as Error).message;
  } finally {
    await db.exec('rollback');
  }
  return err;
}

async function one<T>(sql: string): Promise<T> {
  return (await db.query<T>(sql)).rows[0];
}
const boxRow = (id: string) => one<{ j: Record<string, unknown> } | undefined>(`select to_jsonb(w) j from public.packing_weights w where id = '${id}'`);
const lastRecord = () =>
  one<{ id: string; summary: string; entity_key: string; reason: string; deleted_by: string; deleted_by_name: string;
        snapshot: Record<string, unknown[]>; restore_order: string[]; schema_version: string; restored_at: string | null; restored_by_name: string | null }>(
    "select * from public.deleted_records order by deleted_at desc, created_at desc limit 1",
  );

describe("delete_box and restore_deleted_record", () => {
  let before: Record<string, unknown>;
  let recordId: string;

  test("delete saves a full copy, then deletes, as Chris", async () => {
    before = (await boxRow(box(2)))!.j;
    expect(before.created_by).toBe(PACKER);
    expect(await as(PACKER, `select public.delete_box('${box(2)}', null, 'Scanned by mistake, box is wrong')`)).toBeNull();
    expect(await boxRow(box(2))).toBeUndefined();
    const r = await lastRecord();
    recordId = r.id;
    expect(r.summary).toBe("DX Short Loin · 43.85 lb · DX Emerson · Inv 9006 · P5");
    expect(r.entity_key).toBe("2634110123");
    expect(r.reason).toBe("Scanned by mistake, box is wrong");
    expect([r.deleted_by, r.deleted_by_name]).toEqual([PACKER, "Chris"]);
    expect(r.restore_order).toEqual(["packing_weights"]);
    expect(r.snapshot.packing_weights).toEqual([before]);
    expect(r.schema_version).toMatch(/^2026\d+/);
    // The other boxes are untouched.
    expect((await one<{ n: number }>(`select count(*)::int n from public.packing_weights where order_id = '${ORD}'`)).n).toBe(2);
  });

  test("the audit log records the delete with its source", async () => {
    const a = await one<{ source: string; user_id: string }>(
      `select source, user_id from public.audit_log where table_name = 'packing_weights' and row_id = '${box(2)}' and action = 'delete'`,
    );
    expect(a).toEqual({ source: "deleted (Delete scan)", user_id: PACKER });
  });

  test("nobody can change or delete a deleted record, and only admins read it", async () => {
    expect(await as(ADMIN, `delete from public.deleted_records where id = '${recordId}'`)).toMatch(/permission denied/);
    expect(await as(ADMIN, `update public.deleted_records set summary = 'x' where id = '${recordId}'`)).toMatch(/permission denied/);
    // Not even the back end.
    expect(await as(null, `delete from public.deleted_records where id = '${recordId}'`)).toMatch(/never deleted/);
    expect(await as(null, `update public.deleted_records set snapshot = '{}' where id = '${recordId}'`)).toMatch(/Only the restore columns/);
    expect(await as(null, "truncate public.deleted_records")).toMatch(/never deleted/);
    await db.exec(`select set_config('request.jwt.claim.sub', '${PACKER}', false); set role authenticated;`);
    const packerSees = (await db.query("select * from public.deleted_records")).rows.length;
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
    expect(packerSees).toBe(0);
    await db.exec(`select set_config('request.jwt.claim.sub', '${ADMIN}', false); set role authenticated;`);
    const adminSees = (await db.query("select * from public.deleted_records")).rows.length;
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
    expect(adminSees).toBe(1);
  });

  test("someone else without admin can't restore; office can't delete-restore", async () => {
    expect(await as(OFFICE, `select public.restore_deleted_record('${recordId}')`)).toMatch(/Only an admin/);
  });

  test("a new scan of the same serial blocks restore and names it", async () => {
    await db.exec(`insert into public.packing_weights (id, order_id, product_id, weight, slot, lot, source, gtin, serial)
      values ('${box(9)}', '${ORD}', 'dx-loin', 40, 3, '1', 'scan', '${GTIN}', '2634110123')`);
    expect(await as(ADMIN, `select public.restore_deleted_record('${recordId}')`)).toMatch(
      /box 2634110123.*scanned again since \(DX Emerson, week of Dec 7\)/,
    );
    await db.exec(`delete from public.packing_weights where id = '${box(9)}'`);
  });

  test("a missing pallet blocks restore and names it", async () => {
    const err = await inRollback(`update public.packing_weights set pallet_id = null where pallet_id = '${PALLET}'; delete from public.pallets where id = '${PALLET}'`, ADMIN, `select public.restore_deleted_record('${recordId}')`);
    expect(err).toMatch(/its pallet P5 no longer exists/);
  });

  test("a missing order blocks restore and names it", async () => {
    const err = await inRollback(`delete from public.orders where id = '${ORD}'`, ADMIN, `select public.restore_deleted_record('${recordId}')`);
    expect(err).toMatch(/its order \(DX Emerson for the week of 2099-12-07\) no longer exists/);
  });

  test("a schema change that breaks the copy blocks restore and names the column", async () => {
    const err = await inRollback("alter table public.packing_weights drop column offered cascade", ADMIN, `select public.restore_deleted_record('${recordId}')`);
    expect(err).toMatch(/no longer has column\(s\) offered/);
  });

  test("Chris can undo his own delete; it comes back exactly as stored", async () => {
    expect(await as(PACKER, `select public.restore_deleted_record('${recordId}')`)).toBeNull();
    expect((await boxRow(box(2)))!.j).toEqual(before);
    const r = await lastRecord();
    expect(r.restored_by_name).toBe("Chris");
    expect(r.restored_at).not.toBeNull();
    const a = await one<{ source: string }>(
      `select source from public.audit_log where table_name = 'packing_weights' and row_id = '${box(2)}' and action = 'insert' order by id desc limit 1`,
    );
    expect(a.source).toBe("restored (Deleted boxes)");
    // Shown on Packing.
    await db.exec(`select set_config('request.jwt.claim.sub', '${PACKER}', false); set role authenticated;`);
    const shown = (await db.query<{ box_id: string; restored_by_name: string }>(`select * from public.restored_boxes('${WEEK}')`)).rows;
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
    expect(shown.map((x) => [x.box_id, x.restored_by_name])).toEqual([[box(2), "Chris"]]);
  });

  test("a second restore is refused", async () => {
    expect(await as(ADMIN, `select public.restore_deleted_record('${recordId}')`)).toMatch(/already put back by Chris/);
  });

  test("a box from the freezer can't be deleted here", async () => {
    await db.exec(`insert into public.freezer_boxes (product_id, qty, qty_left, weight_lb, gtin, serial, source, reason, added_on)
      values ('dx-loin', 1, 0, 20.65, '${GTIN}', '2634110041', 'scan', 'found', '2099-12-01')`);
    expect(await as(PACKER, `select public.delete_box('${box(3)}')`)).toMatch(/came out of the freezer/);
    expect(await boxRow(box(3))).toBeDefined();
  });

  test("a box on a finalized invoice can't be deleted", async () => {
    const err = await inRollback(`select set_config('uvl.invoice_fn', 'on', true); update public.invoices set status = 'finalized' where week_id = '${WEEK}' and customer_id = '${CUST}'`, ADMIN, `select public.delete_box('${box(1)}')`);
    expect(err).toMatch(/invoice is finalized/);
  });

  test("delete by the phone's client id, and a box already gone is a no-op", async () => {
    const c = await one<{ client_id: string }>(`select client_id from public.packing_weights where id = '${box(1)}'`);
    expect(await as(PACKER, `select public.delete_box(null, '${c.client_id}', 'removed on weigh panel (Packing)')`)).toBeNull();
    expect(await boxRow(box(1))).toBeUndefined();
    const r = await one<{ v: string | null }>(`select public.delete_box('${box(1)}') v`);
    expect(r.v).toBeNull();
  });

  test("anon can't call either function", async () => {
    await db.exec("set role anon");
    let err: string | null = null;
    try {
      await db.query(`select public.delete_box('${box(2)}')`);
    } catch (e) {
      err = (e as Error).message;
    }
    await db.exec("reset role");
    expect(err).toMatch(/permission denied/);
  });

  test("printing the pallet paperwork stamps the week (20261207000200)", async () => {
    expect(await as(PACKER, `select public.mark_paperwork_printed('${WEEK}')`)).toBeNull();
    const w = await one<{ at: string | null; by: string }>(
      `select paperwork_printed_at at, paperwork_printed_by_name by from public.weeks where id = '${WEEK}'`,
    );
    expect(w.at).not.toBeNull();
    expect(w.by).toBe("Chris");
  });
});
