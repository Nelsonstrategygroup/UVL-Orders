// The day's lot (migration 20261226000100), on a local Postgres with every
// migration applied (PGlite): a packing day with two products, a freezer box
// and a change of lot, through the same rules as Scan boxes and the same
// record_box; then who can write, the log, and the undo.

import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";
import { currentDayLot, nextDayLot, type DayLotRow } from "../scan/dayLot";
import { decideScan, lotKey, type ScanContext } from "../scan/flow";
import type { Gs1Box } from "../scan/gs1";

let db: PGlite;
const PACKER = "00000000-0000-0000-0000-0000000000b2";
const VIEWER = "00000000-0000-0000-0000-0000000000c3";
const DAY = "2020-01-06"; // a Monday long past: the phone's times are never ahead of the database's clock
const RACK = "10698746488816";
const FAT = "10698746489288";
const ORDER = "00000000-0000-4000-8000-0000000dd001";

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${PACKER}'), ('${VIEWER}');
    insert into public.profiles (id, display_name, role) values ('${PACKER}', 'Chris', 'packing'), ('${VIEWER}', 'Nobody', 'packing');
    update public.profiles set active = false where id = '${VIEWER}';
    insert into public.products (id, name, unit, group_name) values ('dl-rack', 'DL Rack', 'each', 'Racks'), ('dl-fat', 'DL Fat', 'lb', 'Trim');
    insert into public.weeks (id) values ('${DAY}');
    insert into public.customers (id, name) values ('00000000-0000-4000-8000-0000000dc001', 'DL store');
    insert into public.orders (id, week_id, customer_id, status) values ('${ORDER}', '${DAY}', '00000000-0000-4000-8000-0000000dc001', 'ordered');
    insert into public.order_lines (order_id, product_id, qty) values ('${ORDER}', 'dl-rack', 9), ('${ORDER}', 'dl-fat', 90);
    insert into public.freezer_boxes (product_id, qty, qty_left, weight_lb, gtin, serial, pack_date, lot, added_on, client_id, source)
      values ('dl-rack', 1, 1, 21, '${RACK}', '900', '2019-11-04', '110119', '2019-11-04', gen_random_uuid(), 'scan');
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

