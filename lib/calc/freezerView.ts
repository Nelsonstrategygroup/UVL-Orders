// What's in the freezer, as the Freezer page shows it (Lucas, 11/30/26):
// boxes, pounds, and the count where someone counted. A box's qty is not a
// count: a scanned box went in as 1 whatever was in it. The count is
// count_in_box, blank when nobody counted. Pure, for the page and the tests.
//
// Products packed together (Heart, Liver and Kidney: "HLK") are one row,
// because Packing packs them as one box.

import { fmt } from "./num";
import { unitWord } from "./units";

export type ViewProduct = {
  id: string;
  name: string;
  unit: string;
  sort: number;
  active: boolean;
  fresh_only: boolean;
  packed_with?: string | null;
  /** A case item: its stock is kept as this product, so it never has its own row. */
  case_of?: string | null;
};

export type ViewBox = {
  id: string;
  product_id: string;
  qty: number;
  qty_left: number;
  weight_lb: number | null;
  count_in_box: number | null;
  gtin: string | null;
  serial: string | null;
  lot: string | null;
  pack_date: string | null;
  added_on: string;
  reason: string;
  source: string;
  created_at: string;
};

export type FreezerRow = {
  /** A product id, or "group:HLK". */
  key: string;
  name: string;
  unit: string;
  productIds: string[];
  sort: number;
  /** Oldest first. */
  boxes: ViewBox[];
  totalLb: number;
  /** Boxes with no weight recorded. */
  noWeight: number;
  /** Null: sold by the pound (no count). */
  count: { known: number; uncounted: number } | null;
  /** What pending half and whole orders and order lines From freezer count on, in the product's unit. */
  held: number;
  /** Of that, order lines From freezer (12/11/26), and whose. */
  heldOrders?: number;
  heldFor?: string[];
  /** In the product's unit (lb for pound products); null when the count isn't known. */
  free: number | null;
  /** On the freezer log but not in any box ("Add or take out"), in the product's unit. */
  notInBox: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** The part of a box still in the freezer (a count-based take-out can take part of one). */
function share(b: ViewBox): number {
  return b.qty > 0 ? Math.min(1, b.qty_left / b.qty) : 1;
}

/** Pounds still in a box: for a pound product what's left; else its weight, less any part taken out. */
export function boxLb(b: ViewBox, unit: string): number | null {
  if (unit === "lb") return b.qty_left;
  return b.weight_lb == null ? null : r2(b.weight_lb * share(b));
}

/** How many are still in a box, if it was counted. */
export function boxCount(b: ViewBox): number | null {
  return b.count_in_box == null ? null : r2(b.count_in_box * share(b));
}

/**
 * Oldest first, the order boxes are pulled in (Lucas, 12/13/26): pack date (not recorded last),
 * then date in, then serial (none last), then when it was saved.
 */
export function byOldest(a: ViewBox, b: ViewBox): number {
  return (
    (a.pack_date ?? "9999").localeCompare(b.pack_date ?? "9999") ||
    a.added_on.localeCompare(b.added_on) ||
    (a.serial ?? "~").localeCompare(b.serial ?? "~") ||
    a.created_at.localeCompare(b.created_at)
  );
}

/** Whole days from the date in to today (both YYYY-MM-DD). */
export function daysIn(addedOn: string, today: string): number {
  const d = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
  return Math.max(0, Math.round((d(today) - d(addedOn)) / 86400000));
}

/** The row a product shows in: its own, or its packed-together group's. */
export function rowKey(p: Pick<ViewProduct, "id" | "packed_with">): string {
  const g = (p.packed_with ?? "").trim();
  return g ? `group:${g}` : p.id;
}

export function freezerRows(input: {
  products: ViewProduct[];
  /** Boxes still in the freezer (qty_left > 0). */
  boxes: ViewBox[];
  /** Pending half and whole orders' needs, by product. */
  need: Record<string, number>;
  /** The freezer log's on-hand, by product. */
  onHand: Record<string, number>;
  /** Every product the old table listed (active, not fresh only), even with nothing in. */
  showAll: boolean;
  /** Order lines From freezer not packed yet (lib/calc/fromFreezer.ts orderHolds). */
  orderHolds?: { productId: string; customer: string; qty: number }[];
}): FreezerRow[] {
  const byId = new Map(input.products.map((p) => [p.id, p]));
  const rows = new Map<string, FreezerRow>();
  const row = (p: ViewProduct): FreezerRow => {
    const key = rowKey(p);
    let r = rows.get(key);
    if (!r) {
      const group = key.startsWith("group:") ? key.slice(6) : null;
      const members = group ? input.products.filter((x) => rowKey(x) === key).sort((a, b) => a.sort - b.sort) : [p];
      r = {
        key,
        name: group ? `${group} (${members.map((m) => m.name).join(", ")})` : p.name,
        unit: members[0].unit,
        productIds: members.map((m) => m.id),
        sort: members[0].sort,
        boxes: [],
        totalLb: 0,
        noWeight: 0,
        count: members[0].unit === "lb" ? null : { known: 0, uncounted: 0 },
        held: 0,
        free: null,
        notInBox: 0,
      };
      rows.set(key, r);
    }
    return r;
  };

  const inBoxes: Record<string, number> = {};
  for (const b of input.boxes) {
    if (b.qty_left <= 0) continue;
    const p = byId.get(b.product_id);
    if (!p) continue;
    const r = row(p);
    r.boxes.push(b);
    const lb = boxLb(b, p.unit);
    if (lb == null) r.noWeight++;
    else r.totalLb = r2(r.totalLb + lb);
    if (r.count) {
      const c = boxCount(b);
      if (c == null) r.count.uncounted++;
      else r.count.known = r2(r.count.known + c);
    }
    inBoxes[b.product_id] = r3((inBoxes[b.product_id] ?? 0) + b.qty_left);
  }
  const ordersHold: Record<string, number> = {};
  const holdFor: Record<string, string[]> = {};
  for (const h of input.orderHolds ?? []) {
    ordersHold[h.productId] = r3((ordersHold[h.productId] ?? 0) + h.qty);
    (holdFor[h.productId] ??= []).push(h.customer);
  }
  for (const p of input.products) {
    const fromOrders = ordersHold[p.id] ?? 0;
    const held = (input.need[p.id] ?? 0) + fromOrders;
    const loose = r3((input.onHand[p.id] ?? 0) - (inBoxes[p.id] ?? 0));
    const listed = input.showAll && p.active && !p.fresh_only && !p.case_of;
    if (!held && !loose && !listed && !rows.has(rowKey(p))) continue;
    const r = row(p);
    r.held = r3(r.held + held);
    if (fromOrders) {
      r.heldOrders = r3((r.heldOrders ?? 0) + fromOrders);
      r.heldFor = [...new Set([...(r.heldFor ?? []), ...(holdFor[p.id] ?? [])])];
    }
    r.notInBox = r3(r.notInBox + loose);
  }
  for (const r of rows.values()) {
    r.boxes.sort(byOldest);
    if (!r.count) r.free = r3(r.totalLb + r.notInBox - r.held);
    else if (r.count.uncounted === 0) r.free = r3(r.count.known + r.notInBox - r.held);
    else r.free = null;
  }
  return [...rows.values()].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
}

export function freezerTotals(rows: FreezerRow[]): { boxes: number; lb: number; noWeight: number } {
  return rows.reduce(
    (t, r) => ({ boxes: t.boxes + r.boxes.length, lb: r2(t.lb + r.totalLb), noWeight: t.noWeight + r.noWeight }),
    { boxes: 0, lb: 0, noWeight: 0 },
  );
}

/** "pcs", "packs". */
export const countWord = (unit: string, n = 2) => (unit === "each" ? (n === 1 ? "pc" : "pcs") : unitWord(unit, n));

const boxes = (n: number) => `${n} ${n === 1 ? "box" : "boxes"}`;

/** The Count cell: "24 pcs", "24 pcs + 2 boxes not counted", "Not counted", or "" for a pound product. */
export function countText(r: FreezerRow): string {
  if (!r.count || !r.boxes.length) return "";
  const { known, uncounted } = r.count;
  if (uncounted === r.boxes.length) return "Not counted";
  const k = `${fmt(known)} ${countWord(r.unit, known)}`;
  return uncounted ? `${k} + ${boxes(uncounted)} not counted` : k;
}

/** Held and Free, in the count's unit (lb for pound products). Free says so when the count isn't known. */
export function heldText(r: FreezerRow): string {
  return r.held ? `${fmt(r.held)} ${countWord(r.unit, r.held)}` : "";
}
export function freeText(r: FreezerRow): string {
  if (r.free != null) return `${fmt(r.free)} ${countWord(r.unit, r.free)}`;
  // Some boxes counted, some not (12/13/26): what the counted ones leave free is the least there is.
  const uncounted = r.count?.uncounted ?? r.boxes.length;
  const atLeast = r.count ? r3(r.count.known + r.notInBox - r.held) : 0;
  if (atLeast > 0) return `at least ${fmt(atLeast)} ${countWord(r.unit, atLeast)} (${boxes(uncounted)} not counted)`;
  // None counted (or holds use up the counted ones): free by boxes, saying so.
  return r.held ? `Count unknown (${boxes(uncounted)} not counted)` : boxes(r.boxes.length);
}

/** How a box got into the freezer, in words. */
export const HOW_WORD: Record<string, string> = {
  added_manually: "Added manually",
  found: "Found in freezer",
  put_away: "Put away outside packing",
  leftover: "Leftover from packing",
  stock_in: "Stock-in count",
  returned: "Returned to inventory",
  other: "Other",
};

/** A typed-in line with more than one box's worth in it (the "several boxes" Ground Lamb line): can be split. */
export function isBulkLine(b: Pick<ViewBox, "serial" | "qty" | "qty_left" | "count_in_box">): boolean {
  return !b.serial && b.qty_left === b.qty && (b.count_in_box ?? b.qty) > 1;
}
