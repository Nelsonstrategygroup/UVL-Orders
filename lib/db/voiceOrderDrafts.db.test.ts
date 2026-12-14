// Voice drafts, notes for Kathy and spoken product names (migration
// 20261216000100), on a local Postgres with every migration applied (PGlite).
// 12/5/26 tests 6 and 7: a draft changes nothing until approved; approving
// replaces the order, and the history keeps the old and new lines.

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { migratedDb } from "../ai/testing/migratedDb";

let db: PGlite;
const ADMIN = "00000000-0000-0000-0000-00000000f001";
const OFFICE = "00000000-0000-0000-0000-00000000f002";
const PACKER = "00000000-0000-0000-0000-00000000f003";
const STORE = "00000000-0000-0000-0000-00000000f101";
const WEEK = "2026-12-14";

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${ADMIN}'), ('${OFFICE}'), ('${PACKER}');
    insert into public.profiles (id, display_name, role) values
      ('${ADMIN}', 'Kathy Panner', 'admin'), ('${OFFICE}', 'Olive Office', 'office'), ('${PACKER}', 'Pat Packer', 'packing');
    insert into public.products (id, name, unit, group_name, order_step) values
      ('cp-cap-on-rack', 'Racks', 'each', 'Racks', 1), ('cp-front-shanks', 'Front Shanks', 'pack', 'Shanks', 1),
      ('cp-le-trim', 'Le Trim', 'lb', 'Trim', 10), ('cp-bi-legs', 'BI Legs', 'each', 'Legs', 1),
      ('cp-bls-legs', 'BNLS Legs', 'each', 'Legs', 1);
    insert into public.customers (id, name) values ('${STORE}', 'TEST Voice Store');
    insert into public.weeks (id) values ('${WEEK}');
  `);
  // A saved order: 4 racks, 10 packs front shanks.
  await as(ADMIN, `select public.set_order('${WEEK}', '${STORE}', 'ordered', null, '{"cp-cap-on-rack": 4, "cp-front-shanks": 10}'::jsonb, '{}'::jsonb)`);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

async function as(who: string, sql: string): Promise<string | null> {
  try {
    if (who === "service") await db.exec("set role service_role;");
    else await db.exec(`select set_config('request.jwt.claim.sub', '${who}', false); set role authenticated;`);
    await db.query(sql);
    return null;
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}
async function rows<T>(who: string, sql: string): Promise<T[]> {
  try {
    if (who === "service") await db.exec("set role service_role;");
    else if (who !== "owner") await db.exec(`select set_config('request.jwt.claim.sub', '${who}', false); set role authenticated;`);
    return (await db.query<T>(sql)).rows;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}
const savedLines = () =>
  rows<{ product_id: string; qty: string; unit: string | null }>(
    "owner",
    `select l.product_id, l.qty::text, l.unit from public.order_lines l join public.orders o on o.id = l.order_id
     where o.week_id = '${WEEK}' and o.customer_id = '${STORE}' order by l.product_id`,
  );
const DRAFT_LINES = `'[{"product_id":"cp-cap-on-rack","qty":6,"unit":"each"},{"product_id":"cp-front-shanks","qty":12,"unit":"pack"},{"product_id":"cp-le-trim","qty":20,"unit":"lb"}]'::jsonb`;
const saveDraft = (lines = DRAFT_LINES) =>
  rows<{ id: string }>(
    "service",
    `select public.voice_save_draft('${WEEK}', '${STORE}', ${lines}, 'For TEST Voice Store: six Racks.', '${OFFICE}', 'phone', 'conv_1') as id`,
  ).then((r) => r[0].id);

describe("voice drafts", () => {
  test("only the server saves drafts and notes; people can't write them directly", async () => {
    expect(await as(OFFICE, `select public.voice_save_draft('${WEEK}', '${STORE}', ${DRAFT_LINES}, 'x', '${OFFICE}', 'app', null)`)).toMatch(/permission denied/);
    expect(await as(OFFICE, `insert into public.voice_drafts (week_id, customer_id, lines) values ('${WEEK}', '${STORE}', ${DRAFT_LINES})`)).toMatch(/permission denied/);
    expect(await as(OFFICE, `select public.voice_add_flag('${WEEK}', null, 'x', '${OFFICE}', 'app', null)`)).toMatch(/permission denied/);
  });

  test("a draft changes nothing in the week until approved (test 6)", async () => {
    const before = await savedLines();
    await saveDraft();
    expect(await savedLines()).toEqual(before);
    const d = await rows<{ said_by_name: string; channel: string; status: string }>(ADMIN, "select said_by_name, channel, status from public.voice_drafts");
    expect(d).toEqual([{ said_by_name: "Olive Office", channel: "phone", status: "pending" }]);
  });

  test("a new draft for the same store and week replaces the waiting one", async () => {
    await saveDraft();
    const d = await rows<{ status: string }>(ADMIN, "select status from public.voice_drafts order by created_at, status");
    expect(d.map((x) => x.status).sort()).toEqual(["pending", "replaced"]);
  });

  test("Packing can't see drafts; office can see but not approve", async () => {
    expect(await rows(PACKER, "select * from public.voice_drafts")).toEqual([]);
    expect((await rows(OFFICE, "select * from public.voice_drafts")).length).toBe(2);
    const [{ id }] = await rows<{ id: string }>(ADMIN, "select id from public.voice_drafts where status = 'pending'");
    expect(await as(OFFICE, `select public.approve_voice_draft('${id}', false)`)).toMatch(/Only admins/);
    expect(await as(OFFICE, `select public.reject_voice_draft('${id}', null)`)).toMatch(/Only admins/);
  });

  test("approving replaces the order; the draft keeps the old lines and the history shows both (test 7)", async () => {
    const [{ id }] = await rows<{ id: string }>(ADMIN, "select id from public.voice_drafts where status = 'pending'");
    expect(await as(ADMIN, `select public.approve_voice_draft('${id}', false)`)).toBeNull();
    expect(await savedLines()).toEqual([
      { product_id: "cp-cap-on-rack", qty: "6", unit: null },
      { product_id: "cp-front-shanks", qty: "12", unit: null },
      { product_id: "cp-le-trim", qty: "20", unit: null },
    ]);
    const [d] = await rows<{ status: string; decided_by_name: string; before_lines: { product_id: string; qty: number }[] }>(
      ADMIN,
      `select status, decided_by_name, before_lines from public.voice_drafts where id = '${id}'`,
    );
    expect(d.status).toBe("approved");
    expect(d.decided_by_name).toBe("Kathy Panner");
    expect(d.before_lines.map((l) => [l.product_id, Number(l.qty)])).toEqual([
      ["cp-cap-on-rack", 4],
      ["cp-front-shanks", 10],
    ]);
    // The audit history has the order lines before and after.
    const audit = await rows<{ action: string }>("owner", "select action from public.audit_log where table_name = 'order_lines'");
    expect(audit.some((a) => a.action === "UPDATE" || a.action === "update")).toBe(true);
    expect(audit.some((a) => a.action === "INSERT" || a.action === "insert")).toBe(true);
    // Can't approve twice.
    expect(await as(ADMIN, `select public.approve_voice_draft('${id}', false)`)).toMatch(/already approved/);
  });

  test("rejecting changes nothing in the week", async () => {
    const before = await savedLines();
    const id = await saveDraft(`'[{"product_id":"cp-cap-on-rack","qty":1,"unit":"each"}]'::jsonb`);
    expect(await as(ADMIN, `select public.reject_voice_draft('${id}', 'They called back')`)).toBeNull();
    expect(await savedLines()).toEqual(before);
    const [d] = await rows<{ status: string; reason: string }>(ADMIN, `select status, reason from public.voice_drafts where id = '${id}'`);
    expect(d).toEqual({ status: "rejected", reason: "They called back" });
  });
});

describe("notes for Kathy", () => {
  test("the server leaves a note; office marks it done", async () => {
    const [{ id }] = await rows<{ id: string }>(
      "service",
      `select public.voice_add_flag('${WEEK}', '${STORE}', 'Wants extra racks if there are any', '${OFFICE}', 'phone', 'conv_2') as id`,
    );
    expect(await as(PACKER, `select public.set_voice_flag_done('${id}', true)`)).toMatch(/can't change orders/);
    expect(await as(OFFICE, `select public.set_voice_flag_done('${id}', true)`)).toBeNull();
    const [f] = await rows<{ done_by_name: string }>(ADMIN, `select done_by_name from public.voice_flags where id = '${id}'`);
    expect(f.done_by_name).toBe("Olive Office");
  });
});

describe("spoken product names", () => {
  // (The migration seeds names only for products already there: none in this empty database.)
  test("one product per name; everyone reads them, admins change them", async () => {
    expect(await as(OFFICE, "insert into public.product_aliases (product_id, alias) values ('cp-bi-legs', 'legs with bone')")).toMatch(/row-level security/);
    expect(await as(ADMIN, "insert into public.product_aliases (product_id, alias) values ('cp-bi-legs', 'legs with bone')")).toBeNull();
    expect(await as(ADMIN, "insert into public.product_aliases (product_id, alias) values ('cp-bls-legs', 'Legs With Bone')")).toMatch(/duplicate/);
    expect((await rows<{ alias: string }>(OFFICE, "select alias from public.product_aliases")).map((r) => r.alias)).toEqual(["legs with bone"]);
  });

  test("voice_perm mirrors perm(): admins change, Packing has no orders", async () => {
    const r = await rows<{ a: number; p: number; o: number }>(
      "service",
      `select public.voice_perm('${ADMIN}', 'orders') as a, public.voice_perm('${PACKER}', 'orders') as p, public.voice_perm('${OFFICE}', 'orders') as o`,
    );
    expect(r[0].a).toBe(2);
    expect(r[0].p).toBeLessThan(2);
    expect(r[0].o).toBe(2);
  });
});
