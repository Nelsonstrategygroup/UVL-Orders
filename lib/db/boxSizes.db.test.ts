// Fixed box sizes (migration 20261225000100), on a local Postgres with every
// migration applied (PGlite): the column's rule, and the undo.

import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`insert into public.products (id, name, unit, group_name) values ('bx-trim', 'BX Trim', 'lb', 'Trim')`);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

test("the fold is blank unless set, and within reason", async () => {
  const r = await db.query<{ fold_in_lb: string | null }>(`select fold_in_lb from public.products where id = 'bx-trim'`);
  expect(r.rows[0].fold_in_lb).toBeNull();
  await db.exec(`update public.products set fold_in_lb = 5 where id = 'bx-trim'`);
  await expect(db.exec(`update public.products set fold_in_lb = 0 where id = 'bx-trim'`)).rejects.toThrow(/check/);
  await expect(db.exec(`update public.products set fold_in_lb = 25 where id = 'bx-trim'`)).rejects.toThrow(/check/);
});

test("the undo runs", async () => {
  await db.exec(readFileSync("supabase/rollback/20261225000100_revert.sql", "utf8"));
  await expect(db.query(`select fold_in_lb from public.products`)).rejects.toThrow(/does not exist/);
});
