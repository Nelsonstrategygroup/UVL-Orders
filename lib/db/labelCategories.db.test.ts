// Box label sheet categories (migration 20261202000100), on a local Postgres
// with every migration applied (PGlite).

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const OFFICE = "00000000-0000-0000-0000-0000000000c3";
const PACKER = "00000000-0000-0000-0000-0000000000b2";

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${OFFICE}'), ('${PACKER}');
    insert into public.profiles (id, display_name, role) values
      ('${ADMIN}', 'Admin', 'admin'), ('${OFFICE}', 'Kathy', 'office'), ('${PACKER}', 'Chris', 'packing');
    insert into public.products (id, name, unit, group_name) values ('t-legs', 'Test Legs', 'each', 'Legs')
    on conflict (id) do nothing;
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

async function rows<T>(user: string, sql: string): Promise<T[]> {
  await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
  try {
    return (await db.query<T>(sql)).rows;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

describe("label categories", () => {
  test("Kathy's six, in print order, Misc the default", async () => {
    const r = await db.query<{ name: string; is_default: boolean }>("select name, is_default from public.label_categories order by sort");
    expect(r.rows.map((x) => x.name)).toEqual(["Legs", "Shoulders", "Loins", "Shanks", "Trim", "Misc"]);
    expect(r.rows.filter((x) => x.is_default).map((x) => x.name)).toEqual(["Misc"]);
  });

  test("only one default", async () => {
    await expect(db.query("update public.label_categories set is_default = true where id = 'legs'")).rejects.toThrow();
  });

  test("the packing role and office staff read them; only an admin changes them", async () => {
    expect((await rows<{ id: string }>(PACKER, "select id from public.label_categories")).length).toBe(6);
    expect((await rows<{ id: string }>(OFFICE, "select id from public.label_categories")).length).toBe(6);
    // RLS hides the row from the update: nothing changes.
    await as(OFFICE, "update public.label_categories set name = 'Office' where id = 'trim'");
    expect((await db.query<{ name: string }>("select name from public.label_categories where id = 'trim'")).rows[0].name).toBe("Trim");
    expect(await as(ADMIN, "update public.label_categories set sort = 7 where id = 'trim'")).toBeNull();
    expect(await as(ADMIN, "update public.label_categories set sort = 5 where id = 'trim'")).toBeNull();
  });

  test("only an admin moves a product; office can still edit the rest of it", async () => {
    expect(await as(OFFICE, "update public.products set label_category_id = 'legs' where id = 't-legs'")).toMatch(/Only an admin/);
    expect(await as(OFFICE, "update public.products set label_sort = 5 where id = 't-legs'")).toMatch(/Only an admin/);
    expect(await as(OFFICE, "update public.products set name = 'Test Legs 2' where id = 't-legs'")).toBeNull();
    expect(await as(OFFICE, "insert into public.products (id, name, unit, group_name, label_category_id) values ('t-x', 'X', 'each', 'Other', 'misc')")).toMatch(/Only an admin/);
    expect(await as(OFFICE, "insert into public.products (id, name, unit, group_name) values ('t-y', 'Y', 'each', 'Other')")).toBeNull();
    expect(await as(ADMIN, "update public.products set label_category_id = 'legs', label_sort = 5 where id = 't-legs'")).toBeNull();
    const p = await db.query<{ label_category_id: string; label_sort: number }>("select label_category_id, label_sort from public.products where id = 't-legs'");
    expect(p.rows[0]).toEqual({ label_category_id: "legs", label_sort: 5 });
  });

  test("deleting a category sends its products to the default", async () => {
    await db.exec("insert into public.label_categories (id, name, sort) values ('t-cat', 'Test', 9)");
    await db.exec("update public.products set label_category_id = 't-cat' where id = 't-y'");
    expect(await as(ADMIN, "delete from public.label_categories where id = 't-cat'")).toBeNull();
    const p = await db.query<{ label_category_id: string | null }>("select label_category_id from public.products where id = 't-y'");
    expect(p.rows[0].label_category_id).toBeNull();
  });
});
