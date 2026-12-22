// The day's lot (Lucas, 12/21/26): typed once at the start of a packing day
// and used for every fresh box that day (lib/scan/flow.ts). It resets each
// morning, is shared by every phone, and works with no signal: each time it's
// set or changed is one row, and the one set last counts. Pure.

import { lotKey } from "./flow";

export type DayLotRow = {
  /** Made on the phone, so sending it twice saves it once. */
  id: string;
  /** The packing day, Pacific time. */
  day: string;
  lot: string;
  old_lot: string | null;
  set_at: string;
  /** Who set it; null while it's waiting on this phone. */
  by: string | null;
};

/** The day's rows, newest first, each once. */
export function dayLotLog(rows: DayLotRow[], day: string): DayLotRow[] {
  const seen = new Set<string>();
  return rows
    .filter((r) => r.day === day && !seen.has(r.id) && !!seen.add(r.id))
    .sort((a, b) => Date.parse(b.set_at) - Date.parse(a.set_at));
}

/** The lot for the day: the one set last. Null: nobody has typed it yet. */
export function currentDayLot(rows: DayLotRow[], day: string): DayLotRow | null {
  return dayLotLog(rows, day)[0] ?? null;
}

/** A new row to save. Always after the last one, even if this phone's clock runs slow. */
export function nextDayLot(rows: DayLotRow[], day: string, lot: string, id: string, now: Date = new Date()): DayLotRow {
  const last = currentDayLot(rows, day);
  const at = Math.max(now.getTime(), last ? Date.parse(last.set_at) + 1 : 0);
  return { id, day, lot, old_lot: last?.lot ?? null, set_at: new Date(at).toISOString(), by: null };
}

/**
 * A box about to take the day's lot, when the last box of the same barcode
 * packed today had another lot: that lot, to offer with one tap. On 12/21/26
 * three ground lamb boxes were lot 121626 on a 121826 day; without this the
 * second and third would take the day's lot with nobody noticing. A lot that
 * was the day's lot earlier (since changed) isn't offered.
 */
export function otherLotToday(
  box: { gtin: string; packDate: string | null },
  day: string,
  rows: DayLotRow[],
  lots: Map<string, string>,
  /** The last lot saved on this phone, by lotKey: newer than `lots`. */
  lastHere: Map<string, string>,
): string | null {
  if (box.packDate !== day) return null;
  const key = lotKey(box.gtin, box.packDate);
  const last = lastHere.get(key) ?? lots.get(key) ?? null;
  return last && !dayLotLog(rows, day).some((r) => r.lot === last) ? last : null;
}
