// Staff phone PIN lockout (12/13/26 "Staff Phone PINs"). A wrong PIN doesn't
// say who was meant, so tries are counted by call and by caller number:
// - 3 wrong tries in one call ends the call;
// - 5 wrong tries from one number within 15 minutes locks that number for
//   15 minutes from the fifth. An admin unlocking the number wipes the slate.
// Pure, so it can be tested.

export const TRIES_PER_CALL = 3;
export const TRIES_PER_NUMBER = 5;
export const WINDOW_MS = 15 * 60_000;
export const LOCK_MS = 15 * 60_000;

/**
 * When a number is locked until, or null when it isn't. `fails`: times of the
 * number's wrong tries (any order); `unlockedAt`: the latest admin unlock.
 */
export function numberLockedUntil(fails: (string | Date)[], unlockedAt: string | Date | null, now: Date): Date | null {
  const after = unlockedAt ? new Date(unlockedAt).getTime() : -Infinity;
  const times = fails
    .map((t) => new Date(t).getTime())
    .filter((t) => t > after)
    .sort((a, b) => a - b);
  let until: number | null = null;
  for (let i = TRIES_PER_NUMBER - 1; i < times.length; i++) {
    if (times[i] - times[i - (TRIES_PER_NUMBER - 1)] <= WINDOW_MS) {
      until = Math.max(until ?? 0, times[i] + LOCK_MS);
    }
  }
  return until !== null && until > now.getTime() ? new Date(until) : null;
}

/** Has this call used up its tries? `failsInCall`: wrong tries so far in this call. */
export function callUsedUp(failsInCall: number): boolean {
  return failsInCall >= TRIES_PER_CALL;
}

/** "about 12 minutes", for the spoken message. */
export function minutesLeft(until: Date, now: Date): string {
  const m = Math.max(1, Math.round((until.getTime() - now.getTime()) / 60_000));
  return m === 1 ? "about a minute" : `about ${m} minutes`;
}
