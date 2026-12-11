// Reads and writes for the Cut sheet screen (SPEC 4.5, 5.5). Office and
// admin only; RLS keeps packing out.

import type { SupabaseClient } from "@supabase/supabase-js";
import { loadLeTrimPlan } from "./load";
import { num } from "../calc/num";
import type { CutLine } from "../calc/cutsheet";
import type { Qty, Units } from "../calc/types";
import { cutSheetFreezerLines, freezerPart, freshPart } from "../calc/fromFreezer";
import { labelCustomer } from "../calc/labels";

/** The cut sheet's From freezer lines, with each customer's name as its labels print it ("PCC #02 Kirkland"). */
async function freezerCutLines(db: SupabaseClient, frozen: { customerId: string; lines: Qty; units: Units; freezer: Qty }[]): Promise<string[]> {
  const pids = [...new Set(frozen.flatMap((f) => Object.keys(f.freezer)))];
  const [prods, custs] = await Promise.all([
    db.from("products").select("id, name, unit, sort").in("id", pids),
    db.from("customers").select("id, name, parent_customer_id"),
  ]);
  const products = new Map(((prods.data ?? []) as { id: string; name: string; unit: string; sort: number }[]).map((p) => [p.id, p]));
  const byId = new Map(((custs.data ?? []) as { id: string; name: string; parent_customer_id: string | null }[]).map((c) => [c.id, c]));
  const nameOf = (id: string) => {
    const c = byId.get(id);
    if (!c) return "a customer";
    return labelCustomer(c.name, c.parent_customer_id ? byId.get(c.parent_customer_id)?.name : null);
  };
  return cutSheetFreezerLines(
    frozen.map((f) => ({ customer: nameOf(f.customerId), lines: f.lines, units: f.units, freezer: f.freezer })),
    products,
  );
}

export type SheetLine = CutLine & { id: string; sort: number };

export type SheetSet = {
  id: string;
  name: string;
  lambs: number;
  size_class_id: string | null;
  headline: string;
  sort: number;
  filled_week: string | null;
  lines: SheetLine[];
  customers: string[];
};

export type CutSheetData = {
  week: string;
  processDate: string | null;
  /** null when this week has no cut sheet yet */
  sheet: {
    inv_number: string;
    notes: string;
    pulled_large: number | null;
    pulled_medium: number | null;
    pulled_small: number | null;
    sent_at: string | null;
    sent_hash: string | null;
    sent_by_name: string | null;
  } | null;
  banners: { id: string; text: string; sort: number }[];
  /** The week's Le Trim plan, for "Bone out X shoulders for Le Trim" and "Halve X legs for Le Trim". */
  leTrim: { shoulders: number; halfLegs: number } | null;
  goals: { id: string; text: string }[];
  sets: SheetSet[];
  /** customer id -> this week's order lines */
  /** Each customer's order this week, with the units of lines taken in another unit. */
  orders: Map<string, { lines: Qty; units: Units }>;
  /** "From freezer (not cut): Racks 2 cases (Emerson)", one per product with a freezer part (12/11/26). */
  fromFreezer: string[];
  /** The most recent earlier week with a cut sheet, for "Copy the week of ..." */
  lastWeekWithSheet: string | null;
};

function must<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

function err(e: { message: string } | null): string | null {
  return e ? e.message : null;
}

