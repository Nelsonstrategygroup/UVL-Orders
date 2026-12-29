// "Checked, this is right" (migration 20261230000300): who can see, check and
// undo, on a local Postgres with every migration applied (PGlite).

import { afterAll, beforeAll, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const LUCAS = "00000000-0000-0000-0000-00000000f001";
const CHRIS = "00000000-0000-0000-0000-00000000f003";
const PACKER = "00000000-0000-0000-0000-00000000f004";

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${LUCAS}'), ('${CHRIS}'), ('${PACKER}');
    insert into public.profiles (id, display_name, role) values ('${LUCAS}', 'Lucas Nelson', 'admin'), ('${CHRIS}', 'Chris Panner', 'admin'), ('${PACKER}', 'Pat Packer', 'packing');
    insert into public.pnl_owners (name, profile_id, sort) values ('Lucas Nelson', '${LUCAS}', 3);
    update public.pl_trends_settings set access = 'owners';
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

async function as<T = Record<string, unknown>>(user: string, sql: string): Promise<T[] | string> {
  try {
    await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
    return (await db.query<T>(sql)).rows;
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}
const ADD = "insert into public.pnl_checked_items (item_key, label, checked_by_name, checked_at) values ('zero:x', 'Supplies really is $0', 'Someone Else', '2020-01-01') returning checked_by_name, checked_at > now() - interval '1 minute' as fresh";

test("an owner checks an item; the name and time come from the login", async () => {
  expect(await as(LUCAS, ADD)).toEqual([{ checked_by_name: "Lucas Nelson", fresh: true }]);
  expect(await as(LUCAS, ADD)).toMatch(/duplicate key/);
});

test("Owners only: another admin and packing see nothing and can't check or undo", async () => {
  for (const who of [CHRIS, PACKER]) {
    expect(await as(who, "select * from public.pnl_checked_items")).toEqual([]);
    expect(await as(who, ADD.replace("zero:x", "zero:y"))).toMatch(/row-level security/);
    expect(await as(who, "update public.pnl_checked_items set undone_at = now() returning id")).toEqual([]);
  }
});

test("nobody signed in can delete one, or change what it says", async () => {
  expect(await as(LUCAS, "delete from public.pnl_checked_items")).toMatch(/permission denied/);
  expect(await as(LUCAS, "update public.pnl_checked_items set label = 'x'")).toMatch(/only be undone/);
});

test("undo keeps the row, and the item can be checked again", async () => {
  expect(await as(LUCAS, "update public.pnl_checked_items set undone_at = now(), label = 'changed' returning label, undone_by_name")).toEqual([{ label: "Supplies really is $0", undone_by_name: "Lucas Nelson" }]);
  expect(await as(LUCAS, "update public.pnl_checked_items set undone_at = null")).toMatch(/already undone/);
  expect(await as(LUCAS, ADD)).toHaveLength(1);
  expect(await as(LUCAS, "select 1 from public.pnl_checked_items")).toHaveLength(2);
  const log = await db.query("select 1 from public.audit_log where table_name = 'pnl_checked_items'");
  expect(log.rows).toHaveLength(3);
});
