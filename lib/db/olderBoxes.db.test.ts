// Return to inventory at any age (12/29/26): a box packed 63 or 200 days ago is
// found by its label, offered, returned once, and nothing scanned with no signal
// is lost. On a local Postgres with every migration (PGlite), as a packer, so the
// row rules apply too. The small client below stands in for Supabase's.

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { migratedDb } from "../ai/testing/migratedDb";
import { foundReturnable } from "../calc/boxReturn";
import { decideFreezerScan, type FreezerScanContext } from "../calc/freezerScan";
import { addDays, pacificDate } from "../dates";
import type { Action, FreezerAdd } from "../offline/outbox";
import { sendAction } from "../offline/send";
import { decideScan, type ScanContext } from "../scan/flow";
import type { Gs1Box } from "../scan/gs1";
import { needsLookup } from "../scan/lookup";
import { findShippedBox, loadEarlierBoxes } from "./scanning";

let db: PGlite;
const PACKER = "00000000-0000-0000-0000-0000000000b2";
const STORE = "00000000-0000-4000-8000-0000000ca010";
const STORE2 = "00000000-0000-4000-8000-0000000ca020";
const NOW = "00000000-0000-4000-8000-0000000cb0ff";
const GTIN = "10698746488816";
const PID = "ob-rack";
const today = pacificDate(new Date().toISOString());
const THIS_WEEK = monday(today);
let n = 0;
const uuid = () => `00000000-0000-4000-9000-${String(++n).padStart(12, "0")}`;

function monday(d: string) {
  return addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
}

async function asPacker<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  await db.exec(`select set_config('request.jwt.claim.sub', '${PACKER}', false); set role authenticated;`);
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec("reset role; select set_config('request.jwt.claim.sub', '', false);");
  }
}

/** One query at a time: the role is set on the one connection. */
let line: Promise<unknown> = Promise.resolve();
function inTurn<T>(f: () => Promise<T>): Promise<T> {
  const p = line.then(f, f);
  line = p.catch(() => undefined);
  return p;
}
type Answer = { data: unknown; error: { message: string; code?: string } | null; status: number };
const answer = (f: () => Promise<unknown>): Promise<Answer> =>
  inTurn(async () => {
    try {
      return { data: await f(), error: null, status: 200 };
    } catch (e) {
      const x = e as { message: string; code?: string };
      return { data: null, error: { message: x.message, code: x.code }, status: 400 };
    }
  });

const client = {
  from(table: string) {
    const where: string[] = [];
    const params: unknown[] = [];
    let range = "";
    const q = {
      select: () => q,
      order: () => q,
      abortSignal: () => q,
      eq: (c: string, v: unknown) => (params.push(v), where.push(`t.${c} = $${params.length}`), q),
      gte: (c: string, v: unknown) => (params.push(v), where.push(`t.${c} >= $${params.length}`), q),
      is: (c: string) => (where.push(`t.${c} is null`), q),
      not: (c: string) => (where.push(`t.${c} is not null`), q),
      range: (a: number, b: number) => ((range = ` order by t.id limit ${b - a + 1} offset ${a}`), q),
      then: (ok: (a: Answer) => unknown, bad: (e: unknown) => unknown) =>
        answer(async () =>
          (
            await asPacker<{ r: unknown }>(
              table === "packing_weights"
                ? `select to_jsonb(t) || jsonb_build_object('orders', case when o.id is not null then jsonb_build_object('week_id', o.week_id, 'customers', jsonb_build_object('name', c.name)) end) r
                   from public.packing_weights t left join public.orders o on o.id = t.order_id left join public.customers c on c.id = o.customer_id where ${where.join(" and ")}${range}`
                : `select to_jsonb(t) r from public.${table} t where ${where.join(" and ")}${range}`,
              params,
            )
          ).map((x) => x.r),
        ).then(ok, bad),
    };
    return q;
  },
  rpc(fn: string, args: { p: unknown }) {
    const p = answer(async () => (await asPacker<{ r: unknown }>(`select public.${fn}($1::jsonb) r`, [JSON.stringify(args.p)]))[0].r);
    return Object.assign(p, { setHeader: () => p });
  },
} as unknown as SupabaseClient;

