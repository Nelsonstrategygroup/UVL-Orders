// P&L Trends for a voice question. A typed question decides this from the
// signed-in session (lib/pnl/trendsAccess.ts, can_view_pl_trends()); a voice
// call has no session, so the same rule is read here for the caller:
// an owner who can see Trends asks through the owner reader; everyone else
// through their role's own reader (whose grants already follow the setting).
// No preview on voice. Server only.

import "server-only";
import type { TrendsMode } from "@/lib/ai/ask";
import { createAdminClient } from "@/lib/supabase/admin";
import type { VoiceUser } from "./guard";

export async function voiceTrendsMode(user: VoiceUser): Promise<TrendsMode> {
  const db = createAdminClient();
  const [owner, settings] = await Promise.all([
    db.from("pnl_owners").select("profile_id").eq("profile_id", user.id).limit(1),
    db.from("pl_trends_settings").select("access").limit(1).maybeSingle<{ access: string }>(),
  ]);
  if (owner.error || settings.error) return "role";
  const isOwner = (owner.data ?? []).length > 0;
  // As can_view_pl_trends(): "owners" -> owners only; otherwise admins.
  const canView = settings.data?.access === "owners" ? isOwner : user.role === "admin";
  return isOwner && canView ? "owner" : "role";
}
