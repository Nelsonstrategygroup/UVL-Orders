// Writes for the office screens. They run as the logged-in person, so Row
// Level Security applies. Each returns an error message for the screen, or null.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ContactRole, DeleteCheck } from "../calc/contacts";
import { placeProduct, type Placement } from "../calc/products";
import type { ExtraLambReason, OrderStatus, PriceUnit, Qty, Units, WeekRow } from "./types";

function msg(error: { message: string } | null): string | null {
  return error ? error.message : null;
}

/** Save a customer's order for the week in one step (see set_order in the migrations). */
export async function setOrder(
  db: SupabaseClient,
  o: { week: string; customerId: string; status?: OrderStatus; notes?: string; lines?: Qty; units?: Units },
): Promise<string | null> {
  // Without units, each line keeps the unit it already had (see set_order).
  const { error } = await db.rpc("set_order", {
    p_week: o.week,
    p_customer: o.customerId,
    p_status: o.status ?? null,
    p_notes: o.notes ?? null,
    p_lines: o.lines ?? null,
    p_units: o.units ?? null,
  });
  return msg(error);
}

/** Mark an order as a donation, or back to a sale (admins only; 12/14/26). Makes the order if there's none. Its draft invoice follows. */
export async function setOrderDonation(db: SupabaseClient, week: string, customerId: string, donation: boolean, note: string): Promise<string | null> {
  const { error } = await db.rpc("set_order_donation", { p_week: week, p_customer: customerId, p_donation: donation, p_note: note.trim() });
  return msg(error);
}

/** Turn a line's "Only if extra" on or off (11/8/26). Its fill and Kathy's share start over. */
export async function setLineOnlyIfExtra(db: SupabaseClient, orderId: string, productId: string, on: boolean): Promise<string | null> {
  const { error } = await db.from("order_lines").update({ only_if_extra: on }).eq("order_id", orderId).eq("product_id", productId);
  return msg(error);
}

/** What each "Only if extra" line will get, as worked out now. Writes only real changes; lines packing started on are kept. */
export async function saveExtraFills(db: SupabaseClient, week: string, fills: { order_id: string; product_id: string; qty: number }[]): Promise<string | null> {
  if (!fills.length) return null;
  const { error } = await db.rpc("set_extra_fills", { p_week: week, p_fills: fills });
  return msg(error);
}

/** Kathy's split of extras that lines compete for (qty null clears a share). */
export async function saveExtraChoices(db: SupabaseClient, week: string, choices: { order_id: string; product_id: string; qty: number | null }[]): Promise<string | null> {
  const { error } = await db.rpc("set_extra_choices", { p_week: week, p_choices: choices });
  return msg(error);
}

export async function saveWeek(
  db: SupabaseClient,
  week: string,
  patch: Partial<Omit<WeekRow, "id">>,
): Promise<string | null> {
  const { error } = await db.from("weeks").upsert({ id: week, ...patch }, { onConflict: "id" });
  return msg(error);
}

export async function logContact(
  db: SupabaseClient,
  c: { customerId: string; kind: string; summary: string; followUpDate: string | null; followUpNote: string },
): Promise<string | null> {
  const { error } = await db.from("contact_log").insert({
    customer_id: c.customerId,
    kind: c.kind,
    summary: c.summary,
    follow_up_date: c.followUpDate || null,
    follow_up_note: c.followUpNote,
  });
  return msg(error);
}

export type CustomerInput = {
  id: string | null;
  name: string;
  type: string;
  call_day: string | null;
  delivery_day: string | null;
  parent_customer_id: string | null;
  active: boolean;
  bills_for_locations: boolean;
  /** New order lines start as "Only if extra" (11/8/26). Left out: unchanged. */
  lines_only_if_extra?: boolean;
  notes?: string;
  contacts: { id?: string; name: string; roles: ContactRole[]; phone: string; email: string }[];
};

