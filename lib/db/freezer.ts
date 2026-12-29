// Freezer boxes, take-outs, counts and value (migration 20261125000400).
// Loaders for the freezer screens, and the copy kept on the phone so Add to
// freezer and counts work with no signal (the freezer has none).

import type { SupabaseClient } from "@supabase/supabase-js";
import { COPY_DAYS } from "../scan/lookup";
import type { CountItem, InBox, ValuedBox, ValuedTake } from "../calc/freezer";

const PAGE = 1000;

async function all<T>(page: (a: number, b: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let a = 0; ; a += PAGE) {
    const { data, error } = await page(a, a + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < PAGE) return out;
  }
}

export type FreezerProduct = {
  id: string;
  name: string;
  unit: string;
  lb_per_unit: number | null;
  active: boolean;
  fresh_only: boolean;
  sort: number;
  packed_with?: string | null;
  case_of?: string | null;
};

export type FreezerBoxRow = InBox & {
  qty: number;
  serial_date: string | null;
  case_no: string | null;
  product_confirmed: boolean;
  source: string;
  reason: string;
  note: string;
  week_id: string;
  counts_as_income: boolean;
  client_id: string | null;
  created_by: string | null;
  created_at: string;
  /** How many are in it, when someone counted (11/30/26). Null: not recorded. */
  count_in_box: number | null;
};

export type FreezerCountRow = {
  id: string;
  kind: "stock_in" | "reconcile";
  product_ids: string[] | null;
  status: "open" | "applied" | "discarded";
  count_date: string;
  note: string;
  started_by: string | null;
  started_at: string;
  applied_by: string | null;
  applied_at: string | null;
  applied_anyway: boolean;
  results: Record<string, unknown> | null;
};

export type CountDevice = { device_id: string; person_name: string; waiting: number; last_seen: string };

/** A box packed for a customer (it can come back: Return to inventory). The extra fields are missing on a phone's older copy. */
export type HeldBox = {
  gtin: string;
  serial: string;
  customer: string;
  week_id: string;
  weightId?: string;
  productId?: string;
  weight?: number;
  lot?: string | null;
  packDate?: string | null;
  at?: string;
};

/** A box that shipped and came back: the record (box_returns, 12/22/26). */
export type BoxReturnRow = {
  id: string;
  freezer_box_id: string;
  product_id: string;
  serial: string;
  lot: string | null;
  pack_date: string | null;
  weight_lb: number | null;
  customer_name: string;
  week_id: string;
  invoice_number: string | null;
  pallet_tag: string | null;
  returned_at: string;
  returned_by_name: string;
};

/** Packing rows whose box came back to inventory: they no longer hold it. */
export async function loadReturnedIds(db: SupabaseClient): Promise<string[]> {
  const rows = await all<{ packing_weight_id: string }>((a, b) => db.from("box_returns").select("packing_weight_id").is("undone_at", null).order("id").range(a, b));
  return rows.map((r) => r.packing_weight_id);
}

/** Everything Add to freezer and a count need, kept on the phone. */
export type FreezerBundle = {
  products: FreezerProduct[];
  gtins: { gtin: string; product_id: string }[];
  lots: { gtin: string; pack_date: string; lot: string }[];
  /** Boxes still in the freezer. */
  boxes: FreezerBoxRow[];
  /** On hand per product (the freezer log). */
  onHand: Record<string, number>;
  /** Boxes packed for a customer (recent weeks), by label. */
  held: HeldBox[];
  /** The open count, its items and phones. */
  count: FreezerCountRow | null;
  items: CountItem[];
  devices: CountDevice[];
  /** People's names, for "Started by". */
  people: Record<string, string>;
};

const BOX_COLS =
  "id, client_id, product_id, qty, qty_left, weight_lb, gtin, serial, serial_date, case_no, pack_date, lot, product_confirmed, source, reason, note, added_on, week_id, counts_as_income, created_by, created_at, count_in_box";
const COUNT_COLS =
  "id, kind, product_ids, status, count_date, note, started_by, started_at, applied_by, applied_at, applied_anyway, results";
