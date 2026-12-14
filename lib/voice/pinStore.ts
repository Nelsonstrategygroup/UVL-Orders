// verify_pin's database work, through the service role (server only).

import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { SESSION_MINUTES } from "./guard";
import type { PinCandidate, PinStore } from "./verifyPin";

function must<T>(r: { data: T | null; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data as T;
}

export function supabasePinStore(): PinStore {
  const db = createAdminClient();
  return {
    async candidates() {
      return must<PinCandidate[]>(await db.rpc("voice_pin_hashes"), "PIN list") ?? [];
    },
    async numberFails(caller, since) {
      const rows = must<{ at: string }[]>(
        await db.from("voice_pin_attempts").select("at").eq("caller_number", caller).eq("result", "wrong").gte("at", since.toISOString()),
        "number tries",
      );
      return (rows ?? []).map((r) => r.at);
    },
    async lastUnlock(caller) {
      const rows = must<{ at: string }[]>(
        await db.from("voice_unlocks").select("at").eq("caller_number", caller).order("at", { ascending: false }).limit(1),
        "unlocks",
      );
      return rows?.[0]?.at ?? null;
    },
    async callFails(conversationId) {
      const r = await db
        .from("voice_pin_attempts")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", conversationId)
        .eq("result", "wrong");
      if (r.error) throw new Error(`call tries: ${r.error.message}`);
      return r.count ?? 0;
    },
    async logAttempt(a) {
      must(
        await db.from("voice_pin_attempts").insert({
          caller_number: a.caller,
          conversation_id: a.conversationId,
          result: a.result,
          profile_id: a.profileId,
        }),
        "log try",
      );
    },
    async openPhoneSession(profileId, conversationId) {
      must(
        await db.rpc("voice_open_session", {
          p_user: profileId,
          p_channel: "phone",
          p_token_hash: null,
          p_conversation_id: conversationId,
          p_minutes: SESSION_MINUTES,
        }),
        "open session",
      );
    },
  };
}
