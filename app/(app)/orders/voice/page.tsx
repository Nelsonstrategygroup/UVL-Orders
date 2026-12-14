import { requireArea } from "@/lib/auth/current-user";
import { createClient } from "@/lib/supabase/server";
import { addDays, todayISO } from "@/lib/dates";
import VoiceOrdersScreen, { type DraftView, type FlagView, type LineView } from "./VoiceOrdersScreen";

export const metadata = { title: "Voice orders · Umpqua Valley Lamb" };

type RawLine = { product_id: string; qty: number; unit: string | null };

export default async function VoiceOrdersPage() {
  const me = await requireArea("orders");
  const db = await createClient();
  const since = addDays(todayISO(), -60);

  const [drafts, flags, customers, products, weeks] = await Promise.all([
    db
      .from("voice_drafts")
      .select("id, week_id, customer_id, lines, readback, channel, said_by_name, status, edited, before_lines, decided_at, decided_by_name, reason, created_at")
      .or(`status.eq.pending,created_at.gte.${since}`)
      .order("created_at", { ascending: false })
      .limit(200),
    db
      .from("voice_flags")
      .select("id, week_id, customer_id, note, channel, said_by_name, created_at, done_at, done_by_name")
      .or(`done_at.is.null,created_at.gte.${addDays(todayISO(), -14)}`)
      .order("created_at", { ascending: false })
      .limit(100),
    db.from("customers").select("id, name, parent_customer_id"),
    db.from("products").select("id, name, unit"),
    db.from("weeks").select("id, invoice_number"),
  ]);
  const error = drafts.error ?? flags.error ?? customers.error ?? products.error ?? weeks.error;
  if (error) return <p className="note bad">Couldn&apos;t load voice orders: {error.message}</p>;

  const byCustomer = new Map((customers.data ?? []).map((c) => [c.id as string, c as { id: string; name: string; parent_customer_id: string | null }]));
  const customerName = (id: string | null) => {
    const c = id ? byCustomer.get(id) : undefined;
    if (!c) return "";
    const parent = c.parent_customer_id ? byCustomer.get(c.parent_customer_id) : undefined;
    return parent ? `${parent.name}: ${c.name}` : c.name;
  };
  const productBy = new Map((products.data ?? []).map((p) => [p.id as string, p as { id: string; name: string; unit: string }]));
  const inv = new Map((weeks.data ?? []).map((w) => [w.id as string, w.invoice_number as number | null]));
  const toLines = (raw: unknown): LineView[] =>
    ((raw ?? []) as RawLine[]).map((l) => ({
      productId: l.product_id,
      product: productBy.get(l.product_id)?.name ?? l.product_id,
      qty: Number(l.qty),
      unit: l.unit ?? productBy.get(l.product_id)?.unit ?? "each",
    }));

  // The saved order now, next to each draft waiting for review.
  const pending = (drafts.data ?? []).filter((d) => d.status === "pending");
  const saved = new Map<string, LineView[] | null>();
  await Promise.all(
    pending.map(async (d) => {
      const { data } = await db
        .from("orders")
        .select("status, order_lines(product_id, qty, unit)")
        .eq("week_id", d.week_id)
        .eq("customer_id", d.customer_id)
        .maybeSingle<{ status: string; order_lines: RawLine[] }>();
      saved.set(d.id, data && data.order_lines.length ? toLines(data.order_lines) : null);
    }),
  );

  const draftViews: DraftView[] = (drafts.data ?? []).map((d) => ({
    id: d.id,
    week: d.week_id,
    inv: inv.get(d.week_id) ?? null,
    customerId: d.customer_id,
    customer: customerName(d.customer_id),
    lines: toLines(d.lines),
    readback: d.readback,
    channel: d.channel,
    saidBy: d.said_by_name,
    at: d.created_at,
    status: d.status,
    edited: d.edited,
    before: d.status === "pending" ? (saved.get(d.id) ?? null) : d.before_lines ? toLines(d.before_lines) : null,
    decidedAt: d.decided_at,
    decidedBy: d.decided_by_name,
    reason: d.reason,
  }));
  const flagViews: FlagView[] = (flags.data ?? []).map((f) => ({
    id: f.id,
    week: f.week_id,
    inv: inv.get(f.week_id) ?? null,
    customer: customerName(f.customer_id),
    note: f.note,
    channel: f.channel,
    saidBy: f.said_by_name,
    at: f.created_at,
    doneAt: f.done_at,
    doneBy: f.done_by_name,
  }));

  return (
    <div className="mx-auto max-w-[900px]">
      <h2 className="mb-1">Voice orders</h2>
      <p className="muted mb-4">Orders taken by the staff voice line. They don&apos;t count in the week until they&apos;re approved here.</p>
      <VoiceOrdersScreen drafts={draftViews} flags={flagViews} canDecide={me.role === "admin"} canMarkDone={me.perms.orders >= 2 || me.perms.calls >= 2} />
    </div>
  );
}
