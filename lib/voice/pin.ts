// Staff phone PINs: the rules for a new PIN, hashing and checking, and phone
// numbers. Server only (node:crypto). A PIN is never logged, stored or sent
// back: only its salted scrypt hash is kept (voice_private.staff_pins).

import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

export { cleanPhone, firstName, showPhone } from "./phone";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: { N: number; r: number; p: number }) => Promise<Buffer>;

export const PIN_MIN = 4;
export const PIN_MAX = 6;

/** Digits only: a spoken PIN may arrive as "12 34" or "1-2-3-4". */
export function cleanPin(raw: unknown): string {
  return typeof raw === "string" || typeof raw === "number" ? String(raw).replace(/\D/g, "") : "";
}

/** Why this can't be a PIN, in plain words, or null when it's fine. */
export function pinProblem(pin: string): string | null {
  if (!/^\d+$/.test(pin) || pin.length < PIN_MIN || pin.length > PIN_MAX) {
    return `A PIN is ${PIN_MIN} to ${PIN_MAX} digits.`;
  }
  // The same short run over and over: 0000, 1212, 123123.
  for (let n = 1; n <= pin.length / 2; n++) {
    if (pin.length % n === 0 && pin.slice(0, n).repeat(pin.length / n) === pin) {
      return "That PIN is too easy to guess. Don't repeat the same digits.";
    }
  }
  // Counting up or down: 1234, 4321, 56789.
  const steps = new Set<number>();
  for (let i = 1; i < pin.length; i++) steps.add(Number(pin[i]) - Number(pin[i - 1]));
  if (steps.size === 1 && (steps.has(1) || steps.has(-1))) {
    return "That PIN is too easy to guess. Don't count up or down.";
  }
  return null;
}

const N = 16384;
const LEN = 32;

/** A salted hash of a PIN: "scrypt$N$salt$hash". */
export async function hashPin(pin: string): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scrypt(pin, salt, LEN, { N, r: 8, p: 1 });
  return `scrypt$${N}$${salt.toString("base64")}$${hash.toString("base64")}`;
}

/** Does this PIN match this stored hash? Never throws. */
export async function pinMatches(pin: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored || !pin) return false;
  const [kind, n, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !n || !salt || !hash) return false;
  try {
    const want = Buffer.from(hash, "base64");
    const got = await scrypt(pin, Buffer.from(salt, "base64"), want.length, { N: Number(n), r: 8, p: 1 });
    return got.length === want.length && timingSafeEqual(got, want);
  } catch {
    return false;
  }
}