const ITEM_COLS =
  "id, kind, product_id, qty, weight_lb, gtin, serial, lot, pack_date, product_confirmed, decision, voided, scanned_at, device_id, count_in_box";

const numOrNull = (v: unknown) => (v == null || v === "" ? null : Number(v));

function toBox(r: Record<string, unknown>): FreezerBoxRow {
  return {
    ...(r as unknown as FreezerBoxRow),
    qty: Number(r.qty),
    qty_left: Number(r.qty_left),
    weight_lb: numOrNull(r.weight_lb),
    count_in_box: numOrNull(r.count_in_box),
  };
}

export function toItem(r: Record<string, unknown>): CountItem {
  return { ...(r as unknown as CountItem), qty: Number(r.qty), weight_lb: numOrNull(r.weight_lb), count_in_box: numOrNull(r.count_in_box) };
}

export async function loadFreezerBundle(db: SupabaseClient): Promise<FreezerBundle> {
  const since = new Date(Date.now() - COPY_DAYS * 86400000).toISOString();
  type HeldRow = {
    id: string;
    product_id: string;
    label_product_id: string | null;
    weight: number | string;
    lot: string | null;
    pack_date: string | null;
    scanned_at: string | null;
    created_at: string;
    gtin: string;
    serial: string;
    orders: { week_id: string; customers: { name: string } | null } | null;
  };
  const [products, gtins, lots, boxes, log, held, counts, people, returned] = await Promise.all([
    all<FreezerProduct>((a, b) => db.from("products").select("id, name, unit, lb_per_unit, active, fresh_only, sort, packed_with, case_of").order("sort").range(a, b)),
    all<{ gtin: string; product_id: string }>((a, b) => db.from("gtin_products").select("gtin, product_id").range(a, b)),
    all<{ gtin: string; pack_date: string; lot: string }>((a, b) => db.from("lots").select("gtin, pack_date, lot").range(a, b)),
    all<Record<string, unknown>>((a, b) => db.from("freezer_boxes").select(BOX_COLS).gt("qty_left", 0).order("added_on").range(a, b)),
    all<{ product_id: string; qty: number | string }>((a, b) => db.from("freezer_log").select("product_id, qty").range(a, b)),
    all<HeldRow>((a, b) =>
      db
        .from("packing_weights")
        .select("id, product_id, label_product_id, weight, lot, pack_date, scanned_at, created_at, gtin, serial, orders(week_id, customers(name))")
        .not("serial", "is", null)
        .not("order_id", "is", null)
        .gte("created_at", since)
        .order("id")
        .range(a, b),
    ),
    db.from("freezer_counts").select(COUNT_COLS).eq("status", "open").limit(1),
    // Names only label who started a count; a phone that can't read them still works.
    all<{ id: string; display_name: string }>((a, b) => db.from("profiles").select("id, display_name").range(a, b)).catch(() => []),
    loadReturnedIds(db),
  ]);
  const cameBack = new Set(returned);
  const caseIds = new Set(products.filter((p) => p.case_of).map((p) => p.id));
  if (counts.error) throw new Error(counts.error.message);
  const count = ((counts.data ?? [])[0] as FreezerCountRow | undefined) ?? null;
  let items: CountItem[] = [];
  let devices: CountDevice[] = [];
  if (count) {
    const [it, dv] = await Promise.all([
      all<Record<string, unknown>>((a, b) => db.from("freezer_count_items").select(ITEM_COLS).eq("count_id", count.id).order("scanned_at").range(a, b)),
      db.from("freezer_count_devices").select("device_id, person_name, waiting, last_seen").eq("count_id", count.id),
    ]);
    if (dv.error) throw new Error(dv.error.message);
    items = it.map(toItem);
    devices = (dv.data ?? []) as CountDevice[];
  }
  const onHand: Record<string, number> = {};
  for (const l of log) onHand[l.product_id] = Math.round(((onHand[l.product_id] ?? 0) + Number(l.qty)) * 1000) / 1000;
  return {
    products: products.map((p) => ({ ...p, lb_per_unit: numOrNull(p.lb_per_unit) })),
    gtins,
    lots,
    boxes: boxes.map(toBox),
    onHand,
    held: held
      .filter((h) => h.orders && !cameBack.has(h.id))
      .map((h) => ({
        gtin: h.gtin,
        serial: h.serial,
        customer: h.orders?.customers?.name ?? "a customer",
        week_id: h.orders!.week_id,
        weightId: h.id,
        productId: caseIds.has(h.product_id) ? h.product_id : (h.label_product_id ?? h.product_id),
        weight: Number(h.weight),
        lot: h.lot,
        packDate: h.pack_date,
        at: h.scanned_at ?? h.created_at,
      })),
    count,
    items,
    devices,
    people: Object.fromEntries(people.map((p) => [p.id, p.display_name])),
  };
}

