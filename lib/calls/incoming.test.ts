import { describe, expect, it } from "vitest";
import { CALLBACK_CRITERION, FIELDS, hiddenWhy, needsReply, phoneDigits, phoneText, toIncomingCall, transcriptLines } from "./incoming";

// Shapes as ElevenLabs returned them on 12/15/26 (list with data_collection_ids and evaluation_criteria_ids).
const listed = {
  conversation_id: "conv_0101m9xy4kn7ee7azp6m8hpqasba",
  start_time_unix_secs: 1797374759,
  call_duration_secs: 64,
  user_message_count: 5,
  status: "done",
  termination_reason: "Call was transferred to number",
  conversation_initiation_source: "twilio",
  user_phone_number: "+15417354917",
  transcript_summary: "Lucas Nelson called to speak with staff.",
  call_summary_title: "Staff transfer request",
  data_collection_results: {
    [FIELDS.name]: "Lucas Nelson",
    [FIELDS.callbackNumber]: 5417354917,
    [FIELDS.town]: "Riddle, Oregon",
    [FIELDS.reason]: "Wanted to talk to staff.",
    [FIELDS.share]: null,
    [FIELDS.business]: null,
  },
  evaluation_criteria_results: { [CALLBACK_CRITERION]: "success" },
};

describe("incoming calls", () => {
  it("formats phone numbers the usual way", () => {
    expect(phoneText("+15417354917")).toBe("541-735-4917");
    expect(phoneText(5417354917)).toBe("541-735-4917");
    expect(phoneText("ext 12")).toBe("ext 12");
  });

  it("reads a listed phone call", () => {
    const c = toIncomingCall(listed)!;
    expect(c).toMatchObject({
      id: "conv_0101m9xy4kn7ee7azp6m8hpqasba",
      at: "2026-12-15T22:45:59.000Z",
      source: "phone",
      from: "541-735-4917",
      name: "Lucas Nelson",
      callbackNumber: "", // same as caller ID
      town: "Riddle, Oregon",
      about: "Wanted to talk to staff.",
      wantsCallback: true,
      transferred: true,
      dropped: false,
    });
  });

  it("falls back to the summary, and keeps a different callback number", () => {
    const c = toIncomingCall({
      ...listed,
      data_collection_results: { [FIELDS.callbackNumber]: "5415550100", [FIELDS.share]: "Half" },
      evaluation_criteria_results: {},
    })!;
    expect(c.about).toBe("Lucas Nelson called to speak with staff.");
    expect(c.callbackNumber).toBe("541-555-0100");
    expect(c.share).toBe("Half");
    expect(c.wantsCallback).toBe(false);
  });

  it("shows a phone call that dropped before anyone spoke, so it can be returned", () => {
    const c = toIncomingCall({ ...listed, status: "failed", user_message_count: 0, data_collection_results: {}, evaluation_criteria_results: {} })!;
    expect(c.dropped).toBe(true);
    expect(c.about).toMatch(/dropped/);
    expect(c.wantsCallback).toBe(false);
  });

  it("keeps website chats where the visitor said something, and leaves out tests and empty visits", () => {
    expect(toIncomingCall({ ...listed, conversation_initiation_source: "widget", user_phone_number: undefined })!.source).toBe("website");
    expect(toIncomingCall({ ...listed, conversation_initiation_source: "widget", user_message_count: 0 })).toBeNull();
    expect(toIncomingCall({ ...listed, conversation_initiation_source: "template_preview" })).toBeNull();
  });

  it("reads a single conversation's nested results and transcript", () => {
    const one = {
      conversation_id: "conv_0101m9xy4kn7ee7azp6m8hpqasba",
      agent_id: "agent_x",
      status: "done",
      user_message_count: 1,
      metadata: { start_time_unix_secs: 1797374759, call_duration_secs: 64, phone_call: { external_number: "+15417354917" }, termination_reason: "" },
      analysis: {
        data_collection_results: { [FIELDS.name]: { value: "Lucas Nelson" } },
        evaluation_criteria_results: { [CALLBACK_CRITERION]: { result: "failure" } },
        transcript_summary: "Asked about a half lamb.",
      },
      transcript: [
        { role: "agent", message: "Thanks for calling Umpqua Valley Lamb.", time_in_call_secs: 0 },
        { role: "user", message: "Hi.", time_in_call_secs: 3 },
        { role: "agent", message: null, tool_calls: [{}], time_in_call_secs: 5 },
      ],
    };
    const c = toIncomingCall(one)!;
    expect(c).toMatchObject({ source: "phone", from: "541-735-4917", name: "Lucas Nelson", about: "Asked about a half lamb.", wantsCallback: false });
    expect(transcriptLines(one)).toEqual([
      { who: "assistant", text: "Thanks for calling Umpqua Valley Lamb.", secs: 0 },
      { who: "caller", text: "Hi.", secs: 3 },
    ]);
  });

  it("waits for a call back when asked and not put through, or when the call dropped", () => {
    const c = toIncomingCall(listed)!;
    expect(needsReply(c)).toBe(false); // put through to the staff phone
    expect(needsReply({ ...c, transferred: false })).toBe(true);
    expect(needsReply({ ...c, transferred: false, wantsCallback: false })).toBe(false);
    expect(needsReply({ ...c, dropped: true, transferred: false, wantsCallback: false })).toBe(true);
    expect(needsReply({ ...c, source: "website", transferred: false })).toBe(true);
  });

  it("hides calls hidden by hand, and calls from numbers on the list", () => {
    const c = toIncomingCall(listed)!;
    expect(phoneDigits("+1 (541) 735-4917")).toBe("5417354917");
    expect(phoneDigits("12")).toBe("");
    expect(hiddenWhy(c, new Set(), new Set())).toBeNull();
    expect(hiddenWhy(c, new Set([c.id]), new Set(["5417354917"]))).toBe("hidden");
    expect(hiddenWhy(c, new Set(), new Set(["5417354917"]))).toBe("skip");
    expect(hiddenWhy({ ...c, source: "website", from: "" }, new Set(), new Set(["5417354917"]))).toBeNull();
  });
});
