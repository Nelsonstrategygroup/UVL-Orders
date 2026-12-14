// Talk on Ask (12/5 prompt section 4): who gets it, and POST /api/voice/start,
// which refuses anyone not signed in (section 5 test 7), keeps ElevenLabs'
// key on the server, and stores only the session token's hash.

import { afterEach, describe, expect, it, vi } from "vitest";
import { canTalk, firstName, micProblem } from "./talk";

vi.mock("server-only", () => ({}));
// after(): run the callback at once, so the log row can be checked.
vi.mock("next/server", () => ({ after: (fn: () => unknown) => void fn() }));
const currentUser = vi.fn();
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: () => currentUser() }));
const rpc = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: (fn: string, args: unknown) => rpc(fn, args) }) }));
const logs: { tool: string; ok: boolean }[] = [];
vi.mock("@/lib/voice/guard", async () => {
  const real = await vi.importActual<typeof import("./guard")>("./guard");
  return { ...real, logVoiceCall: async (e: { tool: string; ok: boolean }) => void logs.push(e) };
});
const { GET, POST } = await import("@/app/api/voice/start/route");
const { tokenHash } = await import("./guard");

const kathy = { id: "u1", email: "k@x.test", displayName: "Kathy Smith", role: "admin", perms: {} };
const fetchMock = vi.fn();

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  currentUser.mockReset();
  rpc.mockReset();
  fetchMock.mockReset();
  logs.length = 0;
});
function setUp() {
  vi.stubEnv("VOICE_TOOLS_ENABLED", "true");
  vi.stubEnv("ELEVENLABS_API_KEY", "xi-test");
  vi.stubEnv("ELEVENLABS_STAFF_AGENT_ID", "agent_test");
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ signed_url: "wss://example.test/x?conversation_signature=s" })));
  rpc.mockResolvedValue({ data: "2026-12-14T20:00:00Z", error: null });
}

describe("who gets Talk", () => {
  it("admins and billing, not Packing (until Lucas decides) or roles without Ask", () => {
    expect(canTalk("admin")).toBe(true);
    expect(canTalk("billing")).toBe(true);
    expect(canTalk("packing")).toBe(false);
    expect(canTalk("office")).toBe(false);
    expect(canTalk("viewer")).toBe(false);
  });
});

describe("plain words", () => {
  it("first name from a display name", () => {
    expect(firstName("Kathy Smith")).toBe("Kathy");
    expect(firstName("  Chris ")).toBe("Chris");
    expect(firstName("")).toBe("");
  });
  it("a blocked or missing microphone", () => {
    expect(micProblem({ name: "NotAllowedError" })).toMatch(/blocked/);
    expect(micProblem({ name: "NotFoundError" })).toMatch(/No microphone/);
    expect(micProblem({ name: "NotReadableError" })).toMatch(/Another app/);
    expect(micProblem(new Error("x"))).toMatch(/couldn't start/);
  });
});

describe("POST /api/voice/start", () => {
  it("refuses anyone not signed in, before anything else (test 7)", async () => {
    setUp();
    currentUser.mockResolvedValue(null);
    const r = await POST();
    expect(r.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses roles without Talk", async () => {
    setUp();
    currentUser.mockResolvedValue({ ...kathy, role: "packing" });
    expect((await POST()).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does nothing while the voice tools are off", async () => {
    setUp();
    vi.stubEnv("VOICE_TOOLS_ENABLED", "false");
    currentUser.mockResolvedValue(kathy);
    expect((await POST()).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("starts a 30-minute app session and returns the signed URL, token and first name", async () => {
    setUp();
    currentUser.mockResolvedValue(kathy);
    const r = await POST();
    const body = await r.json();
    expect(r.status).toBe(200);
    expect(body).toMatchObject({ ok: true, signed_url: "wss://example.test/x?conversation_signature=s", first_name: "Kathy" });
    expect(body.session_token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    // The key goes to ElevenLabs from the server, never back to the browser.
    expect(fetchMock.mock.calls[0][0]).toContain("agent_id=agent_test");
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ "xi-api-key": "xi-test" });
    expect(JSON.stringify(body)).not.toContain("xi-test");
    // Only the hash is stored.
    expect(rpc).toHaveBeenCalledWith("voice_open_session", {
      p_user: "u1",
      p_channel: "app",
      p_token_hash: tokenHash(body.session_token),
      p_conversation_id: null,
      p_minutes: 30,
    });
    expect(logs).toEqual([expect.objectContaining({ tool: "start", ok: true })]);
  });

  it("gives no token when ElevenLabs won't give a signed URL", async () => {
    setUp();
    currentUser.mockResolvedValue(kathy);
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));
    const r = await POST();
    const body = await r.json();
    expect(r.status).toBe(502);
    // The session opened alongside is never handed out, and runs out in 30 minutes.
    expect(body.session_token).toBeUndefined();
    expect(logs).toEqual([expect.objectContaining({ tool: "start", ok: false })]);
  });

  it("GET only wakes the server: no login check, no session, no ElevenLabs call", async () => {
    setUp();
    const r = GET();
    expect(r.status).toBe(204);
    expect(currentUser).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