/** Add or update a customer and its contacts. Returns the customer id. */
export async function saveCustomer(
  db: SupabaseClient,
  c: CustomerInput,
): Promise<{ id: string | null; error: string | null }> {
  const row = {
    name: c.name,
    type: c.type,
    call_day: c.call_day,
    delivery_day: c.delivery_day,
    parent_customer_id: c.parent_customer_id,
    active: c.active,
    bills_for_locations: c.bills_for_locations,
    ...(c.lines_only_if_extra !== undefined ? { lines_only_if_extra: c.lines_only_if_extra } : {}),
    ...(c.notes !== undefined ? { notes: c.notes } : {}),
  };
  let id = c.id;
  if (id) {
    const { error } = await db.from("customers").update(row).eq("id", id);
    if (error) return { id, error: error.message };
  } else {
    const { data, error } = await db.from("customers").insert(row).select("id").single();
    if (error) return { id: null, error: error.message };
    id = data.id as string;
  }

  const keep = c.contacts.filter((k) => k.name || k.phone || k.email || k.roles.length);
  const keepIds = keep.map((k) => k.id).filter((x): x is string => !!x);
  let del = db.from("customer_contacts").delete().eq("customer_id", id);
  if (keepIds.length) del = del.not("id", "in", `(${keepIds.join(",")})`);
  const { error: delErr } = await del;
  if (delErr) return { id, error: delErr.message };

  const rows = keep.map((k, sort) => ({
    ...(k.id ? { id: k.id } : {}),
    customer_id: id,
    name: k.name,
    roles: k.roles,
    phone: k.phone,
    email: k.email,
    sort,
  }));
  const existing = rows.filter((r) => "id" in r);
  const added = rows.filter((r) => !("id" in r));
  if (existing.length) {
    const { error } = await db.from("customer_contacts").upsert(existing, { onConflict: "id" });
    if (error) return { id, error: error.message };
  }
  if (added.length) {
    const { error } = await db.from("customer_contacts").insert(added);
    if (error) return { id, error: error.message };
  }
  return { id, error: null };
}

/** What ties a customer to the records (see deleteBlockers). */
export async function customerDeleteCheck(
  db: SupabaseClient,
  id: string,
): Promise<{ check: DeleteCheck | null; error: string | null }> {
  const { data, error } = await db.rpc("customer_delete_check", { p_id: id });
  return { check: (data as DeleteCheck | null) ?? null, error: error?.message ?? null };
}

/** Delete a customer that has nothing tied to it. The database checks again. */
export async function deleteCustomer(db: SupabaseClient, id: string): Promise<string | null> {
  const { error } = await db.rpc("delete_customer", { p_id: id });
  return msg(error);
}

// ----- Setup (SPEC 5.10) -----

export async function updateRow(
  db: SupabaseClient,
  table: "parts" | "cut_specs" | "size_classes",
  id: string,
  patch: Record<string, unknown>,
): Promise<string | null> {
  const { error } = await db.from(table).update(patch).eq("id", id);
  return msg(error);
}

export async function updateSettings(
  db: SupabaseClient,
  patch: Partial<{ processor_name: string; processor_email: string; standing_instructions: string; le_trim_shoulder_trim_lb: number; le_trim_half_leg_trim_lb: number; le_trim_shoulder_lb: number; le_trim_leg_lb: number; pack_unknown_blanks: number; pack_spare_blanks: number; ship_from_address: string; extra_fill_partial: boolean; order_sheet_weeks: number } & Record<`contact${1 | 2}_${"name" | "phone" | "email"}`, string>>,
): Promise<string | null> {
  const { error } = await db.from("app_settings").update(patch).eq("id", true);
  return msg(error);
}

