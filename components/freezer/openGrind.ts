"use client";

// The grind going on now, kept on this phone for the day (Scan a box, 12/29/26).

import { grindStillOpen, type OpenGrind } from "@/lib/calc/boxStatus";
import { todayISO } from "@/lib/dates";

const KEY = "uvl-open-grind";

export function readGrind(): OpenGrind | null {
  try {
    const v = typeof window === "undefined" ? null : localStorage.getItem(KEY);
    return grindStillOpen(v ? (JSON.parse(v) as OpenGrind) : null, todayISO());
  } catch {
    return null;
  }
}

export function keepGrind(g: OpenGrind | null) {
  try {
    if (g) localStorage.setItem(KEY, JSON.stringify(g));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage off: it lasts until the page is closed.
  }
}