// ---------------------------------------------------------------------------
// The Freezer screen (online): boxes, take-outs, values (admin), past counts.
// ---------------------------------------------------------------------------

export type FreezerScreenData = {
  boxes: (FreezerBoxRow & Partial<Pick<ValuedBox, "price" | "price_unit" | "percent" | "value">> & { value_note: string })[];
  takes: (ValuedTake & { note: string; count_id: string | null; created_at: string; packing_weight_id: string | null })[];
  counts: FreezerCountRow[];
  /** Boxes that shipped and came back, newest first. */
  returns: BoxReturnRow[];
  /** Admins (and the P&L) only: the freezer value percent from dates on. */
  rates: { id: string; effective_from: string; percent: number; note: string }[];
};

export async function loadFreezerScreen(db: SupabaseClient, withValues: boolean): Promise<FreezerScreenData> {
  const [boxes, takes, counts, values, rates, returns] = await Promise.all([
    all<Record<string, unknown>>((a, b) => db.from("freezer_boxes").select(BOX_COLS).order("added_on", { ascending: false }).range(a, b)),
    all<ValuedTake & { note: string; count_id: string | null; created_at: string; packing_weight_id: string | null }>((a, b) =>
      db.from("freezer_takes").select("id, box_id, qty, taken_on, week_id, reason, note, counts_in_pnl, count_id, created_at, packing_weight_id").range(a, b),
    ),
    all<FreezerCountRow>((a, b) => db.from("freezer_counts").select(COUNT_COLS).neq("status", "open").order("started_at", { ascending: false }).range(a, b)),
    withValues
      ? all<{ box_id: string; price: string | null; price_unit: string | null; percent: string | null; value: string | null; note: string }>((a, b) =>
          db.from("freezer_box_values").select("box_id, price, price_unit, percent, value, note").range(a, b),
        )
      : Promise.resolve([]),
    withValues
      ? all<{ id: string; effective_from: string; percent: number; note: string }>((a, b) =>
          db.from("freezer_value_rates").select("id, effective_from, percent, note").order("effective_from").range(a, b),
        )
      : Promise.resolve([]),
    all<BoxReturnRow>((a, b) =>
      db
        .from("box_returns")
        .select("id, freezer_box_id, product_id, serial, lot, pack_date, weight_lb, customer_name, week_id, invoice_number, pallet_tag, returned_at, returned_by_name")
        .is("undone_at", null)
        .order("returned_at", { ascending: false })
        .order("id")
        .range(a, b),
    ),
  ]);
  const byBox = new Map(values.map((v) => [v.box_id, v]));
  return {
    boxes: boxes.map((r) => {
      const v = byBox.get(r.id as string);
      return { ...toBox(r), price: v?.price ?? null, price_unit: v?.price_unit ?? null, percent: v?.percent ?? null, value: v?.value ?? null, value_note: v?.note ?? "" };
    }),
    takes: takes.map((t) => ({ ...t, qty: Number(t.qty) })),
    counts,
    returns: returns.map((r) => ({ ...r, weight_lb: numOrNull(r.weight_lb) })),
    rates: rates.map((r) => ({ ...r, percent: Number(r.percent) })),
  };
}

export async function loadCount(db: SupabaseClient, id: string) {
  const [c, items] = await Promise.all([
    db.from("freezer_counts").select(COUNT_COLS).eq("id", id).maybeSingle(),
    all<Record<string, unknown>>((a, b) => db.from("freezer_count_items").select(ITEM_COLS).eq("count_id", id).order("scanned_at").range(a, b)),
  ]);
  if (c.error) throw new Error(c.error.message);
  return { count: (c.data as FreezerCountRow | null) ?? null, items: items.map(toItem) };
}

