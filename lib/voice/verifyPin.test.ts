import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hashPin } from "./pin";
import { verifyPin, type PinCandidate, type PinStore } from "./verifyPin";

type Attempt = { at: Date; caller: string | null; conversationId: string; result: "ok" | "wrong" | "locked"; profileId: string | null };

let people: PinCandidate[];
let attempts: Attempt[];
let unlocks: { caller: string; at: Date }[];
let sessions: { profileId: string; conversationId: string }[];
let clock: Date;

const store: PinStore = {
  candidates: async () => people,
  numberFails: async (caller, since) =>
    attempts.filter((a) => a.caller === caller && a.result === "wrong" && a.at >= since).map((a) => a.at.toISOString()),
  lastUnlock: async (caller) => {
    const u = unlocks.filter((x) => x.caller === caller).sort((a, b) => +b.at - +a.at)[0];
    return u ? u.at.toISOString() : null;
  },
  callFails: async (id) => attempts.filter((a) => a.conversationId === id && a.result === "wrong").length,
  logAttempt: async (a) => void attempts.push({ ...a, at: clock }),
  openPhoneSession: async (profileId, conversationId) => void sessions.push({ profileId, conversationId }),
};

const KATHY = "kathy-id";
const CHRIS = "chris-id";
const KATHY_CELL = "5415550100";
let hashes: Record<string, string>;

beforeAll(async () => {
  hashes = { kathy: await hashPin("2580"), chris: await hashPin("7391") };
});
beforeEach(() => {
  people = [
    { profile_id: KATHY, pin_hash: hashes.kathy, mobile: null, display_name: "Kathy Panner", role: "admin" },
    { profile_id: CHRIS, pin_hash: hashes.chris, mobile: null, display_name: "Chris Panner", role: "admin" },
  ];
  attempts = [];
  unlocks = [];
  sessions = [];
  clock = new Date("2026-12-13T18:00:00Z");
});

const tryPin = (pin: string, conversationId = "conv-1", callerNumber: string | null = "+15415550199") =>
  verifyPin({ pin, callerNumber, conversationId }, store, clock);

describe("verify_pin", () => {
  it("a correct PIN returns only the first name and verifies the call", async () => {
    const r = await tryPin("2580");
    expect(r.body).toEqual({ ok: true, first_name: "Kathy" });
    expect(sessions).toEqual([{ profileId: KATHY, conversationId: "conv-1" }]);
    expect(attempts.map((a) => [a.result, a.profileId, a.caller])).toEqual([["ok", KATHY, "5415550199"]]);
  });

  it("a wrong PIN identifies no one and says how many tries are left", async () => {
    const r = await tryPin("1111");
    expect(r.body).toMatchObject({ ok: false, end_call: false, tries_left: 2 });
    expect(attempts[0]).toMatchObject({ result: "wrong", profileId: null });
    expect(sessions).toEqual([]);
  });

  it("three wrong tries in one call ends the call, even with the right PIN after", async () => {
    await tryPin("1111");
    await tryPin("2222");
    const third = await tryPin("3333");
    expect(third.body).toMatchObject({ ok: false, end_call: true });
    const fourth = await tryPin("2580");
    expect(fourth.body).toMatchObject({ ok: false, end_call: true });
    expect(sessions).toEqual([]);
    expect(attempts.at(-1)?.result).toBe("locked");
  });

  it("five wrong tries from one number in 15 minutes locks it across calls, until unlocked", async () => {
    await tryPin("1111", "call-a");
    await tryPin("2222", "call-a");
    await tryPin("1111", "call-b");
    await tryPin("2222", "call-b");
    const fifth = await tryPin("3333", "call-c");
    expect(fifth.body).toMatchObject({ ok: false, end_call: true });
    expect(String(fifth.body.message)).toMatch(/about 15 minutes/);

    clock = new Date(clock.getTime() + 5 * 60_000);
    const locked = await tryPin("2580", "call-d");
    expect(locked.body).toMatchObject({ ok: false, end_call: true });
    expect(sessions).toEqual([]);

    // Another phone isn't locked.
    expect((await tryPin("2580", "call-e", "5035550111")).body).toEqual({ ok: true, first_name: "Kathy" });

    unlocks.push({ caller: "5415550199", at: clock });
    clock = new Date(clock.getTime() + 1000);
    expect((await tryPin("2580", "call-f")).body).toEqual({ ok: true, first_name: "Kathy" });
  });

  it("the lock ends 15 minutes after the fifth wrong try", async () => {
    for (const c of ["a", "a", "b", "b", "c"]) await tryPin("1111", `call-${c}`);
    clock = new Date(clock.getTime() + 15 * 60_000 + 1000);
    expect((await tryPin("2580", "call-z")).body).toEqual({ ok: true, first_name: "Kathy" });
  });

  it("with a mobile on file, the PIN works only from that phone", async () => {
    people[0].mobile = KATHY_CELL;
    expect((await tryPin("2580", "c1", "5035550111")).body).toMatchObject({ ok: false });
    expect((await tryPin("2580", "c2", null)).body).toMatchObject({ ok: false });
    expect((await tryPin("2580", "c3", "+1 541 555 0100")).body).toEqual({ ok: true, first_name: "Kathy" });
  });

  it("with no caller number, only the call's own tries count", async () => {
    for (let i = 0; i < 2; i++) await tryPin("1111", "c1", null);
    expect((await tryPin("2580", "c1", null)).body).toEqual({ ok: true, first_name: "Kathy" });
  });

  it("refuses without a conversation ID", async () => {
    const r = await verifyPin({ pin: "2580", callerNumber: null, conversationId: null }, store, clock);
    expect(r.status).toBe(400);
    expect(sessions).toEqual([]);
  });

  it("never sends back the PIN, a hash or an ID", async () => {
    const bodies = [await tryPin("2580", "x1"), await tryPin("9999", "x2")].map((r) => JSON.stringify(r.body));
    for (const b of bodies) {
      expect(b).not.toMatch(/2580|9999|scrypt|kathy-id|token/);
    }
  });
});
