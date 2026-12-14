// The wrapper every voice order tool runs through: off switch, verified
// caller, Packing refused (12/5 test 8), change permission for saving, a log
// row for every call. The off switch itself (test 9) is in guard.test.ts.

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const perm = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: (_fn: string, args: { p_area: string }) => Promise.resolve({ data: perm(args.p_area) }) }),
}));
const caller = vi.fn();
const logs: { tool: string; ok: boolean; detail?: string | null }[] = [];
vi.mock("./guard", async () => {
  const real = await vi.importActual<typeof import("./guard")>("./guard");
  return {
    ...real,
    voiceCaller: () => caller(),
    logVoiceCall: async (e: { tool: string; ok: boolean; detail?: string | null }) => void logs.push(e),
  };
});

const { runVoiceTool } = await import("./tool");
const SECRET = "test-secret-value";
const req = (body: unknown = {}) =>
  new Request("https://x.test/api/voice/check_order", {
    method: "POST",
    headers: { "x-voice-tool-secret": SECRET, "x-conversation-id": "conv_1", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const user = (role: string) => ({ ok: true, user: { id: "u1", role, name: "Kathy", channel: "phone" }, conversationId: "conv_1" });
const handler = vi.fn(async () => ({ body: { ok: true, said: "hi" } }));

afterEach(() => {
  vi.unstubAllEnvs();
  perm.mockReset();
  caller.mockReset();
  handler.mockClear();
  logs.length = 0;
});
const on = () => {
  vi.stubEnv("VOICE_TOOLS_ENABLED", "true");
  vi.stubEnv("VOICE_TOOL_SECRET", SECRET);
};

describe("voice order tools: who may use them", () => {
  it("does nothing while the tools are off (test 9)", async () => {
    vi.stubEnv("VOICE_TOOLS_ENABLED", "false");
    vi.stubEnv("VOICE_TOOL_SECRET", SECRET);
    const r = await runVoiceTool(req(), "check_order", 1, handler);
    expect(r.status).toBe(503);
    expect(handler).not.toHaveBeenCalled();
  });

  it("refuses a caller whose PIN wasn't checked", async () => {
    on();
    caller.mockResolvedValue({ ok: false, response: Response.json({ ok: false }, { status: 401 }) });
    expect((await runVoiceTool(req(), "find_customer", 1, handler)).status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
    expect(logs).toEqual([expect.objectContaining({ tool: "find_customer", ok: false })]);
  });

  it("refuses Packing (test 8), and logs it", async () => {
    on();
    caller.mockResolvedValue(user("packing"));
    perm.mockReturnValue(2);
    const r = await runVoiceTool(req(), "save_draft_order", 2, handler);
    expect(r.status).toBe(403);
    expect((await r.json()).message).toMatch(/aren't for Packing/);
    expect(handler).not.toHaveBeenCalled();
    expect(logs[0]).toMatchObject({ tool: "save_draft_order", ok: false });
  });

  it("needs Change on Orders or Calls to save, View to look", async () => {
    on();
    caller.mockResolvedValue(user("office"));
    perm.mockImplementation((area: string) => (area === "calls" ? 1 : 0));
    expect((await runVoiceTool(req(), "save_draft_order", 2, handler)).status).toBe(403);
    expect((await runVoiceTool(req(), "get_order", 1, handler)).status).toBe(200);
  });

  it("passes the body to the tool and logs the call", async () => {
    on();
    caller.mockResolvedValue(user("admin"));
    perm.mockReturnValue(2);
    const r = await runVoiceTool(req({ query: "kirkland" }), "find_customer", 1, handler);
    expect(await r.json()).toEqual({ ok: true, said: "hi" });
    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ body: { query: "kirkland" }, conversationId: "conv_1" }));
    expect(logs).toEqual([expect.objectContaining({ tool: "find_customer", ok: true })]);
  });

  it("says something plain when a tool fails", async () => {
    on();
    caller.mockResolvedValue(user("admin"));
    perm.mockReturnValue(2);
    const r = await runVoiceTool(req(), "check_order", 1, async () => {
      throw new Error("db down");
    });
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ ok: false, message: "Something went wrong. Try again." });
  });
});
