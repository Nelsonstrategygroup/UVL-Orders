"use client";

// This week: "3 voice orders to review" (12/5/26), linking to Orders > Voice
// orders. Shows nothing when there's nothing waiting.

import Link from "next/link";
import { useEffect, useState } from "react";
import { useCan } from "@/components/CurrentUser";
import { getDb } from "@/components/data/StaffData";

export default function VoiceOrdersBanner() {
  const seeOrders = useCan("orders").view;
  const [counts, setCounts] = useState<{ drafts: number; notes: number } | null>(null);

  useEffect(() => {
    if (!seeOrders) return;
    let live = true;
    const db = getDb();
    Promise.all([
      db.from("voice_drafts").select("id", { count: "exact", head: true }).eq("status", "pending"),
      db.from("voice_flags").select("id", { count: "exact", head: true }).is("done_at", null),
    ]).then(([d, f]) => {
      if (live && !d.error && !f.error) setCounts({ drafts: d.count ?? 0, notes: f.count ?? 0 });
    });
    return () => {
      live = false;
    };
  }, [seeOrders]);

  if (!seeOrders || !counts || (counts.drafts === 0 && counts.notes === 0)) return null;
  const parts = [
    counts.drafts ? `${counts.drafts} voice order${counts.drafts === 1 ? "" : "s"} to review` : "",
    counts.notes ? `${counts.notes} note${counts.notes === 1 ? "" : "s"} for Kathy` : "",
  ].filter(Boolean);
  return (
    <Link href="/orders/voice" className="note mt-2 flex min-h-[52px] items-center justify-between gap-3 text-[1.1rem] font-semibold no-underline">
      <span>{parts.join(" · ")}</span>
      <span aria-hidden="true">›</span>
    </Link>
  );
}
