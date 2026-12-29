// Scan a box (Lucas, 12/29/26; SPEC 34): what the app knows about the label
// that was just scanned, and so what can be done with it. Pure, so it works on
// the phone with no signal. Reading a label never saves anything.

import { pacificDate } from "../dates";
import { hasShipped, type ReturnableBox } from "./boxReturn";
import type { Hold } from "./fromFreezer";
import { byOldest, type ViewBox } from "./freezerView";
import type { FreezerBoxRow, HeldBox } from "../db/freezer";

/** A take-out that still stands (not put back), with the box it took. */
export type TakenBox = {
  id: string;
  client_id: string | null;
  reason: string;
  note: string;
  qty: number;
  taken_on: string;
  created_at: string;
  /** Who took it out. */
  by: string;
  packing_weight_id: string | null;
  half_whole_order_id: string | null;
  /** Taken out by count (Add or take out). */
  source_log_id: string | null;
  grind_id: string | null;
  /** What it was pulled to go into. */
  into: string | null;
  box: FreezerBoxRow;
};

/** A box in Not assigned on Packing. */
export type LooseBox = {
  weightId: string;
  clientId: string | null;
  gtin: string;
  serial: string;
  productId: string;
  weight: number;
  lot: string | null;
  packDate: string | null;
  caseNo: string | null;
  week: string;
  at: string;
};

export type BoxRecords = {
  /** In the freezer. */
  boxes: FreezerBoxRow[];
  takes: TakenBox[];
  /** Packed for a store, and not come back. */
  held: HeldBox[];
  loose: LooseBox[];
};

export type BoxStatus =
  | { kind: "in"; box: FreezerBoxRow }
  | { kind: "out"; take: TakenBox }
  | { kind: "sold"; take: TakenBox }
  /** A half or whole order, or by count: changed where it was made. */
  | { kind: "fixed"; take: TakenBox }
  | { kind: "packed"; box: HeldBox }
  | { kind: "shipped"; box: HeldBox; back: ReturnableBox }
  | { kind: "loose"; box: LooseBox; take: TakenBox | null }
  | { kind: "none" };

const same = (a: { gtin: string | null; serial: string | null }, gtin: string, serial: string) => a.gtin === gtin && a.serial === serial;

/** A held box with everything the return card needs; null on a phone's older copy. */
export function returnable(h: HeldBox): ReturnableBox | null {
  if (!h.weightId || !h.productId || !h.weight || !h.at) return null;
  return {
    weightId: h.weightId,
    productId: h.productId,
    gtin: h.gtin,
    serial: h.serial,
    weight: h.weight,
    lot: h.lot ?? null,
    packDate: h.packDate ?? null,
    customer: h.customer,
    week: h.week_id,
    at: h.at,
  };
}

/** Where a label's box is. More than one record: in the freezer wins, then a packing box that hasn't come back, then the latest take-out. */
export function boxStatus(label: { gtin: string; serial: string | null }, rec: BoxRecords, today: string): BoxStatus {
  const { gtin, serial } = label;
  if (!serial) return { kind: "none" };
  const inNow = rec.boxes.find((b) => same(b, gtin, serial) && b.qty_left > 0);
  if (inNow) return { kind: "in", box: inNow };
  const take = lastTake(rec.takes, gtin, serial);
  const held = rec.held.find((h) => same(h, gtin, serial));
  if (held) {
    const back = returnable(held);
    return back && hasShipped(back.at, today) ? { kind: "shipped", box: held, back } : { kind: "packed", box: held };
  }
  const loose = rec.loose.find((b) => same(b, gtin, serial));
  if (loose) return { kind: "loose", box: loose, take: take && (take.packing_weight_id === loose.weightId || take.reason !== "packed") ? take : null };
  if (!take || take.reason === "packed") return { kind: "none" };
  if (take.reason === "half_whole" || take.source_log_id) return { kind: "fixed", take };
  return { kind: take.reason === "sold" ? "sold" : "out", take };
}

/** The newest take-out of this label's box that still stands. */
export function lastTake(takes: TakenBox[], gtin: string, serial: string): TakenBox | null {
  return takes.filter((t) => same(t.box, gtin, serial)).sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
}

