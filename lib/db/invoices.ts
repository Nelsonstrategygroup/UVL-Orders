// Invoices (SPEC 15, stages 2 and 3): a week's invoices with their lines,
// kept live from the box records until finalized (database functions, so the
// weights are summed exactly), changes to a draft, finalize, reopen, sent,
// void and reissue, and payments. Money goes to the database as decimal strings, never
// floats.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DiscountKind, InvoiceLineRow, InvoiceStatus } from "../calc/invoice";
import { fetchAll } from "./load";
import type { PriceUnit } from "./types";

export type InvoiceRow = {
  id: string;
  week_id: string;
  customer_id: string;
  number: string | null;
  reissue: number;
  /** A stand-alone sale (no order; Lucas, 11/20/26): -S1, -S2. Blank: the weekly invoice from packing. */
  sale_no: number | null;
  status: InvoiceStatus;
  invoice_date: string;
  memo: string;
  fingerprint: string;
  created_at: string;
  replaces_id: string | null;
  /** The number was typed on the invoice; otherwise a draft's number follows the week's. */
  number_by_hand: boolean;
  /** The last time an admin reopened it after finalizing, and who. */
  reopened_at: string | null;
  reopened_by_name: string;
  /** Set when finalized. */
  terms_days: number | null;
  due_date: string | null;
  total: number | string | null;
  issued: Issued | null;
  /** The customer's invoice requirements and item codes when finalized (12/9/26). Null on drafts and older invoices. */
  requirements?: unknown;
  finalized_at: string | null;
  sent_at: string | null;
  voided_at: string | null;
  void_reason: string;
  invoice_lines: InvoiceLineRow[];
  payments: PaymentRow[];
  invoice_boxes: IssuedBox[];
  /** A Donation Receipt, not a sale (12/14/26): from its order. Missing before the migration. */
  donation?: boolean;
  /** A finalized donation: its value at normal prices (total is $0). */
  donated_value?: number | string | null;
};

/** What a finalized invoice keeps: the name, bill-to and business details as issued. */
export type Issued = {
  customer_name: string;
  bill_to: string;
  box_detail: boolean;
  business_name: string;
  business_address: string;
  business_phone: string;
  business_email: string;
  remit_to: string;
  invoice_note: string;
};

export type PaymentMethod = "ach" | "check" | "other";

export type PaymentRow = {
  id: string;
  invoice_id: string;
  paid_on: string;
  amount: number | string;
  method: PaymentMethod;
  reference: string;
  note: string;
  created_at: string;
};

/** A box as kept on a finalized invoice. */
export type IssuedBox = {
  box_id: string;
  product_id: string;
  weight: number | string;
  lot: string | null;
  pack_date: string | null;
  serial: string | null;
  label_no: number | null;
  case_no: string | null;
  source: "weigh" | "scan" | "manual";
};

// Every invoice column (*), so donation (12/14/26) can't break this before its migration runs.
const COLS =
  "*, " +
  "payments (id, invoice_id, paid_on, amount, method, reference, note, created_at), " +
  "invoice_boxes (box_id, product_id, weight, lot, pack_date, serial, label_no, case_no, source), " +
  "invoice_lines (id, invoice_id, kind, product_id, description, ordered_qty, ordered_unit, boxes, quantity, price_unit, unit_price, discount_kind, discount, not_on_order, note, sort, detail)";

/** Database errors in plain words. */
function plain(e: { message: string; code?: string } | null): string | null {
  if (!e) return null;
  if (e.code === "23505" && /invoices_number_key/.test(e.message)) return "Another invoice already has that number.";
  if (e.code === "23505" && /invoices_one_per_week/.test(e.message)) return "This location already has an invoice this week.";
  if (e.code === "23514" && /invoice_lines_manual/.test(e.message)) return "A line you add needs a description, an amount, a price and a note.";
  if (e.code === "23514" && /invoice_lines_inventory/.test(e.message)) return "Type how much, more than 0.";
  if (e.code === "23514" && /discount_note/.test(e.message)) return "A discount needs a note.";
  if (e.code === "23514" && /invoice_lines_percent/.test(e.message)) return "A percent discount can't be over 100%.";
  if (e.code === "23514" && /payments_amount/.test(e.message)) return "A payment is more than $0.";
  if (e.code === "42501" && /finalized|Payments go|Use Finalize|Only an admin|stays a sale|donation/.test(e.message)) return e.message;
  if (e.code === "42501") return "You can't change this.";
  return e.message;
}

export async function loadWeekInvoices(db: SupabaseClient, week: string): Promise<InvoiceRow[]> {
  const { data, error } = await db.from("invoices").select(COLS).eq("week_id", week).order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as InvoiceRow[];
}

