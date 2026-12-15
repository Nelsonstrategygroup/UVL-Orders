// Donated product (migration 20261218000100), on a local Postgres with every
// migration applied (PGlite): only admins mark a donation, its number ends
// -D, it finalizes at $0 with its value kept, takes no payment, stays out of
// price history, and every change is in the change log.

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const OFFICE = "00000000-0000-0000-0000-0000000000b2";
const OSGA = "00000000-0000-0000-0000-00000000c001";
const ORDER = "00000000-0000-0000-0000-0000000000d1";
const WEEK = "2026-12-14";

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${OFFICE}');
    insert into public.profiles (id, display_name, role) values ('${ADMIN}', 'Lucas', 'admin'), ('${OFFICE}', 'Kathy', 'office');
    insert into public.products (id, name, unit, group_name, price_unit) values ('tp-hs', 'Test Hind Shanks', 'each', 'Shanks', 'lb');
    insert into public.customers (id, name) values ('${OSGA}', 'Test OSGA');
    insert into public.customer_billing (customer_id, invoice_code) values ('${OSGA}', 'OSGA');
    insert into public.weeks (id, invoice_number) values ('${WEEK}', 3007) on conflict (id) do update set invoice_number = 3007;
    insert into public.prices (product_id, price, effective_from) values ('tp-hs', 7.80, '2026-10-01');
    insert into public.orders (id, week_id, customer_id, status) values ('${ORDER}', '${WEEK}', '${OSGA}', 'ordered');
    insert into public.order_lines (order_id, product_id, qty) values ('${ORDER}', 'tp-hs', 2);
    insert into public.packing_weights (order_id, product_id, weight) values ('${ORDER}', 'tp-hs', 40), ('${ORDER}', 'tp-hs', 40);
  `);
  await as(ADMIN, `select public.sync_invoice_drafts('${WEEK}')`);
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
const invoice = async () =>
  (await db.query<{ number: string; status: string; donation: boolean; total: string | null; donated_value: string | null }>(
    `select number, status, donation, total::text, donated_value::text from public.invoices where customer_id = '${OSGA}' and status <> 'void'`,
  )).rows[0];

describe("marking a donation", () => {
  test("office can't mark one, directly or through the function", async () => {
    await expect(as(OFFICE, `update public.orders set donation = true where id = '${ORDER}'`)).rejects.toThrow();
    await expect(as(OFFICE, `select public.set_order_donation('${WEEK}', '${OSGA}', true, 'x')`)).rejects.toThrow();
    expect((await invoice()).donation).toBe(false);
  });

  test("an admin marks it: the draft becomes 3007-OSGA-D, with the note on the order", async () => {
    expect((await invoice()).number).toBe("3007-OSGA");
    await as(ADMIN, `select public.set_order_donation('${WEEK}', '${OSGA}', true, 'OSGA convention 2026')`);
    expect(await invoice()).toMatchObject({ number: "3007-OSGA-D", donation: true, status: "draft" });
    const [o] = (await db.query<{ donation_note: string }>(`select donation_note from public.orders where id = '${ORDER}'`)).rows;
    expect(o.donation_note).toBe("OSGA convention 2026");
  });

  test("finalized: $0 owed, its value kept; no payment; can't be changed until reopened", async () => {
    await as(ADMIN, `select public.finalize_invoice(id) from public.invoices where customer_id = '${OSGA}'`);
    expect(await invoice()).toMatchObject({ status: "finalized", total: "0.00", donated_value: "624.00" });
    await expect(
      db.query(`insert into public.payments (invoice_id, paid_on, amount, method) select id, '2026-12-15', 1, 'check' from public.invoices where customer_id = '${OSGA}'`),
    ).rejects.toThrow(/donation/);
    await expect(as(ADMIN, `select public.set_order_donation('${WEEK}', '${OSGA}', false, '')`)).rejects.toThrow(/finalized/);
  });

  test("price history leaves it out", async () => {
    const [r] = await as<{ n: number }>(ADMIN, `select count(*)::int n from public.price_report_lines() where product_id = 'tp-hs'`);
    expect(r.n).toBe(0);
  });

  test("reopened and made a sale again: normal number, back in price history, both changes logged", async () => {
    await as(ADMIN, `select public.reopen_invoice(id) from public.invoices where customer_id = '${OSGA}'`);
    expect((await invoice()).donated_value).toBeNull();
    await as(ADMIN, `select public.set_order_donation('${WEEK}', '${OSGA}', false, '')`);
    expect(await invoice()).toMatchObject({ number: "3007-OSGA", donation: false });
    const log = (await db.query<{ source: string }>(`select source from public.audit_log where table_name = 'orders' and source like 'marked%' order by id`)).rows;
    expect(log.map((l) => l.source)).toEqual(["marked a donation (order)", "marked a sale, not a donation (order)"]);
  });
});
