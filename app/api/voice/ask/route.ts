// POST /api/voice/ask: the staff voice agent asks the Ask assistant.
// Headers: X-Voice-Tool-Secret; then X-Voice-Session ({{secret__session_token}},
// app) or X-Conversation-ID ({{system__conversation_id}}, a phone call
// verified by verify_pin). Body: { question }.
// Runs Ask as that person's role, with the same read-only reader and limits as
// typed questions, and returns { ok: true, answer }: the short spoken part
// only, with formatting taken out. The question is logged in voice_calls.

import { ask } from "@/lib/ai/ask";
import { splitAnswer } from "@/lib/ai/answerText";
import { canAsk } from "@/lib/ai/readers";
import { forSpeech } from "@/lib/ai/spoken";
import { logVoiceCall, voiceCaller, voiceGate, voiceReply } from "@/lib/voice/guard";
import { voiceTrendsMode } from "@/lib/voice/trends";

// Ask can take a while when it digs (lib/ai/ask.ts stops starting new queries at 95 s).
export const maxDuration = 120;

export async function POST(request: Request) {
  const stop = voiceGate(request);
  if (stop) return stop;
  const who = await voiceCaller(request);
  if (!who.ok) {
    await logVoiceCall({ tool: "ask", ok: false, conversationId: request.headers.get("x-conversation-id")?.slice(0, 200), detail: "No verified caller." });
    return who.response;
  }
  const { user, conversationId } = who;

  let question = "";
  try {
    const body = (await request.json()) as { question?: unknown };
    question = typeof body.question === "string" ? body.question.trim() : "";
  } catch {
    // handled below
  }
  if (!question) return voiceReply({ ok: false, message: "What's the question?" }, 400);

  if (!canAsk(user.role)) {
    await logVoiceCall({ tool: "ask", ok: false, user, conversationId, detail: `Not for this role: ${question}` });
    return voiceReply({ ok: false, message: "Ask isn't turned on for your role yet." }, 403);
  }

  const result = await ask(user.role, question, undefined, { spoken: true, trends: await voiceTrendsMode(user) });
  await logVoiceCall({ tool: "ask", ok: result.ok, user, conversationId, detail: question });
  if (!result.ok) return voiceReply({ ok: false, message: result.error });
  const spoken = forSpeech(splitAnswer(result.answer).main).replace(/\n+/g, " ").trim();
  return voiceReply({ ok: true, answer: spoken || "Sorry, I couldn't find an answer to that." });
}
