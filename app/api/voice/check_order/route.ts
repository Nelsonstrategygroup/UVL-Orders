// POST /api/voice/check_order { location_id, week, lines: [{ product, quantity, unit }] }
// Saves nothing. Returns the cleaned-up lines, one sentence to read back, the
// problems that would stop saving, and the questions to ask first.
// Rules: lib/voice/orderCheck.ts.

import { runCheck } from "@/lib/voice/checkRun";
import { runVoiceTool } from "@/lib/voice/tool";

export async function POST(request: Request) {
  return runVoiceTool(request, "check_order", 1, async ({ body }) => {
    const c = await runCheck(body.location_id, body.week, body.lines);
    if (!c.ok) return { body: { ok: false, message: c.message }, status: 400 };
    const r = c.result;
    return {
      body: {
        ok: true,
        can_save: r.ok,
        location: c.name,
        week: c.label,
        lines: r.lines.map((l) => ({ product: l.product, quantity: l.qty, unit: l.unit })),
        readback: r.readback,
        problems: r.problems,
        questions: r.questions,
      },
      detail: `${c.name} ${c.week}: ${r.lines.length} lines, ${r.problems.length} problems, ${r.questions.length} questions`,
    };
  });
}
