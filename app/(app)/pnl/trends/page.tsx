import { requireUser } from "@/lib/auth/current-user";
import { parsePrefs } from "@/lib/calc/pnlTrendsView";
import { getTrendsAccess } from "@/lib/pnl/trendsAccess";
import { createClient } from "@/lib/supabase/server";
import TrendsScreen from "./TrendsScreen";

export const metadata = { title: "P&L Trends · Umpqua Valley Lamb" };

// P&L Trends (stage 3, 12/13/26): open to whoever can_view_pl_trends() says
// (admins, or owners only), checked here on the server. The figures are read
// with the person's own session, so RLS decides again.
export default async function TrendsPage() {
  await requireUser();
  const access = await getTrendsAccess();
  if (!access.show)
    return (
      <div className="max-w-[700px]">
        <h2>P&amp;L Trends</h2>
        <p className="note mt-2">Not available for your account.</p>
      </div>
    );

  const db = await createClient();
  const [prefs, settings] = await Promise.all([
    db.from("pl_trends_prefs").select("prefs").maybeSingle(),
    db.from("pl_trends_settings").select("outlier_window, outlier_band").maybeSingle(),
  ]);
  return (
    <TrendsScreen
      initialPrefs={parsePrefs(prefs.data?.prefs)}
      window={settings.data?.outlier_window ?? 8}
      band={Number(settings.data?.outlier_band ?? 1.5)}
      owner={access.owner}
    />
  );
}
