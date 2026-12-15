// Reading the main-line agent's conversations from ElevenLabs for the
// Incoming calls page. Server only: uses ELEVENLABS_API_KEY, and
// ELEVENLABS_MAIN_AGENT_ID names the agent (the public "Umpqua Valley Lamb"
// one, never the staff agent).

import "server-only";
import { CALLBACK_CRITERION, FIELDS, toIncomingCall, transcriptLines, type IncomingCall, type TranscriptLine } from "./incoming";

const API = "https://api.elevenlabs.io/v1/convai/conversations";

function setup(): { key: string; agent: string } | null {
  const key = process.env.ELEVENLABS_API_KEY?.trim();
  const agent = process.env.ELEVENLABS_MAIN_AGENT_ID?.trim();
  return key && agent ? { key, agent } : null;
}

export type CallsResult = { ok: true; calls: IncomingCall[] } | { ok: false; message: string };

/** The latest calls (up to 100), newest first. */
export async function recentCalls(): Promise<CallsResult> {
  const s = setup();
  if (!s) return { ok: false, message: "Incoming calls aren't set up yet (ElevenLabs keys)." };
  const url = new URL(API);
  url.searchParams.set("agent_id", s.agent);
  url.searchParams.set("page_size", "100");
  url.searchParams.set("summary_mode", "include");
  for (const id of Object.values(FIELDS)) url.searchParams.append("data_collection_ids", id);
  url.searchParams.append("evaluation_criteria_ids", CALLBACK_CRITERION);
  try {
    const r = await fetch(url, { headers: { "xi-api-key": s.key }, cache: "no-store" });
    if (!r.ok) {
      console.error("incoming calls: ElevenLabs list", r.status);
      return { ok: false, message: "Couldn't reach ElevenLabs for the calls. Try again in a minute." };
    }
    const data = (await r.json()) as { conversations?: Record<string, unknown>[] };
    const calls = (data.conversations ?? []).map(toIncomingCall).filter((c): c is IncomingCall => c !== null);
    return { ok: true, calls };
  } catch (e) {
    console.error("incoming calls: ElevenLabs list", e);
    return { ok: false, message: "Couldn't reach ElevenLabs for the calls. Try again in a minute." };
  }
}

export type CallDetail = { ok: true; call: IncomingCall; lines: TranscriptLine[] } | { ok: false; message: string };

/** One call with its transcript. Only the main-line agent's calls are returned. */
export async function callDetail(id: string): Promise<CallDetail> {
  const s = setup();
  if (!s) return { ok: false, message: "Incoming calls aren't set up yet (ElevenLabs keys)." };
  if (!/^conv_[A-Za-z0-9]{8,64}$/.test(id)) return { ok: false, message: "That call wasn't found." };
  try {
    const r = await fetch(`${API}/${id}`, { headers: { "xi-api-key": s.key }, cache: "no-store" });
    if (r.status === 404) return { ok: false, message: "That call wasn't found." };
    if (!r.ok) {
      console.error("incoming calls: ElevenLabs call", r.status);
      return { ok: false, message: "Couldn't reach ElevenLabs for this call. Try again in a minute." };
    }
    const raw = (await r.json()) as Record<string, unknown>;
    if (raw.agent_id !== s.agent) return { ok: false, message: "That call wasn't found." };
    const call = toIncomingCall(raw);
    if (!call) return { ok: false, message: "That call wasn't found." };
    return { ok: true, call, lines: transcriptLines(raw) };
  } catch (e) {
    console.error("incoming calls: ElevenLabs call", e);
    return { ok: false, message: "Couldn't reach ElevenLabs for this call. Try again in a minute." };
  }
}
