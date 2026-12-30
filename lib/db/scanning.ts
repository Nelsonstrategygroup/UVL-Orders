// Scanning data (SPEC 11): which product a box label's GTIN is, and the lots
// remembered per GTIN + pack date. Packing's scan screen and Setup use these.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ScanFreezerBox } from "../calc/freezerOut";
import type { DuplicateScanRow } from "../calc/notSaved";
import type { DayLotRow } from "../scan/dayLot";
import { COPY_DAYS } from "../scan/lookup";
import { addDays, todayISO } from "../dates";
import { withSource } from "./source";

export type GtinRow = { gtin: string; product_id: string; note: string; created_at: string };
export type LotRow = { gtin: string; pack_date: string; lot: string };

const err = (e: { message: string } | null) => (e ? e.message : null);

export async function loadGtins(db: SupabaseClient): Promise<GtinRow[]> {
  const { data, error } = await db.from("gtin_products").select("gtin, product_id, note, created_at").order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []) as GtinRow[];
}

/** Add a GTIN or point it at another product (admins only; the database checks). */
export async function saveGtin(db: SupabaseClient, gtin: string, productId: string, note = "") {
  const { error } = await db.from("gtin_products").upsert({ gtin, product_id: productId, note }, { onConflict: "gtin" });
  return err(error);
}

export async function deleteGtin(db: SupabaseClient, gtin: string) {
  const { error } = await db.from("gtin_products").delete().eq("gtin", gtin);
  return err(error);
}

export async function loadLots(db: SupabaseClient): Promise<LotRow[]> {
  const { data, error } = await db.from("lots").select("gtin, pack_date, lot").order("pack_date", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as LotRow[];
}

/** The day's lot, each time it was set or changed (12/21/26): today and the last few days. */
export async function loadDayLots(db: SupabaseClient): Promise<DayLotRow[]> {
  const { data, error } = await db
    .from("day_lots")
    .select("id, day, lot, old_lot, set_at, profiles(display_name)")
    .gte("day", addDays(todayISO(), -7))
    .order("set_at", { ascending: false });
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as (Omit<DayLotRow, "by"> & { profiles: { display_name: string } | null })[]).map(({ profiles, ...r }) => ({
    ...r,
    by: profiles?.display_name ?? "Someone",
  }));
}

/** A pallet this week (scan-to-pallet routing, change request 10/26/26). */
export type PalletRow = {
  id: string;
  week_id: string;
  tag: string;
  status: "planned" | "open" | "full" | "shipped";
  created_at: string;
  /** Its shipments: "route:<id>" on a route, "customer:<id>" for Direct ("point:<id>": a distributor, before routes). */
  shipKeys: string[];
  /** Planned boxes (empty until the planner). */
  plan: { customerId: string; productId: string; boxes: number }[];
  /** Customers (stores) planned onto this pallet for the week (pallet_customers). */
  customers: string[];
  /** The day it ships to the cross dock; null until set. Missing on a copy saved on a phone before 11/2/26. */
  ship_date?: string | null;
};

type PalletDb = {
  id: string;
  week_id: string;
  tag: string;
  status: PalletRow["status"];
  created_at: string;
  ship_date: string | null;
  pallet_shipments: { shipments: { ship_to_customer_id: string | null; ship_to_point_id: string | null; route_id?: string | null } | null }[] | null;
  pallet_plan_lines: { customer_id: string; product_id: string; planned_boxes: number }[] | null;
  pallet_customers: { customer_id: string }[] | null;
};

/** The week's pallets, oldest first. */
export async function loadPallets(db: SupabaseClient, week: string): Promise<PalletRow[]> {
  const query = (shipCols: string) =>
    db
      .from("pallets")
      .select(
        `id, week_id, tag, status, created_at, ship_date, pallet_shipments(shipments(${shipCols})), pallet_plan_lines(customer_id, product_id, planned_boxes), pallet_customers(customer_id)`,
      )
      .eq("week_id", week)
      .order("created_at");
  // route_id is new (12/2/26): before its migration, load without it.
  let { data, error } = await query("ship_to_customer_id, ship_to_point_id, route_id");
  if (error && /route_id/.test(error.message)) ({ data, error } = await query("ship_to_customer_id, ship_to_point_id"));
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as PalletDb[]).map((p) => ({
    id: p.id,
    week_id: p.week_id,
    tag: p.tag,
    status: p.status,
    created_at: p.created_at,
    shipKeys: (p.pallet_shipments ?? [])
      .map((l) => l.shipments)
      .filter((x): x is NonNullable<typeof x> => !!x)
      .map((x) => (x.route_id ? `route:${x.route_id}` : x.ship_to_point_id ? `point:${x.ship_to_point_id}` : `customer:${x.ship_to_customer_id}`)),
    plan: (p.pallet_plan_lines ?? []).map((l) => ({ customerId: l.customer_id, productId: l.product_id, boxes: l.planned_boxes })),
    customers: (p.pallet_customers ?? []).map((c) => c.customer_id),
    ship_date: p.ship_date ?? null,
  }));
}

