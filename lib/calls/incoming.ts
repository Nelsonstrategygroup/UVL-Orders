// Incoming calls (12/15/26): turning ElevenLabs' conversation records for the
// main-line agent ("Umpqua Valley Lamb") into plain rows for the Incoming
// calls page. Pure, so it can be tested; the fetching is in elevenlabs.ts.

/**
 * The agent's data collection fields (ElevenLabs > the agent > Analysis), by
 * the ids ElevenLabs gave them. If one is renamed or removed there, its
 * column here is just blank.
 */
export const FIELDS = {
  name: "caller_name",
  business: "business_name",
  callbackNumber: "aitem_7001m96w111cep6vj9e0adwyqc2s",
  town: "aitem_1901m96w2n33fce83sjsxdav775h",
  reason: "aitem_1101m96w3egcf58r3k0fvbdme5g7",
  share: "aitem_0901m96w4b2ze79rsfw5skrjsa8x",
} as const;
/** The agent's "Callback Requested" evaluation. */
export const CALLBACK_CRITERION = "aitem_3001m96w7q2nfpaat7c099rcpzba";

export type CallSource = "phone" | "website";

export type IncomingCall = {
  id: string;
  /** ISO time it started. */
  at: string;
  source: CallSource;
  /** The caller's number from caller ID (phone only), formatted. */
  from: string;
  name: string;
  business: string;
  /** The number they asked to be called back on, when different or given. */
  callbackNumber: string;
  town: string;
  /** Why they called: the agent's own note, else ElevenLabs' summary. */
  about: string;
  share: string;
  wantsCallback: boolean;
  transferred: boolean;
  /** The call never got going (the line failed before anyone spoke). */
  dropped: boolean;
  seconds: number;
};

type Raw = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

/** "+15417354917" or "5417354917" -> "541-735-4917"; anything else as given. */
export function phoneText(v: unknown): string {
  const s = str(v);
  const d = s.replace(/\D/g, "");
  const ten = d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
  return ten.length === 10 ? `${ten.slice(0, 3)}-${ten.slice(3, 6)}-${ten.slice(6)}` : s;
}

/** Ten digits ("5417354917") from a phone number, or "" if it isn't one. */
export function phoneDigits(v: unknown): string {
  const d = str(v).replace(/\D/g, "");
  const ten = d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
  return ten.length === 10 ? ten : "";
}

/** A data collection value, from the list's { id: value } or a conversation's { id: { value } }. */
function field(raw: Raw, id: string): string {
  const all = (raw.data_collection_results ?? (raw.analysis as Raw | undefined)?.data_collection_results) as Raw | undefined;
  const v = all?.[id];
  if (v && typeof v === "object") return str((v as Raw).value);
  return str(v);
}

function callbackAsked(raw: Raw): boolean {
  const all = (raw.evaluation_criteria_results ?? (raw.analysis as Raw | undefined)?.evaluation_criteria_results) as Raw | undefined;
  const v = all?.[CALLBACK_CRITERION];
  const result = v && typeof v === "object" ? (v as Raw).result : v;
  return result === "success";
}

const WEBSITE = new Set(["widget", "js_sdk", "react_sdk", "android_sdk", "swift_sdk", "react_native_sdk", "flutter_sdk"]);

/** Which source a conversation came from, or null for ones the page leaves out (ElevenLabs tests, previews). */
export function sourceOf(raw: Raw): CallSource | null {
  const src = str(raw.conversation_initiation_source ?? (raw.metadata as Raw | undefined)?.conversation_initiation_source);
  const phone = (raw.metadata as Raw | undefined)?.phone_call;
  if (src === "twilio" || src === "sip_trunk" || phone) return "phone";
  if (WEBSITE.has(src)) return "website";
  return null;
}

/** One conversation from ElevenLabs' list (or a single conversation), or null to leave it out. */
export function toIncomingCall(raw: Raw): IncomingCall | null {
  const id = str(raw.conversation_id);
  const source = sourceOf(raw);
  if (!id || !source) return null;
  const meta = (raw.metadata ?? {}) as Raw;
  const startSecs = Number(raw.start_time_unix_secs ?? meta.start_time_unix_secs);
  const userTurns = Number(raw.user_message_count ?? NaN);
  const status = str(raw.status);
  const dropped = status === "failed" || (Number.isFinite(userTurns) && userTurns === 0 && source === "phone");
  // A website visit where nobody said anything isn't worth a row.
  if (source === "website" && Number.isFinite(userTurns) && userTurns === 0) return null;
  const caller = raw.user_phone_number ?? (meta.phone_call as Raw | undefined)?.external_number;
  const from = source === "phone" ? phoneText(caller) : "";
  const callbackNumber = phoneText(field(raw, FIELDS.callbackNumber));
  const summary = str(raw.transcript_summary ?? (raw.analysis as Raw | undefined)?.transcript_summary);
  const title = str(raw.call_summary_title ?? (raw.analysis as Raw | undefined)?.call_summary_title);
  return {
    id,
    at: Number.isFinite(startSecs) ? new Date(startSecs * 1000).toISOString() : "",
    source,
    from,
    name: field(raw, FIELDS.name),
    business: field(raw, FIELDS.business),
    callbackNumber: callbackNumber && callbackNumber !== from ? callbackNumber : "",
    town: field(raw, FIELDS.town),
    about: dropped ? "The call dropped before the assistant answered." : field(raw, FIELDS.reason) || summary || title,
    share: /^(whole|half|quarter)/i.test(field(raw, FIELDS.share)) ? field(raw, FIELDS.share) : "",
    wantsCallback: !dropped && callbackAsked(raw),
    transferred: /transferred to number/i.test(str(raw.termination_reason ?? meta.termination_reason)),
    dropped,
    seconds: Number(raw.call_duration_secs ?? meta.call_duration_secs) || 0,
  };
}

/** Needs someone to get back to them: asked for a callback and wasn't put through, or a phone call dropped. */
export function needsReply(c: IncomingCall): boolean {
  return c.dropped || (c.wantsCallback && !c.transferred);
}

/** Why a call is in the Hidden list: hidden by hand, or its caller is on the list of numbers to hide. Null: it shows. */
export function hiddenWhy(c: IncomingCall, hidden: ReadonlySet<string>, skip: ReadonlySet<string>): "hidden" | "skip" | null {
  if (hidden.has(c.id)) return "hidden";
  const d = phoneDigits(c.from);
  return d && skip.has(d) ? "skip" : null;
}

export type TranscriptLine = { who: "caller" | "assistant"; text: string; secs: number };

/** The spoken lines of one conversation, in order (tool calls left out). */
export function transcriptLines(raw: Raw): TranscriptLine[] {
  const t = Array.isArray(raw.transcript) ? (raw.transcript as Raw[]) : [];
  return t
    .map((m) => ({
      who: (m.role === "user" ? "caller" : "assistant") as TranscriptLine["who"],
      text: str(m.message),
      secs: Number(m.time_in_call_secs) || 0,
    }))
    .filter((l) => l.text);
}
