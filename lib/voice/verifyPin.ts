// verify_pin: find the staff person by their spoken PIN, for the phone line.
// On a match, the call's ElevenLabs conversation ID is verified for that
// person for 30 minutes and only their first name goes back: never a token,
// role or anything else. Every try is logged (never the PIN).
// The database work is behind PinStore, so the rules can be tested without one.

import { cleanPhone, cleanPin, firstName, pinMatches } from "./pin";
import { callUsedUp, minutesLeft, numberLockedUntil, TRIES_PER_CALL, WINDOW_MS, LOCK_MS } from "./lockout";

export type PinCandidate = { profile_id: string; pin_hash: string; mobile: string | null; display_name: string; role: string };

export interface PinStore {
  /** Active, non-Packing people with a PIN. */
  candidates(): Promise<PinCandidate[]>;
  /** Times of this number's wrong tries since `since`. */
  numberFails(caller: string, since: Date): Promise<string[]>;
  /** The latest admin unlock of this number, or null. */
  lastUnlock(caller: string): Promise<string | null>;
  /** Wrong tries so far in this call. */
  callFails(conversationId: string): Promise<number>;
  logAttempt(a: { caller: string | null; conversationId: string; result: "ok" | "wrong" | "locked"; profileId: string | null }): Promise<void>;
  /** Mark this call verified for this person. */
  openPhoneSession(profileId: string, conversationId: string): Promise<void>;
}

export type VerifyResult = { status: number; body: Record<string, unknown>; profileId?: string };

const WRONG = "That PIN didn't match.";
const CALL_OVER = "That's too many wrong tries. Please hang up and call back later.";

export async function verifyPin(
  input: { pin: unknown; callerNumber: unknown; conversationId: string | null },
  store: PinStore,
  now = new Date(),
): Promise<VerifyResult> {
  const conversationId = input.conversationId;
  if (!conversationId) {
    return { status: 400, body: { ok: false, message: "The call's conversation ID is missing, so the PIN can't be checked." } };
  }
  const caller = cleanPhone(input.callerNumber) || null;

  // Locked number, or this call already used its tries: refuse without checking.
  if (caller) {
    const [fails, unlocked] = await Promise.all([
      store.numberFails(caller, new Date(now.getTime() - WINDOW_MS - LOCK_MS)),
      store.lastUnlock(caller),
    ]);
    const until = numberLockedUntil(fails, unlocked, now);
    if (until) {
      await store.logAttempt({ caller, conversationId, result: "locked", profileId: null });
      return {
        status: 200,
        body: { ok: false, end_call: true, message: `Too many wrong tries from this phone. Please try again in ${minutesLeft(until, now)}.` },
      };
    }
  }
  const before = await store.callFails(conversationId);
  if (callUsedUp(before)) {
    await store.logAttempt({ caller, conversationId, result: "locked", profileId: null });
    return { status: 200, body: { ok: false, end_call: true, message: CALL_OVER } };
  }

  const pin = cleanPin(input.pin);
  let match: PinCandidate | null = null;
  if (pin) {
    for (const c of await store.candidates()) {
      if (await pinMatches(pin, c.pin_hash)) {
        match = c;
        break;
      }
    }
  }
  // A person with a mobile on file must call from it.
  if (match && match.mobile && match.mobile !== caller) match = null;

  if (match) {
    await store.openPhoneSession(match.profile_id, conversationId);
    await store.logAttempt({ caller, conversationId, result: "ok", profileId: match.profile_id });
    return { status: 200, body: { ok: true, first_name: firstName(match.display_name) }, profileId: match.profile_id };
  }

  await store.logAttempt({ caller, conversationId, result: "wrong", profileId: null });
  const used = before + 1;
  if (caller) {
    const fails = await store.numberFails(caller, new Date(now.getTime() - WINDOW_MS - LOCK_MS));
    const until = numberLockedUntil(fails, await store.lastUnlock(caller), now);
    if (until) {
      return {
        status: 200,
        body: { ok: false, end_call: true, message: `Too many wrong tries from this phone. Please try again in ${minutesLeft(until, now)}.` },
      };
    }
  }
  if (callUsedUp(used)) return { status: 200, body: { ok: false, end_call: true, message: CALL_OVER } };
  return { status: 200, body: { ok: false, end_call: false, tries_left: TRIES_PER_CALL - used, message: `${WRONG} Please try again.` } };
}