export async function loadInvoice(db: SupabaseClient, id: string): Promise<InvoiceRow | null> {
  const { data, error } = await db.from("invoices").select(COLS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as unknown as InvoiceRow | null) ?? null;
}

/** Each of the week's invoices with the fingerprint of its box records now. */
export async function loadFingerprints(db: SupabaseClient, week: string): Promise<Map<string, string>> {
  const { data, error } = await db.rpc("invoice_fingerprints", { p_week: week });
  if (error) throw new Error(error.message);
  return new Map(((data ?? []) as { invoice_id: string; fingerprint: string }[]).map((r) => [r.invoice_id, r.fingerprint]));
}

/**
 * Live drafts (Lucas, 11/8/26): a draft for every location packed this week,
 * each brought up to date with the box records (lines added by hand and
 * discounts kept) and its number with the week's. Run every time the week's
 * invoices are opened or printed; writes nothing when they're up to date.
 */
export async function syncDrafts(db: SupabaseClient, week: string): Promise<void> {
  const { error } = await db.rpc("sync_invoice_drafts", { p_week: week });
  if (error) throw new Error(plain(error) ?? error.message);
}

export async function deleteDraft(db: SupabaseClient, id: string): Promise<string | null> {
  const { data, error } = await db.from("invoices").delete().eq("id", id).eq("status", "draft").select("id");
  if (error) return plain(error);
  return data?.length ? null : "Only a draft can be deleted.";
}

export async function updateInvoice(
  db: SupabaseClient,
  id: string,
  patch: Partial<Pick<InvoiceRow, "invoice_date" | "number" | "memo">>,
): Promise<string | null> {
  const { error } = await db.from("invoices").update(patch).eq("id", id);
  return plain(error);
}

export async function addManualLine(
  db: SupabaseClient,
  invoiceId: string,
  l: { description: string; quantity: string; unitPrice: string; note: string; sort: number },
): Promise<string | null> {
  const { error } = await db.from("invoice_lines").insert({
    invoice_id: invoiceId,
    kind: "manual",
    description: l.description,
    quantity: l.quantity,
    unit_price: l.unitPrice,
    note: l.note,
    sort: l.sort,
  });
  return plain(error);
}

/** A new stand-alone sale for a customer on a date, in the order week holding the date. Its id, or an error. */
export async function makeSale(db: SupabaseClient, customerId: string, date: string): Promise<{ id: string | null; error: string | null }> {
  const { data, error } = await db.rpc("make_sale_invoice", { p_customer: customerId, p_date: date });
  return { id: (data as string | null) ?? null, error: plain(error) };
}

/** A product on a sale: the amount in its price unit (a decimal string), boxes optional. Priced from Setup > Prices. */
export async function addProductLine(
  db: SupabaseClient,
  invoiceId: string,
  l: { productId: string; description: string; quantity: string; priceUnit: PriceUnit; boxes: number; sort: number },
): Promise<string | null> {
  const { error } = await db.from("invoice_lines").insert({
    invoice_id: invoiceId,
    kind: "inventory",
    product_id: l.productId,
    description: l.description,
    quantity: l.quantity,
    price_unit: l.priceUnit,
    boxes: l.boxes,
    sort: l.sort,
  });
  return plain(error);
}

/** A line's discount (null clears it) and note. */
export async function setLineDiscount(
  db: SupabaseClient,
  id: string,
  d: { kind: DiscountKind; value: string } | null,
  note: string,
): Promise<string | null> {
  const { error } = await db
    .from("invoice_lines")
    .update({ discount_kind: d?.kind ?? null, discount: d?.value ?? null, note })
    .eq("id", id);
  return plain(error);
}

export async function deleteLine(db: SupabaseClient, id: string): Promise<string | null> {
  const { error } = await db.from("invoice_lines").delete().eq("id", id);
  return plain(error);
}

/** A box on an invoice's detail page, from the box records as they are now. */
export type InvoiceBox = {
  id: string;
  customer_id: string;
  product_id: string;
  weight: number | string;
  lot: string | null;
  pack_date: string | null;
  serial: string | null;
  label_no: number | null;
  case_no: string | null;
  source: "weigh" | "scan" | "manual";
  /** The pallet it's on (P&L freight). */
  pallet_id?: string | null;
};

/** Every box packed for a customer this week, from the box records as they are now. */
export async function loadWeekBoxes(db: SupabaseClient, week: string): Promise<InvoiceBox[]> {
  const { data, error } = await db
    .from("packing_weights")
    .select("id, product_id, weight, lot, pack_date, serial, label_no, case_no, source, pallet_id, orders!inner (customer_id, week_id)")
    .eq("orders.week_id", week);
  if (error) throw new Error(error.message);
  type R = Omit<InvoiceBox, "customer_id"> & { orders: { customer_id: string } };
  return ((data ?? []) as unknown as R[]).map(({ orders, ...b }) => ({ ...b, customer_id: orders.customer_id }));
}

