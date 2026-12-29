// GET /api/pnl-trends/whats-missing: what the ten-week trend still needs
// (Lucas, 12/28/26). ?as=pdf: the same, with blanks for the accountant.
// Read only. Open to exactly who can see P&L Trends (can_view_pl_trends()).

import { todayISO } from "@/lib/dates";
import { whatsMissingPdf } from "@/lib/pdf/whatsMissing";
import { getTrendsAccess } from "@/lib/pnl/trendsAccess";
import { loadWhatsMissing } from "@/lib/pnl/whatsMissing";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

export async function GET(request: Request) {
  const access = await getTrendsAccess();
  if (!access.show) return Response.json({ error: "Profit trends aren't available for your account." }, { status: 403 });
  try {
    const { missing, checked } = await loadWhatsMissing(await createClient());
    if (new URL(request.url).searchParams.get("as") !== "pdf") return Response.json({ missing, checked }, { headers: { "Cache-Control": "no-store" } });
    const pdf = await whatsMissingPdf(missing, checked, todayISO());
    return new Response(pdf.bytes as unknown as BodyInit, {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="whats-missing-${todayISO()}.pdf"`, "Cache-Control": "no-store" },
    });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Couldn't work out the report." }, { status: 500 });
  }
}
