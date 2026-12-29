// Truck fuel (migrations 20261231000200 and 0300): who can see and add
// charges, deleting with a copy, moving the live entries and undoing it, and
// that Ask's fuel_weeks says what lib/calc/fuel.ts does. Local Postgres (PGlite).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb, MIGRATIONS_DIR } from "../ai/testing/migratedDb";
import { fuelCategory, fuelComparison, type FuelCharge } from "../calc/fuel";
import type { CategoryRate, ExpenseCategory } from "../calc/pnl";

let db: PGlite;
const LUCAS = "00000000-0000-0000-0000-00000000f101";
const ADELE = "1a13b9a8-35ad-4795-8c1d-bd4245cf24fd";
const PACKER = "00000000-0000-0000-0000-00000000f104";
const FUEL = "(select id from public.expense_categories where truck_part = 'fuel')";
const MOVE = readFileSync(join(MIGRATIONS_DIR, "20261231000300_truck_fuel_estimate.sql"), "utf8");
const UNDO = readFileSync(join(process.cwd(), "supabase/rollback/20261231000300_revert.sql"), "utf8");

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${LUCAS}'), ('${ADELE}'), ('${PACKER}');
    insert into public.profiles (id, display_name, role) values ('${LUCAS}', 'Lucas Nelson', 'admin'), ('${ADELE}', 'Adele', 'billing'), ('${PACKER}', 'Pat Packer', 'packing');
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

