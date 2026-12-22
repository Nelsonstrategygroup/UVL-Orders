// What the voice order tools read, through the service role (server only).
// Only saved orders (orders, order_lines) and voice drafts; nothing here writes
// an order.

import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { addDays, weekName } from "@/lib/dates";
import type { MatchCustomer } from "./customerMatch";
import type { Alias, CatalogProduct } from "./orderCheck";
import { resolveWeek, type WeekRef } from "./weekRef";

type Db = ReturnType<typeof createAdminClient>;

function must<T>(r: { data: T | null; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return (r.data ?? []) as T;
}

export type VoiceCustomer = MatchCustomer & { voice_check: boolean };

export async function loadCustomers(db: Db = createAdminClient()): Promise<VoiceCustomer[]> {
  const [rows, codes] = await Promise.all([
    db.from("customers").select("id, name, parent_customer_id, active, voice_check"),
    db.from("customer_billing").select("customer_id, invoice_code"),
  ]);
  const code = new Map(must<{ customer_id: string; invoice_code: string | null }[]>(codes, "codes").map((c) => [c.customer_id, c.invoice_code]));
  return must<Omit<VoiceCustomer, "code">[]>(rows, "customers").map((c) => ({ ...c, code: code.get(c.id) ?? null }));
}

export async function loadCatalog(db: Db = createAdminClient()): Promise<{ catalog: CatalogProduct[]; aliases: Alias[] }> {
  const [products, aliases] = await Promise.all([
    db.from("products").select("id, name, short_name, spoken_name, unit, alt_unit, order_step, pieces_per_pack, lb_per_unit, packed_with, active, case_of, hide_from_orders").order("sort"),
    db.from("product_aliases").select("product_id, alias"),
  ]);
  return {
    catalog: must<CatalogProduct[]>(products, "products").map((p) => ({
      ...p,
      order_step: p.order_step === null ? null : Number(p.order_step),
      pieces_per_pack: p.pieces_per_pack === null ? null : Number(p.pieces_per_pack),
      lb_per_unit: p.lb_per_unit === null ? null : Number(p.lb_per_unit),
    })),
    aliases: must<Alias[]>(aliases, "aliases"),
  };
}

/** The week a tool means, and how to say it ("week of INV 3006", or "week of Dec 14" before it has one). */
export async function voiceWeek(raw: unknown, db: Db = createAdminClient()): Promise<(WeekRef & { label?: string; inv?: number | null })> {
  const weeks = must<{ id: string; invoice_number: number | null }[]>(
    await db.from("weeks").select("id, invoice_number").not("invoice_number", "is", null),
    "weeks",
  );
  const byInv = new Map(weeks.map((w) => [Number(w.invoice_number), w.id]));
  const ref = resolveWeek(raw, (n) => byInv.get(n) ?? null);
  if (!ref.ok) return ref;
  const inv = weeks.find((w) => w.id === ref.week)?.invoice_number ?? null;
  return { ...ref, inv, label: inv ? `week of INV ${inv}` : `week of ${weekName(ref.week)}` };
}

export type SavedLine = { product_id: string; qty: number; unit: string | null };

/** A location's saved order for a week (status and lines), or null when there's none. */
export async function savedOrder(customerId: string, week: string, db: Db = createAdminClient()) {
  const { data, error } = await db
    .from("orders")
    .select("id, status, order_lines(product_id, qty, unit)")
    .eq("customer_id", customerId)
    .eq("week_id", week)
    .maybeSingle<{ id: string; status: string; order_lines: SavedLine[] }>();
  if (error) throw new Error(`order: ${error.message}`);
  return data ? { status: data.status, lines: data.order_lines.map((l) => ({ ...l, qty: Number(l.qty) })) } : null;
}

/** The location's lines from its last 8 orders before this week, for "usual" amounts. */
export async function recentLines(customerId: string, week: string, db: Db = createAdminClient()): Promise<{ lines: SavedLine[]; orders: number }> {
  const { data, error } = await db
    .from("orders")
    .select("week_id, order_lines(product_id, qty, unit)")
    .eq("customer_id", customerId)
    .eq("status", "ordered")
    .lt("week_id", week)
    .gte("week_id", addDays(week, -7 * 26))
    .order("week_id", { ascending: false })
    .limit(8);
  if (error) throw new Error(`history: ${error.message}`);
  const rows = (data ?? []) as { order_lines: SavedLine[] }[];
  const withLines = rows.filter((r) => r.order_lines.length > 0);
  return { lines: withLines.flatMap((r) => r.order_lines.map((l) => ({ ...l, qty: Number(l.qty) }))), orders: withLines.length };
}

export type DraftRow = {
  id: string;
  lines: { product_id: string; qty: number; unit: string }[];
  readback: string;
  said_by_name: string;
  channel: string | null;
  created_at: string;
};

export async function pendingDraft(customerId: string, week: string, db: Db = createAdminClient()): Promise<DraftRow | null> {
  const { data, error } = await db
    .from("voice_drafts")
    .select("id, lines, readback, said_by_name, channel, created_at")
    .eq("customer_id", customerId)
    .eq("week_id", week)
    .eq("status", "pending")
    .maybeSingle<DraftRow>();
  if (error) throw new Error(`draft: ${error.message}`);
  return data;
}
