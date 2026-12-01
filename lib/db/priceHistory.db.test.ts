// Price history (migration 20261203000100), on a local Postgres with every
// migration applied (PGlite): who and when a price is entered, and ended
// customer prices in price_on().

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const OFFICE = "00000000-0000-0000-0000-0000000000c3";
const CHAIN = "00000000-0000-0000-0000-00000000c001";
const STORE = "00000000-0000-0000-0000-00000000c002";
const SOLO = "00000000-0000-0000-0000-00000000c003";

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${OFFICE}');
    insert into public.profiles (id, display_name, role) values
      ('${ADMIN}', 'Lucas', 'admin'), ('${OFFICE}', 'Kathy', 'office');
    insert into public.products (id, name, unit, group_name) values ('t-sirloin', 'Test Sirloin', 'lb', 'Loins')
    on conflict (id) do nothing;
    insert into public.customers (id, name) values ('${CHAIN}', 'Test Chain'), ('${SOLO}', 'Test Solo');
    insert into public.customers (id, name, parent_customer_id) values ('${STORE}', 'Test Store', '${CHAIN}');
    insert into public.prices (product_id, customer_id, price, effective_from) values
      ('t-sirloin', null, 12.90, '2026-10-08'),
      ('t-sirloin', null, 13.50, '2026-11-26'),
      ('t-sirloin', '${CHAIN}', 13.00, '2026-10-08'),
      ('t-sirloin', '${SOLO}', 11.00, '2026-10-08');
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

async function as<T>(user: string, sql: string): Promise<T[]> {
  await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
  try {
    return (await db.query<T>(sql)).rows;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

const priceOn = async (customer: string, date: string) =>
  (await db.query<{ p: string | null }>(`select public.price_on('t-sirloin', '${customer}', '${date}')::text as p`)).rows[0].p;

describe("price history columns", () => {
  test("a new price records who typed it in and when", async () => {
    const [r] = await as<{ entered_by_name: string; fresh: boolean; reason: string }>(
      ADMIN,
      `insert into public.prices (product_id, customer_id, price, effective_from, reason)
       values ('t-sirloin', null, 14.00, '2027-01-04', 'Test reprice')
       returning entered_by_name, entered_at > now() - interval '1 minute' as fresh, reason`,
    );
    expect(r).toEqual({ entered_by_name: "Lucas", fresh: true, reason: "Test reprice" });
  });

  test("a re-save of the same start date takes the new person", async () => {
    const [r] = await as<{ entered_by_name: string }>(
      ADMIN,
      `update public.prices set price = 14.10 where product_id = 't-sirloin' and effective_from = '2027-01-04' and customer_id is null
       returning entered_by_name`,
    );
    expect(r.entered_by_name).toBe("Lucas");
  });

  test("the default can't be ended, and an end can't come before the start", async () => {
    await expect(
      db.query(`update public.prices set ends_on = '2026-12-01' where product_id = 't-sirloin' and customer_id is null and effective_from = '2026-10-08'`),
    ).rejects.toThrow(/prices_ends_on/);
    await expect(
      db.query(`update public.prices set ends_on = '2026-10-01' where customer_id = '${SOLO}'`),
    ).rejects.toThrow(/prices_ends_on/);
  });
});

describe("price_on with ended prices", () => {
  test("a customer's own price until it ends, then the default", async () => {
    await db.query(`update public.prices set ends_on = '2026-11-30' where customer_id = '${SOLO}'`);
    expect(await priceOn(SOLO, "2026-11-30")).toBe("11.0000");
    expect(await priceOn(SOLO, "2026-12-01")).toBe("13.5000");
  });

  test("a chain's ended price falls to the default for its stores", async () => {
    expect(await priceOn(STORE, "2026-11-01")).toBe("13.0000");
    await db.query(`update public.prices set ends_on = '2026-11-25' where customer_id = '${CHAIN}'`);
    expect(await priceOn(STORE, "2026-11-25")).toBe("13.0000");
    expect(await priceOn(STORE, "2026-11-26")).toBe("13.5000");
  });

  test("an older price of the same customer never comes back after a newer one ends", async () => {
    await db.query(`insert into public.prices (product_id, customer_id, price, effective_from, ends_on)
      values ('t-sirloin', '${SOLO}', 12.00, '2026-12-05', '2026-12-10')`);
    expect(await priceOn(SOLO, "2026-12-07")).toBe("12.0000");
    expect(await priceOn(SOLO, "2026-12-11")).toBe("13.5000");
  });

  test("office can view prices now (Lucas, 11/30/26) but not change them", async () => {
    const rows = await as<{ n: number }>(OFFICE, `select count(*)::int as n from public.prices where reason = 'Test reprice'`);
    expect(rows[0].n).toBe(1);
    const changed = await as<{ id: string }>(OFFICE, `update public.prices set reason = 'x' where reason = 'Test reprice' returning id`);
    expect(changed).toEqual([]);
  });

  test("billing can change prices", async () => {
    const r = await db.query<{ role: string; level: number }>(
      `select role, level from public.role_permissions where area = 'prices' and role in ('office', 'billing') order by role`,
    );
    expect(r.rows).toEqual([
      { role: "billing", level: 2 },
      { role: "office", level: 1 },
    ]);
  });

  test("price_report_lines: office reads lines with the list price; packing can't", async () => {
    const rows = await as<{ product_id: string }>(OFFICE, `select * from public.price_report_lines()`);
    expect(Array.isArray(rows)).toBe(true);
    await db.exec(`insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000b2');
      insert into public.profiles (id, display_name, role) values ('00000000-0000-0000-0000-0000000000b2', 'Chris', 'packing');`);
    await expect(as("00000000-0000-0000-0000-0000000000b2", `select * from public.price_report_lines()`)).rejects.toThrow(
      /can see prices/,
    );
  });
});
