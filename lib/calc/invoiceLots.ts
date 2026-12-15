// Lot numbers on an invoice (12/15/26, Raven via Lucas; SPEC 15).
//
// Each week has a standard lot: the one an admin typed, else the lot on the
// most boxes packed that week. The invoice header prints it when at least one
// box on the invoice is from it; when none is, the invoice's own most common
// lot. Lines print no lot, except the lots on that line that differ from the
// header ("Lot 111526"): freezer stock, a carry-over, a different kill.
//
// A customer can have instead every line list all its lots, or no lots at
// all. Invoices finalized before 12/15/26 kept no lot setting: they print the
// old way (one lot in the header when every box shares it, else each line's).
//
// Box lots themselves, scanning, manifests, packing lists and cut sheets
// don't change: this is only how an invoice prints them.

export type LotMode = "header" | "every_line" | "none";
/** "legacy": how invoices printed before 12/15/26. Never chosen in Setup. */
export type LotRule = LotMode | "legacy";

export const LOT_MODE_LABEL: Record<LotMode, string> = {
  header: "Header, lines only when different",
  every_line: "Every line",
  none: "None",
};

export type InvoiceLots = { header: string; byLine: Map<string, string[]> };

type LotBox = { lot: string | null; pack_date?: string | null };

const lotOf = (b: LotBox) => (b.lot ?? "").trim();
const byNumber = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/**
 * The lot on the most boxes. A tie: the lot packed most recently, then the
 * first in plain text order. No lots: "". The same rule as week_auto_lot()
 * in the database, which keeps the standard lot on a finalized invoice.
 */
export function mostCommonLot(boxes: LotBox[]): string {
  const tally = new Map<string, { n: number; last: string }>();
  for (const b of boxes) {
    const lot = lotOf(b);
    if (!lot) continue;
    const t = tally.get(lot) ?? { n: 0, last: "" };
    t.n += 1;
    if ((b.pack_date ?? "") > t.last) t.last = b.pack_date ?? "";
    tally.set(lot, t);
  }
  let best = "";
  let bt = { n: 0, last: "" };
  for (const [lot, t] of tally) {
    if (t.n > bt.n || (t.n === bt.n && (t.last > bt.last || (t.last === bt.last && lot < best)))) {
      best = lot;
      bt = t;
    }
  }
  return best;
}

/** The week's standard lot: the typed one, else the lot on the most boxes on the week's orders. */
export function weekStandardLot(typed: string | null | undefined, weekBoxes: LotBox[]): { lot: string; typed: boolean } {
  const t = (typed ?? "").trim();
  if (t) return { lot: t, typed: true };
  return { lot: mostCommonLot(weekBoxes), typed: false };
}

/** How many of the week's boxes carry each lot, most first: for the week's lot note. */
export function lotCounts(boxes: LotBox[]): { lot: string; boxes: number }[] {
  const n = new Map<string, number>();
  for (const b of boxes) {
    const lot = lotOf(b);
    if (lot) n.set(lot, (n.get(lot) ?? 0) + 1);
  }
  return [...n.entries()].map(([lot, boxes]) => ({ lot, boxes })).sort((a, b) => b.boxes - a.boxes || byNumber(a.lot, b.lot));
}

/**
 * The lot in the header and the lots printed on each line (by line id).
 * Only product lines (packed, or from the freezer) have boxes and so lots.
 */
export function invoiceLots(
  lines: { id: string; kind: string; product_id: string | null }[],
  boxes: { product_id: string; lot: string | null; pack_date?: string | null }[],
  lead: (productId: string) => string,
  rule: LotRule,
  standardLot: string,
): InvoiceLots {
  if (rule === "none") return { header: "", byLine: new Map() };
  const lineBoxes = new Map<string, LotBox[]>();
  for (const l of lines) {
    if ((l.kind !== "packed" && l.kind !== "inventory") || !l.product_id) continue;
    const pid = l.product_id;
    lineBoxes.set(
      l.id,
      boxes.filter((b) => lead(b.product_id) === pid),
    );
  }
  const lotsOn = (list: LotBox[]) => [...new Set(list.map(lotOf).filter(Boolean))].sort(byNumber);
  const all = [...lineBoxes.values()].flat();

  if (rule === "legacy") {
    const every = lotsOn(all);
    const byLine = new Map<string, string[]>();
    if (every.length > 1)
      for (const [id, list] of lineBoxes) {
        const lots = lotsOn(list);
        if (lots.length) byLine.set(id, lots);
      }
    return { header: every.length === 1 ? every[0] : "", byLine };
  }

  const std = standardLot.trim();
  // No standard lot (nothing scanned that week): no header lot.
  const header = !std ? "" : all.some((b) => lotOf(b) === std) ? std : mostCommonLot(all);
  const byLine = new Map<string, string[]>();
  for (const [id, list] of lineBoxes) {
    const lots = lotsOn(list).filter((x) => rule === "every_line" || x !== header);
    if (lots.length) byLine.set(id, lots);
  }
  return { header, byLine };
}
