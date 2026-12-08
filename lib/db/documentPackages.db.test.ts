// Saved copies of shipping document PDFs (migration 20261210000100), on a
// local Postgres with every migration applied (PGlite).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb, MIGRATIONS_DIR } from "../ai/testing/migratedDb";

let db: PGlite;
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const ACCOUNTANT = "00000000-0000-0000-0000-0000000000c3";
const LEAD = "00000000-0000-0000-0000-0000000000d4";
const PACKER = "00000000-0000-0000-0000-0000000000b2";
const PARTY = "00000000-0000-4000-8000-0000000fd010";
const STORE = "00000000-0000-4000-8000-0000000fd001";
const WEEK = "2026-12-07";
const HASH = "a".repeat(64);

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${ACCOUNTANT}'), ('${LEAD}'), ('${PACKER}');
    insert into public.profiles (id, display_name, role) values
      ('${ADMIN}', 'Raven', 'admin'), ('${ACCOUNTANT}', 'Adele', 'billing'), ('${LEAD}', 'Kathy', 'office'), ('${PACKER}', 'Chris', 'packing');
    insert into public.parties (id, name, code) values ('${PARTY}', 'DP Distributor', 'DPD');
    insert into public.customers (id, name) values ('${STORE}', 'DP store');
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

const save = (who: string, v: number, o: { party?: string; store?: string; path?: string; savedBy?: string } = {}) =>
  as(
    who,
    `insert into public.document_packages (week_id, party_id, customer_id, version, content_hash, file_name, storage_path, pages, bytes, saved_by, saved_by_name)
     values ('${WEEK}', ${o.party ? `'${o.party}'` : "null"}, ${o.store ? `'${o.store}'` : "null"}, ${v}, '${HASH}', 'Inv 3006 - x.pdf',
             '${o.path ?? `${WEEK}/x-${v}-${Math.random()}.pdf`}', 3, 1000, '${o.savedBy ?? who}', 'Someone')`,
  );

describe("document_packages", () => {
  test("the Accountant and admins keep a copy", async () => {
    expect((await save(ACCOUNTANT, 1, { party: PARTY })).error).toBeNull();
    expect((await save(ADMIN, 2, { party: PARTY })).error).toBeNull();
    expect((await save(ADMIN, 1, { store: STORE })).error).toBeNull();
  });

  test("one row per version, one recipient", async () => {
    expect((await save(ADMIN, 2, { party: PARTY })).error).toMatch(/duplicate|unique/);
    expect((await save(ADMIN, 9, { party: PARTY, store: STORE })).error).toMatch(/check/);
    expect((await save(ADMIN, 9)).error).toMatch(/check/);
  });

  test("a copy is saved as the person saving it, never as someone else", async () => {
    expect((await save(ACCOUNTANT, 3, { party: PARTY, savedBy: ADMIN })).error).toMatch(/row-level security/);
  });

  test("the Operations lead and Packing can't add one", async () => {
    expect((await save(LEAD, 5, { party: PARTY })).error).toMatch(/row-level security/);
    expect((await save(PACKER, 5, { party: PARTY })).error).toMatch(/row-level security|permission/);
  });

  test("the Operations lead sees the copies; Packing doesn't", async () => {
    expect((await as(LEAD, `select * from public.document_packages`)).rows.length).toBe(3);
    expect((await as(PACKER, `select * from public.document_packages`)).rows.length).toBe(0);
  });

  test("copies are never changed or deleted", async () => {
    expect((await as(ADMIN, `update public.document_packages set file_name = 'x' where party_id = '${PARTY}'`)).error).toMatch(/permission/);
    expect((await as(ADMIN, `delete from public.document_packages`)).error).toMatch(/permission/);
    const r = await db.query<{ n: number }>(`select count(*)::int as n from public.document_packages`);
    expect(r.rows[0].n).toBe(3);
  });

  test("the bucket is private, with read and add rules only", async () => {
    const b = await db.query<{ public: boolean }>(`select public from storage.buckets where id = 'shipping-docs'`);
    expect(b.rows).toEqual([{ public: false }]);
    const p = await db.query<{ policyname: string; cmd: string }>(
      `select policyname, cmd from pg_policies where schemaname = 'storage' and policyname like 'shipping-docs%' order by policyname`,
    );
    expect(p.rows).toEqual([
      { policyname: "shipping-docs: add", cmd: "INSERT" },
      { policyname: "shipping-docs: read", cmd: "SELECT" },
    ]);
  });

  test("saves are in the audit log", async () => {
    const r = await db.query<{ n: number }>(`select count(*)::int as n from public.audit_log where table_name = 'document_packages'`);
    expect(r.rows[0].n).toBe(3);
  });

  test("the undo file removes it, and the migration runs again after", async () => {
    await db.exec(`delete from public.document_packages; delete from storage.objects where bucket_id = 'shipping-docs';`);
    await db.exec(readFileSync(join(process.cwd(), "supabase", "rollback", "20261210000100_revert.sql"), "utf8"));
    expect((await db.query(`select to_regclass('public.document_packages') as t`)).rows).toEqual([{ t: null }]);
    expect((await db.query(`select id from storage.buckets where id = 'shipping-docs'`)).rows).toEqual([]);
    await db.exec(readFileSync(join(MIGRATIONS_DIR, "20261210000100_document_packages.sql"), "utf8"));
    expect((await db.query(`select to_regclass('public.document_packages')::text as t`)).rows).toEqual([{ t: "document_packages" }]);
  });
});
