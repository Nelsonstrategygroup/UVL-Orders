// POST /api/voice/save_draft_order { location_id, week, lines, confirmed }
// Saves the whole intended order for the location and week as a DRAFT for
// Kathy to approve. Refused unless confirmed is true and the lines pass
// check_order with no problems (unknown products, units, amounts). A draft
// for the same location and week is replaced. Nothing in the week changes
// until it's approved on Orders > Voice orders.

import { createAdminClient } from "@/lib/supabase/admin";
import { runCheck } from "@/lib/voice/checkRun";
import { runVoiceTool } from "@/lib/voice/tool";

export async function POST(request: Request) {
  return runVoiceTool(request, "save_draft_order", 2, async ({ body, user, conversationId }) => {
    if (body.confirmed !== true) {
      return { body: { ok: false, message: "Read the order back and get a yes first, then save with confirmed true." }, status: 400 };
    }
    const c = await runCheck(body.location_id, body.week, body.lines);
    if (!c.ok) return { body: { ok: false, message: c.message }, status: 400 };
    if (!c.result.ok) {
      return { body: { ok: false, message: "This order can't be saved yet.", problems: c.result.problems }, status: 400 };
    }
    const { data, error } = await createAdminClient().rpc("voice_save_draft", {
      p_week: c.week,
      p_customer: c.location.id,
      p_lines: c.result.lines.map((l) => ({ product_id: l.product_id, qty: l.qty, unit: l.unit })),
      p_readback: c.result.readback,
      p_user: user.id,
      p_channel: user.channel,
      p_conversation_id: conversationId,
    });
    if (error) throw new Error(error.message);
    return {
      body: {
        ok: true,
        message: `Saved for Kathy to review. It doesn't count in the week until she approves it.`,
        readback: c.result.readback,
        draft_id: data,
      },
      detail: c.result.readback,
    };
  });
}
