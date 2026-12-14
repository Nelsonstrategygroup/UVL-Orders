// The checks every voice tool route makes, in order:
// 1. VOICE_TOOLS_ENABLED is "true" (the off switch), else "Voice tools are turned off."
// 2. The X-Voice-Tool-Secret header matches VOICE_TOOL_SECRET (set on each
//    ElevenLabs tool from a workspace secret), else refused.
// 3. Every tool but verify_pin: who is calling. An app session token
//    (X-Voice-Session, from {{secret__session_token}}) or, on the phone, a
//    conversation ID (X-Conversation-ID, from {{system__conversation_id}})
//    that verify_pin has verified in the last 30 minutes. Anything else is refused.
// Server only. Uses the service role key, only for the voice tables and
// functions; nothing here is sent to a browser.

import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isRole, type Role } from "@/lib/auth/roles";
import { createAdminClient } from "@/lib/supabase/admin";

export const SECRET_HEADER = "x-voice-tool-secret";
export const CONVERSATION_HEADER = "x-conversation-id";
export const SESSION_HEADER = "x-voice-session";

/** How long a verified phone call or an app session lasts. */
export const SESSION_MINUTES = 30;

export type VoiceChannel = "phone" | "app";
export type VoiceUser = { id: string; role: Role; name: string; channel: VoiceChannel };

/** A tool's answer to the agent: always JSON with a plain message it can say. */
export function voiceReply(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

export function voiceToolsEnabled(): boolean {
  return process.env.VOICE_TOOLS_ENABLED?.trim().toLowerCase() === "true";
}

function sha256(s: string): Buffer {
  return createHash("sha256").update(s, "utf8").digest();
}

/** Compare a header to the secret without giving away how much matched. */
export function secretMatches(given: string | null, secret: string | undefined): boolean {
  const want = secret?.trim();
  if (!want || !given) return false;
  return timingSafeEqual(sha256(given.trim()), sha256(want));
}

/** A header's value, or null when blank or a dynamic variable ElevenLabs left unfilled ("{{...}}"). */
export function headerValue(request: Request, name: string): string | null {
  const v = request.headers.get(name)?.trim();
  if (!v || /^\{\{.*\}\}$/.test(v)) return null;
  return v.slice(0, 200);
}

/** Steps 1 and 2. A Response to send back when the request must stop, else null. */
export function voiceGate(request: Request): Response | null {
  if (!voiceToolsEnabled()) return voiceReply({ ok: false, message: "Voice tools are turned off." }, 503);
  if (!process.env.VOICE_TOOL_SECRET?.trim()) {
    console.error("Voice tools: VOICE_TOOL_SECRET is not set.");
    return voiceReply({ ok: false, message: "Voice tools aren't set up yet." }, 503);
  }
  if (!secretMatches(request.headers.get(SECRET_HEADER), process.env.VOICE_TOOL_SECRET)) {
    return voiceReply({ ok: false, message: "This request isn't allowed." }, 401);
  }
  return null;
}

/** An app session token's hash, as stored (the token itself is never stored). */
export function tokenHash(token: string): string {
  return sha256(token).toString("hex");
}

/** A new app session token (for POST /api/voice/start). */
export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Step 3: who is calling, or the Response refusing them. */
export async function voiceCaller(
  request: Request,
): Promise<{ ok: true; user: VoiceUser; conversationId: string | null } | { ok: false; response: Response }> {
  const token = headerValue(request, SESSION_HEADER);
  const conversationId = headerValue(request, CONVERSATION_HEADER);
  const refused = (message: string) => ({ ok: false as const, response: voiceReply({ ok: false, message }, 401) });
  if (!token && !conversationId) return refused("Please check the caller's PIN first.");

  const { data, error } = await createAdminClient()
    .rpc("voice_session_user", { p_token_hash: token ? tokenHash(token) : null, p_conversation_id: token ? null : conversationId })
    .maybeSingle<{ profile_id: string; role: string; display_name: string; channel: VoiceChannel }>();
  if (error) {
    console.error("Voice tools: session check failed:", error.message);
    return { ok: false, response: voiceReply({ ok: false, message: "Something went wrong. Try again." }, 500) };
  }
  if (!data || !isRole(data.role)) {
    return refused(token ? "This voice session has ended. Start a new one." : "Please check the caller's PIN first.");
  }
  return {
    ok: true,
    user: { id: data.profile_id, role: data.role, name: data.display_name, channel: data.channel },
    conversationId,
  };
}

/** Log one tool call (never a PIN, token or secret). Never throws. */
export async function logVoiceCall(entry: {
  tool: string;
  ok: boolean;
  user?: VoiceUser | null;
  /** Who, when there's no session yet (verify_pin after a match). */
  profileId?: string | null;
  channel?: VoiceChannel | null;
  conversationId?: string | null;
  detail?: string | null;
}): Promise<void> {
  try {
    const { error } = await createAdminClient()
      .from("voice_calls")
      .insert({
        tool: entry.tool,
        ok: entry.ok,
        profile_id: entry.user?.id ?? entry.profileId ?? null,
        channel: entry.user?.channel ?? entry.channel ?? null,
        conversation_id: entry.conversationId ?? null,
        detail: entry.detail ? entry.detail.slice(0, 500) : null,
      });
    if (error) console.error("Voice tools: could not log a call:", error.message);
  } catch (e) {
    console.error("Voice tools: could not log a call:", e instanceof Error ? e.message : e);
  }
}
