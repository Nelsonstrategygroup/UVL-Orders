"use server";

// P&L Trends: an owner's "Preview as a non-owner admin" switch (plan section
// C). A cookie for this browser only: nobody's real access or the setting
// changes, and the page, the menu and Ask then answer as an admin who isn't
// an owner would under Owners only.

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { getTrendsAccess, PREVIEW_COOKIE } from "@/lib/pnl/trendsAccess";

export async function setTrendsPreview(on: boolean): Promise<{ error?: string }> {
  const access = await getTrendsAccess();
  if (!access.owner) return { error: "Only an owner can preview." };
  const jar = await cookies();
  if (on) jar.set(PREVIEW_COOKIE, "on", { path: "/", httpOnly: true, sameSite: "lax", secure: true, maxAge: 60 * 60 * 8 });
  else jar.delete(PREVIEW_COOKIE);
  revalidatePath("/", "layout");
  return {};
}
