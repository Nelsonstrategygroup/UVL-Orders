// POST /api/voice/get_order { location_id, week } -> the saved order lines in
// spoken form, and any voice draft waiting for review for that location and
// week. week: "current", "next", "last", or an INV number.

import { lineWords, sayProduct, spokenProduct } from "@/lib/voice/orderCheck";
import { orderingLocation } from "@/lib/voice/checkRun";
import { loadCatalog, loadCustomers, pendingDraft, savedOrder, voiceWeek } from "@/lib/voice/orderData";
import { runVoiceTool } from "@/lib/voice/tool";

export async function POST(request: Request) {
  return runVoiceTool(request, "get_order", 1, async ({ body }) => {
    const loc = orderingLocation(body.location_id, await loadCustomers());
    if (!loc.ok) return { body: { ok: false, message: loc.message }, status: 400 };
    const week = await voiceWeek(body.week);
    if (!week.ok) return { body: { ok: false, message: week.message }, status: 400 };

    const [{ catalog }, order, draft] = await Promise.all([loadCatalog(), savedOrder(loc.location.id, week.week), pendingDraft(loc.location.id, week.week)]);
    const byId = new Map(catalog.map((p) => [p.id, p]));
    const say = (l: { product_id: string; qty: number; unit: string | null }) => {
      const p = byId.get(l.product_id);
      return lineWords(l.qty, l.unit ?? p?.unit ?? "each", p ? sayProduct(p) : spokenProduct(l.product_id));
    };
    const lines = (order?.lines ?? []).map(say);
    const status = !order || order.status === "todo" ? "not called yet" : order.status === "none" ? "no order this week" : order.status === "callback" ? "call back later" : "ordered";

    let summary = `${loc.name}, ${week.label}: `;
    summary += lines.length ? `${lines.join(", ")}.` : status === "no order this week" ? "no order this week." : "nothing saved yet.";
    if (draft) summary += ` There's also a voice order waiting for Kathy to review: ${draft.readback}`;
    return {
      body: {
        ok: true,
        location: loc.name,
        week: week.label,
        status,
        lines,
        pending_draft: draft ? { readback: draft.readback, said_by: draft.said_by_name, at: draft.created_at } : null,
        summary,
      },
      detail: `${loc.name} ${week.week}`,
    };
  });
}