const q = async <T = Record<string, unknown>>(sql: string) => (await db.query<T>(sql)).rows;
async function as<T = Record<string, unknown>>(user: string, sql: string): Promise<T[] | string> {
  try {
    await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
    return await q<T>(sql);
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}
const add = (date: string, amount: number, more = "") => `insert into public.fuel_charges (charge_date, amount${more ? ", vehicle" : ""}) values ('${date}', ${amount}${more ? `, '${more}'` : ""}) returning id, created_by_name`;

test("the P&L line is a $175 estimate, and every truck cost is $0 with no processing", async () => {
  expect(await q("select name, method, skip_no_processing as skip from public.expense_categories where truck_part = 'fuel'")).toEqual([{ name: "Truck fuel (estimate)", method: "fixed_weekly", skip: true }]);
  const skip = await q<{ name: string }>("select name from public.expense_categories where skip_no_processing order by sort");
  expect(skip.map((r) => r.name).sort()).toEqual(["Truck fuel (estimate)", "Truck, depreciation", "Truck, driver pay", "Truck, insurance", "Truck, maintenance", "Truck, payroll taxes: FICA", "Truck, payroll taxes: SAIF"]);
});

test("the accountant adds a charge; packing sees none and can't add, change or delete", async () => {
  const r = await as<{ id: string; created_by_name: string }>(ADELE, add("2026-10-14", 306.62));
  expect(r).toEqual([{ id: expect.any(String), created_by_name: "Adele" }]);
  const id = (r as { id: string }[])[0].id;
  expect(await as(PACKER, "select * from public.fuel_charges")).toEqual([]);
  expect(await as(PACKER, "select * from public.fuel_settings")).toEqual([]);
  expect(await as(PACKER, add("2026-10-15", 5))).toMatch(/row-level security/);
  expect(await as(PACKER, "update public.fuel_charges set amount = 1 returning id")).toEqual([]);
  expect(await as(PACKER, `select public.delete_fuel_charge('${id}')`)).toMatch(/can't change fuel charges/);
  expect(await as(ADELE, "delete from public.fuel_charges")).toMatch(/permission denied/);
  expect(await q("select amount from public.fuel_charges")).toEqual([{ amount: "306.62" }]);
});

test("a card number, a future date and $0 are refused", async () => {
  expect(await as(ADELE, "insert into public.fuel_charges (charge_date, amount, card) values ('2026-10-14', 5, '4111 1111 1111 1111')")).toMatch(/card/);
  expect(await as(ADELE, add("2999-01-01", 5))).toMatch(/future/);
  expect(await as(ADELE, add("2026-10-14", 0))).toMatch(/check/);
});

test("a deleted charge is kept, and goes back as it was", async () => {
  const [before] = await q("select * from public.fuel_charges");
  const del = (await as<{ d: string }>(ADELE, `select public.delete_fuel_charge('${before.id}') as d`)) as { d: string }[];
  expect(await q("select 1 from public.fuel_charges")).toEqual([]);
  expect(await q("select entity_type, deleted_by_name from public.deleted_records")).toEqual([{ entity_type: "fuel_charge", deleted_by_name: "Adele" }]);
  expect(await as(PACKER, `select public.restore_fuel_charge('${del[0].d}')`)).toMatch(/Only an admin/);
  expect(await as(ADELE, `select public.restore_fuel_charge('${del[0].d}') as id`)).toEqual([{ id: before.id }]);
  expect(await q("select * from public.fuel_charges")).toEqual([before]);
  expect(await as(LUCAS, `select public.restore_fuel_charge('${del[0].d}')`)).toMatch(/already put back/);
});

test("only an admin sets where the comparison starts", async () => {
  expect(await as(ADELE, "update public.fuel_settings set start_date = '2026-11-02' returning start_date")).toEqual([]);
  expect(await as(LUCAS, "update public.fuel_settings set start_date = '2026-01-01'")).toMatch(/check/);
});

test("moves the live entries, exactly, and can be undone", async () => {
  await db.exec("delete from public.fuel_charges;");
  await db.exec(UNDO);
  expect(await q("select name, method from public.expense_categories where truck_part = 'fuel'")).toEqual([{ name: "Truck, fuel", method: "per_truck_run" }]);
  const adj = [["22db9b55-bb41-4341-852d-231927f24bc8", "2026-10-12", 289], ["d2e307d8-87f8-42e9-b1fa-e4a061a23467", "2026-10-12", -289], ["f6f9e1f0-3216-41b1-83b9-100f4a54f563", "2026-10-12", 289], ["9912bd40-9015-4bd0-98a1-7d83c1a41a80", "2026-10-19", 306.62], ["4deef490-4fcf-41b9-9676-522e4da0c691", "2026-10-26", 175], ["80469e82-6815-4142-9275-9f48ae379d8d", "2026-11-02", 175], ["08d53198-3b0d-4770-b489-978c86fe9014", "2026-11-09", 175.09], ["27e311da-3b57-4f9f-8939-43b7795265a2", "2026-11-16", 336.94], ["2ff6564e-6ee3-4ab2-b3f5-07034229d0b4", "2026-11-30", 308.66]] as const;
  const exp = [["348add2f-4c26-41ab-ac76-ddcd2f574d73", "2026-11-24"], ["1b6f8234-9da5-4987-b6f6-aadc2202e681", "2026-12-01"], ["549ae1d3-5fc3-436e-9f1a-d313ef00774e", "2026-12-08"]];
  await db.exec(`insert into public.weeks (id) values ('2026-10-12'), ('2026-10-19'), ('2026-10-26'), ('2026-11-02'), ('2026-11-09'), ('2026-11-16'), ('2026-11-23'), ('2026-11-30'), ('2026-12-07') on conflict do nothing;`);
  await db.exec(`update public.profiles set role = 'admin' where id = '${ADELE}'`); // as she is live
  const added = await as(ADELE, `insert into public.pnl_adjustments (id, week_id, kind, line_key, side, label, amount, reason, attachment_path, attachment_name) values ${adj.map(([id, w, a]) => `('${id}', '${w}', 'adjustment', 'category:' || ${FUEL}, 'expense', 'Truck, fuel', ${a}, 'Fuel', '${w}/adjustments/${id}.jpg', 'IMG.jpg')`).join(", ")} returning id`);
  expect(added).toHaveLength(9);
  expect(await as(LUCAS, `insert into public.pnl_expenses (id, entry_date, category_id, amount, note) values ${exp.map(([id, d]) => `('${id}', '${d}', (select id from public.expense_categories where name = 'Other'), 175, 'Fuel cost estimated at a flat $175/week.')`).join(", ")} returning id`)).toHaveLength(3);
  const state = () => q("select (select count(*)::int from public.pnl_adjustments where voided_at is null) as live, (select sum(amount) from public.pnl_adjustments where voided_at is null) as total, (select count(*)::int from public.pnl_expenses) as expenses, (select count(*)::int from public.fuel_charges) as charges, (select no_processing from public.weeks where id = '2026-11-23') as off");
  const before = await state();

  // An entry that isn't on the list stops it, with nothing changed.
  await db.exec(`insert into public.pnl_expenses (id, entry_date, category_id, amount, note) values ('00000000-0000-0000-0000-0000000000e1', '2026-12-15', ${FUEL}, 60, '')`);
  await expect(db.exec(MOVE)).rejects.toThrow(/not on the list/);
  await db.exec("delete from public.pnl_expenses where id = '00000000-0000-0000-0000-0000000000e1'");
  expect(await state()).toEqual(before);

  await db.exec(MOVE);
  expect(await q("select count(*)::int as n, sum(amount) as total, count(receipt_path)::int as photos, min(created_by_name) as who, min(receipt_bucket) as bucket from public.fuel_charges")).toEqual([{ n: 9, total: "1766.22", photos: 9, who: "Adele", bucket: "pnl-files" }]);
  expect(await state()).toEqual([{ live: 0, total: null, expenses: 0, charges: 9, off: true }]);
  expect(await q("select count(*)::int as n from public.pnl_adjustments")).toEqual([{ n: 9 }]);
  expect(await q("select count(*)::int as n, sum((snapshot -> 'pnl_expenses' -> 0 ->> 'amount')::numeric)::text as total from public.deleted_records where entity_type = 'pnl_expense'")).toEqual([{ n: 3, total: "525.00" }]);
  expect(await q("select estimated, actual, running_estimated, running_actual, through_date::text from ai.fuel_weeks order by week_id desc limit 1")).toEqual([{ estimated: "175.00", actual: "308.66", running_estimated: "1225.00", running_actual: "1766.22", through_date: "2026-12-01" }]);

  await db.exec(UNDO);
  expect(await state()).toEqual(before);
  await db.exec(MOVE.replace(/where a\.line_key = v_key and a\.voided_at is null;/, "where false;")); // back to the new way for the next test
});

test("Ask's fuel_weeks says what the screen does", async () => {
  await db.exec(`
    delete from public.fuel_charges;
    ${[["2026-10-08", 289], ["2026-10-14", 306.62], ["2026-11-17", 161.94], ["2026-11-18", -20], ["2026-12-01", 175]].map(([d, a]) => add(d as string, a as number)).join(";")};
    ${add("2026-12-20", 60, "other")};
    insert into public.expense_category_rates (category_id, effective_from, parts) values (${FUEL}, '2026-11-02', '[{"label": "", "amount": 180, "per": "week"}, {"label": "", "amount": 550, "per": "year"}]');
  `);
  const categories = await q<ExpenseCategory>("select id, name, method, truck_part, active, sort, skip_no_processing from public.expense_categories");
  const rates = await q<CategoryRate>("select id, category_id, effective_from::text, amount, percent, parts, note, created_at::text from public.expense_category_rates");
  const charges = await q<FuelCharge>("select charge_date::text, amount, vehicle from public.fuel_charges");
  for (const start of [null, "2026-11-05"]) {
    await db.exec(`update public.fuel_settings set start_date = ${start ? `'${start}'` : "null"}`);
    const ts = fuelComparison({ category: fuelCategory(categories), rates, charges, start, noProcessing: new Set(["2026-11-23"]), closed: new Map() })!;
    const sql = await q("select week_id::text as week, no_processing as \"noProcessing\", (estimated * 100)::bigint::text as estimated, (actual * 100)::bigint::text as actual, (running_estimated * 100)::bigint::text as \"runEstimated\", (running_actual * 100)::bigint::text as \"runActual\" from ai.fuel_weeks order by 1");
    expect(sql).toEqual(ts.weeks.map((w) => ({ week: w.week, noProcessing: w.noProcessing, estimated: String(w.estimated), actual: String(w.actual), runEstimated: String(w.runEstimated), runActual: String(w.runActual) })));
    expect(sql.length).toBeGreaterThan(3);
  }
  expect(await q("select view_name, areas from ai_private.view_areas where view_name like 'fuel%' order by 1")).toEqual([{ view_name: "fuel_charges", areas: ["trucks", "pnl"] }, { view_name: "fuel_weeks", areas: ["pnl"] }]);
});