/** Set the day pallets ship to the cross dock (the cross dock sheet; 11/2/26). Only the date: boxes and packing aren't touched. */
export async function setPalletShipDate(db: SupabaseClient, palletIds: string[], date: string | null): Promise<string | null> {
  if (!palletIds.length) return null;
  const { error } = await db.from("pallets").update({ ship_date: date }).in("id", palletIds);
  return error ? error.message : null;
}

/** One box, as sent to record_box() (SPEC 11.11). */
export type BoxUpload = {
  client_id: string;
  /** Null for an unassigned box (no open order needed it); then week_id. */
  order_id: string | null;
  week_id?: string | null;
  product_id: string;
  source: "scan" | "manual";
  weight: number;
  lot: string;
  gtin?: string | null;
  serial?: string | null;
  serial_date?: string | null;
  case_no?: string | null;
  pack_date?: string | null;
  pallet_id?: string | null;
  raw_scan?: string | null;
  photo_path?: string | null;
  scanned_at: string;
  off_order?: boolean;
  /** Which box of the customer's product this is, and its label number (10/26/26). */
  slot?: number | null;
  label_no?: number | null;
  /** Scan-to-pallet routing (10/26/26): the box type, how the customer was chosen, and the boxes planned (to flag over-packing). */
  box_type_id?: string | null;
  route?: "suggested" | "other" | "picked" | "locked" | "unassigned" | null;
  /** Before 11/10/26: the app's hidden first choice. No longer sent; see `offered`. */
  suggested_order_id?: string | null;
  /** The stores on Chris's screen when he tapped one, as shown ("#12 Redmond, #17 Burien, Emerson"; 11/10/26). */
  offered?: string | null;
  planned_boxes?: number | null;
};

export type BoxResult =
  | { status: "saved"; id: string; box_no: number }
  | { status: "already"; id: string }
  | { status: "duplicate"; id: string; customer: string }
  | { status: "gone" }
  | { status: "error"; message: string };

/** Save a scanned or typed box; `source` says where it came from, for the audit log. */
export async function recordBox(db: SupabaseClient, box: BoxUpload, source = "scan"): Promise<BoxResult> {
  const { data, error } = await withSource(db.rpc("record_box", { p: box }), source);
  if (error) return { status: "error", message: error.message };
  return data as BoxResult;
}

/** Only an admin can change a box's lot (the database enforces it and logs the old one). */
export async function setBoxLot(db: SupabaseClient, weightId: string, lot: string) {
  const { error } = await withSource(db.from("packing_weights").update({ lot }).eq("id", weightId), "lot changed (admin, Scan boxes)");
  return err(error);
}

/** A label recorded in an earlier week. */
export type EarlierBox = {
  id: string;
  gtin: string;
  serial: string;
  week: string;
  customer: string | null;
  productId: string;
  weight: number;
  lot: string | null;
  caseNo: string | null;
  at: string;
  /** Missing on a phone's older copy. */
  packDate?: string | null;
  labelProductId?: string | null;
};

const EARLIER_PAGE = 1000;
const EARLIER_KEEP_MS = 30 * 60 * 1000;
let earlierCache: { week: string; at: number; rows: EarlierBox[] } | null = null;

/** Forget the loaded list: a box just moved out of an earlier week. */
export function clearEarlierBoxes() {
  earlierCache = null;
}

type EarlierRow = {
  id: string;
  product_id: string;
  weight: number | string;
  lot: string | null;
  case_no: string | null;
  pack_date: string | null;
  label_product_id: string | null;
  created_at: string;
  gtin: string | null;
  serial: string | null;
  week_id: string | null;
  orders: { week_id: string; customers: { name: string } | null } | null;
};

const EARLIER_COLS =
  "id, product_id, weight, lot, case_no, pack_date, label_product_id, created_at, gtin, serial, week_id, orders(week_id, customers(name))";

function toEarlier(r: EarlierRow): EarlierBox | null {
  const week = r.orders?.week_id ?? r.week_id;
  if (!r.gtin || !r.serial || !week) return null;
  return {
    id: r.id,
    gtin: r.gtin,
    serial: r.serial,
    week,
    customer: r.orders?.customers?.name ?? null,
    productId: r.product_id,
    weight: Number(r.weight),
    lot: r.lot,
    caseNo: r.case_no,
    at: r.created_at,
    packDate: r.pack_date,
    labelProductId: r.label_product_id,
  };
}

