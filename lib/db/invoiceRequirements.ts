// Customer invoice requirements (12/9/26): the settings on each customer,
// the customer item code table, and "print anyway" reasons for the print
// page warnings. Changing settings and codes is for admins only (the
// database refuses anyone else); every change is in the audit log.

import type { SupabaseClient } from "@supabase/supabase-js";
import { keptRequirements, resolveRequirements, type ItemCodeRow, type RequirementsRow } from "../calc/invoiceRequirements";

/** Database errors in plain words. */
function plain(e: { message: string; code?: string } | null): string | null {
  if (!e) return null;
  if (e.code === "23505" && /customer_item_codes_one_active/.test(e.message)) return "This product already has a code for this customer. Change that one, or turn it off first.";
  if (e.code === "23505" && /print_warning_overrides_one/.test(e.message)) return "Someone already chose to print this anyway.";
  if (e.code === "23514" && /item_no/.test(e.message)) return "Type an item number.";
  if (e.code === "23514" && /item_name/.test(e.message)) return "Type the item name.";
  if (e.code === "23514" && /note/.test(e.message)) return "Keep the note under 300 letters.";
  if (e.code === "42501") return "Only an admin can change this.";
  return e.message;
}

const REQ_COLS =
  "customer_id, use_item_codes, vendor_number, print_store, store_name, store_number, origin_on, origin_text, origin_highlight, show_cases, rounding, supplier, received_by, bill_to_name, lot_mode, updated_at";

export async function loadRequirementRows(db: SupabaseClient): Promise<Map<string, RequirementsRow>> {
  const { data, error } = await db.from("customer_invoice_requirements").select(REQ_COLS);
  if (error) throw new Error(error.message);
  return new Map(((data ?? []) as RequirementsRow[]).map((r) => [r.customer_id, r]));
}

/** Save some settings for one customer (a chain or a location). null: use the chain's, or the default. */
export async function saveRequirements(
  db: SupabaseClient,
  customerId: string,
  patch: Partial<Omit<RequirementsRow, "customer_id" | "updated_at">>,
): Promise<string | null> {
  const { error } = await db.from("customer_invoice_requirements").upsert({ customer_id: customerId, ...patch }, { onConflict: "customer_id" });
  return plain(error);
}

/** Every item code, on and off. */
export async function loadItemCodes(db: SupabaseClient): Promise<ItemCodeRow[]> {
  const { data, error } = await db
    .from("customer_item_codes")
    .select("id, customer_id, product_id, item_no, item_name, note, active, created_at, updated_at")
    .order("item_no");
  if (error) throw new Error(error.message);
  return (data ?? []) as ItemCodeRow[];
}

export async function addItemCode(db: SupabaseClient, c: { customerId: string; productId: string; no: string; name: string }): Promise<string | null> {
  const { error } = await db.from("customer_item_codes").insert({ customer_id: c.customerId, product_id: c.productId, item_no: c.no, item_name: c.name });
  return plain(error);
}

export async function updateItemCode(db: SupabaseClient, id: string, patch: Partial<{ item_no: string; item_name: string; product_id: string; active: boolean; note: string }>): Promise<string | null> {
  const { error } = await db.from("customer_item_codes").update(patch).eq("id", id);
  return plain(error);
}

/** A warning someone printed past, with their reason. */
export type WarningOverride = { id: string; week_id: string; kind: "no_item_code"; key: string; message: string; reason: string; created_by_name: string; created_at: string };

export async function loadWarningOverrides(db: SupabaseClient, week: string): Promise<WarningOverride[]> {
  const { data, error } = await db
    .from("print_warning_overrides")
    .select("id, week_id, kind, key, message, reason, created_by_name, created_at")
    .eq("week_id", week)
    .order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []) as WarningOverride[];
}

/** Print past these warnings, with one reason (recorded with who and when). */
export async function addWarningOverrides(
  db: SupabaseClient,
  week: string,
  warnings: { key: string; message: string }[],
  reason: string,
): Promise<string | null> {
  if (!warnings.length) return null;
  const { error } = await db
    .from("print_warning_overrides")
    .insert(warnings.map((w) => ({ week_id: week, kind: "no_item_code", key: w.key, message: w.message, reason: reason.trim() })));
  return plain(error);
}

/**
 * What the Shipping documents page needs to warn about missing item codes:
 * the week's invoices (lines as they are; drafts follow packing on the
 * Invoices page), each with its settings, and the "print anyway" reasons.
 */
export async function loadWeekCodeCheck(db: SupabaseClient, week: string) {
  const [inv, rows, codes, overrides, custs, lot] = await Promise.all([
    db.from("invoices").select("customer_id, status, requirements, invoice_lines (kind, product_id, description)").eq("week_id", week),
    loadRequirementRows(db),
    loadItemCodes(db),
    loadWarningOverrides(db, week),
    db.from("customers").select("id, parent_customer_id"),
    // The week's standard lot (12/15/26), for "No standard lot for this week".
    db.rpc("week_standard_lot", { p_week: week }),
  ]);
  if (lot.error) throw new Error(lot.error.message);
  if (inv.error) throw new Error(inv.error.message);
  if (custs.error) throw new Error(custs.error.message);
  const parent = new Map(((custs.data ?? []) as { id: string; parent_customer_id: string | null }[]).map((c) => [c.id, c.parent_customer_id]));
  type R = { customer_id: string; status: string; requirements: unknown; invoice_lines: { kind: string; product_id: string | null; description: string }[] };
  const invoices = ((inv.data ?? []) as R[]).map((i) => ({
    customer_id: i.customer_id,
    status: i.status,
    lines: i.invoice_lines ?? [],
    requirements: i.status === "draft" ? resolveRequirements(rows, codes, i.customer_id, parent.get(i.customer_id) ?? null) : keptRequirements(i.requirements),
  }));
  return { invoices, overrides, standardLot: ((lot.data as string | null) ?? "").trim() };
}
