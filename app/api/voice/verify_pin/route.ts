// POST /api/voice/verify_pin: the staff phone agent's PIN check.
// Headers: X-Voice-Tool-Secret, X-Conversation-ID ({{system__conversation_id}}).
// Body: { pin, caller_number } (caller_number from {{system__caller_id}};
// an X-Caller-Number header works too).
// Returns { ok: true, first_name } and verifies the call for 30 minutes, or
// { ok: false, message, end_call, tries_left? }. Rules: lib/voice/verifyPin.ts.

import { CONVERSATION_HEADER, headerValue, logVoiceCall, voiceGate, voiceReply } from "@/lib/voice/guard";
import { supabasePinStore } from "@/lib/voice/pinStore";
import { verifyPin } from "@/lib/voice/verifyPin";

export async function POST(request: Request) {
  const stop = voiceGate(request);
  if (stop) return stop;

  let body: { pin?: unknown; caller_number?: unknown } = {};
  try {
    body = await request.json();
  } catch {
    // An empty or broken body is checked like a wrong PIN.
  }
  const conversationId = headerValue(request, CONVERSATION_HEADER);
  try {
    const result = await verifyPin(
      { pin: body.pin, callerNumber: body.caller_number ?? headerValue(request, "x-caller-number"), conversationId },
      supabasePinStore(),
    );
    await logVoiceCall({
      tool: "verify_pin",
      ok: result.body.ok === true,
      profileId: result.profileId ?? null,
      channel: "phone",
      conversationId,
      detail: result.body.ok === true ? null : String(result.body.message ?? ""),
    });
    return voiceReply(result.body, result.status);
  } catch (e) {
    console.error("verify_pin failed:", e instanceof Error ? e.message : e);
    return voiceReply({ ok: false, message: "Something went wrong checking the PIN. Try again." }, 500);
  }
}
