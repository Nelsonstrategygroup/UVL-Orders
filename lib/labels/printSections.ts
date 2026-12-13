// How a box label print lays out on sheets. By category (Kathy, 11/29/26),
// and freezer labels never on a sheet with fresh ones (Lucas, 12/13/26).

import { FROM_FREEZER } from "@/lib/calc/fromFreezer";
import type { SheetSection } from "./avery5963";

type Row = { category: string; fromFreezer?: boolean };

/** Rows in report order as runs of one category each: "Legs" 12, "Loins" 3. */
export function categoryRuns(rows: { category: string }[]): SheetSection[] {
  const runs: SheetSection[] = [];
  for (const r of rows) {
    const last = runs[runs.length - 1];
    if (last && last.name === r.category) last.count++;
    else runs.push({ name: r.category, count: 1 });
  }
  return runs;
}

/**
 * No freezer labels: by category when `bySheet`, else continuous from `start` (undefined).
 * With freezer labels: the fresh ones as before, then the freezer ones all together from a new
 * sheet, not split by category, so few labels go to waste (Lucas, 12/13/26). With only freezer
 * labels and not by sheet, they start at `start`.
 */
export function printSections(rows: Row[], bySheet: boolean, start: number): SheetSection[] | undefined {
  const fresh = rows.filter((r) => !r.fromFreezer);
  const frozen = rows.filter((r) => r.fromFreezer);
  if (!frozen.length) return bySheet ? categoryRuns(fresh) : undefined;
  const freshSecs: SheetSection[] = bySheet ? categoryRuns(fresh) : fresh.length ? [{ name: "", count: fresh.length, start }] : [];
  const frozenSecs: SheetSection[] = [{ name: FROM_FREEZER, count: frozen.length, ...(fresh.length || bySheet ? {} : { start }) }];
  return [...freshSecs, ...frozenSecs];
}