/** What the Invoices page warns about: boxes with no customer, and orders with nothing packed. */
export type WeekPacking = {
  unassigned: number;
  /** donation, donation_note: a donation order (12/14/26); missing before its migration. */
  orders: { customer_id: string; status: string; lines: number; boxes: number; donation: boolean; donation_note: string }[];
};

export async function loadWeekPacking(db: SupabaseClient, week: string): Promise<WeekPacking> {
  const [loose, orders] = await Promise.all([
    db.from("packing_weights").select("id", { count: "exact", head: true }).is("order_id", null).eq("week_id", week),
    // Every order column (*), so donation (12/14/26) can't break this before its migration runs.
    db.from("orders").select("*, order_lines (product_id), packing_weights (id)").eq("week_id", week),
  ]);
  if (loose.error) throw new Error(loose.error.message);
  if (orders.error) throw new Error(orders.error.message);
  type O = { customer_id: string; status: string; order_lines: unknown[]; packing_weights: unknown[]; donation?: boolean; donation_note?: string };
  return {
    unassigned: loose.count ?? 0,
    orders: ((orders.data ?? []) as unknown as O[]).map((o) => ({
      customer_id: o.customer_id,
      status: o.status,
      lines: o.order_lines.length,
      boxes: o.packing_weights.length,
      donation: !!o.donation,
      donation_note: o.donation_note ?? "",
    })),
  };
}

/** Finalize a draft: checks prices, counts and packing, then copies the prices, boxes and details onto it. */
export async function finalizeInvoice(db: SupabaseClient, id: string): Promise<string | null> {
  const { error } = await db.rpc("finalize_invoice", { p_invoice: id });
  return plain(error);
}

/**
 * Admins only (the database refuses anyone else): the week's standard lot, typed (12/15/26).
 * null: back to the lot on the most boxes. The audit log keeps who, when, old and new.
 */
export async function setWeekStandardLot(db: SupabaseClient, week: string, lot: string | null): Promise<string | null> {
  const v = lot?.trim() || null;
  if (v && v.length > 30) return "Keep the lot under 30 letters.";
  const { error } = await db.from("weeks").upsert({ id: week, standard_lot: v }, { onConflict: "id" });
  return plain(error);
}

/** Admins only: a finalized invoice with no payments becomes a live draft again (who and when kept). */
export async function reopenInvoice(db: SupabaseClient, id: string): Promise<string | null> {
  const { error } = await db.rpc("reopen_invoice", { p_invoice: id });
  return plain(error);
}

export async function markSent(db: SupabaseClient, id: string, sent: boolean): Promise<string | null> {
  const { error } = await db.rpc("mark_invoice_sent", { p_invoice: id, p_sent: sent });
  return plain(error);
}

export async function voidInvoice(db: SupabaseClient, id: string, reason: string): Promise<string | null> {
  const { error } = await db.rpc("void_invoice", { p_invoice: id, p_reason: reason });
  return plain(error);
}

/** A new draft replacing a void invoice (-R1). Its id, or an error. */
export async function reissueInvoice(db: SupabaseClient, id: string): Promise<{ id: string | null; error: string | null }> {
  const { data, error } = await db.rpc("reissue_invoice", { p_invoice: id });
  return { id: (data as string | null) ?? null, error: plain(error) };
}

export async function addPayment(
  db: SupabaseClient,
  p: { invoiceId: string; paidOn: string; amount: string; method: PaymentMethod; reference: string; note: string },
): Promise<string | null> {
  const { error } = await db.from("payments").insert({
    invoice_id: p.invoiceId,
    paid_on: p.paidOn,
    amount: p.amount,
    method: p.method,
    reference: p.reference,
    note: p.note,
  });
  return plain(error);
}

export async function deletePayment(db: SupabaseClient, id: string): Promise<string | null> {
  const { error } = await db.from("payments").delete().eq("id", id);
  return plain(error);
}

/** Every finalized or sent invoice, any week, with its payments (Open invoices, and the exports). */
export async function loadIssuedInvoices(db: SupabaseClient, opts: { from?: string; to?: string; withVoid?: boolean } = {}): Promise<InvoiceRow[]> {
  // A page at a time: more than a year of invoices passes the 1,000-row cap.
  return fetchAll<InvoiceRow>((a, b) => {
    let q = db.from("invoices").select(COLS).in("status", opts.withVoid ? ["finalized", "sent", "void"] : ["finalized", "sent"]);
    if (opts.from) q = q.gte("invoice_date", opts.from);
    if (opts.to) q = q.lte("invoice_date", opts.to);
    return q.order("number").order("id").range(a, b) as unknown as PromiseLike<{ data: InvoiceRow[] | null; error: { message: string } | null }>;
  });
}
