// Reads for the office screens. Each runs as the logged-in person, so Row
// Level Security applies.

import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, weekEnd } from "../dates";
import { lastOrders } from "../calc/lastOrder";
import type { RecentOrder } from "../calc/kathySheet";
import { num } from "../calc/num";
import type { HalfWholeOrder } from "../calc/types";
import { loadBoxSetup } from "./boxes";
import type {
  Catalog,
  CatalogPart,
  CatalogProduct,
  Contact,
  Customer,
  CustomersData,
  LastContact,
  LineExtra,
  LeTrimPlanRow,
  Order,
  OrderRequest,
  OrderUnit,
  Qty,
  Units,
  WeekData,
  ExtraLambRow,
} from "./types";

const PAGE = 1000; // Supabase returns at most 1000 rows per request.

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/** Fetch every row, a page at a time. */
export async function fetchAll<T>(page: (from: number, to: number) => Page<T>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

function must<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

export async function loadCatalog(db: SupabaseClient): Promise<Catalog> {
  const [parts, products, uses, cutSpecs, sizes, settings, boxes] = await Promise.all([
    db.from("parts").select("id, name, per_lamb, unit, balance_check, confirmed, sort, source_note, drives_count, made_from").order("sort"),
    db
      .from("products")
      .select(
        "id, name, short_name, unit, group_name, cut_spec_id, fresh_only, active, sort, note, alt_unit, lb_per_unit, fold_in_lb, pieces_per_pack, order_step, price_unit, bill_by_pack_size, case_of, hide_from_orders, packed_with, draws_from, fills_product_id, counts_toward_lambs, not_lamb, confirmed, per_box, fill_note, carcass, mohawk_item_no, label_name, spoken_name, box_lb_min, box_lb_max, pack_blanks, product_cut_specs(cut_spec_id, units_per_cut, sort), product_aliases(alias)",
      )
      .order("sort")
      .order("name"),
    db.from("product_part_uses").select("product_id, part_id, qty"),
    db.from("cut_specs").select("id, text, use_type, active, sort").order("sort"),
    db.from("size_classes").select("id, label, weight_range, sort").order("sort"),
    db.from("app_settings").select("*").maybeSingle(),
    loadBoxSetup(db),
  ]);

  const usesBy = new Map<string, { part_id: string; qty: number }[]>();
  for (const u of must(uses) as { product_id: string; part_id: string; qty: number }[]) {
    const list = usesBy.get(u.product_id) ?? [];
    list.push({ part_id: u.part_id, qty: num(u.qty) });
    usesBy.set(u.product_id, list);
  }

  type ProductRow = Omit<CatalogProduct, "uses" | "links" | "aliases"> & {
    product_aliases: { alias: string }[] | null;
    product_cut_specs: { cut_spec_id: string; units_per_cut: number; sort: number }[] | null;
  };
  const prodList: CatalogProduct[] = (must(products) as ProductRow[]).map(({ product_cut_specs, product_aliases, ...p }) => ({
    ...p,
    aliases: (product_aliases ?? []).map((a) => a.alias),
    lb_per_unit: p.lb_per_unit == null ? null : num(p.lb_per_unit),
    fold_in_lb: p.fold_in_lb == null ? null : num(p.fold_in_lb),
    pieces_per_pack: p.pieces_per_pack == null ? null : num(p.pieces_per_pack),
    order_step: num(p.order_step) || 1,
    per_box: p.per_box == null ? null : num(p.per_box),
    box_lb_min: p.box_lb_min == null ? null : num(p.box_lb_min),
    box_lb_max: p.box_lb_max == null ? null : num(p.box_lb_max),
    pack_blanks: p.pack_blanks == null ? null : num(p.pack_blanks),
    uses: usesBy.get(p.id) ?? [],
    links: (product_cut_specs ?? [])
      .map((l) => ({ ...l, units_per_cut: num(l.units_per_cut) || 1 }))
      .sort((a, b) => a.sort - b.sort),
  }));

  return {
    parts: (must(parts) as CatalogPart[]).map((p) => ({ ...p, per_lamb: num(p.per_lamb) })),
    products: prodList,
    productById: new Map(prodList.map((p) => [p.id, p])),
    cutSpecs: must(cutSpecs) ?? [],
    sizes: must(sizes) ?? [],
    settings: settings.error ? null : settings.data,
    boxes,
  };
}

export async function loadCustomers(db: SupabaseClient): Promise<CustomersData> {
  const [customers, contacts, last, follow, usual] = await Promise.all([
    fetchAll<Omit<Customer, "contacts">>((a, b) =>
      db
        .from("customers")
        .select("id, name, type, call_day, delivery_day, notes, active, parent_customer_id, bills_for_locations, lines_only_if_extra, ships_to_point_id")
        .order("name")
        .range(a, b),
    ),
    fetchAll<Contact>((a, b) =>
      db.from("customer_contacts").select("id, customer_id, name, roles, phone, email, sort").order("sort").range(a, b),
    ),
    fetchAll<LastContact>((a, b) =>
      db.from("customer_last_contact").select("customer_id, kind, summary, created_at").range(a, b),
    ),
    fetchAll<{ customer_id: string; open_count: number }>((a, b) =>
      db.from("customer_open_follow_ups").select("customer_id, open_count").range(a, b),
    ),
    fetchAll<{ customer_id: string; product_id: string }>((a, b) =>
      db.from("customer_usual_products").select("customer_id, product_id").range(a, b),
    ),
  ]);

  const contactsBy = new Map<string, Contact[]>();
  for (const k of contacts) {
    const list = contactsBy.get(k.customer_id) ?? [];
    list.push(k);
    contactsBy.set(k.customer_id, list);
  }
  const list: Customer[] = customers.map((c) => ({ ...c, contacts: contactsBy.get(c.id) ?? [] }));

  const usualMap = new Map<string, Set<string>>();
  for (const u of usual) {
    const s = usualMap.get(u.customer_id) ?? new Set<string>();
    s.add(u.product_id);
    usualMap.set(u.customer_id, s);
  }

  return {
    list,
    byId: new Map(list.map((c) => [c.id, c])),
    lastContact: new Map(last.map((l) => [l.customer_id, l])),
    openFollowUps: new Map(follow.map((f) => [f.customer_id, f.open_count])),
    usual: usualMap,
  };
}

type OrderRow = {
  id: string;
  customer_id: string;
  status: Order["status"];
  notes: string;
  order_lines: LineRow[];
};

type LineRow = {
  product_id: string;
  qty: number;
  unit?: OrderUnit | null;
  only_if_extra?: boolean;
  fill_qty?: number | string | null;
  fill_chosen?: number | string | null;
  fill_locked?: boolean;
  /** From freezer (12/11/26); missing before its migration runs. */
  freezer_qty?: number | string | null;
};

/** Lines, the units of lines taken in another unit, the "Only if extra" lines, and the From freezer parts. */
function linesOf(rows: LineRow[] | null | undefined): { lines: Qty; units: Units; extra?: Record<string, LineExtra>; freezer?: Qty } {
  const lines: Qty = {};
  const units: Units = {};
  let extra: Record<string, LineExtra> | undefined;
  let freezer: Qty | undefined;
  for (const l of rows ?? []) {
    lines[l.product_id] = num(l.qty);
    if (l.unit) units[l.product_id] = l.unit;
    if (num(l.freezer_qty ?? 0) > 0) (freezer ??= {})[l.product_id] = num(l.freezer_qty);
    if (l.only_if_extra) {
      extra ??= {};
      extra[l.product_id] = {
        fill: l.fill_qty == null ? null : num(l.fill_qty),
        chosen: l.fill_chosen == null ? null : num(l.fill_chosen),
        locked: !!l.fill_locked,
      };
    }
  }
  return { lines, units, ...(extra ? { extra } : {}), ...(freezer ? { freezer } : {}) };
}

function toOrders(rows: OrderRow[]): Map<string, Order> {
  const m = new Map<string, Order>();
  for (const o of rows) {
    const d = o as OrderRow & { donation?: boolean; donation_note?: string };
    m.set(o.customer_id, {
      id: o.id,
      customer_id: o.customer_id,
      status: o.status,
      notes: o.notes,
      ...linesOf(o.order_lines),
      ...(d.donation ? { donation: true, donationNote: d.donation_note ?? "" } : {}),
    });
  }
  return m;
}

// Every column, so freezer_qty (12/11/26) and donation (12/14/26) can't break the order screens before their migrations run.
const ORDER_SELECT = "*, order_lines(*)";

type RequestRow = Omit<OrderRequest, "requested_by_name" | "qty" | "freezer_qty"> & {
  qty: number | string;
  freezer_qty?: number | string | null;
  profiles: { display_name: string } | null;
};

/**
 * Requested lines for a week (by week_id), or moved out of it (by
 * moved_from_week), per customer, oldest first. Empty if the table isn't
 * there yet (before its migration runs).
 */
async function loadRequests(db: SupabaseClient, by: "week_id" | "moved_from_week", week: string): Promise<Map<string, OrderRequest[]>> {
  const { data, error } = await db
    .from("order_requests")
    // Every column, so freezer_qty (12/11/26) can't break this before its migration runs.
    .select("*, profiles(display_name)")
    .eq(by, week)
    .order("requested_at");
  const out = new Map<string, OrderRequest[]>();
  if (error) return out;
  for (const r of (data ?? []) as unknown as RequestRow[]) {
    const list = out.get(r.customer_id) ?? [];
    const { profiles, ...rest } = r;
    list.push({ ...rest, qty: num(r.qty), freezer_qty: r.freezer_qty == null ? null : num(r.freezer_qty), requested_by_name: profiles?.display_name ?? "" });
    out.set(r.customer_id, list);
  }
  return out;
}

/** How far back "Last order" looks (change request 10/22/26). */
const LAST_ORDER_WEEKS = 26;

/**
 * This week's and last week's orders, and each customer's last order before
 * this week (refreshed on every live change).
 */
export async function loadOrders(db: SupabaseClient, week: string) {
  const [orders, last, past] = await Promise.all([
    db.from("orders").select(ORDER_SELECT).eq("week_id", week),
    db.from("orders").select(ORDER_SELECT).eq("week_id", addDays(week, -7)),
    fetchAll<OrderRow & { week_id: string }>((a, b) =>
      db
        .from("orders")
        .select(ORDER_SELECT) // * includes week_id
        .eq("status", "ordered")
        .lt("week_id", week)
        .gte("week_id", addDays(week, -7 * LAST_ORDER_WEEKS))
        .order("week_id", { ascending: false })
        .range(a, b),
    ),
  ]);
  const [requests, movedOut] = await Promise.all([loadRequests(db, "week_id", week), loadRequests(db, "moved_from_week", week)]);
  const recent: RecentOrder[] = past.map((o) => ({
    customer_id: o.customer_id,
    week: o.week_id,
    status: o.status,
    donation: !!(o as { donation?: boolean }).donation,
    lines: linesOf(o.order_lines).lines,
  }));
  return {
    recent,
    orders: toOrders(must(orders) as OrderRow[]),
    lastWeek: toOrders(must(last) as OrderRow[]),
    requests,
    movedOut,
    lastOrder: lastOrders(
      past.map((o) => ({ customer_id: o.customer_id, week: o.week_id, status: o.status, ...linesOf(o.order_lines) })),
      week,
    ),
  };
}

export type HistoryEntry =
  | {
      type: "contact";
      at: string;
      id: string;
      kind: string;
      summary: string;
      follow_up_date: string | null;
      follow_up_note: string;
      follow_up_done: boolean;
      by: string;
      created_by: string;
    }
  | { type: "order"; at: string; week: string; status: Order["status"]; notes: string; lines: Qty; units: Units };

/** Contact log entries and weekly answers for one customer, newest first. */
export async function loadCustomerHistory(db: SupabaseClient, customerId: string, limit = 40): Promise<HistoryEntry[]> {
  const [log, orders, people] = await Promise.all([
    db
      .from("contact_log")
      .select("id, kind, summary, follow_up_date, follow_up_note, follow_up_done, created_at, created_by")
      .eq("customer_id", customerId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(limit),
    db
      .from("orders")
      .select("week_id, status, notes, order_lines(product_id, qty, unit)")
      .eq("customer_id", customerId)
      .in("status", ["ordered", "none"])
      .order("week_id", { ascending: false })
      .limit(limit),
    db.from("profiles").select("id, display_name"),
  ]);
  const names = new Map(((must(people) ?? []) as { id: string; display_name: string }[]).map((p) => [p.id, p.display_name]));

  const out: HistoryEntry[] = [];
  for (const e of (must(log) ?? []) as {
    id: string;
    kind: string;
    summary: string;
    follow_up_date: string | null;
    follow_up_note: string;
    follow_up_done: boolean;
    created_at: string;
    created_by: string;
  }[]) {
    out.push({ type: "contact", at: e.created_at, ...e, by: names.get(e.created_by) ?? "Someone" });
  }
  for (const o of (must(orders) ?? []) as {
    week_id: string;
    status: Order["status"];
    notes: string;
    order_lines: LineRow[];
  }[]) {
    const { lines, units } = linesOf(o.order_lines);
    // Weekly answers sort at the start of their week.
    out.push({ type: "order", at: `${o.week_id}T12:00:00Z`, week: o.week_id, status: o.status, notes: o.notes, lines, units });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

/** The week's saved Le Trim plan, or null (none yet, or before its migration). */
export async function loadLeTrimPlan(db: SupabaseClient, week: string): Promise<LeTrimPlanRow | null> {
  const { data, error } = await db
    .from("le_trim_plans")
    .select("week_id, shoulders, half_legs, legs, trim_lb, trim_estimated_lb, trim_actual_lb, saved_at, profiles(display_name)")
    .eq("week_id", week)
    .maybeSingle();
  if (error || !data) return null;
  const r = data as unknown as Omit<LeTrimPlanRow, "saved_by_name"> & { profiles: { display_name: string } | null };
  const n = (v: unknown) => (v == null ? null : num(v as number));
  return {
    week_id: r.week_id,
    shoulders: num(r.shoulders),
    half_legs: num(r.half_legs),
    legs: num(r.legs),
    trim_lb: num(r.trim_lb),
    trim_estimated_lb: n(r.trim_estimated_lb),
    trim_actual_lb: n(r.trim_actual_lb),
    saved_at: r.saved_at,
    saved_by_name: r.profiles?.display_name ?? null,
  };
}

/** Lambs added to the week, oldest first; empty if none (or before their migration). */
export async function loadExtraLambs(db: SupabaseClient, week: string): Promise<ExtraLambRow[]> {
  const { data, error } = await db.from("week_extra_lambs").select("id, lambs, reason, note, created_at").eq("week_id", week).order("created_at");
  if (error || !data) return [];
  return (data as ExtraLambRow[]).map((r) => ({ ...r, lambs: num(r.lambs) }));
}

export async function loadWeek(db: SupabaseClient, week: string): Promise<WeekData> {
  const [weekRow, orders, weights, marks, hw, freezer, sets, sheet, leTrim, extraLambs] = await Promise.all([
    db.from("weeks").select("id, process_date, producer, lamb_override, notes, labels_hash, labels_printed_at, invoice_number, no_processing, no_processing_note").eq("id", week).maybeSingle(),
    loadOrders(db, week),
    fetchAll<{ order_id: string; product_id: string; weight: number }>((a, b) =>
      db
        .from("packing_weights")
        .select("order_id, product_id, weight, orders!inner(week_id)")
        .eq("orders.week_id", week)
        .range(a, b),
    ),
    fetchAll<{ order_id: string; product_id: string; shorted: boolean }>((a, b) =>
      db
        .from("packing_lines")
        .select("order_id, product_id, shorted, orders!inner(week_id)")
        .eq("orders.week_id", week)
        .eq("shorted", true)
        .range(a, b),
    ),
    fetchAll<{
      id: string;
      size: "half" | "whole";
      status: HalfWholeOrder["status"];
      half_whole_choices: { part_id: string; slot: number; product_id: string | null }[];
    }>((a, b) =>
      db
        .from("half_whole_orders")
        .select("id, size, status, half_whole_choices(part_id, slot, product_id)")
        .in("status", ["pending", "filled"])
        .range(a, b),
    ),
    fetchAll<{ product_id: string; qty: number }>((a, b) =>
      db.from("freezer_log").select("product_id, qty").range(a, b),
    ),
    db.from("cut_sets").select("lambs, size_class_id").eq("week_id", week),
    // The INV# is the week's invoice number (the same on the cut sheet, manifest and invoices).
    Promise.all([
      db.from("cut_sheets").select("sent_at").eq("week_id", week).maybeSingle(),
      db.from("weeks").select("invoice_number").eq("id", week).maybeSingle(),
    ]).then(([cs, wk]) => ({
      error: cs.error ?? wk.error,
      data: cs.data
        ? {
            sent_at: (cs.data as { sent_at: string | null }).sent_at,
            inv_number: (wk.data as { invoice_number: number | null } | null)?.invoice_number?.toString() ?? null,
          }
        : null,
    })),
    loadLeTrimPlan(db, week),
    loadExtraLambs(db, week),
  ]);

  // Pounds packed per line, and lines marked not filled.
  const packedMap = new Map<string, Qty>();
  for (const w of weights) {
    const q = packedMap.get(w.order_id) ?? {};
    q[w.product_id] = (q[w.product_id] ?? 0) + num(w.weight);
    packedMap.set(w.order_id, q);
  }
  const shortedMap = new Map<string, Set<string>>();
  for (const m of marks) {
    const set = shortedMap.get(m.order_id) ?? new Set<string>();
    set.add(m.product_id);
    shortedMap.set(m.order_id, set);
  }

  const wr = must(weekRow) as WeekData["weekRow"];
  return {
    week,
    weekRow: wr ? { ...wr, lamb_override: wr.lamb_override == null ? null : num(wr.lamb_override) } : null,
    orders: orders.orders,
    lastWeek: orders.lastWeek,
    lastOrder: orders.lastOrder,
    recent: orders.recent,
    requests: orders.requests,
    movedOut: orders.movedOut,
    packed: packedMap,
    shorted: shortedMap,
    halfWhole: hw.map((h) => ({ id: h.id, size: h.size, status: h.status, choices: h.half_whole_choices ?? [] })),
    freezer: freezer.map((f) => ({ product_id: f.product_id, qty: num(f.qty) })),
    cutSets: (must(sets) as { lambs: number; size_class_id: string | null }[]) ?? [],
    cutSheet: must(sheet) as WeekData["cutSheet"],
    leTrim,
    extraLambs,
  };
}

export type DueFollowUp = {
  id: string;
  customer_id: string;
  follow_up_date: string;
  follow_up_note: string;
  summary: string;
};

/** Open follow-ups due on or before the last day of the order week, its Wednesday (SPEC 5.4). */
export async function loadDueFollowUps(db: SupabaseClient, week: string): Promise<DueFollowUp[]> {
  const { data, error } = await db
    .from("contact_log")
    .select("id, customer_id, follow_up_date, follow_up_note, summary")
    .is("deleted_at", null)
    .eq("follow_up_done", false)
    .not("follow_up_date", "is", null)
    .lte("follow_up_date", weekEnd(week))
    .order("follow_up_date");
  if (error) throw new Error(error.message);
  return (data ?? []) as DueFollowUp[];
}

export type OrderHistoryRow = { week: string; status: Order["status"]; notes: string; lines: Qty; units: Units; packed: Qty };

/** Every week this customer answered (ordered or no order), newest first, for the history download. */
export async function loadCustomerOrders(db: SupabaseClient, customerId: string): Promise<OrderHistoryRow[]> {
  const rows = await fetchAll<{
    week_id: string;
    status: Order["status"];
    notes: string;
    order_lines: LineRow[];
    packing_weights: { product_id: string; weight: number }[];
  }>((a, b) =>
    db
      .from("orders")
      .select("week_id, status, notes, order_lines(product_id, qty, unit), packing_weights(product_id, weight)")
      .eq("customer_id", customerId)
      .in("status", ["ordered", "none"])
      .order("week_id", { ascending: false })
      .range(a, b),
  );
  return rows.map((o) => {
    const { lines, units } = linesOf(o.order_lines);
    // Pounds packed per product.
    const packed: Qty = {};
    for (const w of o.packing_weights ?? []) packed[w.product_id] = (packed[w.product_id] ?? 0) + num(w.weight);
    return { week: o.week_id, status: o.status, notes: o.notes, lines, units, packed };
  });
}

export type PackingRecord = {
  customer_id: string;
  status: Order["status"];
  lines: Qty;
  units: Units;
  weights: { product_id: string; weight: number; box_no: number | null; slot?: number | null; label_no?: number | null; by: string; at: string }[];
  marks: Record<string, { count: number | null; shorted: boolean; flagged: boolean; flagNote: string }>;
  pallet: string;
};

/** A week's orders with what was weighed, by whom and when, for the packing record download. */
export async function loadPackingRecord(db: SupabaseClient, week: string): Promise<PackingRecord[]> {
  const [orders, people] = await Promise.all([
    fetchAll<{
      customer_id: string;
      status: Order["status"];
      order_lines: LineRow[];
      packing_weights: {
        product_id: string;
        weight: number;
        box_no: number | null;
        slot: number | null;
        label_no: number | null;
        created_by: string | null;
        created_at: string;
        pallets: { tag: string } | { tag: string }[] | null;
      }[];
      packing_lines: { product_id: string; packed_qty: number | null; shorted: boolean; flagged: boolean; flag_note: string }[];
      packing_orders: { pallet: string }[] | { pallet: string } | null;
    }>((a, b) =>
      db
        .from("orders")
        .select(
          "customer_id, status, order_lines(product_id, qty, unit), packing_weights(product_id, weight, box_no, slot, label_no, created_by, created_at, pallets(tag)), packing_lines(product_id, packed_qty, shorted, flagged, flag_note), packing_orders(pallet)",
        )
        .eq("week_id", week)
        .order("id")
        .range(a, b),
    ),
    db.from("profiles").select("id, display_name"),
  ]);
  const names = new Map(((must(people) ?? []) as { id: string; display_name: string }[]).map((p) => [p.id, p.display_name]));
  return orders.map((o) => {
    const { lines, units } = linesOf(o.order_lines);
    const marks: PackingRecord["marks"] = {};
    for (const m of o.packing_lines ?? [])
      marks[m.product_id] = {
        count: m.packed_qty == null ? null : num(m.packed_qty),
        shorted: m.shorted,
        flagged: m.flagged,
        flagNote: m.flag_note ?? "",
      };
    const po = Array.isArray(o.packing_orders) ? o.packing_orders[0] : o.packing_orders;
    return {
      customer_id: o.customer_id,
      status: o.status,
      lines,
      units,
      weights: (o.packing_weights ?? []).map((w) => ({
        product_id: w.product_id,
        weight: num(w.weight),
        box_no: w.box_no,
        slot: w.slot,
        label_no: w.label_no,
        by: w.created_by ? (names.get(w.created_by) ?? "Someone") : "",
        at: w.created_at,
      })),
      marks,
      // The pallets its boxes are on (scan-to-pallet routing); before that, the pallet typed on Packing.
      pallet:
        [
          ...new Set(
            (o.packing_weights ?? []).flatMap((w) => (Array.isArray(w.pallets) ? w.pallets : w.pallets ? [w.pallets] : []).map((p) => p.tag)),
          ),
        ].join(", ") ||
        (po?.pallet ?? ""),
    };
  });
}

/** Ordered weeks from `from` to `to` (week start dates, inclusive), for the sales download. */
export async function loadOrdersBetween(
  db: SupabaseClient,
  from: string,
  to: string,
): Promise<{ customer_id: string; week: string; lines: Qty; units: Units }[]> {
  const rows = await fetchAll<{ customer_id: string; week_id: string; order_lines: { product_id: string; qty: number }[] }>(
    (a, b) =>
      db
        .from("orders")
        .select("customer_id, week_id, order_lines(product_id, qty, unit)")
        .eq("status", "ordered")
        .gte("week_id", from)
        .lte("week_id", to)
        .order("week_id")
        .order("id")
        .range(a, b),
  );
  return rows.map((o) => {
    const { lines, units } = linesOf(o.order_lines);
    return { customer_id: o.customer_id, week: o.week_id, lines, units };
  });
}