/**
 * One label, however old, asked of the server (12/29/26): the box as recorded,
 * or null when it was never packed, or it came back already. Only reads. The
 * unique index on GTIN and serial makes it quick.
 */
export async function findShippedBox(db: SupabaseClient, gtin: string, serial: string, signal: AbortSignal): Promise<EarlierBox | null> {
  const [boxes, returns] = await Promise.all([
    db.from("packing_weights").select(EARLIER_COLS).eq("gtin", gtin).eq("serial", serial).abortSignal(signal),
    db.from("box_returns").select("packing_weight_id").eq("gtin", gtin).eq("serial", serial).is("undone_at", null).abortSignal(signal),
  ]);
  const error = boxes.error ?? returns.error;
  if (error) throw new Error(error.message);
  const back = new Set(((returns.data ?? []) as { packing_weight_id: string }[]).map((r) => r.packing_weight_id));
  const out = ((boxes.data ?? []) as unknown as EarlierRow[]).find((r) => !back.has(r.id));
  return out ? toEarlier(out) : null;
}

/**
 * Labels used in the last 120 days (COPY_DAYS), other than this week's, kept
 * with the phone's copy so a reused label is stopped at the scan, even with no signal (11/17/26). They
 * rarely change, so they load once every half hour, not on every live update.
 * An older label is looked up at the scan (findShippedBox); with no signal the
 * server still refuses it and it's listed as not saved.
 */
export async function loadEarlierBoxes(db: SupabaseClient, week: string): Promise<EarlierBox[]> {
  if (earlierCache?.week === week && Date.now() - earlierCache.at < EARLIER_KEEP_MS) return earlierCache.rows;
  const since = new Date(Date.now() - COPY_DAYS * 86400000).toISOString();
  const rows: EarlierBox[] = [];
  for (let from = 0; ; from += EARLIER_PAGE) {
    const { data, error } = await db
      .from("packing_weights")
      .select(EARLIER_COLS)
      .not("serial", "is", null)
      .gte("created_at", since)
      .order("id")
      .range(from, from + EARLIER_PAGE - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as unknown as EarlierRow[];
    for (const r of page) {
      const b = toEarlier(r);
      if (b && b.week !== week) rows.push(b);
    }
    if (page.length < EARLIER_PAGE) break;
  }
  earlierCache = { week, at: Date.now(), rows };
  return rows;
}

/** Boxes in the freezer, for Scan boxes: a freezer box scanned comes out of the freezer (Lucas, 11/30/26). */
export async function loadScanFreezerBoxes(db: SupabaseClient): Promise<ScanFreezerBox[]> {
  const out: ScanFreezerBox[] = [];
  for (let from = 0; ; from += EARLIER_PAGE) {
    const { data, error } = await db
      .from("freezer_boxes")
      .select("id, product_id, gtin, serial, lot, weight_lb, count_in_box, added_on")
      .gt("qty_left", 0)
      .order("id")
      .range(from, from + EARLIER_PAGE - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as Record<string, unknown>[];
    for (const r of page)
      out.push({
        ...(r as unknown as ScanFreezerBox),
        weight_lb: r.weight_lb == null ? null : Number(r.weight_lb),
        count_in_box: r.count_in_box == null ? null : Number(r.count_in_box),
      });
    if (page.length < EARLIER_PAGE) break;
  }
  return out;
}

/** Scans refused because their label was already used, not yet dealt with. */
export async function loadRefusedScans(db: SupabaseClient): Promise<DuplicateScanRow[]> {
  const { data, error } = await db
    .from("packing_conflicts")
    .select("id, message, order_id, product_id, gtin, serial, created_at, details")
    .eq("kind", "duplicate-box")
    .is("resolved_at", null)
    .order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []) as DuplicateScanRow[];
}

/** Mark refused scans dealt with (Orders access or admin; the database checks). */
export async function resolveRefusedScans(db: SupabaseClient, ids: string[], by: string) {
  const { error } = await withSource(
    db.from("packing_conflicts").update({ resolved_at: new Date().toISOString(), resolved_by: by, resolution: "dealt with" }).in("id", ids),
    "scan not saved: dealt with",
  );
  return err(error);
}

/** A photo of a label that wouldn't scan, shrunk on the phone first. Returns its storage path. */
export async function uploadBoxPhoto(db: SupabaseClient, path: string, photo: Blob) {
  const { error } = await db.storage.from("box-photos").upload(path, photo, { contentType: photo.type || "image/jpeg", upsert: false });
  return err(error);
}