export type ProductInput = {
  /** null for a new product */
  id: string | null;
  /** Billed by pack size, not box weight (ground lamb); left out: unchanged. */
  bill_by_pack_size?: boolean;
  /** Not offered on new orders; left out: unchanged. */
  hide_from_orders?: boolean;
  name: string;
  short_name: string;
  unit: string;
  alt_unit: string | null;
  group_name: string;
  lb_per_unit: number | null;
  /** Left out: unchanged. */
  fold_in_lb?: number | null;
  pieces_per_pack: number | null;
  order_step: number;
  per_box: number | null;
  mohawk_item_no: string;
  label_name: string;
  spoken_name: string;
  box_lb_min: number | null;
  box_lb_max: number | null;
  price_unit: PriceUnit;
  packed_with: string;
  counts_toward_lambs: boolean;
  not_lamb: boolean;
  confirmed: boolean;
  fresh_only: boolean;
  active: boolean;
  note: string;
  uses: { part_id: string; qty: number }[];
  /**
   * Parts it may be cut from, any of them, in the order they're used (Mixed
   * Shanks: front shanks first, then hind; 11/18/26). Undefined leaves it as is.
   */
  draws_from?: string[];
  /** A box of this also counts toward that product (Front Shanks: Mixed Shanks). Undefined leaves it as is. */
  fills_product_id?: string | null;
  /** Where it goes in the list (placeProduct). Undefined: "keep". */
  after?: Placement;
  /** Mohawk lines: units_per_cut of this product's unit per line. */
  links: { cut_spec_id: string; units_per_cut: number }[];
};

/** Replace one product's child rows: write new and changed ones, then delete the rest. */
async function replaceChildren(
  db: SupabaseClient,
  table: "product_part_uses" | "product_cut_specs",
  productId: string,
  key: "part_id" | "cut_spec_id",
  rows: Record<string, unknown>[],
): Promise<string | null> {
  if (rows.length) {
    const { error } = await db.from(table).upsert(
      rows.map((r) => ({ ...r, product_id: productId })),
      { onConflict: `product_id,${key}` },
    );
    if (error) return error.message;
  }
  let del = db.from(table).delete().eq("product_id", productId);
  if (rows.length) del = del.not(key, "in", `(${rows.map((r) => r[key]).join(",")})`);
  const { error } = await del;
  return msg(error);
}

/**
 * Add or save a product, its part uses, and its Mohawk lines. A new product
 * goes at the end of its group unless another place is chosen.
 */
/** Weight blanks for a product on the paper packing copy when its box count isn't known; null: the setting. */
export async function saveProductPackBlanks(db: SupabaseClient, productId: string, blanks: number | null): Promise<string | null> {
  const { error } = await db.from("products").update({ pack_blanks: blanks }).eq("id", productId);
  return error ? error.message : null;
}

export async function saveProduct(db: SupabaseClient, p: ProductInput): Promise<string | null> {
  const row = {
    name: p.name,
    short_name: p.short_name,
    unit: p.unit,
    alt_unit: p.alt_unit,
    group_name: p.group_name,
    lb_per_unit: p.lb_per_unit,
    pieces_per_pack: p.pieces_per_pack,
    order_step: p.order_step,
    ...(p.fold_in_lb !== undefined ? { fold_in_lb: p.fold_in_lb } : {}),
    per_box: p.per_box,
    mohawk_item_no: p.mohawk_item_no,
    label_name: p.label_name,
    spoken_name: p.spoken_name,
    box_lb_min: p.box_lb_min,
    box_lb_max: p.box_lb_max,
    price_unit: p.price_unit,
    ...(p.bill_by_pack_size !== undefined ? { bill_by_pack_size: p.bill_by_pack_size } : {}),
    ...(p.hide_from_orders !== undefined ? { hide_from_orders: p.hide_from_orders } : {}),
    packed_with: p.packed_with,
    counts_toward_lambs: p.counts_toward_lambs,
    not_lamb: p.not_lamb,
    confirmed: p.confirmed,
    fresh_only: p.fresh_only,
    active: p.active,
    note: p.note,
    ...(p.draws_from ? { draws_from: p.draws_from } : {}),
    ...(p.fills_product_id !== undefined ? { fills_product_id: p.fills_product_id } : {}),
  };
  // Its place in the list: kept, or at the end of its group, or after the product chosen (11/12/26).
  const { data: all, error: listErr } = await db.from("products").select("id, name, sort, group_name, active");
  if (listErr) return listErr.message;
  const place = placeProduct((all ?? []) as Parameters<typeof placeProduct>[0], { id: p.id, group_name: p.group_name }, p.after ?? "keep");
  for (const r of place.renumber) {
    const { error } = await db.from("products").update({ sort: r.sort }).eq("id", r.id);
    if (error) return error.message;
  }
  let id = p.id;
  if (id) {
    const { error } = await db.from("products").update({ ...row, sort: place.sort }).eq("id", id);
    if (error) return error.message;
  } else {
    const { data, error } = await db.from("products").insert({ ...row, sort: place.sort }).select("id").single();
    if (error) return error.message;
    id = data.id as string;
  }

  const uses = p.not_lamb ? [] : p.uses.filter((u) => u.part_id && u.qty > 0);
  const usesErr = await replaceChildren(db, "product_part_uses", id, "part_id", uses);
  if (usesErr) return usesErr;
  const links = p.links
    .filter((l) => l.cut_spec_id && l.units_per_cut > 0)
    .map((l, sort) => ({ cut_spec_id: l.cut_spec_id, units_per_cut: l.units_per_cut, sort }));
  return replaceChildren(db, "product_cut_specs", id, "cut_spec_id", links);
}

