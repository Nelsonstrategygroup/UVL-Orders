// GET /api/pnl-trends/refresh: the saved figures, straight away.
// POST /api/pnl-trends/refresh (P&L Trends, stage 3): work out again the weeks
// whose saved figures may be out of date, save them in pnl_week_summaries, and
// return every week's saved figures (lib/pnl/refreshTrends.ts).
//
// Only for someone who can see Trends (can_view_pl_trends(), and not previewing).

import { readTrends, refreshTrends } from "@/lib/pnl/refreshTrends";
import { getTrendsAccess } from "@/lib/pnl/trendsAccess";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

const no = () => Response.json({ error: "Profit trends aren't available for your account." }, { status: 403 });
const broke = (e: unknown) => Response.json({ error: e instanceof Error ? e.message : "Couldn't read the figures." }, { status: 500 });

/** GET: the saved figures as they are, at once (the page then asks POST to bring open weeks up to date). */
export async function GET() {
  const access = await getTrendsAccess();
  if (!access.show) return no();
  try {
    return Response.json({ rows: await readTrends(await createClient()), updated: 0, failed: [] });
  } catch (e) {
    return broke(e);
  }
}

export async function POST(request: Request) {
  const access = await getTrendsAccess();
  if (!access.show) return no();
  const force = ((await request.json().catch(() => ({}))) as { force?: unknown }).force === true;
  try {
    return Response.json(await refreshTrends(await createClient(), force));
  } catch (e) {
    return broke(e);
  }
}
