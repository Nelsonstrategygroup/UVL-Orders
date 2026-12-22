// Who gets which shipping documents (migration 20261208000100), on a local
// Postgres with every migration applied (PGlite).

import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const PACKER = "00000000-0000-0000-0000-0000000000b2";
const PARTY = "00000000-0000-4000-8000-0000000fd010";
const STORE = "00000000-0000-4000-8000-0000000fd001";

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${PACKER}');
    insert into public.profiles (id, display_name, role) values ('${ADMIN}', 'Raven', 'admin'), ('${PACKER}', 'Chris', 'packing');
    insert into public.parties (id, name, code) values ('${PARTY}', 'PD Distributor', 'PDD');
    insert into public.customers (id, name) values ('${STORE}', 'PD store');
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

describe("party_documents", () => {
  test("an admin ticks a document for a party", async () => {
    expect(await as(ADMIN, `insert into public.party_documents (party_id, kind, gets) values ('${PARTY}', 'pallet_labels', true)`)).toBeNull();
  });

  test("invoices to a party need a reason", async () => {
    expect(await as(ADMIN, `insert into public.party_documents (party_id, kind, gets, reason) values ('${PARTY}', 'invoices', true, ' ')`)).toMatch(/check/);
    expect(await as(ADMIN, `insert into public.party_documents (party_id, kind, gets, reason) values ('${PARTY}', 'invoices', true, 'They asked for copies')`)).toBeNull();
  });

  test("a location's own invoice needs no reason; it can't get a bill of lading", async () => {
    expect(await as(ADMIN, `insert into public.party_documents (customer_id, kind, gets) values ('${STORE}', 'invoices', false)`)).toBeNull();
    expect(await as(ADMIN, `insert into public.party_documents (customer_id, kind, gets) values ('${STORE}', 'bol', true)`)).toMatch(/check/);
  });

  test("one recipient only, one row per document", async () => {
    expect(await as(ADMIN, `insert into public.party_documents (party_id, customer_id, kind, gets) values ('${PARTY}', '${STORE}', 'packing_lists', true)`)).toMatch(/check/);
    expect(await as(ADMIN, `insert into public.party_documents (party_id, kind, gets) values ('${PARTY}', 'pallet_labels', false)`)).toMatch(/duplicate|unique/);
  });

  test("packing can read it but not change it", async () => {
    expect(await as(PACKER, `select * from public.party_documents`)).toBeNull();
    await as(PACKER, `delete from public.party_documents where party_id = '${PARTY}'`);
    const r = await db.query<{ n: number }>(`select count(*)::int as n from public.party_documents where party_id = '${PARTY}'`);
    expect(r.rows[0].n).toBe(2);
  });

  test("changes are in the audit log", async () => {
    const r = await db.query<{ n: number }>(`select count(*)::int as n from public.audit_log where table_name = 'party_documents'`);
    expect(r.rows[0].n).toBeGreaterThan(0);
  });
});

