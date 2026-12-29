// Pet Mix folded into Organ Grind (migration 20261230000200), on a local
// Postgres with every migration applied (PGlite).

import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const OG = "fe6ef79a-386c-444d-a479-3a71b304a64f";
const WEEK = "2099-09-21";
const id = (n: number) => `00000000-0000-4000-8000-0000000ce0${n}0`;
const [PCC, STORE, OTHER, ORDER1, ORDER2] = [1, 2, 3, 4, 5].map(id);
const NOTE = "Sheet says 35 and 18; per the recording those are lb (a 35 lb Roll Stock box or an 18 lb Jerky box). One case per box.";

const sql = (f: string) => readFileSync(f, "utf8");
const MIGRATION = sql("supabase/migrations/20261230000200_retire_pet_mix.sql");
const REVERT = sql("supabase/rollback/20261230000200_revert.sql");
const q = async <T>(s: string) => (await db.query<T>(s)).rows;
const active = async () => Object.fromEntries((await q<{ id: string; active: boolean }>(`select id, active from public.products where id in ('cp-pet', '${OG}')`)).map((p) => [p.id, p.active]));
const aliases = async () => (await q<{ alias: string }>(`select alias from public.product_aliases where product_id = '${OG}' order by 1`)).map((a) => a.alias);
const note = async () => (await q<{ note: string }>(`select note from public.product_box_limits where product_id = '${OG}'`))[0].note;

beforeAll(async () => {
  db = await migratedDb();
  // The two products as they are live on 12/28/26.
  await db.exec(`
    insert into public.products (id, name, unit, alt_unit, group_name, price_unit, lb_per_unit, sort) values
      ('cp-pet', 'Pet Mix', 'lb', null, 'Byproducts', 'lb', null, 760),
      ('${OG}', 'Organ Grind', 'lb', 'each', 'Ground and trim', 'lb', 18, 640);
    insert into public.product_box_limits (product_id, box_type_id, max_count, status, note)
      values ('${OG}', 'jerky', 18, 'ok', '${NOTE} May be the same product as Pet Mix.');
    insert into public.weeks (id) values ('${WEEK}');
    insert into public.customers (id, name) values ('${PCC}', 'TEST Chain'), ('${OTHER}', 'TEST Shop');
    insert into public.customers (id, name, parent_customer_id) values ('${STORE}', 'TEST Chain store', '${PCC}');
    insert into public.orders (id, week_id, customer_id, status) values
      ('${ORDER1}', '${WEEK}', '${STORE}', 'ordered'), ('${ORDER2}', '${WEEK}', '${OTHER}', 'ordered');
    insert into public.prices (product_id, customer_id, price, effective_from) values
      ('${OG}', null, 6.70, '2026-10-08'), ('${OG}', '${PCC}', 7.20, '2026-10-08');
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});
beforeEach(async () => {
  await db.exec(REVERT.replace("note || ' May", "btrim(note) || ' May"));
});

describe("retiring Pet Mix", () => {
  test("turned off, kept, its name leads to Organ Grind, the notes cleaned; prices and box sizes untouched", async () => {
    const before = await q(`select product_id, customer_id, price, effective_from, ends_on from public.prices order by price`);
    await db.exec(MIGRATION);
    expect(await active()).toEqual({ "cp-pet": false, [OG]: true });
    expect(await aliases()).toEqual(["Pet Mix", "Petmix"]);
    expect(await note()).toBe(NOTE);
    expect(await q(`select max_count::int c, status from public.product_box_limits where product_id = '${OG}'`)).toEqual([{ c: 18, status: "ok" }]);
    expect(await q(`select product_id, customer_id, price, effective_from, ends_on from public.prices order by price`)).toEqual(before);
  });

  test("the change log says what it was and when", async () => {
    await db.exec(MIGRATION);
    const r = await q<{ t: string }>(`select distinct table_name t from public.audit_log where source = 'Pet Mix folded into Organ Grind (Lucas 12/28/26)' order by 1`);
    expect(r.map((x) => x.t)).toEqual(["product_aliases", "product_box_limits", "products"]);
  });

  test("running it twice changes nothing more", async () => {
    await db.exec(MIGRATION);
    await db.exec(MIGRATION);
    expect(await aliases()).toEqual(["Pet Mix", "Petmix"]);
    expect(await note()).toBe(NOTE);
  });

  test("stops, changing nothing, if an order has Pet Mix", async () => {
    await db.exec(`insert into public.order_lines (order_id, product_id, qty) values ('${ORDER1}', 'cp-pet', 18)`);
    await expect(db.exec(MIGRATION)).rejects.toThrow(/Pet Mix is in use \(order_lines: 1\)/);
    await db.exec(`delete from public.order_lines where product_id = 'cp-pet'`);
    expect(await active()).toEqual({ "cp-pet": true, [OG]: true });
    expect(await aliases()).toEqual([]);
  });

  test("the undo puts it all back", async () => {
    await db.exec(MIGRATION);
    await db.exec(REVERT);
    expect(await active()).toEqual({ "cp-pet": true, [OG]: true });
    expect(await aliases()).toEqual([]);
    expect(await note()).toBe(`${NOTE} May be the same product as Pet Mix.`);
  });
});

describe("an Organ Grind order after it", () => {
  test("the default price, and the chain's price at its store; billed by the box's weight", async () => {
    await db.exec(MIGRATION);
    await db.exec(`
      insert into public.order_lines (order_id, product_id, qty) values ('${ORDER1}', '${OG}', 18), ('${ORDER2}', '${OG}', 18);
      insert into public.packing_weights (week_id, order_id, product_id, weight, source, lot) values
        ('${WEEK}', '${ORDER1}', '${OG}', 18.4, 'manual', '122826'), ('${WEEK}', '${ORDER2}', '${OG}', 17.9, 'manual', '122826');`);
    const price = async (c: string) => Number((await q<{ p: string }>(`select public.price_on('${OG}', '${c}', '${WEEK}') p`))[0].p);
    expect(await price(STORE)).toBe(7.2);
    expect(await price(OTHER)).toBe(6.7);
    const lines = await q<{ product_id: string; description: string; quantity: number }>(
      `select product_id, description, quantity::float from public.invoice_lines_from_packing('${WEEK}', '${STORE}')`,
    );
    expect(lines).toEqual([{ product_id: OG, description: "Organ Grind", quantity: 18.4 }]);
  });
});