/** "for Ground Lamb", "to McClendon's", "(note)": what comes after "Taken out Mon, Dec 28 by Chris". */
export function takeWhy(t: Pick<TakenBox, "reason" | "note" | "into">): string {
  const note = t.note.trim();
  switch (t.reason) {
    case "combined":
      return ` for ${t.into ?? "grinding"}`;
    case "used":
      return note ? ` for ${note}` : " as used";
    case "discarded":
      return ` as discarded${note ? ` (${note})` : ""}`;
    case "not_found":
      return " as not found in a freezer count";
    default:
      return note ? ` (${note})` : "";
  }
}

// ---------------------------------------------------------------------------
// Grind or combine
// ---------------------------------------------------------------------------

/** What boxes usually go into. Anything else is typed. */
export const GRIND_INTO = ["Ground Lamb", "Le Trim", "Stew Meat", "Organ Grind"] as const;

/** A freezer box the labels name for an order line (freezer_pulls), this week or later. */
export type PulledBox = { box_id: string; order_id: string; product_id: string; customer: string };

/**
 * Who this box is set aside for, if anyone. named: a From freezer label names
 * this very box and its line still needs one. Else: its product is held for
 * orders with none to spare (or it can't be told, because boxes weren't counted).
 */
export function setAsideFor(
  box: FreezerBoxRow,
  x: { boxes: FreezerBoxRow[]; pulls: PulledBox[]; holds: Hold[]; needs: Record<string, number>; onHand: Record<string, number>; unit: string },
): { who: string; named: boolean } | null {
  const holds = x.holds.filter((h) => h.productId === box.product_id && h.qty > 0);
  const pull = x.pulls.find((p) => p.box_id === box.id && x.holds.some((h) => h.orderId === p.order_id && h.qty > 0));
  if (pull) return { who: pull.customer, named: true };
  const need = x.needs[box.product_id] ?? 0;
  const held = need + holds.reduce((s, h) => s + h.qty, 0);
  if (!(held > 0)) return null;
  const mine = x.boxes.filter((b) => b.product_id === box.product_id && b.qty_left > 0);
  const counted = x.unit === "lb" || mine.every((b) => b.count_in_box != null);
  if (counted && (x.onHand[box.product_id] ?? 0) - held - box.qty_left >= 0) return null;
  const who = [...new Set(holds.map((h) => h.customer))];
  if (need > 0) who.push(who.length ? "half and whole orders" : "a half or whole order");
  return { who: who.join(", "), named: false };
}

/** Who holds this product's stock, for the card. */
export function heldFor(productId: string, holds: Hold[], needs: Record<string, number>): string[] {
  const who = [...new Set(holds.filter((h) => h.productId === productId && h.qty > 0).map((h) => h.customer))];
  if ((needs[productId] ?? 0) > 0) who.push("half and whole orders");
  return who;
}

/** The oldest box of this product in the freezer, when it's older than this one. */
export function olderBox(box: FreezerBoxRow, boxes: FreezerBoxRow[]): FreezerBoxRow | null {
  const first = boxes.filter((b) => b.product_id === box.product_id && b.id !== box.id && b.qty_left > 0).sort((a, b) => byOldest(a as ViewBox, b as ViewBox))[0];
  if (!first) return null;
  const day = (b: FreezerBoxRow) => b.pack_date ?? b.added_on;
  return day(first) < day(box) ? first : null;
}

/** Boxes and pounds still out for one grind. */
export function grindTotals(takes: TakenBox[], grindId: string): { boxes: TakenBox[]; lb: number; noWeight: number } {
  const boxes = takes.filter((t) => t.grind_id === grindId).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const lb = boxes.reduce((s, t) => s + (t.box.weight_lb ?? 0), 0);
  return { boxes, lb: Math.round(lb * 100) / 100, noWeight: boxes.filter((t) => t.box.weight_lb == null).length };
}

/** "2 boxes, 86.3 lb". */
export function grindText(g: { boxes: unknown[]; lb: number; noWeight?: number }): string {
  const n = g.boxes.length;
  return `${n} ${n === 1 ? "box" : "boxes"}, ${g.lb} lb${g.noWeight ? ` (${g.noWeight} not weighed)` : ""}`;
}

/** The grind going on now, on this phone. Only for the day it was started. */
export type OpenGrind = { id: string; into: string; note: string; day: string };
export const grindStillOpen = (g: OpenGrind | null, today: string): OpenGrind | null => (g && g.day === today ? g : null);

/** Taken out in the last 30 days: what the Freezer page lists. */
export const GRIND_DAYS = 30;

/** The day a take-out counts on, made on the phone. */
export const takenDay = (at: string): string => pacificDate(at);
