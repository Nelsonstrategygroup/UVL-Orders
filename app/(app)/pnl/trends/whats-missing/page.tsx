import { requireUser } from "@/lib/auth/current-user";
import { getTrendsAccess } from "@/lib/pnl/trendsAccess";
import WhatsMissingScreen from "./WhatsMissingScreen";

export const metadata = { title: "What's missing · Umpqua Valley Lamb" };

// What the ten-week trend still needs (Lucas, 12/28/26): open to exactly who
// can see P&L Trends, checked here on the server and again by its own route.
export default async function WhatsMissingPage() {
  await requireUser();
  const access = await getTrendsAccess();
  if (!access.show)
    return (
      <div className="max-w-[700px]">
        <h2>What&apos;s missing</h2>
        <p className="note mt-2">Not available for your account.</p>
      </div>
    );
  return <WhatsMissingScreen />;
}
