import { describe, expect, it } from "vitest";
import { callStartData } from "./callStart";
import { POST } from "@/app/api/voice/call_start/route";

describe("call_start (ElevenLabs phone webhook)", () => {
  it("fills in every dynamic variable both agents use", () => {
    const d = callStartData();
    expect(d.type).toBe("conversation_initiation_client_data");
    expect(Object.keys(d.dynamic_variables).sort()).toEqual(["channel", "greeting", "secret__session_token", "staff_greeting", "staff_name"]);
    expect(d.dynamic_variables.channel).toBe("phone");
    expect(d.dynamic_variables.greeting).toMatch(/Umpqua Valley Lamb/);
    expect(d.dynamic_variables.staff_greeting).toMatch(/PIN/);
  });
  it("answers without a login or secret", async () => {
    const r = await POST();
    expect(r.status).toBe(200);
    expect((await r.json()).dynamic_variables.channel).toBe("phone");
  });
});
