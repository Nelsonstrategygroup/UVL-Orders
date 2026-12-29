// A label read on one scanning page and opened on another (12/29/26): Scan a
// box hands it to Scan boxes (Pack for an order), and Scan boxes hands it back
// (Not for an order). On this phone only, used once, and only right away.

import type { ScanMode } from "@/components/freezer/FreezerScanner";

export type Handoff = { raw: string; mode: ScanMode; at: number };
const KEY = { pack: "uvl-handoff-pack", box: "uvl-handoff-box" };
const FRESH_MS = 60_000;

export function handOver(to: keyof typeof KEY, raw: string, mode: ScanMode) {
  try {
    sessionStorage.setItem(KEY[to], JSON.stringify({ raw, mode, at: Date.now() } satisfies Handoff));
  } catch {
    // Storage off: the page opens and the box is scanned again.
  }
}

export function takeOver(from: keyof typeof KEY): Handoff | null {
  try {
    const v = sessionStorage.getItem(KEY[from]);
    sessionStorage.removeItem(KEY[from]);
    const h = v ? (JSON.parse(v) as Handoff) : null;
    return h && Date.now() - h.at < FRESH_MS ? h : null;
  } catch {
    return null;
  }
}
