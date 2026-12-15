import { Suspense } from "react";
import PrintScreen from "./PrintScreen";

export const metadata = { title: "Reports · Umpqua Valley Lamb" };

// PrintScreen reads its tab from the address (/print?tab=reports).
export default function PrintPage() {
  return (
    <Suspense fallback={<div className="empty">Loading...</div>}>
      <PrintScreen />
    </Suspense>
  );
}