export async function loadCutSheet(db: SupabaseClient, week: string): Promise<CutSheetData> {
  const [weekRow, sheet, banners, goals, sets, orders, last, leTrim] = await Promise.all([
    db.from("weeks").select("process_date, invoice_number").eq("id", week).maybeSingle(),
    db
      .from("cut_sheets")
      .select("notes, pulled_large, pulled_medium, pulled_small, sent_at, sent_hash, sent_by, profiles(display_name)")
      .eq("week_id", week)
      .maybeSingle(),
    db.from("cut_sheet_banners").select("id, text, sort").eq("week_id", week).order("sort"),
    db.from("saving_goals").select("id, text").eq("active", true).order("created_at"),
    db
      .from("cut_sets")
      .select(
        "id, name, lambs, size_class_id, headline, sort, filled_week, cut_set_lines(id, kind, cut_spec_id, use_type, qty, text, side_note, highlight, shank_on, sort), cut_set_customers(customer_id)",
      )
      .eq("week_id", week)
      .order("sort"),
    // Every line column, so freezer_qty (12/11/26) can't break the cut sheet before its migration runs.
    db.from("orders").select("customer_id, order_lines(*)").eq("week_id", week),
    db.from("cut_sheets").select("week_id").lt("week_id", week).order("week_id", { ascending: false }).limit(1),
    loadLeTrimPlan(db, week),
  ]);

  type SheetRow = NonNullable<CutSheetData["sheet"]> & {
    sent_by: string | null;
    profiles: { display_name: string } | { display_name: string }[] | null;
  };
  const sh = must(sheet) as SheetRow | null;
  const sentByName = sh?.profiles ? (Array.isArray(sh.profiles) ? sh.profiles[0]?.display_name : sh.profiles.display_name) : null;

  type SetRow = Omit<SheetSet, "lines" | "customers"> & {
    cut_set_lines: SheetLine[];
    cut_set_customers: { customer_id: string }[];
  };
  const setList: SheetSet[] = ((must(sets) ?? []) as SetRow[]).map((s) => ({
    id: s.id,
    name: s.name,
    lambs: num(s.lambs),
    size_class_id: s.size_class_id,
    headline: s.headline,
    sort: s.sort,
    filled_week: s.filled_week,
    lines: (s.cut_set_lines ?? [])
      .map((l) => ({ ...l, qty: l.qty == null ? null : num(l.qty) }))
      .sort((a, b) => a.sort - b.sort),
    customers: (s.cut_set_customers ?? []).map((c) => c.customer_id),
  }));

  const orderMap = new Map<string, { lines: Qty; units: Units }>();
  const frozen: { customerId: string; lines: Qty; units: Units; freezer: Qty }[] = [];
  for (const o of (must(orders) ?? []) as {
    customer_id: string;
    order_lines: {
      product_id: string;
      qty: number;
      unit: Units[string] | null;
      only_if_extra?: boolean;
      fill_qty?: number | string | null;
      freezer_qty?: number | string | null;
    }[];
  }[]) {
    const lines: Qty = {};
    const units: Units = {};
    const all: Qty = {};
    const allUnits: Units = {};
    const freezer: Qty = {};
    for (const l of o.order_lines ?? []) {
      // From freezer (12/11/26): not cut; listed on its own line below the sets.
      const fz = freezerPart(num(l.qty), num(l.freezer_qty ?? 0));
      if (fz > 0) {
        all[l.product_id] = num(l.qty);
        if (l.unit) allUnits[l.product_id] = l.unit;
        freezer[l.product_id] = fz;
      }
      // "Only if extra" (11/8/26): cut as what it will get (the product's own unit).
      if (l.only_if_extra) {
        const fill = num(l.fill_qty ?? 0);
        if (fill > 0) lines[l.product_id] = fill;
        continue;
      }
      const fresh = freshPart(num(l.qty), fz);
      if (fresh > 0) lines[l.product_id] = fresh;
      if (l.unit && fresh > 0) units[l.product_id] = l.unit;
    }
    orderMap.set(o.customer_id, { lines, units });
    if (Object.keys(freezer).length) frozen.push({ customerId: o.customer_id, lines: all, units: allUnits, freezer });
  }
  const fromFreezer = frozen.length ? await freezerCutLines(db, frozen) : [];

  return {
    week,
    processDate: (must(weekRow) as { process_date: string | null } | null)?.process_date ?? null,
    sheet: sh
      ? {
          // The INV# is the week's invoice number (Setup > Invoicing, or typed here).
          inv_number: (must(weekRow) as { invoice_number: number | null } | null)?.invoice_number?.toString() ?? "",
          notes: sh.notes,
          pulled_large: sh.pulled_large,
          pulled_medium: sh.pulled_medium,
          pulled_small: sh.pulled_small,
          sent_at: sh.sent_at,
          sent_hash: sh.sent_hash,
          sent_by_name: sentByName ?? null,
        }
      : null,
    banners: must(banners) ?? [],
    leTrim: leTrim ? { shoulders: leTrim.shoulders, halfLegs: leTrim.half_legs } : null,
    goals: must(goals) ?? [],
    sets: setList,
    orders: orderMap,
    fromFreezer,
    lastWeekWithSheet: ((must(last) ?? []) as { week_id: string }[])[0]?.week_id ?? null,
  };
}

// ----- Whole sheet -----

export async function copySheet(db: SupabaseClient, from: string, to: string) {
  const { error } = await db.rpc("copy_cut_sheet", { p_from: from, p_to: to });
  return err(error);
}

export async function startBlankSheet(db: SupabaseClient, week: string, size: string | null) {
  const { error } = await db.rpc("start_cut_sheet", { p_week: week, p_size: size });
  return err(error);
}

/** Undo for copy or blank start. Only removes a sheet that hasn't been sent. */
export async function removeUnsentSheet(db: SupabaseClient, week: string) {
  const { error } = await db.rpc("remove_unsent_cut_sheet", { p_week: week });
  return err(error);
}

export async function updateSheet(db: SupabaseClient, week: string, patch: Record<string, unknown>) {
  const { error } = await db.from("cut_sheets").update(patch).eq("week_id", week);
  return err(error);
}

