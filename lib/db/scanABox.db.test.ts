// Scan a box, Grind or combine, Put it back (Lucas, 12/29/26; SPEC 34): the
// database rules, on a local Postgres with every migration (PGlite).

import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { migratedDb } from "../ai/testing/migratedDb";
import { applyFreezerQueue } from "../offline/freezerQueue";
import type { Action, Queued } from "../offline/outbox";
import { sendAction } from "../offline/send";
import { NO_SCAN_COPY, type FreezerBoxRow, type FreezerBundle } from "./freezer";
import { freezerBack, freezerOut, type ValuedBox, type ValuedTake } from "../calc/freezer";
import { freezerWeeks } from "../calc/tenWeeks";

let db: PGlite;
const ADMIN = "00000000-0000-0000-0000-0000000000a1";
const PACKER = "00000000-0000-0000-0000-0000000000b1";
const VIEWER = "00000000-0000-0000-0000-0000000000c1";
const STORE = "00000000-0000-4000-8000-00000000ca01";
const ORDER = "00000000-0000-4000-8000-00000000cb01";
const TRIM = "sb-trim";
const GTIN = "10698746488816";
const W14 = "2026-12-14";
const W28 = "2026-12-28";
type Row = Record<string, unknown>;
let n = 0;
const uuid = () => `00000000-0000-4000-a000-${String(++n).padStart(12, "0")}`;
const q = async <T = Row>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;

async function as<T = Row>(who: string, sql: string, params: unknown[] = []): Promise<T[]> {
  await db.exec(`savepoint s; select set_config('request.jwt.claim.sub', '${who}', false); set role authenticated;`);
  try {
    const r = (await db.query<T>(sql, params)).rows;
    await db.exec("reset role; release savepoint s;");
    return r;
  } catch (e) {
    await db.exec("rollback to savepoint s; reset role;");
    throw e;
  } finally {
    await db.exec("select set_config('request.jwt.claim.sub', '', false);");
  }
}
const call = async (fn: string, p: unknown, who = PACKER) => (await as<{ r: string }>(who, `select public.${fn}($1::jsonb) r`, [JSON.stringify(p)]))[0].r;

/** The four boxes of 12/28, as on the live app: three packed that week (income), one older (never income). */
const FOUR = [
  { serial: "2634810233", lb: 48.95, packed: "2026-12-14" },
  { serial: "2634810234", lb: 37.35, packed: "2026-12-14" },
  { serial: "2634810235", lb: 37.05, packed: "2026-12-14" },
  { serial: "2629210110", lb: 18.35, packed: "2026-10-19" },
];
const add = (b: { serial: string; lb: number; packed: string }, on = "2026-12-14") =>
  call("add_to_freezer", { client_id: uuid(), product_id: TRIM, qty: 1, weight_lb: b.lb, gtin: GTIN, serial: b.serial, pack_date: b.packed, source: "scan", added_on: on });
const box = async (serial: string) => (await q("select * from public.freezer_boxes where serial = $1 order by reason = 'returned' desc, created_at desc", [serial]))[0];
const takeOf = async (serial: string) => (await q("select t.* from public.freezer_takes t join public.freezer_boxes b on b.id = t.box_id where b.serial = $1 order by t.created_at desc, t.put_back_at nulls first", [serial]))[0];
const GRIND = "00000000-0000-4000-b000-000000000001";
const pull = (boxId: string, extra: Row = {}) =>
  call("take_from_freezer", { client_id: uuid(), box_id: boxId, reason: "combined", at: "2026-12-28T16:22:00Z", grind: { id: GRIND, into: "Ground Lamb" }, ...extra });
const putBack = (takeId: unknown, extra: Row = {}, who = PACKER) => call("put_back_in_freezer", { client_id: uuid(), take_id: takeId, at: "2026-12-29T18:00:00Z", ...extra }, who);