const find = (serial: string) => findShippedBox(client, GTIN, serial, new AbortController().signal);
const label = (serial: string, packDate: string): Gs1Box =>
  ({ gtin: GTIN, serial, packDate, weightLb: 22.5, lot: null, caseNo: null, serialDate: null }) as Gs1Box;

/** A box packed for the store that many days ago, as the server has it. */
async function ship(serial: string, daysAgo: number) {
  const day = addDays(today, -daysAgo);
  const order = uuid();
  await db.query("insert into public.weeks (id) values ($1) on conflict do nothing", [monday(day)]);
  await db.query("insert into public.orders (id, week_id, customer_id, status) values ($1, $2, $3, 'ordered') on conflict do nothing", [order, monday(day), STORE]);
  const o = (await db.query<{ id: string }>("select id from public.orders where week_id = $1 and customer_id = $2", [monday(day), STORE])).rows[0].id;
  const id = uuid();
  await db.query(
    `insert into public.packing_weights (id, client_id, order_id, product_id, weight, box_no, source, gtin, serial, pack_date, lot, scanned_at, created_at)
     values ($1, $2, $3, $4, 22.5, 1, 'scan', $5, $6, $7, '010126', $8, $8)`,
    [id, uuid(), o, PID, GTIN, serial, day, `${day}T20:00:00Z`],
  );
  return { id, day };
}

const giveBack = (weightId: string) => client.rpc("return_box_to_inventory", { p: { client_id: uuid(), weight_id: weightId } });

/** What each screen makes of the label from the phone's copy alone, holding nothing. */
const scanCtx: ScanContext = {
  gtinMap: new Map([[GTIN, PID]]), lots: new Map(), today, dayLot: null, known: new Map(), usedBefore: new Map(), onOrder: null,
  products: new Map([[PID, { id: PID, name: "Racks" }]]),
};
const freezerCtx: FreezerScanContext = {
  products: new Map([[PID, { id: PID, name: "Racks", unit: "each", lb_per_unit: null }]]), gtinMap: new Map([[GTIN, PID]]),
  lots: new Map(), inFreezer: new Map(), held: new Map(), scannedNow: new Set(), lastCount: new Map(),
};

beforeAll(async () => {
  db = await migratedDb();
  await db.exec(`
    insert into auth.users (id) values ('${PACKER}');
    insert into public.profiles (id, display_name, role) values ('${PACKER}', 'Chris', 'packing');
    insert into public.products (id, name, unit, group_name, price_unit) values ('${PID}', 'OB Racks', 'each', 'Racks', 'lb');
    insert into public.customers (id, name) values ('${STORE}', 'Test Store A'), ('${STORE2}', 'Test Store B');
    insert into public.weeks (id) values ('${THIS_WEEK}') on conflict do nothing;
    insert into public.orders (id, week_id, customer_id, status) values ('${NOW}', '${THIS_WEEK}', '${STORE2}', 'ordered');
    insert into public.order_lines (order_id, product_id, qty) values ('${NOW}', '${PID}', 4);
  `);
}, 180_000);
afterAll(async () => {
  await db?.close();
});