export async function markSent(db: SupabaseClient, week: string, hash: string) {
  const { error } = await db.rpc("mark_cut_sheet_sent", { p_week: week, p_hash: hash });
  return err(error);
}

// ----- Banners and saving goals -----

export async function addBanner(db: SupabaseClient, week: string, sort: number) {
  const { error } = await db.from("cut_sheet_banners").insert({ week_id: week, text: "", sort });
  return err(error);
}

export async function updateBanner(db: SupabaseClient, id: string, text: string) {
  const { error } = await db.from("cut_sheet_banners").update({ text }).eq("id", id);
  return err(error);
}

export async function removeBanner(db: SupabaseClient, id: string) {
  const { error } = await db.from("cut_sheet_banners").delete().eq("id", id);
  return err(error);
}

export async function addGoal(db: SupabaseClient) {
  const { error } = await db.from("saving_goals").insert({ text: "", active: true });
  return err(error);
}

export async function updateGoal(db: SupabaseClient, id: string, patch: { text?: string; active?: boolean }) {
  const { error } = await db.from("saving_goals").update(patch).eq("id", id);
  return err(error);
}

// ----- Sets -----

export async function addSet(db: SupabaseClient, week: string, sort: number, size: string | null) {
  const { error } = await db.from("cut_sets").insert({ week_id: week, sort, size_class_id: size });
  return err(error);
}

export async function updateSet(db: SupabaseClient, id: string, patch: Record<string, unknown>) {
  const { error } = await db.from("cut_sets").update(patch).eq("id", id);
  return err(error);
}

/** Swap the order of two sets (or two lines). */
export async function swapSort(
  db: SupabaseClient,
  table: "cut_sets" | "cut_set_lines",
  a: { id: string; sort: number },
  b: { id: string; sort: number },
) {
  // Sorts can repeat (copied sheets), so give them distinct values while swapping.
  const sa = a.sort === b.sort ? b.sort + 1 : b.sort;
  const r1 = await db.from(table).update({ sort: sa }).eq("id", a.id);
  if (r1.error) return r1.error.message;
  const r2 = await db.from(table).update({ sort: a.sort }).eq("id", b.id);
  return err(r2.error);
}

/** Everything about a set, for Undo. */
export async function snapshotSet(db: SupabaseClient, id: string): Promise<unknown> {
  const { data, error } = await db.rpc("cut_set_snapshot", { p_set: id });
  if (error) throw new Error(error.message);
  return data;
}

export async function restoreSet(db: SupabaseClient, snapshot: unknown) {
  const { error } = await db.rpc("restore_cut_set", { p_snap: snapshot });
  return err(error);
}

export async function deleteSet(db: SupabaseClient, id: string) {
  const { error } = await db.from("cut_sets").delete().eq("id", id);
  return err(error);
}

export async function fillSetFromOrders(db: SupabaseClient, id: string) {
  const { data, error } = await db.rpc("fill_cut_set", { p_set: id });
  if (error) return { error: error.message, added: 0, requested: 0, before: null as unknown };
  // requested: how many lines were requested for the week, not confirmed yet (10/22/26).
  const r = data as { added: number; before: unknown; requested?: number };
  return { error: null, added: r.added, requested: r.requested ?? 0, before: r.before };
}

export async function linkCustomer(db: SupabaseClient, setId: string, customerId: string) {
  const { error } = await db.from("cut_set_customers").insert({ set_id: setId, customer_id: customerId });
  return err(error);
}

export async function unlinkCustomer(db: SupabaseClient, setId: string, customerId: string) {
  const { error } = await db.from("cut_set_customers").delete().eq("set_id", setId).eq("customer_id", customerId);
  return err(error);
}

// ----- Lines -----

/** Add a blank line: no instruction chosen yet. It doesn't print until it has one and a count. */
export async function addLine(db: SupabaseClient, setId: string, sort: number) {
  const { error } = await db.from("cut_set_lines").insert({ set_id: setId, kind: "line", cut_spec_id: null, qty: null, sort });
  return err(error);
}

export async function updateLine(db: SupabaseClient, id: string, patch: Record<string, unknown>) {
  const { error } = await db.from("cut_set_lines").update(patch).eq("id", id);
  return err(error);
}

export async function deleteLine(db: SupabaseClient, id: string) {
  const { error } = await db.from("cut_set_lines").delete().eq("id", id);
  return err(error);
}

/** "Add a new instruction...": the instruction and a matching product. Returns its id. */
export async function addCutSpec(db: SupabaseClient, text: string, useType: string) {
  const { data, error } = await db.rpc("add_cut_spec", { p_text: text, p_use_type: useType });
  return { id: (data as string | null) ?? null, error: err(error) };
}
