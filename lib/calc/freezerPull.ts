// Freezer pulls (Lucas, 12/13/26): which freezer box each From freezer label
// says to pull, oldest first, so the oldest stock goes out first.
//
// - Oldest: pack date, then date in, then serial; no pack date sorts last.
// - Each line (order + product) takes the oldest free boxes until what it
//   needs from the freezer is covered. A box covers what's in it: pounds for
//   a pound product, the count for a piece product. A box nobody counted
//   covers the rest of the line (the best we can until boxes are counted).
// - Once labels or the pick list print, the boxes are saved (freezer_pulls)
//   and kept: reprints show the same boxes. A saved box that left the freezer
//   some other way ("gone") is replaced by the next oldest, and the line is
//   marked changed.
// - Not enough in the freezer: what's left over is the line's shortfall.
// Pure, for the labels, the pick list and Scan boxes.

import { fmt, num } from "./num";

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** A box in the freezer, as the pulls need it (freezer_boxes). */
export type PullBox = {
  id: string;
  product_id: string;
  gtin: string | null;
  serial: string | null;
  lot: string | null;
  pack_date: string | null;
  added_on: string;
  weight_lb: number | null;
  /** In the product's own unit. */
  qty: number;
  qty_left: number;
  /** Pieces or packs in the box when someone counted; null: not counted. */
  count_in_box: number | null;
};

/** A saved pull (freezer_pulls_for_week): the line, its box as it is now, and whether it left the freezer some other way. */
export type SavedPull = { order_id: string; product_id: string; box_id: string; position: number; gone: boolean; box: PullBox };

/** One line that needs boxes from the freezer: `need` in the product's own unit. */
export type PullLine = { orderId: string; productId: string; customer: string; need: number; /** The product its freezer stock is kept as (a case line: its pack item); `need` is in that product's unit. */ stockId?: string };

export type Pull = { box: PullBox; /** How much of the line this box covers, in the product's unit. */ covers: number; /** Nobody counted what's in it. */ uncounted: boolean };

export type LinePull = {
  pulls: Pull[];
  /** Not in the freezer, in the product's unit; 0 when covered. */
  short: number;
  /** A box saved for this line left the freezer, so another took its place. */
  changed: boolean;
};

export const lineKey = (orderId: string, productId: string) => `${orderId}|${productId}`;

/** Oldest first: pack date (none last), then date in, then serial (none last), then id. */
export function byPullOrder(a: PullBox, b: PullBox): number {
  return (
    (a.pack_date ?? "9999").localeCompare(b.pack_date ?? "9999") ||
    a.added_on.localeCompare(b.added_on) ||
    (a.serial ?? "￿").localeCompare(b.serial ?? "￿") ||
    a.id.localeCompare(b.id)
  );
}

/** What's in a box, in the product's unit; null when it's a piece product nobody counted. */
export function boxContents(b: PullBox, unit: string): number | null {
  if (unit === "lb") return r3(num(b.qty_left));
  if (b.count_in_box == null) return null;
  const share = num(b.qty) > 0 ? num(b.qty_left) / num(b.qty) : 1;
  return r3(num(b.count_in_box) * share);
}

/**
 * The boxes for each line, in the order given (the labels' order: first come,
 * first served after the saved boxes). `inFreezer`: boxes with something left.
 * `unitOf`: each product's own unit.
 */
export function assignPulls(lines: PullLine[], inFreezer: PullBox[], saved: SavedPull[], unitOf: (productId: string) => string): Map<string, LinePull> {
  const out = new Map<string, LinePull>();
  const used = new Set<string>();
  const covered = new Map<string, number>();
  const take = (lp: LinePull, key: string, need: number, box: PullBox, unit: string) => {
    const have = covered.get(key) ?? 0;
    const c = boxContents(box, unit);
    const covers = c == null ? r3(need - have) : Math.min(c, r3(need - have));
    if (!(covers > 0)) return;
    lp.pulls.push({ box, covers, uncounted: c == null });
    used.add(box.id);
    covered.set(key, r3(have + covers));
  };

  // Saved boxes first, in their order, as long as the line still needs them.
  for (const l of lines) {
    const key = lineKey(l.orderId, l.productId);
    const stockId = l.stockId ?? l.productId;
    const unit = unitOf(stockId);
    const lp: LinePull = { pulls: [], short: 0, changed: false };
    out.set(key, lp);
    const mine = saved.filter((s) => s.order_id === l.orderId && s.product_id === l.productId).sort((a, b) => a.position - b.position);
    for (const s of mine) {
      if (s.gone || s.box.product_id !== stockId || used.has(s.box_id)) {
        lp.changed = true;
        continue;
      }
      // Packed on this order already (out of the freezer, not gone): what was in it.
      const b = num(s.box.qty_left) > 0 ? s.box : { ...s.box, qty_left: s.box.qty };
      if ((covered.get(key) ?? 0) < l.need) take(lp, key, l.need, b, unit);
    }
  }

  // Then the oldest free boxes, line by line.
  const oldest = [...inFreezer].filter((b) => num(b.qty_left) > 0).sort(byPullOrder);
  for (const l of lines) {
    const key = lineKey(l.orderId, l.productId);
    const stockId = l.stockId ?? l.productId;
    const unit = unitOf(stockId);
    const lp = out.get(key)!;
    for (const b of oldest) {
      if ((covered.get(key) ?? 0) >= l.need - 1e-9) break;
      if (b.product_id !== stockId || used.has(b.id)) continue;
      take(lp, key, l.need, b, unit);
    }
    lp.short = Math.max(0, r3(l.need - (covered.get(key) ?? 0)));
  }
  return out;
}

/** "12/7/26" */
export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return `${m}/${d}/${String(y).slice(2)}`;
}

/**
 * The box line on a freezer label: "Pull 2629210156 · packed 10/19/26 · lot 111326".
 * Only what we have: no serial, "Pull from freezer"; no pack date or lot, left off.
 */
export function pullText(b: Pick<PullBox, "serial" | "pack_date" | "lot">): string {
  const bits = [b.serial ? `Pull ${b.serial}` : "Pull from freezer"];
  if (b.pack_date) bits.push(`packed ${shortDate(b.pack_date)}`);
  if (b.lot?.trim()) bits.push(`lot ${b.lot.trim()}`);
  return bits.join(" · ");
}

/** "Short: 4 racks not in freezer" (an amount, since uncounted boxes can't say how many boxes). */
export function shortText(n: number, unitWords: string): string {
  return `Short: ${fmt(n)}${unitWords ? ` ${unitWords}` : ""} not in freezer`;
}

/** The saved form of a week's pulls, for save_freezer_pulls: each line's box ids in order. */
export function pullsToSave(pulls: Map<string, LinePull>): { order_id: string; product_id: string; box_ids: string[] }[] {
  return [...pulls.entries()].map(([key, lp]) => {
    const [order_id, product_id] = key.split("|");
    return { order_id, product_id, box_ids: lp.pulls.map((p) => p.box.id) };
  });
}
