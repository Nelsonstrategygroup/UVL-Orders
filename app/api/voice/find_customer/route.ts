// POST /api/voice/find_customer { query } -> { ok, matches: [{ location_id, name, chain }], message? }
// Up to 5 active locations that order, matched loosely (partial names,
// "P C C Kirkland", store numbers said as words or digits). A plain "no match"
// rather than a guess. Checks: lib/voice/tool.ts.

import { findCustomers } from "@/lib/voice/customerMatch";
import { loadCustomers } from "@/lib/voice/orderData";
import { runVoiceTool } from "@/lib/voice/tool";

export async function POST(request: Request) {
  return runVoiceTool(request, "find_customer", 1, async ({ body }) => {
    const query = typeof body.query === "string" ? body.query.trim().slice(0, 100) : "";
    if (!query) return { body: { ok: false, message: "Which customer or store?" }, status: 400 };
    const matches = findCustomers(query, await loadCustomers());
    return {
      body: matches.length
        ? { ok: true, matches }
        : { ok: true, matches: [], message: `No match for "${query}". Ask for the store's name or number again.` },
      detail: `${query} -> ${matches.length}`,
    };
  });
}