describe.each([63, 200])("a box packed %i days ago", (days) => {
  const serial = `26000${days}`;
  let id: string;
  test("looks new to the phone on both screens, so the server is asked, and the box is offered for return", async () => {
    const s = await ship(serial, days);
    id = s.id;
    const box = label(serial, s.day);
    expect(decideScan(box, scanCtx).kind).toBe("need-lot");
    expect(decideFreezerScan(box, freezerCtx).kind).toBe("ready");
    expect(needsLookup(box, { today, inFreezer: false })).toBe(true);
    expect(foundReturnable((await find(serial))!, { case_of: null }, today)).toMatchObject({
      weightId: id, productId: PID, gtin: GTIN, serial, weight: 22.5, lot: "010126", packDate: s.day, customer: "Test Store A", week: monday(s.day),
    });
  });

  test("returned: same serial, lot, pack date and weight, not income; and not offered again", async () => {
    expect((await giveBack(id)).error).toBeNull();
    const [f] = (await db.query<Record<string, unknown>>("select serial, lot, pack_date::text, weight_lb::float lb, reason, counts_as_income inc from public.freezer_boxes where serial = $1", [serial])).rows;
    expect(f).toEqual({ serial, lot: "010126", pack_date: addDays(today, -days), lb: 22.5, reason: "returned", inc: false });
    expect(await find(serial)).toBeNull();
    expect((await giveBack(id)).error?.message).toMatch(/already returned/);
  });

  test("shipped again: the lookup gives the new store, not the first one", async () => {
    const r = await client.rpc("record_box", { p: { client_id: uuid(), order_id: NOW, product_id: PID, weight: 22.5, lot: "010126", gtin: GTIN, serial, pack_date: addDays(today, -days) } });
    expect(r.data).toMatchObject({ status: "saved" });
    expect(await find(serial)).toMatchObject({ customer: "Test Store B", week: THIS_WEEK });
  });
});

test("a label never packed: nothing found, so it's a new box", async () => {
  expect(await find("999")).toBeNull();
});

test("the phone's copy holds a 110-day-old box (no signal), and not a 130-day-old one", async () => {
  await ship("2600110", 110);
  await ship("2600130", 130);
  const serials = (await loadEarlierBoxes(client, THIS_WEEK)).map((b) => b.serial);
  expect(serials).toContain("2600110");
  expect(serials).not.toContain("2600130");
});

describe("no signal, older than the phone's copy: nothing is lost when it uploads", () => {
  test("Scan boxes: not saved twice, and listed with the box as it was scanned", async () => {
    const { day } = await ship("2600201", 201);
    const a: Action = { type: "box", box: { client_id: uuid(), order_id: NOW, product_id: PID, source: "scan", weight: 22.5, lot: "010126", gtin: GTIN, serial: "2600201", pack_date: day } as Extract<Action, { type: "box" }>["box"] };
    expect(await sendAction(client, a)).toMatchObject({ kind: "done", note: expect.stringMatching(/wasn't saved.*Test Store A.*top of Packing/) });
    expect((await db.query("select details ->> 'weight' w, resolved_at from public.packing_conflicts where serial = '2600201'")).rows).toEqual([{ w: "22.5", resolved_at: null }]);
  });

  const add = (serial: string, packDate: string): Action => ({
    type: "freezer-add",
    box: {
      client_id: uuid(), product_id: PID, qty: 1, count_in_box: null, weight_lb: 22.5, gtin: GTIN, serial, serial_date: null, case_no: null, pack_date: packDate, lot: "010126",
      raw_scan: null, product_confirmed: true, source: "scan", reason: "added_manually", note: "", added_on: today, week_id: null, counts_as_income: false, at: new Date().toISOString(),
    } as FreezerAdd,
  });
  test("Add to freezer: kept on the phone, with what to do", async () => {
    const { day } = await ship("2600202", 202);
    expect(await sendAction(client, add("2600202", day))).toEqual({
      kind: "refused",
      message: "This box is packed for Test Store A. It wasn't added. If it shipped and came back, scan it again and tap Return to inventory. Then remove this.",
    });
    expect((await db.query("select 1 from public.freezer_boxes where serial = '2600202'")).rows).toEqual([]);
  });
  test("a newer box is as before: a note, nothing kept", async () => {
    const { day } = await ship("2600050", 50);
    expect(await sendAction(client, add("2600050", day))).toMatchObject({ kind: "done", note: expect.stringMatching(/packed for Test Store A/) });
  });
});