// ---------------------------------------------------------------------------
// Online actions (the rest go through the outbox).
// ---------------------------------------------------------------------------

const msg = (e: { message: string } | null) => (e ? e.message : null);

export async function setFreezerIncome(db: SupabaseClient, boxId: string, counts: boolean) {
  return msg((await db.rpc("set_freezer_income", { p_id: boxId, p_counts: counts })).error);
}

export async function confirmFreezerBox(db: SupabaseClient, boxId: string, productId: string) {
  return msg((await db.rpc("confirm_freezer_box", { p_id: boxId, p_product: productId })).error);
}

export async function removeFreezerBox(db: SupabaseClient, boxId: string) {
  return msg((await db.rpc("remove_freezer_box", { p_id: boxId })).error);
}

/** A box's count (null: not recorded). Admin and packing; in the audit log. */
export async function setFreezerBoxCount(db: SupabaseClient, boxId: string, count: number | null) {
  return msg((await db.rpc("set_freezer_box_count", { p_id: boxId, p_count: count })).error);
}

/** Admin: a typed-in line becomes single boxes. A different total needs a reason. */
export async function splitFreezerBox(db: SupabaseClient, boxId: string, boxes: { weight_lb: number; count_in_box: number | null }[], reason: string) {
  return msg((await db.rpc("split_freezer_box", { p_id: boxId, p_boxes: boxes, p_reason: reason })).error);
}

/** Who a box packed out of the freezer went to ("Emerson, INV 3004-EMER"), by the Packing box's id. */
export async function loadPackedFor(db: SupabaseClient, weightIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(weightIds)];
  if (!ids.length) return out;
  const { data, error } = await db
    .from("packing_weights")
    .select("id, orders(week_id, customer_id, customers(name), weeks(invoice_number))")
    .in("id", ids);
  if (error) return out;
  type R = {
    id: string;
    orders: { week_id: string; customer_id: string; customers: { name: string } | null; weeks: { invoice_number: number | null } | null } | null;
  };
  const rows = (data ?? []) as unknown as R[];
  // The customer's own invoice number when this person can see invoices; else the week's.
  const inv = new Map<string, string>();
  const keys = rows.filter((r) => r.orders).map((r) => r.orders!);
  if (keys.length) {
    const { data: invs } = await db
      .from("invoices")
      .select("week_id, customer_id, number, status")
      .in("week_id", [...new Set(keys.map((k) => k.week_id))])
      .in("customer_id", [...new Set(keys.map((k) => k.customer_id))])
      .neq("status", "void");
    for (const i of (invs ?? []) as { week_id: string; customer_id: string; number: string | null }[])
      if (i.number) inv.set(`${i.week_id}|${i.customer_id}`, i.number);
  }
  for (const r of rows) {
    if (!r.orders) continue;
    const o = r.orders;
    const n = inv.get(`${o.week_id}|${o.customer_id}`) ?? (o.weeks?.invoice_number != null ? String(o.weeks.invoice_number) : null);
    out.set(r.id, [o.customers?.name ?? "a customer", n ? `INV ${n}` : null].filter(Boolean).join(", "));
  }
  return out;
}

/** The week's invoice number (for printouts), or null. */
export async function loadWeekInv(db: SupabaseClient, week: string): Promise<string | null> {
  const { data } = await db.from("weeks").select("invoice_number").eq("id", week).maybeSingle();
  const n = (data as { invoice_number: number | null } | null)?.invoice_number;
  return n == null ? null : String(n);
}

export async function takeFromFreezer(db: SupabaseClient, p: { box_id: string; qty?: number; reason: string; note: string }) {
  return msg((await db.rpc("take_from_freezer", { p })).error);
}

export async function applyCount(
  db: SupabaseClient,
  p: { count: string; adds: string[]; removals: { box_id: string; reason: string; note: string }[]; results: unknown; anyway: boolean },
) {
  return msg(
    (await db.rpc("apply_freezer_count", { p_count: p.count, p_adds: p.adds, p_removals: p.removals, p_results: p.results, p_anyway: p.anyway })).error,
  );
}

