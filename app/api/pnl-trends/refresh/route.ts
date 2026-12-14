// GET /api/pnl-trends/refresh: the saved figures, straight away.
// POST /api/pnl-trends/refresh (P&L Trends, stage 3): work out again the weeks
// whose saved figures may be out of date, save them in pnl_week_summaries, and
// return every week's saved figures.
//
// Only for someone who can see Trends (can_view_pl_trends(), and not
// previewing). The weeks are worked out with the person's own session, so RLS
// applies, by the Weekly P&L's own code (lib/pnl). Only the save uses the
// service role, because nobody signed in writes pnl_week_summaries.

import { currentWeek } from "@/lib/dates";
import { weeksToRefresh } from "@/lib/calc/pnlTrendsView";
import { loadPnlShared } from "@/lib/pnl/weekResult";
import { loadTrendWeeks, toSummaryRow } from "@/lib/pnl/trends";
import { getTrendsAccess } from "@/lib/pnl/trendsAccess";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

/** Open weeks are worked out again when their figures are older than this. */
const MAX_AGE_MS = 2 * 60_000;
/** Previewing locally against the live database: work the weeks out, but save nothing. */
const NO_SAVE = process.env.PNL_TRENDS_NO_SAVE === "1";
/** Weeks worked out at once (each reads about 25 tables). */
const AT_ONCE = 6;

/** GET: the saved figures as they are, at once (the page then asks POST to bring open weeks up to date). */
export async function GET() {
  const access = await getTrendsAccess();
  if (!access.show) return Response.json({ error: "Profit trends aren't available for your account." }, { status: 403 });
  const db = await createClient();
  const { data, error } = await db.from("pnl_week_summaries").select("*").lte("week_id", currentWeek()).order("week_id");
  if (error) return Response.json({ error: `Couldn't read the figures: ${error.message}` }, { status: 500 });
  return Response.json({ rows: data ?? [], updated: 0, failed: [] });
}

export async function POST(request: Request) {
  const access = await getTrendsAccess();
  if (!access.show) return Response.json({ error: "Profit trends aren't available for your account." }, { status: 403 });
  const force = ((await request.json().catch(() => ({}))) as { force?: unknown }).force === true;

  const db = await createClient();
  const [weeks, saved, closed] = await Promise.all([
    db.from("weeks").select("id").lte("id", currentWeek()).order("id"),
    db.from("pnl_week_summaries").select("week_id, status, computed_at"),
    db.from("pnl_closed_weeks").select("week_id"),
  ]);
  const err = weeks.error ?? saved.error ?? closed.error;
  if (err) return Response.json({ error: `Couldn't read the weeks: ${err.message}` }, { status: 500 });

  const todo = weeksToRefresh(
    (weeks.data ?? []).map((w) => w.id as string),
    (saved.data ?? []) as { week_id: string; status: string; computed_at: string }[],
    new Set((closed.data ?? []).map((c) => c.week_id as string)),
    new Date(),
    MAX_AGE_MS,
    force,
  );

  const failed: string[] = [];
  const unsaved: Record<string, unknown>[] = [];
  if (todo.length) {
    const shared = await loadPnlShared(db);
    const admin = NO_SAVE ? null : createAdminClient();
    for (let i = 0; i < todo.length; i += AT_ONCE) {
      const batch = todo.slice(i, i + AT_ONCE);
      const done = await Promise.all(
        batch.map((w) =>
          loadTrendWeeks(db, [w], shared)
            .then(([t]) => t)
            .catch(() => {
              failed.push(w);
              return null;
            }),
        ),
      );
      const rows = done.filter((t) => t != null).map((t) => ({ ...toSummaryRow(t), computed_at: new Date().toISOString() }));
      if (NO_SAVE) unsaved.push(...rows);
      else if (rows.length) {
        const { error } = await admin!.from("pnl_week_summaries").upsert(rows, { onConflict: "week_id" });
        if (error) return Response.json({ error: `Couldn't save the figures: ${error.message}` }, { status: 500 });
      }
    }
  }

  const { data, error } = await db.from("pnl_week_summaries").select("*").lte("week_id", currentWeek()).order("week_id");
  if (error) return Response.json({ error: `Couldn't read the figures: ${error.message}` }, { status: 500 });
  const byWeek = new Map((data ?? []).map((r) => [r.week_id as string, r as Record<string, unknown>]));
  for (const r of unsaved) byWeek.set(r.week_id as string, r);
  const rows = [...byWeek.values()].sort((a, b) => String(a.week_id).localeCompare(String(b.week_id)));
  return Response.json({ rows, updated: todo.length - failed.length, failed });
}
