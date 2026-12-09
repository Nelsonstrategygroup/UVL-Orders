// Saved copies of invoice PDFs (migration 20261210000200), on a local
// Postgres with every migration applied (PGlite).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb, MIGRATIONS_DIR } from "../ai/testing/migratedDb";

let db: PGlite;
const ACCOUNTANT = "00000000-0000-0000-0000-0000000000c3";
const LEAD = "00000000-0000-0000-0000-0000000000d4";
const PARTY = "00000000-0000-4000-8000-0000000fe010";
const CHAIN = "00000000-0000-4000-8000-0000000fe001";
const WEEK = "2026-12-07";
const HASH = "b".repeat(64);

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${ACCOUNTANT}'), ('${LEAD}');
    insert into public.profiles (id, display_name, role) values ('${ACCOUNTANT}', 'Raven', 'billing'), ('${LEAD}', 'Kathy', 'office');
    insert into public.parties (id, name, code) values ('${PARTY}', 'IC Distributor', 'ICD');
    insert into public.customers (id, name, bills_for_locations) values ('${CHAIN}', 'IC chain', true);
    insert into public.weeks (id) values ('${WEEK}') on conflict do nothing;
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

async function as(user: string, sql: string): Promise<{ error: string | null; rows: unknown[] }> {
  try {
    await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
    const r = await db.query(sql);
    return { error: null, rows: r.rows };
  } catch (e) {
    return { error: (e as Error).message, rows: [] };
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

const save = (kind: string | null, v: number, o: { party?: string; store?: string } = {}) =>
  as(
    ACCOUNTANT,
    `insert into public.document_packages (${kind ? "kind, " : ""}week_id, party_id, customer_id, version, content_hash, file_name, storage_path, pages, bytes, saved_by, saved_by_name)
     values (${kind ? `'${kind}', ` : ""}'${WEEK}', ${o.party ? `'${o.party}'` : "null"}, ${o.store ? `'${o.store}'` : "null"}, ${v}, '${HASH}', 'Inv 3006 - x.pdf',
             '${WEEK}/ic-${v}-${Math.random()}.pdf', 3, 1000, '${ACCOUNTANT}', 'Raven')`,
  );

describe("invoice copies", () => {
  test("shipping copies are as before; invoice copies count their own versions", async () => {
    expect((await save(null, 1, { store: CHAIN })).error).toBeNull();
    expect((await save("invoices", 1, { store: CHAIN })).error).toBeNull();
    expect((await save("invoices", 1, { store: CHAIN })).error).toMatch(/duplicate|unique/);
    expect((await save("invoices", 2, { store: CHAIN })).error).toBeNull();
    const r = await db.query<{ kind: string; n: number }>(`select kind, count(*)::int as n from public.document_packages group by kind order by kind`);
    expect(r.rows).toEqual([
      { kind: "invoices", n: 2 },
      { kind: "shipping", n: 1 },
    ]);
  });

  test("an invoice copy is for a customer, never a company on a route", async () => {
    expect((await save("invoices", 1, { party: PARTY })).error).toMatch(/check/);
    expect((await save("other", 1, { store: CHAIN })).error).toMatch(/check/);
  });

  test("who saved what stays readable; the files take seeing Invoices", async () => {
    expect((await as(LEAD, `select * from public.document_packages`)).rows.length).toBe(3);
    const p = await db.query<{ qual: string }>(`select qual from pg_policies where schemaname = 'storage' and policyname = 'shipping-docs: read'`);
    expect(p.rows[0].qual).toContain("invoices");
    expect(p.rows[0].qual).not.toContain("downloads");
  });

  test("the undo file removes it, and the migration runs again after", async () => {
    await db.exec(readFileSync(join(process.cwd(), "supabase", "rollback", "20261210000200_revert.sql"), "utf8"));
    const cols = await db.query(`select 1 from information_schema.columns where table_name = 'document_packages' and column_name = 'kind'`);
    expect(cols.rows).toEqual([]);
    expect((await db.query<{ n: number }>(`select count(*)::int as n from public.document_packages`)).rows[0].n).toBe(1);
    const p = await db.query<{ qual: string }>(`select qual from pg_policies where schemaname = 'storage' and policyname = 'shipping-docs: read'`);
    expect(p.rows[0].qual).toContain("downloads");
    await db.exec(readFileSync(join(MIGRATIONS_DIR, "20261210000200_invoice_copies.sql"), "utf8"));
    expect((await save("invoices", 1, { store: CHAIN })).error).toBeNull();
  });
});