export async function discardCount(db: SupabaseClient, id: string) {
  return msg((await db.rpc("discard_freezer_count", { p_count: id })).error);
}

export async function countCheckin(db: SupabaseClient, count: string, device: string, person: string, waiting: number) {
  return msg((await db.rpc("freezer_count_checkin", { p_count: count, p_device: device, p_person: person, p_waiting: waiting })).error);
}

export async function saveFreezerRate(db: SupabaseClient, r: { effective_from: string; percent: number; note: string }) {
  return msg((await db.from("freezer_value_rates").upsert(r, { onConflict: "effective_from" })).error);
}

export async function deleteFreezerRate(db: SupabaseClient, id: string) {
  return msg((await db.from("freezer_value_rates").delete().eq("id", id)).error);
}

/** This phone's name in a count (kept in the browser; a new one if storage is blocked). */
let fallbackDevice: string | null = null;
export function deviceId(): string {
  const make = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random()).slice(2));
  try {
    const k = "uvl-device-id";
    let v = localStorage.getItem(k);
    if (!v) {
      v = make();
      localStorage.setItem(k, v);
    }
    return v;
  } catch {
    fallbackDevice ??= make();
    return fallbackDevice;
  }
}

/** An order line with a part From freezer (12/11/26), for "Held for orders" and Free. */
export type FreezerOrderLine = {
  order_id: string;
  week_id: string;
  customer_id: string;
  product_id: string;
  qty: number;
  unit: string | null;
  freezer_qty: number;
};

/**
 * Order lines From freezer in this week and later, and what freezer boxes
 * already packed on them took out (order id -> product id -> qty), so only
 * what's still to pack is held. Empty before its migration runs.
 */
export async function loadFreezerOrderLines(
  db: SupabaseClient,
  fromWeek: string,
): Promise<{ lines: FreezerOrderLine[]; packed: Map<string, Record<string, number>> }> {
  const empty = { lines: [], packed: new Map<string, Record<string, number>>() };
  const { data, error } = await db
    .from("order_lines")
    .select("order_id, product_id, qty, unit, freezer_qty, orders!inner(week_id, customer_id)")
    .not("freezer_qty", "is", null)
    .gte("orders.week_id", fromWeek);
  if (error) return empty;
  type Row = { order_id: string; product_id: string; qty: number | string; unit: string | null; freezer_qty: number | string; orders: { week_id: string; customer_id: string } | { week_id: string; customer_id: string }[] };
  const lines: FreezerOrderLine[] = ((data ?? []) as unknown as Row[]).map((r) => {
    const o = Array.isArray(r.orders) ? r.orders[0] : r.orders;
    return { order_id: r.order_id, week_id: o.week_id, customer_id: o.customer_id, product_id: r.product_id, qty: Number(r.qty), unit: r.unit, freezer_qty: Number(r.freezer_qty) };
  });
  const packed = new Map<string, Record<string, number>>();
  const orderIds = [...new Set(lines.map((l) => l.order_id))];
  if (!orderIds.length) return { lines, packed };
  // Boxes packed on those orders that came out of the freezer (freezer_takes.packing_weight_id).
  const w = await db.from("packing_weights").select("id, order_id, product_id").in("order_id", orderIds);
  const boxes = (w.data ?? []) as { id: string; order_id: string; product_id: string }[];
  if (w.error || !boxes.length) return { lines, packed };
  const t = await db.from("freezer_takes").select("packing_weight_id, qty").in("packing_weight_id", boxes.map((b) => b.id));
  const byBox = new Map(boxes.map((b) => [b.id, b]));
  for (const r of (t.data ?? []) as { packing_weight_id: string; qty: number | string }[]) {
    const b = byBox.get(r.packing_weight_id);
    if (!b) continue;
    const m = packed.get(b.order_id) ?? {};
    m[b.product_id] = (m[b.product_id] ?? 0) + Number(r.qty);
    packed.set(b.order_id, m);
  }
  return { lines, packed };
}
