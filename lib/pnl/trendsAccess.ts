// Who sees P&L Trends (SPEC 23; plan section C). The database's
// can_view_pl_trends() is the one place that decides; this reads it for the
// signed-in person, with the owner's "Preview as a non-owner admin" switch.

import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";

/** The preview cookie: an owner sees what an admin who isn't an owner sees, under Owners only. */
export const PREVIEW_COOKIE = "uvl_trends_preview";

export type TrendsAccess = {
  /** What the database says (before any preview). */
  canView: boolean;
  owner: boolean;
  /** An owner previewing as a non-owner admin. */
  preview: boolean;
  /** What to show now: can view, and not previewing. */
  show: boolean;
};

export const getTrendsAccess = cache(async (): Promise<TrendsAccess> => {
  const db = await createClient();
  const [view, owner] = await Promise.all([db.rpc("can_view_pl_trends"), db.rpc("is_pnl_owner")]);
  const canView = view.data === true;
  const isOwner = owner.data === true;
  const preview = isOwner && (await cookies()).get(PREVIEW_COOKIE)?.value === "on";
  return { canView, owner: isOwner, preview, show: canView && !preview };
});
