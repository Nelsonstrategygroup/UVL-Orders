// Which order week a voice tool means: "current" (or "this"), "next",
// "last", an INV number ("3006", "INV 3006"), or a packing Monday
// ("2026-12-14"). Weeks are named by their packing Monday (lib/dates.ts).
// Pure: the INV lookup is passed in.

import { addDays, currentWeek, isISODate, packingMonday } from "@/lib/dates";

export type WeekRef = { ok: true; week: string } | { ok: false; message: string };

export function resolveWeek(raw: unknown, invToWeek: (inv: number) => string | null, now: Date = new Date()): WeekRef {
  const t = (typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw : "").trim().toLowerCase();
  const thisWeek = currentWeek(now);
  if (!t || /^(current|this|this week|now)$/.test(t)) return { ok: true, week: thisWeek };
  if (/^next( week)?$/.test(t)) return { ok: true, week: addDays(thisWeek, 7) };
  if (/^last( week)?$|^previous( week)?$/.test(t)) return { ok: true, week: addDays(thisWeek, -7) };
  const inv = t.match(/^(?:inv(?:oice)?\s*#?\s*)?(\d{3,6})$/);
  if (inv) {
    const week = invToWeek(Number(inv[1]));
    return week ? { ok: true, week } : { ok: false, message: `There's no week with INV ${inv[1]}.` };
  }
  if (isISODate(t)) return { ok: true, week: packingMonday(t) };
  return { ok: false, message: "Which week? Say this week, next week, last week, or the INV number." };
}
