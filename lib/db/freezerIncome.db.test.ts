// Freezer income and take-outs (migration 20261209000100, Lucas 12/8/26), on a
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
    insert into public.products (id, name, unit, group_name) values ('t-racks', 'Test Racks', 'each', 'Racks')
    on conflict (id) do nothing;
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

async function rpc<T>(user: string, sql: string, params: unknown[] = []): Promise<T> {
  await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
  try {
    const r = await db.query<{ v: T }>(sql, params);
    return r.rows[0]?.v;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

const add = (user: string, p: Record<string, unknown>) =>
  rpc<string>(user, "select public.add_to_freezer($1::jsonb) as v", [JSON.stringify({ product_id: "t-racks", qty: 1, weight_lb: 30, source: "manual", ...p })]);

async function counts(id: string): Promise<boolean> {
  const r = await db.query<{ c: boolean }>("select counts_as_income c from public.freezer_boxes where id = $1", [id]);
  return r.rows[0].c;
}

describe("Into freezer: which adds count", () => {
  test("packing role: this week's lambs count (pack date in the week it goes in); existing product doesn't", async () => {
    expect(await counts(await add(PACKER, { reason: "added_manually", pack_date: "2026-12-07", added_on: "2026-12-07" }))).toBe(true);
    expect(await counts(await add(PACKER, { reason: "added_manually", pack_date: "2026-12-07", added_on: "2026-12-09" }))).toBe(true);
    expect(await counts(await add(PACKER, { reason: "added_manually", pack_date: "2026-11-09", added_on: "2026-12-07" }))).toBe(false);
    expect(await counts(await add(PACKER, { reason: "put_away", pack_date: "2026-11-30", added_on: "2026-12-07" }))).toBe(false);
  });

  test("packing role, no pack date: Put away counts; Added manually, Found and Other don't", async () => {
    expect(await counts(await add(PACKER, { reason: "put_away", added_on: "2026-12-07" }))).toBe(true);
    expect(await counts(await add(PACKER, { reason: "added_manually", added_on: "2026-12-07" }))).toBe(false);
    expect(await counts(await add(PACKER, { reason: "found", added_on: "2026-12-07" }))).toBe(false);
    expect(await counts(await add(PACKER, { reason: "other", note: "x", added_on: "2026-12-07" }))).toBe(false);
    // Asking for it doesn't make a Found box count.
    expect(await counts(await add(PACKER, { reason: "found", counts_as_income: true, added_on: "2026-12-07" }))).toBe(false);
  });

  test("an admin decides: their tick (or no tick) stands", async () => {
    expect(await counts(await add(ADMIN, { reason: "put_away", counts_as_income: false, added_on: "2026-12-07" }))).toBe(false);
    expect(await counts(await add(ADMIN, { reason: "found", counts_as_income: true, added_on: "2026-12-07" }))).toBe(true);
  });

  test("Put away in a closed week doesn't count", async () => {
    await db.exec(`insert into public.pnl_closed_weeks (week_id, closed_at, closed_by_name, snapshot, missing) values ('2026-10-05', now(), 'Admin', '{}', '{}')`);
    expect(await counts(await add(PACKER, { reason: "put_away", added_on: "2026-10-06" }))).toBe(false);
  });
});

describe("Out of freezer: every take-out counts", () => {
  async function takeCounts(id: string): Promise<boolean> {
    const r = await db.query<{ c: boolean }>("select counts_in_pnl c from public.freezer_takes where id = $1", [id]);
    return r.rows[0].c;
  }

  test("opening stock (never counted going in), discarded: counts", async () => {
    const box = await add(PACKER, { reason: "found", added_on: "2026-12-07" });
    const take = await rpc<string>(PACKER, "select public.take_from_freezer($1::jsonb) as v", [JSON.stringify({ box_id: box, reason: "discarded", taken_on: "2026-12-08" })]);
    expect(await takeCounts(take)).toBe(true);
  });

  test("not found, used, sold: count", async () => {
    for (const reason of ["not_found", "used", "sold"]) {
      const box = await add(PACKER, { reason: "put_away", added_on: "2026-12-07" });
      const take = await rpc<string>(PACKER, "select public.take_from_freezer($1::jsonb) as v", [JSON.stringify({ box_id: box, reason, taken_on: "2026-12-08" })]);
      expect(await takeCounts(take)).toBe(true);
    }
  });

  test("turning a box's freezer income off leaves its take-outs counting", async () => {
    const box = await add(ADMIN, { reason: "put_away", counts_as_income: true, added_on: "2026-12-07" });
    const take = await rpc<string>(ADMIN, "select public.take_from_freezer($1::jsonb) as v", [JSON.stringify({ box_id: box, reason: "sold", taken_on: "2026-12-08" })]);
    await rpc(ADMIN, "select public.set_freezer_income($1, false) as v", [box]);
    expect(await counts(box)).toBe(false);
    expect(await takeCounts(take)).toBe(true);
  });
});
