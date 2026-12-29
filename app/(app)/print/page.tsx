import { Suspense } from "react";
import { getTrendsAccess } from "@/lib/pnl/trendsAccess";
import PrintScreen from "./PrintScreen";

export const metadata = { title: "Reports · Umpqua Valley Lamb" };

// PrintScreen reads its tab from the address (/print?tab=reports).
// The ten-week trend's card shows only to those who can see P&L Trends.
export default async function PrintPage() {
  const trends = await getTrendsAccess();
  return (
    <Suspense fallback={<div className="empty">Loading...</div>}>
      <PrintScreen trends={trends.show} />
    </Suspense>
  );
}
