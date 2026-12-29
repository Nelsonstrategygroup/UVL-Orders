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

/** A label's Enter can come a little late over Bluetooth. */
export const LATE_MS = 1500;
/** Where a box label starts: 01 and its 14 digits. */
const LABEL = /(?:\]C1|\(01\)|01)\d{14}/;

/**
 * What the scanner typed before this Enter, or null when a person typed it: a
 * box label, a long run of mostly digits, or faster than anyone types. typed
 * is what a person had typed just before it, with no pause between.
 */
export function scanned(b: Burst, now: number): { text: string; typed: string } | null {
  const n = b.text.length;
  const wait = now - b.at;
  if (!n || wait > LATE_MS) return null;
  const at = b.text.search(LABEL);
  if (at >= 0) return { text: b.text.slice(at), typed: b.text.slice(0, at) };
  if (wait > GAP_MS) return null;
  const digits = b.text.replace(/\D/g, "").length;
  if ((n >= 16 && digits / n >= 0.7) || (n >= 6 && (b.at - b.from) / (n - 1) < 35)) return { text: b.text, typed: "" };
  return null;
}