/** Add a part (for example a byproduct to track per lamb). */
export async function addPart(
  db: SupabaseClient,
  part: { name: string; unit: "each" | "lb"; per_lamb: number; drives_count: boolean },
): Promise<string | null> {
  const slug = part.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "part";
  const { data: last } = await db.from("parts").select("sort").order("sort", { ascending: false }).limit(1);
  const sort = ((last?.[0]?.sort as number | undefined) ?? -1) + 1;
  const { error } = await db.from("parts").insert({
    id: `${slug}-${Math.random().toString(36).slice(2, 6)}`,
    name: part.name,
    unit: part.unit,
    per_lamb: part.per_lamb,
    drives_count: part.drives_count,
    balance_check: false,
    confirmed: true,
    source_note: "Added in Setup.",
    sort,
  });
  return msg(error);
}

export async function saveCustomerNotes(db: SupabaseClient, id: string, notes: string): Promise<string | null> {
  const { error } = await db.from("customers").update({ notes }).eq("id", id);
  return msg(error);
}

// ----- Contact log (SPEC 4.3, Phase 5) -----

/** Change your own entry. RLS refuses anyone else's. */
export async function updateContact(
  db: SupabaseClient,
  id: string,
  patch: Partial<{ kind: string; summary: string; follow_up_date: string | null; follow_up_note: string; deleted_at: string | null }>,
): Promise<string | null> {
  const { data, error } = await db.from("contact_log").update(patch).eq("id", id).select("id");
  if (error) return error.message;
  return data && data.length ? null : "Only the person who wrote this can change it.";
}

/** Anyone in the office can mark a follow-up done. */
export async function setFollowUpDone(db: SupabaseClient, id: string, done: boolean): Promise<string | null> {
  const { error } = await db.rpc("set_follow_up_done", { p_id: id, p_done: done });
  return msg(error);
}

// ----- Cut sheet instructions in Setup -----

/** Swap the order of two instructions (the order they appear in the cut sheet's picker). */
export async function swapSpecSort(
  db: SupabaseClient,
  a: { id: string; sort: number },
  b: { id: string; sort: number },
): Promise<string | null> {
  // Equal sorts would swap to the same values; spread them first.
  const [sa, sb] = a.sort === b.sort ? [b.sort + 1, a.sort] : [b.sort, a.sort];
  const { error: e1 } = await db.from("cut_specs").update({ sort: sa }).eq("id", a.id);
  if (e1) return e1.message;
  const { error: e2 } = await db.from("cut_specs").update({ sort: sb }).eq("id", b.id);
  return msg(e2);
}