/** Everything that must be the same after a round trip: boxes, pounds, On hand, value, and the P&L figures by week. */
async function picture() {
  const boxes = await q("select id, product_id, qty, qty_left, weight_lb, lot, pack_date::text, added_on::text, week_id::text, counts_as_income from public.freezer_boxes order by id");
  const values = await q("select box_id, value from public.freezer_box_values order by box_id");
  const onHand = await q("select product_id, sum(qty)::text q from public.freezer_log group by 1 order by 1");
  return { boxes, values, onHand, pnl: await pnl(W28), pnl14: await pnl(W14), weeks: await weeks() };
}
async function valued() {
  const boxes = (await q("select b.id, b.product_id, b.qty, b.qty_left, b.weight_lb, b.added_on::text, b.week_id::text, b.counts_as_income, b.reason, b.serial, v.price, v.price_unit, v.percent, v.value, v.note from public.freezer_boxes b left join public.freezer_box_values v on v.box_id = b.id")) as unknown as (ValuedBox & { qty_left: number })[];
  const takes = (await q("select id, box_id, qty, taken_on::text, week_id::text, reason, counts_in_pnl, put_back_at::text, put_back_week::text, put_back_credit from public.freezer_takes")) as unknown as ValuedTake[];
  return { boxes, takes };
}
async function pnl(week: string) {
  const { boxes, takes } = await valued();
  return { out: Number(-freezerOut(week, takes, boxes).cents), back: Number(freezerBack(week, takes, boxes).cents) };
}
async function weeks() {
  const { boxes, takes } = await valued();
  return freezerWeeks(boxes, takes);
}
/** On hand (the freezer log) is what's left in the boxes, for every product. */
const onHandMatches = async () =>
  expect(
    await q(`select coalesce(l.product_id, b.product_id) p from (select product_id, sum(qty) s from public.freezer_log group by 1) l
             full join (select product_id, sum(qty_left) s from public.freezer_boxes group by 1) b using (product_id)
             where coalesce(l.s, 0) <> coalesce(b.s, 0)`),
  ).toEqual([]);
