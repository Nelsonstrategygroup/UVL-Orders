// POST /api/voice/start: the Talk button on Ask. For someone already signed
// in, starts a 30-minute app voice session (no PIN) and gets a one-time signed
// URL for the UVL Staff agent, which has authentication turned on.
// Returns { ok: true, signed_url, session_token, first_name } or
// { ok: false, message }. The browser passes the token to the agent as the
// secret dynamic variable secret__session_token, so the tools get it in the
// X-Voice-Session header but the model never sees it. Only the token's hash
// is stored.
// Unlike the tool routes, this one is called by the app, not ElevenLabs: it
// checks the Supabase login instead of the tool secret. ELEVENLABS_API_KEY
// stays on the server.

import { getCurrentUser } from "@/lib/auth/current-user";
import { createAdminClient } from "@/lib/supabase/admin";
import { logVoiceCall, newSessionToken, SESSION_MINUTES, tokenHash, voiceReply, voiceToolsEnabled } from "@/lib/voice/guard";
import { canTalk, firstName } from "@/lib/voice/talk";

export async function POST() {
  const user = await getCurrentUser();
  if (!user) return voiceReply({ ok: false, message: "Please log in again." }, 401);
  if (!canTalk(user.role)) return voiceReply({ ok: false, message: "Talk isn't turned on for your role." }, 403);
  if (!voiceToolsEnabled()) return voiceReply({ ok: false, message: "Talk is turned off right now." }, 503);

  const apiKey = process.env.ELEVENLABS_API_KEY?.trim();
  const agentId = process.env.ELEVENLABS_STAFF_AGENT_ID?.trim();
  if (!apiKey || !agentId) {
    console.error("voice/start: ELEVENLABS_API_KEY or ELEVENLABS_STAFF_AGENT_ID is not set.");
    return voiceReply({ ok: false, message: "Talk isn't set up yet." }, 503);
  }

  try {
    const res = await fetch(
      `https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(agentId)}`,
      { headers: { "xi-api-key": apiKey }, cache: "no-store" },
    );
    const data = (await res.json().catch(() => ({}))) as { signed_url?: unknown };
    if (!res.ok || typeof data.signed_url !== "string") {
      console.error("voice/start: ElevenLabs signed URL failed:", res.status);
      await logVoiceCall({ tool: "start", ok: false, profileId: user.id, channel: "app", detail: `Signed URL failed (${res.status}).` });
      return voiceReply({ ok: false, message: "Couldn't reach the voice service. Try again in a minute." }, 502);
    }

    const token = newSessionToken();
    const { error } = await createAdminClient().rpc("voice_open_session", {
      p_user: user.id,
      p_channel: "app",
      p_token_hash: tokenHash(token),
      p_conversation_id: null,
      p_minutes: SESSION_MINUTES,
    });
    if (error) throw new Error(error.message);

    await logVoiceCall({ tool: "start", ok: true, profileId: user.id, channel: "app" });
    return voiceReply({ ok: true, signed_url: data.signed_url, session_token: token, first_name: firstName(user.displayName) });
  } catch (e) {
    console.error("voice/start failed:", e instanceof Error ? e.message : e);
    await logVoiceCall({ tool: "start", ok: false, profileId: user.id, channel: "app", detail: "Server error." });
    return voiceReply({ ok: false, message: "Something went wrong. Try again." }, 500);
  }
}
