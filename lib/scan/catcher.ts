// Telling a Bluetooth scanner's typing from a person's (Scan a box, 12/29/26).
// The scanner acts as a keyboard: it types the label very fast, then Enter.
// Caught for the whole screen, so a scan never lands on a button or in a note.
// Pure; the listening is components/scan/ScanCatcher.tsx.

/** A longer wait than this between keys starts over. */
export const GAP_MS = 300;

export type Burst = { text: string; from: number; at: number };
export const NO_BURST: Burst = { text: "", from: 0, at: 0 };

/** One more character. */
export function addKey(b: Burst, key: string, now: number): Burst {
  return b.text && now - b.at <= GAP_MS ? { text: b.text + key, from: b.from, at: now } : { text: key, from: now, at: now };
}

/** Whether what was typed before this Enter came from the scanner: a long run of mostly digits, or faster than anyone types. */
export function isScan(b: Burst, now: number): boolean {
  const n = b.text.length;
  if (!n || now - b.at > GAP_MS) return false;
  const digits = b.text.replace(/\D/g, "").length;
  if (n >= 16 && digits / n >= 0.7) return true;
  return n >= 6 && (b.at - b.from) / (n - 1) < 35;
}