describe("the PCC check-off sheet (20261229000100)", () => {
  const PCC = "00000000-0000-4000-8000-0000000fd098";
  const PLY = "00000000-0000-4000-8000-0000000fd097";
  const WHY = "Plymouth requested invoices, 12/22/26 (Lucas)";
  type Row = { kind: string; gets: boolean; reason: string; whose: string | null };
  const rows = async () => {
    const r = await db.query<Row>(
      `select d.kind, d.gets, d.reason, c.name as whose from public.party_documents d join public.parties p on p.id = d.party_id left join public.customers c on c.id = d.only_customer_id
       where p.name = 'Plymouth Poultry' and d.kind <> 'bol' order by d.kind`,
    );
    return r.rows;
  };
  const others = async () => (await db.query(`select * from public.party_documents where party_id = '${PARTY}' order by id`)).rows;
  const settings = () => /do \$\$[\s\S]*?end \$\$;/.exec(readFileSync("supabase/migrations/20261229000100_pcc_check_off.sql", "utf8"))![0];

  test("a check-off sheet lists every case, so it can't name a customer (20261230000100)", async () => {
    expect(await as(ADMIN, `insert into public.party_documents (party_id, kind, gets, only_customer_id) values ('${PARTY}', 'check_off', true, '${PCC}')`)).toMatch(/check/);
    expect(await as(ADMIN, `insert into public.party_documents (party_id, kind, gets) values ('${PARTY}', 'check_off', true)`)).toBeNull();
    expect(await as(ADMIN, `delete from public.party_documents where party_id = '${PARTY}' and kind = 'check_off'`)).toBeNull();
  });

  test("Plymouth's settings, with the reason in the audit log; no other company's change", async () => {
    await db.exec(`
      insert into public.parties (id, name, code) select '${PLY}', 'Plymouth Poultry', 'PP' where not exists (select 1 from public.parties where name = 'Plymouth Poultry');
      insert into public.customers (id, name) select '${PCC}', 'PCC' where not exists (select 1 from public.customers where name = 'PCC');
    `);
    const before = await others();
    // As it went live: 20261229 alone, then 20261230 on top.
    await db.exec(readFileSync("supabase/rollback/20261230000100_revert.sql", "utf8"));
    await db.exec(settings());
    expect((await rows())[0]).toEqual({ kind: "check_off", gets: true, reason: "", whose: "PCC" });
    await db.exec(readFileSync("supabase/migrations/20261230000100_check_off_every_case.sql", "utf8"));
    expect(await rows()).toEqual([
      { kind: "check_off", gets: true, reason: "", whose: null },
      { kind: "invoices", gets: true, reason: WHY, whose: null },
      { kind: "packing_lists", gets: false, reason: WHY, whose: null },
      { kind: "weight_summary", gets: false, reason: "", whose: null },
    ]);
    expect(await others()).toEqual(before);
    const log = await db.query<{ n: number }>(`select count(*)::int as n from public.audit_log where table_name = 'party_documents' and new_data->>'kind' = 'invoices' and new_data->>'reason' = '${WHY}'`);
    expect(log.rows[0].n).toBeGreaterThan(0);
  });

  test("the undo puts the 12/21 package back: PCC's invoices only", async () => {
    await db.exec(readFileSync("supabase/rollback/20261230000100_revert.sql", "utf8"));
    expect((await rows())[0]).toEqual({ kind: "check_off", gets: true, reason: "", whose: "PCC" });
    await db.exec(readFileSync("supabase/rollback/20261229000100_revert.sql", "utf8"));
    expect(await rows()).toEqual([
      { kind: "invoices", gets: true, reason: "PCC requested full invoices with deliveries (12/21/26)", whose: "PCC" },
      { kind: "packing_lists", gets: true, reason: "", whose: null },
      { kind: "weight_summary", gets: true, reason: "", whose: "PCC" },
    ]);
  });
});

describe("the Plymouth package (20261224000100)", () => {
  const PCC = "00000000-0000-4000-8000-0000000fd099";
  test("invoices can be one customer's; a weight summary must name its customer", async () => {
    expect(await as(ADMIN, `update public.party_documents set only_customer_id = '${PCC}' where party_id = '${PARTY}' and kind = 'invoices'`)).toBeNull();
    expect(await as(ADMIN, `insert into public.party_documents (party_id, kind, gets) values ('${PARTY}', 'weight_summary', true)`)).toMatch(/check/);
    expect(await as(ADMIN, `insert into public.party_documents (party_id, kind, gets, only_customer_id) values ('${PARTY}', 'weight_summary', true, '${PCC}')`)).toBeNull();
  });
  test("other documents can't be limited", async () => {
    expect(await as(ADMIN, `update public.party_documents set only_customer_id = '${PCC}' where party_id = '${PARTY}' and kind = 'pallet_labels'`)).toMatch(/check/);
  });
  test("the undo turns a limited party's invoices off, never on for everyone", async () => {
    await db.exec(readFileSync("supabase/rollback/20261224000100_revert.sql", "utf8"));
    const r = await db.query<{ kind: string; gets: boolean }>(`select kind, gets from public.party_documents where party_id = '${PARTY}' and kind in ('invoices', 'weight_summary')`);
    expect(r.rows).toEqual([{ kind: "invoices", gets: false }]);
  });
});