async function as<T>(user: string, sql: string, params: unknown[] = []): Promise<T[]> {
  try {
    await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

const rows = async () =>
  (await db.query<DayLotRow>(`select id, day::text, lot, old_lot, to_char(set_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') set_at, null as by from public.day_lots`)).rows;

async function setLot(lot: string, at: string) {
  const r = nextDayLot(await rows(), DAY, lot, crypto.randomUUID(), new Date(at));
  await as(PACKER, `insert into public.day_lots (id, day, lot, set_at) values ($1, $2, $3, $4) on conflict (id) do nothing`, [r.id, r.day, r.lot, r.set_at]);
  return r;
}

/** Scan a box as Scan boxes does; saved with record_box when the lot is settled. */
async function scan(gtin: string, serial: string, packDate = DAY, typed?: string) {
  const lots = (await db.query<{ gtin: string; d: string; lot: string }>(`select gtin, pack_date::text d, lot from public.lots`)).rows;
  const fz = (await db.query<{ k: string; lot: string }>(`select gtin || ':' || serial k, lot from public.freezer_boxes where qty_left > 0 and serial is not null`)).rows;
  const ctx: ScanContext = {
    gtinMap: new Map([[RACK, "dl-rack"], [FAT, "dl-fat"]]),
    lots: new Map(lots.map((l) => [lotKey(l.gtin, l.d), l.lot])),
    today: DAY,
    dayLot: currentDayLot(await rows(), DAY)?.lot ?? null,
    freezerLots: new Map(fz.map((f) => [f.k, f.lot])),
    known: new Map(),
    onOrder: null,
    products: new Map(),
  };
  const box = { gtin, serial, packDate, lot: null, weightLb: 20, caseNo: null, serialDate: null } as unknown as Gs1Box;
  const s = decideScan(box, ctx, { lot: typed });
  if (s.kind !== "ready") return s.kind;
  const [r] = await as<{ r: { status: string; id: string } }>(PACKER, `select public.record_box($1::jsonb) r`, [
    JSON.stringify({ client_id: crypto.randomUUID(), order_id: ORDER, product_id: s.productId, source: "scan", weight: 20, lot: s.lot, gtin, serial, pack_date: packDate, scanned_at: `${DAY}T18:00:00Z` }),
  ]);
  expect(r.r.status).toBe("saved");
  return (await db.query<{ lot: string }>(`select lot from public.packing_weights where id = $1`, [r.r.id])).rows[0].lot;
}

describe("a packing day", () => {
  test("two products and a freezer box: the lot is asked once, and the freezer box keeps its own", async () => {
    expect(await scan(RACK, "1")).toBe("need-day-lot");
    await setLot("010320", `${DAY}T16:00:00Z`);
    expect(await scan(RACK, "1")).toBe("010320");
    expect(await scan(FAT, "2")).toBe("010320");
    expect(await scan(RACK, "900", "2019-11-04")).toBe("110119");
    expect(await scan(RACK, "3")).toBe("010320");
    const f = await db.query<{ lot: string; qty_left: string }>(`select lot, qty_left from public.freezer_boxes where serial = '900'`);
    expect(f.rows[0].lot).toBe("110119");
    expect(Number(f.rows[0].qty_left)).toBe(0);
  });

  test("a box packed another day asks for its own lot", async () => {
    expect(await scan(FAT, "4", "2019-12-30")).toBe("need-lot");
    expect(await scan(FAT, "4", "2019-12-30", "122719")).toBe("122719");
  });

  test("a different lot for one box is only that box's", async () => {
    expect(await scan(FAT, "5", DAY, "010120")).toBe("010120");
    expect(await scan(FAT, "6")).toBe("010320");
  });

  test("a change: who, when, old and new are kept; packed boxes keep theirs; the next box has the new one", async () => {
    await setLot("010420", `${DAY}T19:00:00Z`);
    expect(await scan(RACK, "7")).toBe("010420");
    const log = await db.query<{ lot: string; old_lot: string | null; who: string }>(
      `select d.lot, d.old_lot, p.display_name who from public.day_lots d join public.profiles p on p.id = d.set_by order by d.set_at`,
    );
    expect(log.rows).toEqual([
      { lot: "010320", old_lot: null, who: "Chris" },
      { lot: "010420", old_lot: "010320", who: "Chris" },
    ]);
    const packed = await db.query<{ serial: string; lot: string }>(`select serial, lot from public.packing_weights where serial in ('1','2','3','5','6') order by serial`);
    expect(packed.rows.map((r) => r.lot)).toEqual(["010320", "010320", "010320", "010120", "010320"]);
    // The lots remembered that day follow; other days' don't.
    const kept = await db.query<{ d: string; lot: string }>(`select distinct pack_date::text d, lot from public.lots order by 1`);
    expect(kept.rows).toEqual([{ d: "2019-11-04", lot: "110119" }, { d: "2019-12-30", lot: "122719" }, { d: DAY, lot: "010420" }]);
  });

  test("a change made earlier on a phone with no signal doesn't undo a later one", async () => {
    await as(PACKER, `insert into public.day_lots (day, lot, set_at) values ('${DAY}', '010220', '${DAY}T17:00:00Z')`);
    expect(currentDayLot(await rows(), DAY)?.lot).toBe("010420");
    expect((await db.query(`select 1 from public.lots where lot = '010220'`)).rows).toHaveLength(0);
  });
});

describe("the log can't be rewritten", () => {
  test("no changes or deletes, no one else's name, no time ahead of now, 6 digits only", async () => {
    await expect(as(PACKER, `update public.day_lots set lot = '999999'`)).rejects.toThrow(/permission denied/);
    await expect(as(PACKER, `delete from public.day_lots`)).rejects.toThrow(/permission denied/);
    await expect(as(PACKER, `insert into public.day_lots (day, lot) values ('2020-01-13', '12345')`)).rejects.toThrow(/check/);
    await as(PACKER, `insert into public.day_lots (day, lot, set_by, set_at) values ('2020-01-13', '011020', '${VIEWER}', '2090-01-01')`);
    const r = await db.query<{ set_by: string; ok: boolean }>(`select set_by, set_at <= now() ok from public.day_lots where day = '2020-01-13'`);
    expect(r.rows[0]).toEqual({ set_by: PACKER, ok: true });
  });

  test("someone switched off can't add or see one", async () => {
    await expect(as(VIEWER, `insert into public.day_lots (day, lot) values ('2020-01-13', '011120')`)).rejects.toThrow(/row-level security/);
    expect(await as(VIEWER, `select * from public.day_lots`)).toHaveLength(0);
  });
});

test("the undo runs, and boxes keep their lots", async () => {
  await db.exec(readFileSync("supabase/rollback/20261226000100_revert.sql", "utf8"));
  await expect(db.query(`select 1 from public.day_lots`)).rejects.toThrow(/does not exist/);
  expect((await db.query(`select 1 from public.packing_weights where lot is null and gtin is not null`)).rows).toHaveLength(0);
});
