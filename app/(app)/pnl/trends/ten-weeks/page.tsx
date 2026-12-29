import { requireUser } from "@/lib/auth/current-user";
import { getTrendsAccess } from "@/lib/pnl/trendsAccess";
import TenWeeksScreen from "./TenWeeksScreen";

export const metadata = { title: "Ten-week trend · Umpqua Valley Lamb" };

// The ten-week trend (Lucas, 12/28/26): open to exactly who can see P&L
// Trends, checked here on the server and again by the figures' own route.
export default async function TenWeeksPage() {
  await requireUser();
  const access = await getTrendsAccess();
  if (!access.show)
    return (
      <div className="max-w-[700px]">
        <h2>Ten-week trend</h2>
        <p className="note mt-2">Not available for your account.</p>
      </div>
    );
  return <TenWeeksScreen />;
}
