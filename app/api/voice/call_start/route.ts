// POST /api/voice/call_start: ElevenLabs' conversation initiation webhook
// for incoming phone calls (workspace Agents settings). Returns the dynamic
// variables both agents need (lib/voice/callStart.ts).
//
// Always answers, with no secret and no database: a failed or slow answer
// stops the call from starting, and the values are fixed greetings, nothing
// private. The staff line still needs a PIN.

import { callStartData } from "@/lib/voice/callStart";

export async function POST() {
  return Response.json(callStartData(), { headers: { "cache-control": "no-store" } });
}
