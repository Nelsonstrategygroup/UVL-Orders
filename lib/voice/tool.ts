// One wrapper for the voice order tools: the off switch and secret
// (voiceGate), who is calling (voiceCaller), what their role may do, the
// JSON body, and a log row for every call. Server only.
// Packing can't use any of them (12/5/26). Reading needs View on Orders or
// Calls; saving a draft or a note for Kathy needs Change on one of them.

import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { logVoiceCall, voiceCaller, voiceGate, voiceReply, type VoiceUser } from "./guard";

export type ToolResult = { body: Record<string, unknown>; status?: number; detail?: string };

export async function runVoiceTool(
  request: Request,
  tool: string,
  need: 1 | 2,
  handler: (ctx: { user: VoiceUser; body: Record<string, unknown>; conversationId: string | null }) => Promise<ToolResult>,
): Promise<Response> {
  const stop = voiceGate(request);
  if (stop) return stop;
  const who = await voiceCaller(request);
  if (!who.ok) {
    await logVoiceCall({ tool, ok: false, conversationId: request.headers.get("x-conversation-id")?.slice(0, 200), detail: "No verified caller." });
    return who.response;
  }
  const { user, conversationId } = who;

  const refuse = async (message: string) => {
    await logVoiceCall({ tool, ok: false, user, conversationId, detail: message });
    return voiceReply({ ok: false, message }, 403);
  };
  if (user.role === "packing") return refuse("The voice order tools aren't for Packing logins.");
  const db = createAdminClient();
  const levels = await Promise.all(
    ["orders", "calls"].map(async (area) => {
      const { data } = await db.rpc("voice_perm", { p_user: user.id, p_area: area });
      return Number(data ?? 0);
    }),
  );
  if (Math.max(...levels) < need) {
    return refuse(need === 2 ? "You can't change orders, so you can't take one by voice." : "You can't see orders.");
  }

  let body: Record<string, unknown> = {};
  try {
    const parsed = await request.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch {
    // An empty body: the handler says what's missing.
  }

  try {
    const r = await handler({ user, body, conversationId });
    const ok = r.body.ok !== false;
    await logVoiceCall({ tool, ok, user, conversationId, detail: r.detail ?? (ok ? null : String(r.body.message ?? "")) });
    return voiceReply(r.body, r.status ?? 200);
  } catch (e) {
    console.error(`${tool} failed:`, e instanceof Error ? e.message : e);
    await logVoiceCall({ tool, ok: false, user, conversationId, detail: "Server error." });
    return voiceReply({ ok: false, message: "Something went wrong. Try again." }, 500);
  }
}
