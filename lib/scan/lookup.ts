// Asking the server about a label the phone doesn't know (SPEC 17.10, 12/29/26).
//
// The phone's copy goes back COPY_DAYS. A box packed before that looks brand
// new, so with signal the app asks the server first: it may have shipped and
// come back. Pure (the caller does the asking), so it's tested without a phone.
//
// Normal packing never waits: a box packed today is new, and one in the freezer
// is known. A slow or failed answer is the same as not asking.

import type { Gs1Box } from "./gs1";
import { addDays } from "../dates";

/** How far back the phone's copy of shipped boxes goes, on Scan boxes and Add to freezer. */
export const COPY_DAYS = 120;

/** The longest a scan waits for the answer. */
export const LOOKUP_MS = 2500;

/** Whether the phone can't tell by itself that this label is new. */
export function needsLookup(box: Pick<Gs1Box, "serial" | "packDate">, ctx: { today: string; inFreezer: boolean }): boolean {
  return !!box.serial && !ctx.inFreezer && box.packDate !== ctx.today;
}

/** checked: the server answered. found: the box, or null when the server has no such box out. */
export type Lookup<T> = { checked: true; found: T | null } | { checked: false };

/** Ask, but never wait past `ms`, and never fail: no signal or no answer means not checked. */
export async function lookInTime<T>(online: boolean, find: (signal: AbortSignal) => Promise<T | null>, ms = LOOKUP_MS): Promise<Lookup<T>> {
  if (!online) return { checked: false };
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      find(stop.signal).then((found): Lookup<T> => ({ checked: true, found })),
      new Promise<Lookup<T>>((resolve) => {
        timer = setTimeout(() => resolve({ checked: false }), ms);
      }),
    ]);
  } catch {
    return { checked: false };
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

/** Packed before the phone's copy starts, so the phone can't know if it shipped. */
export const olderThanCopy = (packDate: string | null | undefined, today: string): boolean => !!packDate && packDate < addDays(today, -COPY_DAYS);

/** What to say when a box older than the phone's copy couldn't be checked; null when the phone's copy covers it. */
export function notCheckedNote(packDate: string | null | undefined, today: string): string | null {
  if (!olderThanCopy(packDate, today)) return null;
  return `Packed more than ${COPY_DAYS} days ago. The app couldn't check if it shipped before. If it did, scan it again when there's signal and tap Return to inventory.`;
}
