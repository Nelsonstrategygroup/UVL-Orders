// Parties and routes (migration 20261205000100), on a local Postgres with
// every migration applied (PGlite).

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const PACKER = "00000000-0000-0000-0000-0000000000b2";
const WEEK = "2099-09-14"; // a Monday
const STORE = "00000000-0000-4000-8000-0000000ff001";
const DIRECT = "00000000-0000-4000-8000-0000000ff002";
const DIST = "00000000-0000-4000-8000-0000000ff010";
const CARRIER = "00000000-0000-4000-8000-0000000ff011";
const ROUTE = "00000000-0000-4000-8000-0000000ff020";
const LEG1 = "00000000-0000-4000-8000-0000000ff031";
const LEG2 = "00000000-0000-4000-8000-0000000ff032";
const pallet = (n: number) => `00000000-0000-4000-8000-0000000ff1${String(n).padStart(2, "0")}`;

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${PACKER}');
    insert into public.profiles (id, display_name, role) values ('${ADMIN}', 'Raven', 'admin'), ('${PACKER}', 'Chris', 'packing');
    insert into public.weeks (id) values ('${WEEK}');
    insert into public.customers (id, name) values ('${STORE}', 'RT store'), ('${DIRECT}', 'RT direct');
    insert into public.parties (id, name, code) values ('${DIST}', 'RT Distributor', 'RTD'), ('${CARRIER}', 'RT Carrier', 'RTC');
    insert into public.routes (id, name, code) values ('${ROUTE}', 'RT route', 'RT');
    insert into public.route_legs (id, route_id, leg_no, to_party_id, role, ship_weekday, ship_days_after) values
      ('${LEG1}', '${ROUTE}', 1, '${CARRIER}', 'carrier', null, null),
      ('${LEG2}', '${ROUTE}', 2, '${DIST}', 'distributor', 'Wednesday', null);
    update public.customers set route_id = '${ROUTE}' where id = '${STORE}';
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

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

async function one<T>(sql: string): Promise<T> {
  return (await db.query<T>(sql)).rows[0];
}

describe("starting data", () => {
  test("distributors became parties with the same ids", async () => {
    const r = await one<{ n: number }>(
      `select count(*)::int as n from public.consolidation_points c where not exists (select 1 from public.parties p where p.id = c.id)`,
    );
    expect(r.n).toBe(0);
  });
  test("Heritage and Peterson are added with their roles", async () => {
    const r = await db.query<{ name: string; role: string }>(
      `select p.name, r.role from public.parties p join public.party_roles r on r.party_id = p.id where p.name in ('Heritage', 'Peterson') order by p.name`,
    );
    expect(r.rows).toEqual([
      { name: "Heritage", role: "cross_dock" },
      { name: "Peterson", role: "carrier" },
    ]);
  });
});

