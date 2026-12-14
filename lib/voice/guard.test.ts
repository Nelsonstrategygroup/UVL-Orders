import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const rpc = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: (...a: unknown[]) => ({ maybeSingle: () => rpc(...a) }) }),
}));

const { headerValue, secretMatches, tokenHash, voiceCaller, voiceGate } = await import("./guard");

const SECRET = "test-secret-value";
const req = (headers: Record<string, string> = {}) => new Request("https://x.test/api/voice/ask", { method: "POST", headers });

afterEach(() => {
  vi.unstubAllEnvs();
  rpc.mockReset();
});

describe("voice gate: off switch and secret", () => {
  it("returns the disabled message when VOICE_TOOLS_ENABLED isn't true", async () => {
    vi.stubEnv("VOICE_TOOL_SECRET", SECRET);
    for (const v of ["", "false", "yes"]) {
      vi.stubEnv("VOICE_TOOLS_ENABLED", v);
      const r = voiceGate(req({ "x-voice-tool-secret": SECRET }));
      expect(r?.status).toBe(503);
      expect(await r?.json()).toEqual({ ok: false, message: "Voice tools are turned off." });
    }
  });

  it("refuses a missing or wrong secret, and lets the right one through", async () => {
    vi.stubEnv("VOICE_TOOLS_ENABLED", "true");
    vi.stubEnv("VOICE_TOOL_SECRET", SECRET);
    expect(voiceGate(req())?.status).toBe(401);
    expect(voiceGate(req({ "x-voice-tool-secret": "nope" }))?.status).toBe(401);
    expect(voiceGate(req({ "x-voice-tool-secret": SECRET }))).toBeNull();
  });

  it("refuses everything when the secret isn't set", () => {
    vi.stubEnv("VOICE_TOOLS_ENABLED", "true");
    vi.stubEnv("VOICE_TOOL_SECRET", "");
    expect(voiceGate(req({ "x-voice-tool-secret": "" }))?.status).toBe(503);
    expect(secretMatches("", "")).toBe(false);
  });

  it("treats a dynamic variable ElevenLabs left unfilled as missing", () => {
    expect(headerValue(req({ "x-voice-session": "{{secret__session_token}}" }), "x-voice-session")).toBeNull();
    expect(headerValue(req({ "x-voice-session": "  " }), "x-voice-session")).toBeNull();
    expect(headerValue(req({ "x-conversation-id": "conv_1" }), "x-conversation-id")).toBe("conv_1");
  });
});

describe("who is calling", () => {
  it("refuses with no session token and no conversation ID", async () => {
    const r = await voiceCaller(req());
    expect(r.ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("looks up an app token by its hash only", async () => {
    rpc.mockResolvedValue({ data: { profile_id: "u1", role: "admin", display_name: "Kathy Panner", channel: "app" }, error: null });
    const r = await voiceCaller(req({ "x-voice-session": "tok123", "x-conversation-id": "conv_1" }));
    expect(r).toMatchObject({ ok: true, user: { id: "u1", role: "admin", channel: "app" } });
    expect(rpc).toHaveBeenCalledWith("voice_session_user", { p_token_hash: tokenHash("tok123"), p_conversation_id: null });
  });

  it("a phone call uses its verified conversation ID", async () => {
    rpc.mockResolvedValue({ data: { profile_id: "u1", role: "admin", display_name: "Kathy Panner", channel: "phone" }, error: null });
    const r = await voiceCaller(req({ "x-voice-session": "{{secret__session_token}}", "x-conversation-id": "conv_1" }));
    expect(r.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith("voice_session_user", { p_token_hash: null, p_conversation_id: "conv_1" });
  });

  it("refuses an unverified call or an expired token", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const r = await voiceCaller(req({ "x-conversation-id": "conv_2" }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.response.status).toBe(401);
  });
});
