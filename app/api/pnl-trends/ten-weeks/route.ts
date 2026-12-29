// GET /api/pnl-trends/ten-weeks: the ten-week trend (Lucas, 12/28/26).
//   (nothing)      the figures, for the page
//   ?saved=1       the figures as last saved, at once
//   ?as=pdf        two landscape Letter pages: graphs, then numbers (&show=1 opens it, to print)
//   ?as=csv        a spreadsheet
// Read only. Open to exactly who can see P&L Trends (can_view_pl_trends()).

import { toCsv } from "@/lib/export";
import { currentWeek, todayISO } from "@/lib/dates";
import { csvRows, tenWeeks } from "@/lib/calc/tenWeeks";
import { tenWeeksPdf } from "@/lib/pdf/tenWeeks";
import { loadFreezerWeeks, loadTenWeekExtras, readTrends, refreshTrends } from "@/lib/pnl/refreshTrends";
import { fromSummaryRow } from "@/lib/pnl/trends";
import { getTrendsAccess } from "@/lib/pnl/trendsAccess";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

export async function GET(request: Request) {
  const access = await getTrendsAccess();
  if (!access.show) return Response.json({ error: "Profit trends aren't available for your account." }, { status: 403 });
  const url = new URL(request.url);
  const as = url.searchParams.get("as");
  try {
    const db = await createClient();
    const [figures, extras, freezer] = await Promise.all([
      url.searchParams.get("saved") === "1" ? readTrends(db).then((rows) => ({ rows, failed: [] as string[] })) : refreshTrends(db, false),
      loadTenWeekExtras(db),
      loadFreezerWeeks(db),
    ]);
    if (as !== "pdf" && as !== "csv") return Response.json({ rows: figures.rows, failed: figures.failed, ...extras, freezer }, { headers: { "Cache-Control": "no-store" } });

    const t = tenWeeks({ weeks: figures.rows.map(fromSummaryRow), ...extras, freezer, current: currentWeek() });
    if (figures.failed.length) t.notes.unshift(`Couldn't be brought up to date, so last saved figures are shown: week of ${figures.failed.join(", ")}.`);
    const headers = (type: string) => ({
      "Content-Type": type,
      "Content-Disposition": `${url.searchParams.get("show") === "1" ? "inline" : "attachment"}; filename="ten-week-trend-${todayISO()}.${as}"`,
      "Cache-Control": "no-store",
    });
    if (as === "csv") return new Response(toCsv(csvRows(t)), { headers: headers("text/csv; charset=utf-8") });
    const pdf = await tenWeeksPdf(t, todayISO());
    return new Response(pdf.bytes as unknown as BodyInit, { headers: headers("application/pdf") });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Couldn't work out the report." }, { status: 500 });
  }
}