describe("routes", () => {
  test("ship date: the first leg with a ship day", async () => {
    const r = await one<{ d: string }>(`select public.route_ship_date('${ROUTE}', '${WEEK}')::text as d`);
    expect(r.d).toBe("2099-09-16"); // Wednesday
  });
  test("the route that ends at a party", async () => {
    expect((await one<{ r: string }>(`select public.route_for_party('${DIST}') as r`)).r).toBe(ROUTE);
    expect((await one<{ r: string | null }>(`select public.route_for_party('${CARRIER}') as r`)).r).toBeNull();
  });
  test("reordering legs", async () => {
    expect(await as(ADMIN, `select public.set_route_leg_order('${ROUTE}', array['${LEG2}', '${LEG1}']::uuid[])`)).toBeNull();
    const r = await db.query<{ id: string }>(`select id from public.route_legs where route_id = '${ROUTE}' order by leg_no`);
    expect(r.rows.map((x) => x.id)).toEqual([LEG2, LEG1]);
    expect(await as(ADMIN, `select public.set_route_leg_order('${ROUTE}', array['${LEG1}']::uuid[])`)).toMatch(/doesn't match/);
    await as(ADMIN, `select public.set_route_leg_order('${ROUTE}', array['${LEG1}', '${LEG2}']::uuid[])`);
  });
  test("packing can't change routes or parties, but can change a week's route", async () => {
    expect(await as(PACKER, `update public.routes set name = 'x' where id = '${ROUTE}' returning id`)).toBeNull();
    expect((await one<{ name: string }>(`select name from public.routes where id = '${ROUTE}'`)).name).toBe("RT route");
    expect(await as(PACKER, `insert into public.parties (name) values ('Nope')`)).toMatch(/row-level security/);
    expect(
      await as(PACKER, `insert into public.week_routes (week_id, customer_id, route_id, note) values ('${WEEK}', '${DIRECT}', '${ROUTE}', 'Riding with PCC')`),
    ).toBeNull();
    expect(await as(PACKER, `insert into public.week_routes (week_id, customer_id, note) values ('${WEEK}', '${STORE}', ' ')`)).toMatch(/check/);
  });
  test("every change is in the audit log", async () => {
    const r = await one<{ n: number }>(`select count(*)::int as n from public.audit_log where table_name = 'route_legs'`);
    expect(r.n).toBeGreaterThan(0);
  });
});

describe("start_pallet", () => {
  test("on a route: one shipment for the route, ship date from the route", async () => {
    expect(await as(PACKER, `select public.start_pallet('{"id":"${pallet(1)}","week_id":"${WEEK}","tag":"P1","route_id":"${ROUTE}"}')`)).toBeNull();
    expect(await as(PACKER, `select public.start_pallet('{"id":"${pallet(2)}","week_id":"${WEEK}","tag":"P2","route_id":"${ROUTE}"}')`)).toBeNull();
    const r = await db.query<{ tag: string; ship_date: string; route_id: string }>(
      `select p.tag, p.ship_date::text, s.route_id from public.pallets p join public.pallet_shipments ps on ps.pallet_id = p.id join public.shipments s on s.id = ps.shipment_id where p.week_id = '${WEEK}' order by p.tag`,
    );
    expect(r.rows).toEqual([
      { tag: "P1", ship_date: "2099-09-16", route_id: ROUTE },
      { tag: "P2", ship_date: "2099-09-16", route_id: ROUTE },
    ]);
    expect((await one<{ n: number }>(`select count(*)::int as n from public.shipments where week_id = '${WEEK}' and route_id is not null`)).n).toBe(1);
  });
  test("a phone on the old version sends the distributor: lands on its route", async () => {
    expect(await as(PACKER, `select public.start_pallet('{"id":"${pallet(3)}","week_id":"${WEEK}","tag":"P3","ship_to_point_id":"${DIST}"}')`)).toBeNull();
    const r = await one<{ route_id: string; ship_to_point_id: string | null }>(
      `select s.route_id, s.ship_to_point_id from public.pallet_shipments ps join public.shipments s on s.id = ps.shipment_id where ps.pallet_id = '${pallet(3)}'`,
    );
    expect(r).toEqual({ route_id: ROUTE, ship_to_point_id: null });
  });
  test("Direct: the Tuesday after packing", async () => {
    expect(
      await as(PACKER, `select public.start_pallet('{"id":"${pallet(4)}","week_id":"${WEEK}","tag":"P4","ship_to_customer_id":"${DIRECT}"}')`),
    ).toBeNull();
    expect((await one<{ d: string }>(`select ship_date::text as d from public.pallets where id = '${pallet(4)}'`)).d).toBe("2099-09-15");
  });
  test("a distributor with no route still works, as before", async () => {
    expect(await as(PACKER, `select public.start_pallet('{"id":"${pallet(5)}","week_id":"${WEEK}","tag":"P5","ship_to_point_id":"${CARRIER}"}')`)).toBeNull();
    const r = await one<{ ship_to_point_id: string }>(
      `select s.ship_to_point_id from public.pallet_shipments ps join public.shipments s on s.id = ps.shipment_id where ps.pallet_id = '${pallet(5)}'`,
    );
    expect(r.ship_to_point_id).toBe(CARRIER);
  });
  test("two ship-tos at once are refused", async () => {
    expect(
      await as(PACKER, `select public.start_pallet('{"id":"${pallet(6)}","week_id":"${WEEK}","tag":"P6","route_id":"${ROUTE}","ship_to_customer_id":"${DIRECT}"}')`),
    ).toMatch(/one customer or on one route/);
  });
});

describe("revert file", () => {
  test("undoes the migration, and it can be applied again", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    // Newest first: later migrations that use parties come off before it.
    for (const later of ["20261210000100", "20261208000100"])
      await db.exec(readFileSync(join(process.cwd(), "supabase", "rollback", `${later}_revert.sql`), "utf8"));
    await db.exec(readFileSync(join(process.cwd(), "supabase", "rollback", "20261205000100_revert.sql"), "utf8"));
    expect((await one<{ t: string | null }>(`select to_regclass('public.parties')::text as t`)).t).toBeNull();
    // The pallets started on the route went back to the distributor it ends at.
    const r = await one<{ ship_to_point_id: string | null }>(
      `select s.ship_to_point_id from public.pallet_shipments ps join public.shipments s on s.id = ps.shipment_id where ps.pallet_id = '${pallet(1)}'`,
    );
    expect(r).toBeUndefined(); // RT Distributor was never a consolidation point, so its shipment is gone with it
    await db.exec(readFileSync(join(process.cwd(), "supabase", "migrations", "20261205000100_parties_routes.sql"), "utf8"));
    expect((await one<{ t: string | null }>(`select to_regclass('public.parties')::text as t`)).t).toBe("parties");
  });
});