const close = (w: string) => q("insert into public.pnl_closed_weeks (week_id, snapshot) values ($1, '{}'::jsonb)", [w]);
const packing = (serial: string, order: string | null = ORDER) =>
  q(
    `insert into public.packing_weights (id, client_id, order_id, week_id, product_id, weight, box_no, source, gtin, serial, lot, pack_date, scanned_at)
     values ($1, $2, $3, $4, $5, 20, 1, 'scan', $6, $7, '121426', '2026-12-14', '2026-12-28T17:00:00Z') returning id`,
    [uuid(), uuid(), order, order ? null : W28, TRIM, GTIN, serial],
  ).then((r) => r[0].id as string);

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id, email) values ('${ADMIN}', 'a@x.test'), ('${PACKER}', 'p@x.test'), ('${VIEWER}', 'v@x.test') on conflict do nothing;
    insert into public.profiles (id, display_name, role) values ('${ADMIN}', 'Lucas', 'admin'), ('${PACKER}', 'Chris', 'packing'), ('${VIEWER}', 'Vi', 'viewer')
      on conflict (id) do update set role = excluded.role, display_name = excluded.display_name, active = true;
    insert into public.products (id, name, unit, sort, group_name) values ('${TRIM}', 'Trim 5 lb (test)', 'pack', 1, 'Trim') on conflict do nothing;
    insert into public.weeks (id) values ('${W14}'), ('${W28}') on conflict do nothing;
    insert into public.customers (id, name) values ('${STORE}', 'Emerson') on conflict do nothing;
    insert into public.orders (id, week_id, customer_id, status) values ('${ORDER}', '${W28}', '${STORE}', 'ordered') on conflict do nothing;
    insert into public.prices (product_id, price, effective_from) values ('${TRIM}', 7, '2026-01-01');
    insert into public.freezer_value_rates (effective_from, percent) select '2026-01-01', 90 where not exists (select 1 from public.freezer_value_rates where effective_from <= '2026-01-01');
  `);
}, 180_000);
afterAll(() => db.close());
beforeEach(() => db.exec("begin"));
afterEach(() => db.exec("rollback"));

describe("the 12/28 case", () => {
  test("pull all four, put all four back: everything matches what it was", async () => {
    const ids = [];
    for (const b of FOUR) ids.push(await add(b));
    expect((await box("2629210110")).counts_as_income).toBe(false);
    expect((await box("2634810233")).counts_as_income).toBe(true);
    const before = await picture();
    for (const id of ids) await pull(id);
    expect((await pnl(W28)).out).toBeGreaterThan(80000);
    expect(await q("select count(*)::int c from public.freezer_grinds")).toEqual([{ c: 1 }]);
    await onHandMatches();
    for (const b of FOUR) await putBack((await takeOf(b.serial)).id);
    expect(await picture()).toEqual(before);
    await onHandMatches();
    // Nothing erased: out, then put back, with who and why.
    expect(await q("select count(*)::int c from public.freezer_takes where put_back_at is not null and put_back_by_name = 'Chris'")).toEqual([{ c: 4 }]);
    expect((await q("select note from public.freezer_log where freezer_take_id is not null and qty > 0"))[0].note).toBe("Put back: not used for Ground Lamb");
    expect((await box("2629210110")).counts_as_income).toBe(false);
  });

  test("a Used take-out from before this change can be put back", async () => {
    const id = await add(FOUR[0]);
    const before = await picture();
    await call("take_from_freezer", { box_id: id, reason: "used", note: "Ground lamb", taken_on: "2026-12-28" });
    await putBack((await takeOf(FOUR[0].serial)).id);
    expect(await picture()).toEqual(before);
    expect((await q("select note from public.freezer_log where qty > 0 and freezer_take_id is not null"))[0].note).toBe("Put back: not used for Ground lamb");
  });

  test("pull four, put two back: only the two still out are an expense", async () => {
    for (const b of FOUR) await pull(await add(b));
    for (const b of FOUR.slice(0, 2)) await putBack((await takeOf(b.serial)).id);
    const left = await q<{ s: string }>("select sum(value)::text s from public.freezer_box_values v join public.freezer_boxes b on b.id = v.box_id where b.serial = any($1)", [[FOUR[2].serial, FOUR[3].serial]]);
    expect(await pnl(W28)).toEqual({ out: Math.round(Number(left[0].s) * 100), back: 0 });
    await onHandMatches();
  });
});

test("the same box from two phones, or sent twice, goes back once", async () => {
  await pull(await add(FOUR[0]));
  const t = (await takeOf(FOUR[0].serial)).id;
  const client_id = uuid();
  const a = await putBack(t, { client_id });
  expect(await putBack(t, { client_id })).toBe(a);
  await expect(putBack(t)).rejects.toThrow(/already put back by Chris/);
  expect((await box(FOUR[0].serial)).qty_left).toBe("1");
  await onHandMatches();
});

test("two phones pull the same box: the second is told who took it and what for", async () => {
  const id = await add(FOUR[0]);
  await pull(id);
  await expect(pull(id)).rejects.toThrow(/taken out Mon, Dec 28 by Chris for Ground Lamb/);
});

test("pulled again after it went back: each trip stands on its own", async () => {
  const id = await add(FOUR[0]);
  await pull(id);
  await putBack((await takeOf(FOUR[0].serial)).id);
  await pull(id, { grind: { id: uuid(), into: "Le Trim" } });
  expect(await q("select count(*)::int c, count(put_back_at)::int back from public.freezer_takes")).toEqual([{ c: 2, back: 1 }]);
  expect((await pnl(W28)).out).toBe(Math.round(Number((await q("select value from public.freezer_box_values where box_id = $1", [id]))[0].value) * 100));
  await onHandMatches();
});

test("packed, put in, pulled and put back in one week counts as income once", async () => {
  const id = await add({ serial: "77", lb: 20, packed: "2026-12-28" }, "2026-12-28");
  await pull(id);
  await putBack((await takeOf("77")).id);
  expect(await q("select count(*)::int c from public.freezer_boxes where counts_as_income and week_id = $1", [W28])).toEqual([{ c: 1 }]);
  expect(await pnl(W28)).toEqual({ out: 0, back: 0 });
});

describe("the take-out's week is closed", () => {
  const later = { at: "2026-12-31T18:00:00Z" };
  beforeEach(async () => {
    // Put-backs are dated on the phone, never later than now.
    await pull(await add(FOUR[0]), { at: "2026-12-14T18:00:00Z" });
    await close(W14);
  });

  test("that week is left alone; the credit goes in the week it went back, once, even after reopening", async () => {
    const value = Math.round(Number((await q("select value from public.freezer_box_values"))[0].value) * 100);
    await putBack((await takeOf(FOUR[0].serial)).id, { at: "2026-12-28T18:00:00Z" });
    expect(await pnl(W14)).toEqual({ out: value, back: 0 });
    expect(await pnl(W28)).toEqual({ out: 0, back: value });
    await onHandMatches();
    await q("delete from public.pnl_closed_weeks");
    expect(await pnl(W14)).toEqual({ out: value, back: 0 });
    expect(await pnl(W28)).toEqual({ out: 0, back: value });
    // The weekly freezer value ends at what's in the freezer.
    expect((await weeks()).weeks.reduce((s, w) => s + w.change, 0)).toBe(value);
    // A new price can't move the value behind the credit.
    await q("update public.prices set price = 9 where product_id = $1", [TRIM]);
    expect(await pnl(W28)).toEqual({ out: 0, back: value });
    expect(Math.round(Number((await q("select value from public.freezer_box_values"))[0].value) * 100)).toBe(value);
    void later;
  });

  test("the week it went back has closed too by the time it uploads: the credit goes in this week", async () => {
    await putBack((await takeOf(FOUR[0].serial)).id, { at: "2026-12-15T18:00:00Z" });
    const t = await takeOf(FOUR[0].serial);
    expect((await q("select put_back_week = public.order_week(public.freezer_today()) ok from public.freezer_takes where id = $1", [t.id]))[0].ok).toBe(true);
  });
});

describe("no second record", () => {
  test("Add to freezer refuses a box that was taken out", async () => {
    await pull(await add(FOUR[0]));
    await expect(add(FOUR[0])).rejects.toThrow(/taken out Mon, Dec 28 by Chris for Ground Lamb\. It wasn't added again/);
    expect(await q("select count(*)::int c from public.freezer_boxes")).toEqual([{ c: 1 }]);
  });

  test("found in a freezer count: the same record goes back", async () => {
    const id = await add(FOUR[0]);
    const before = await picture();
    await pull(id);
    const count = uuid();
    const item = uuid();
    await q("insert into public.freezer_counts (id, kind, count_date) values ($1, 'reconcile', '2026-12-29')", [count]);
    await q("insert into public.freezer_count_items (id, count_id, kind, product_id, qty, weight_lb, gtin, serial, scanned_at) values ($1, $2, 'scan', $3, 1, 48.95, $4, $5, '2026-12-29T17:00:00Z')", [item, count, TRIM, GTIN, FOUR[0].serial]);
    await as(ADMIN, "select public.apply_freezer_count($1, $2, '[]', '{}')", [count, [item]]);
    expect(await picture()).toEqual(before);
  });
});

describe("refused when it's somewhere else", () => {
  test("pulled, then packed to a store: says where", async () => {
    await pull(await add(FOUR[0]));
    await packing(FOUR[0].serial);
    await expect(putBack((await takeOf(FOUR[0].serial)).id)).rejects.toThrow(/packed for Emerson, packing Mon Dec 28\. It wasn't put back/);
  });
  test("half and whole, by count, and packed are put right where they were made", async () => {
    await add(FOUR[0]);
    await as(ADMIN, "insert into public.freezer_log (product_id, qty, note, entry_date) values ($1, -1, 'x', '2026-12-28')", [TRIM]);
    await expect(putBack((await takeOf(FOUR[0].serial)).id)).rejects.toThrow(/Remove that entry/);
  });
});

test("a freezer box packed, then unassigned, goes back as its own record, with a copy of the packing row", async () => {
  await add(FOUR[3]);
  const before = await picture();
  const w = await packing(FOUR[3].serial);
  await q("update public.packing_weights set order_id = null, week_id = $2 where id = $1", [w, W28]);
  const client_id = uuid();
  const id = await call("put_box_in_freezer", { client_id, weight_id: w });
  expect(await call("put_box_in_freezer", { client_id, weight_id: w })).toBe(id);
  expect(await picture()).toEqual(before);
  await onHandMatches();
  expect(await q("select count(*)::int c from public.packing_weights where serial = $1", [FOUR[3].serial])).toEqual([{ c: 0 }]);
  expect(await q("select entity_key, snapshot #>> '{packing_weights,0,id}' id from public.deleted_records")).toEqual([{ entity_key: FOUR[3].serial, id: w }]);
  // The take-out is still on record.
  expect(await takeOf(FOUR[3].serial)).toMatchObject({ reason: "packed", put_back_by_name: "Chris" });
});

test("a fresh leftover still goes in as new, and counts as income", async () => {
  const w = await packing("999", null);
  await call("put_box_in_freezer", { client_id: uuid(), weight_id: w });
  expect(await box("999")).toMatchObject({ reason: "leftover", counts_as_income: true });
});

test("sold, and it came back: a return, never income; the sale stays; it can ship again", async () => {
  const id = await add(FOUR[0]);
  await call("take_from_freezer", { box_id: id, reason: "sold", note: "McClendon's", taken_on: "2026-12-28" });
  const sale = await pnl(W28);
  const t = (await takeOf(FOUR[0].serial)).id;
  const client_id = uuid();
  const back = await putBack(t, { client_id });
  expect(await putBack(t, { client_id })).toBe(back);
  await expect(putBack(t)).rejects.toThrow(/already came back/);
  expect(await box(FOUR[0].serial)).toMatchObject({ id: back, reason: "returned", counts_as_income: false, qty_left: "1" });
  expect(await pnl(W28)).toEqual(sale);
  expect(await q("select customer_name, packing_weight_id, freezer_take_id from public.box_returns")).toEqual([{ customer_name: "McClendon's", packing_weight_id: null, freezer_take_id: t }]);
  await packing(FOUR[0].serial);
  expect((await box(FOUR[0].serial)).qty_left).toBe("0");
  await onHandMatches();
});

test("a lot typed from the label is kept, only when the box had none", async () => {
  const id = await add(FOUR[0]);
  await expect(pull(id, { lot: "12" })).rejects.toThrow(/6 digits/);
  await pull(id, { lot: "121426" });
  expect((await box(FOUR[0].serial)).lot).toBe("121426");
});

test("set aside for an order and used anyway: the order needs a box again", async () => {
  const id = await add(FOUR[0]);
  await q("insert into public.freezer_pulls (week_id, order_id, product_id, box_id, position) values ($1, $2, $3, $4, 1)", [W28, ORDER, TRIM, id]);
  await pull(id, { release: true });
  expect(await q("select 1 from public.freezer_pulls")).toEqual([]);
});

test("who can: a viewer can't take out, put back or write the tables; a packer can", async () => {
  const id = await add(FOUR[0]);
  await expect(call("take_from_freezer", { box_id: id, reason: "combined", grind: { id: GRIND, into: "x" } }, VIEWER)).rejects.toThrow(/can't take/);
  await pull(id);
  await expect(putBack((await takeOf(FOUR[0].serial)).id, {}, VIEWER)).rejects.toThrow(/can't put boxes/);
  await expect(as(PACKER, "update public.freezer_grinds set note = 'x'")).rejects.toThrow(/permission denied/);
  await expect(as(PACKER, "select public.freezer_put_back($1, null, now())", [GRIND])).rejects.toThrow(/permission denied/);
  await as(PACKER, "select public.set_grind_note($1, 'Kathy''s legs, about 40 lb')", [GRIND]);
  expect(await as(VIEWER, "select note from public.freezer_grinds")).toEqual([{ note: "Kathy's legs, about 40 lb" }]);
});

test("the revert puts everything back, and refuses once used", async () => {
  const sql = readFileSync("supabase/rollback/20261231000400_revert.sql", "utf8");
  await db.exec("savepoint r");
  await db.exec(sql);
  await expect(q("select 1 from public.freezer_grinds")).rejects.toThrow(/does not exist/);
  await db.exec("rollback to savepoint r");
  await pull(await add(FOUR[0]));
  await expect(db.exec(sql)).rejects.toThrow(/would lose their records/);
});

describe("with no signal, then uploaded", () => {
  /** The phone's upload, against the test database. */
  const phone = (who: string) =>
    ({
      rpc(fn: string, args: Record<string, unknown>) {
        const names = Object.keys(args);
        const p = as<{ r: unknown }>(who, `select public.${fn}(${names.map((k, i) => `${k} => $${i + 1}`).join(", ")}) r`, names.map((k) => (k === "p" ? JSON.stringify(args[k]) : args[k]))).then(
          (r) => ({ data: r[0].r, error: null, status: 200 }),
          (e: { message: string; code?: string }) => ({ data: null, error: { message: e.message, code: e.code }, status: 400 }),
        );
        return Object.assign(p, { setHeader: () => p });
      },
    }) as unknown as SupabaseClient;
  const AT = "2026-12-28T16:22:00Z";
  const pullOf = (b: FreezerBoxRow): Action => ({ type: "freezer-take", client_id: uuid(), box: b, reason: "combined", note: "", lot: null, grind: { id: GRIND, into: "Ground Lamb", note: "Kathy's legs, about 40 lb" }, release: false, by: "Chris", at: AT });
  const queued = (as: Action[]): Queued[] => as.map((action, i) => ({ seq: i + 1, action, queuedAt: AT, tries: 0 }));

  test("the 12/28 case: pulled and put back offline, uploaded in order, even twice", async () => {
    for (const b of FOUR) await add(b);
    const before = await picture();
    const rows = (await q("select *, qty::float8 qty, qty_left::float8 qty_left, weight_lb::float8 weight_lb from public.freezer_boxes order by serial")) as unknown as FreezerBoxRow[];
    const bundle: FreezerBundle = { products: [], gtins: [], lots: [], boxes: rows, onHand: { [TRIM]: 4 }, held: [], count: null, items: [], devices: [], people: {}, scan: NO_SCAN_COPY };
    const pulls = rows.map(pullOf);
    const shown = applyFreezerQueue(bundle, queued(pulls));
    expect(shown.boxes).toEqual([]);
    const backs = shown.scan.takes.map((take): Action => ({ type: "freezer-put-back", client_id: uuid(), take, at: "2026-12-28T20:00:00Z" }));
    expect(applyFreezerQueue(bundle, queued([...pulls, ...backs])).boxes).toEqual(rows);
    // Nothing has reached the server yet.
    expect(await picture()).toEqual(before);
    // The signal comes back, and one upload is repeated.
    for (const a of [...pulls, pulls[0], ...backs, backs[0]]) expect(await sendAction(phone(PACKER), a)).toMatchObject({ kind: "done" });
    expect(await picture()).toEqual(before);
    expect(await q("select going_into, note from public.freezer_grinds")).toEqual([{ going_into: "Ground Lamb", note: "Kathy's legs, about 40 lb" }]);
    await onHandMatches();
  });

  test("two phones pull the same box offline: the second is told, not dropped", async () => {
    await add(FOUR[0]);
    const row = (await box(FOUR[0].serial)) as unknown as FreezerBoxRow;
    expect(await sendAction(phone(PACKER), pullOf(row))).toMatchObject({ kind: "done" });
    const second = await sendAction(phone(ADMIN), pullOf(row));
    expect(second.kind).toBe("refused");
    expect((second as { message: string }).message).toMatch(/taken out .*Ground Lamb/i);
    await onHandMatches();
  });

  test("two phones put it back: once, and neither shows an error", async () => {
    await add(FOUR[0]);
    const row = (await box(FOUR[0].serial)) as unknown as FreezerBoxRow;
    const a = pullOf(row);
    await sendAction(phone(PACKER), a);
    const take = { id: (await takeOf(FOUR[0].serial)).id, reason: "combined" };
    for (const who of [PACKER, ADMIN]) expect(await sendAction(phone(who), { type: "freezer-put-back", client_id: uuid(), take, at: AT } as unknown as Action)).toMatchObject({ kind: "done" });
    expect(await box(FOUR[0].serial)).toMatchObject({ qty_left: "1" });
    await onHandMatches();
  });
});