/**
 * Delete an instruction that has never been used: on no cut sheet line and
 * linked to no product. Otherwise say why, so it can be turned off instead.
 */
export async function deleteCutSpec(db: SupabaseClient, id: string): Promise<{ error: string | null; inUse: string | null }> {
  const [lines, links] = await Promise.all([
    db.from("cut_set_lines").select("id", { count: "exact", head: true }).eq("cut_spec_id", id),
    db.from("product_cut_specs").select("product_id", { count: "exact", head: true }).eq("cut_spec_id", id),
  ]);
  if (lines.error || links.error) return { error: (lines.error ?? links.error)!.message, inUse: null };
  const used = [
    lines.count ? `${lines.count} cut sheet line${lines.count === 1 ? "" : "s"}` : "",
    links.count ? `${links.count} product${links.count === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  if (used.length) return { error: null, inUse: `It's used on ${used.join(" and ")}. Untick "In use" to hide it instead.` };
  const { error } = await db.from("cut_specs").delete().eq("id", id);
  return { error: msg(error), inUse: null };
}

// ----- Distributors and Ships to (Setup; change request 10/26/26) -----

export type ConsolidationPoint = {
  id: string;
  name: string;
  note: string;
  active: boolean;
  /** For the paperwork (11/2/26): "Plymouth", PP, the carrier, the cross dock, #RRGGBB. Missing before their migration. */
  short_name?: string;
  code?: string;
  carrier?: string;
  cross_dock?: string;
  color?: string;
};

export async function loadPoints(db: SupabaseClient): Promise<ConsolidationPoint[]> {
  // Everything, so the paperwork's fields can't break Setup before their migration runs.
  const { data, error } = await db.from("consolidation_points").select("*").order("name");
  if (error) throw new Error(error.message);
  return (data ?? []) as ConsolidationPoint[];
}

export async function addPoint(db: SupabaseClient, name: string, color?: string): Promise<string | null> {
  const { error } = await db.from("consolidation_points").insert(color ? { name, color } : { name });
  return msg(error);
}

export async function updatePoint(db: SupabaseClient, id: string, patch: Partial<Omit<ConsolidationPoint, "id">>): Promise<string | null> {
  const { error } = await db.from("consolidation_points").update(patch).eq("id", id);
  return msg(error);
}

/** Ships to: a distributor, or null for Direct. */
export async function setShipsTo(db: SupabaseClient, customerIds: string[], pointId: string | null): Promise<string | null> {
  const { error } = await db.from("customers").update({ ships_to_point_id: pointId }).in("id", customerIds);
  return msg(error);
}

// ---------------------------------------------------------------------------
// Requested lines for a later week (change request 10/22/26). Each returns an
// error message, or null.
// ---------------------------------------------------------------------------

/** "Move to next week": off this week's order, requested for the next. Returns the request id for Undo. */
export async function moveLineToNextWeek(
  db: SupabaseClient,
  week: string,
  customerId: string,
  productId: string,
): Promise<{ id: string | null; error: string | null }> {
  const { data, error } = await db.rpc("move_line_to_next_week", { p_week: week, p_customer: customerId, p_product: productId });
  return { id: (data as string | null) ?? null, error: msg(error) };
}

/** Undo "Move to next week": the line goes back on the week it came from. */
export async function undoMoveLine(db: SupabaseClient, requestId: string): Promise<string | null> {
  const { error } = await db.rpc("undo_move_line", { p_request: requestId });
  return msg(error);
}

/** Request a line for a later week directly. */
export async function requestLine(
  db: SupabaseClient,
  r: { week: string; customerId: string; productId: string; qty: number; unit?: string | null },
): Promise<string | null> {
  const { error } = await db.rpc("request_line", {
    p_week: r.week,
    p_customer: r.customerId,
    p_product: r.productId,
    p_qty: r.qty,
    p_unit: r.unit ?? null,
  });
  return msg(error);
}

/** Confirm a request: it becomes a normal line, with the amount from the call. */
export async function confirmRequest(db: SupabaseClient, requestId: string, qty: number): Promise<string | null> {
  const { error } = await db.rpc("confirm_request", { p_request: requestId, p_qty: qty });
  return msg(error);
}

/** Change a request's amount before it's confirmed. */
export async function changeRequest(db: SupabaseClient, requestId: string, qty: number): Promise<string | null> {
  const { error } = await db.from("order_requests").update({ qty }).eq("id", requestId);
  return msg(error);
}

/** Drop a request. Returns the row as it was, to put back with Undo. */
export async function dropRequest(db: SupabaseClient, requestId: string): Promise<{ row: Record<string, unknown> | null; error: string | null }> {
  const { data, error } = await db.from("order_requests").delete().eq("id", requestId).select("*").maybeSingle();
  return { row: (data as Record<string, unknown> | null) ?? null, error: msg(error) };
}

/** Undo a drop: the same request back, as it was. */
export async function restoreRequest(db: SupabaseClient, row: Record<string, unknown>): Promise<string | null> {
  const { error } = await db.from("order_requests").insert(row);
  return msg(error);
}

// ---------------------------------------------------------------------------
// The Le Trim plan (change request 10/25/26).
// ---------------------------------------------------------------------------

/** Save (or change) the week's Le Trim plan. Returns an error message, or null. */
export async function saveLeTrimPlan(
  db: SupabaseClient,
  week: string,
  p: { shoulders: number; halfLegs: number; trimLb: number; trimEstimatedLb: number | null; trimActualLb: number | null },
): Promise<string | null> {
  await db.from("weeks").upsert({ id: week }, { onConflict: "id", ignoreDuplicates: true });
  const { error } = await db.from("le_trim_plans").upsert(
    {
      week_id: week,
      shoulders: p.shoulders,
      half_legs: p.halfLegs,
      trim_lb: p.trimLb,
      trim_estimated_lb: p.trimEstimatedLb,
      trim_actual_lb: p.trimActualLb,
      saved_at: new Date().toISOString(),
      saved_by: (await db.auth.getUser()).data.user?.id ?? null,
    },
    { onConflict: "week_id" },
  );
  return msg(error);
}

/** Add extra lambs to the week (on top of the count from orders), with a reason. Returns an error message, or null. */
export async function addExtraLambs(
  db: SupabaseClient,
  week: string,
  x: { lambs: number; reason: ExtraLambReason; note: string },
): Promise<string | null> {
  // The week row may not exist yet (nothing saved for it): make it first.
  const { error: wErr } = await db.from("weeks").upsert({ id: week }, { onConflict: "id", ignoreDuplicates: true });
  if (wErr) return wErr.message;
  const { error } = await db.from("week_extra_lambs").insert({ week_id: week, lambs: x.lambs, reason: x.reason, note: x.note });
  return error ? error.message : null;
}

export async function removeExtraLambs(db: SupabaseClient, id: string): Promise<string | null> {
  const { error } = await db.from("week_extra_lambs").delete().eq("id", id);
  return error ? error.message : null;
}

/** Remove the week's saved Le Trim plan: the worked-out mix is used again, and the cut sheet loses the plan's lines. */
export async function deleteLeTrimPlan(db: SupabaseClient, week: string): Promise<string | null> {
  const { error } = await db.from("le_trim_plans").delete().eq("week_id", week);
  return msg(error);
}

/**
 * From freezer (12/11/26): set the freezer part of a customer's lines for the
 * week, {product: amount in the line's unit}; 0 or null puts a line back to
 * all fresh. With `replace`, every line not named goes back to all fresh
 * ("Same as last week"). The database keeps it within the line.
 */
export async function setOrderFreezer(
  db: SupabaseClient,
  week: string,
  customerId: string,
  freezer: Record<string, number | null>,
  replace = false,
): Promise<string | null> {
  const { error } = await db.rpc("set_order_freezer", { p_week: week, p_customer: customerId, p_freezer: freezer, p_replace: replace });
  return msg(error);
}
