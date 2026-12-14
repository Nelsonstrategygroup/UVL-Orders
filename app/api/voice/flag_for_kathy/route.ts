// POST /api/voice/flag_for_kathy { week, note, location_id? }
// A short note on the week for Kathy, shown on Orders > Voice orders. For
// Emerson requests and anything the agent wasn't sure about.

import { createAdminClient } from "@/lib/supabase/admin";
import { orderingLocation } from "@/lib/voice/checkRun";
import { loadCustomers, voiceWeek } from "@/lib/voice/orderData";
import { runVoiceTool } from "@/lib/voice/tool";

export async function POST(request: Request) {
  return runVoiceTool(request, "flag_for_kathy", 2, async ({ body, user, conversationId }) => {
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 1000) : "";
    if (!note) return { body: { ok: false, message: "What should the note say?" }, status: 400 };
    const week = await voiceWeek(body.week);
    if (!week.ok) return { body: { ok: false, message: week.message }, status: 400 };
    let customerId: string | null = null;
    let name = "";
    if (body.location_id) {
      const loc = orderingLocation(body.location_id, await loadCustomers());
      if (!loc.ok) return { body: { ok: false, message: loc.message }, status: 400 };
      customerId = loc.location.id;
      name = loc.name;
    }
    const { error } = await createAdminClient().rpc("voice_add_flag", {
      p_week: week.week,
      p_customer: customerId,
      p_note: note,
      p_user: user.id,
      p_channel: user.channel,
      p_conversation_id: conversationId,
    });
    if (error) throw new Error(error.message);
    return { body: { ok: true, message: `Note left for Kathy${name ? ` about ${name}` : ""}, ${week.label}.` }, detail: note };
  });
}
