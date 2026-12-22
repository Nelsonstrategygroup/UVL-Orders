// Order lines filled from the freezer (Lucas, 12/10-11/26).
//
// Part (or all) of an order line can come out of the freezer. That part goes
// out with the order like any other (order sheets, box labels on their own
// "From freezer" sheet, Packing, the manifest, the invoice) but doesn't count
// toward the lamb count, the carcass balance or the cut sheet. It's a firm
// order even on an "Only if extra" line. It holds that freezer stock ("Held
// for orders" on Freezer) until a freezer box is packed on the line.
//
// Amounts are kept in the line's own unit (order_lines.freezer_qty), never
// more than the line; fresh is the rest. Pure, for the screens and the tests.

import { stockOf } from "./caseItems";
import { fmt, num } from "./num";
import type { Qty } from "./types";
import { toProductUnit, unitWord } from "./units";

const r3 = (n: number) => Math.round(n * 1000) / 1000;

type UnitProduct = { id?: string; case_of?: string | null; unit: string; lb_per_unit?: number | null; pieces_per_pack?: number | null };

/** The fresh part of a line: what was ordered less its freezer part, never below 0. */
export function freshPart(qty: number, freezer: number | null | undefined): number {
  return Math.max(0, r3(num(qty) - num(freezer ?? 0)));
}

/** The freezer part of a line, kept within the line (as the database does). */
export function freezerPart(qty: number, freezer: number | null | undefined): number {
  return Math.max(0, Math.min(num(qty), num(freezer ?? 0)));
}

/** An order as the freezer hold needs it. */
export type HoldOrder = {
  id: string;
  customer: string;
  lines: Qty;
  units?: Record<string, string>;
  freezer?: Qty;
};

/** One order's hold on a product. */
export type Hold = { orderId: string; productId: string; customer: string; qty: number };

/**
 * What the week's orders hold in the freezer, by product, in each product's
 * own unit: each line's freezer part, less what freezer boxes already packed
 * on that line took out (`packedFromFreezer`: order id -> product id -> qty
 * taken, in the freezer's amounts). Nothing held once it's packed. A case
 * line holds its pack item's stock (12/22/26): 1 case of 30 lb is 6 packs.
 */
export function orderHolds(
  orders: HoldOrder[],
  productById: Map<string, UnitProduct>,
  packedFromFreezer: Map<string, Qty> = new Map(),
): Hold[] {
  const out: Hold[] = [];
  for (const o of orders) {
    for (const [pid, fz] of Object.entries(o.freezer ?? {})) {
      const part = freezerPart(o.lines[pid] ?? 0, fz);
      if (!(part > 0)) continue;
      const p = productById.get(pid);
      const stock = stockOf(pid, productById as Map<string, UnitProduct & { id: string }>);
      const inUnit = (p ? toProductUnit(part, o.units?.[pid], p) : part) * stock.per;
      const left = r3(inUnit - num(packedFromFreezer.get(o.id)?.[pid] ?? 0));
      if (left > 0) out.push({ orderId: o.id, productId: stock.id, customer: o.customer, qty: left });
    }
  }
  return out;
}

/** Holds added up by product. */
export function holdTotals(holds: Hold[]): Qty {
  const out: Qty = {};
  for (const h of holds) out[h.productId] = r3((out[h.productId] ?? 0) + h.qty);
  return out;
}

/**
 * Asking for more than is free in the freezer (Lucas, 12/11/26): a warning,
 * allowed anyway, with the rest offered fresh. Amounts in the product's own
 * unit. `free` null: the count isn't known (boxes not counted), so it can't
 * be compared and only the boxes are shown.
 */
export type FreezerCheck =
  | { kind: "ok" }
  | { kind: "unknown" }
  | { kind: "short"; free: number; short: number };

export function checkFreezer(asked: number, free: number | null): FreezerCheck {
  if (!(asked > 0)) return { kind: "ok" };
  if (free == null) return { kind: "unknown" };
  const f = Math.max(0, r3(free));
  if (asked <= f + 1e-9) return { kind: "ok" };
  return { kind: "short", free: f, short: r3(asked - f) };
}

/** "2 cases", "45 lb", "6 packs", "3" (pieces): an amount in a unit. */
export function amountIn(n: number, unit: string): string {
  if (unit === "each") return fmt(n);
  return `${fmt(n)} ${unitWord(unit, n)}`;
}

/**
 * The cut sheet's line for each product with a freezer part (Lucas, 12/10/26),
 * so Kathy and Mohawk see it isn't missing:
 * "From freezer (not cut): Racks 2 cases (Emerson)". Customers in the order
 * given; amounts in each line's own unit, added up per unit.
 */
export function cutSheetFreezerLines(
  orders: { customer: string; lines: Qty; units?: Record<string, string>; freezer?: Qty }[],
  products: Map<string, { name: string; unit: string; sort: number }>,
): string[] {
  const by = new Map<string, { amounts: Map<string, number>; customers: string[] }>();
  for (const o of orders) {
    for (const [pid, fz] of Object.entries(o.freezer ?? {})) {
      const part = freezerPart(o.lines[pid] ?? 0, fz);
      if (!(part > 0)) continue;
      const unit = o.units?.[pid] ?? products.get(pid)?.unit ?? "each";
      const e = by.get(pid) ?? { amounts: new Map<string, number>(), customers: [] };
      e.amounts.set(unit, r3((e.amounts.get(unit) ?? 0) + part));
      if (!e.customers.includes(o.customer)) e.customers.push(o.customer);
      by.set(pid, e);
    }
  }
  return [...by.entries()]
    .sort(([a], [b]) => (products.get(a)?.sort ?? 0) - (products.get(b)?.sort ?? 0) || a.localeCompare(b))
    .map(([pid, e]) => {
      const amounts = [...e.amounts.entries()].map(([u, n]) => amountIn(n, u)).join(" + ");
      return `From freezer (not cut): ${products.get(pid)?.name ?? pid} ${amounts} (${e.customers.join(", ")})`;
    });
}

/** An order's lines without their freezer parts (fresh only), and the freezer parts on their own. */
export function splitLines(lines: Qty, freezer: Qty | undefined): { fresh: Qty; frozen: Qty } {
  const fresh: Qty = {};
  const frozen: Qty = {};
  for (const [pid, q] of Object.entries(lines)) {
    const fz = freezerPart(q, freezer?.[pid]);
    const f = freshPart(q, fz);
    if (f > 0) fresh[pid] = f;
    if (fz > 0) frozen[pid] = fz;
  }
  return { fresh, frozen };
}

/**
 * An amount in the product's own unit back in the unit a line was taken in
 * (the other way from toProductUnit): pieces to pounds by the weight per
 * piece, packs and pieces by the pack size. Unknown weight: unchanged.
 */
export function toLineUnit(n: number, lineUnit: string | undefined, p: UnitProduct): number {
  if (!lineUnit || lineUnit === p.unit) return n;
  const per = p.pieces_per_pack ?? 0;
  if (per > 0 && lineUnit === "pack" && p.unit === "each") return r3(n / per);
  if (per > 0 && lineUnit === "each" && p.unit === "pack") return r3(n * per);
  const w = p.lb_per_unit ?? 0;
  if (lineUnit === "lb") return w > 0 ? r3(n * w) : n;
  if (p.unit === "lb") return w > 0 ? r3(n / w) : n;
  return n;
}

/** The box label category freezer boxes print under, after every other (12/11/26; "Freezer pull" since 12/13/26). */
export const FROM_FREEZER = "Freezer pull";

/**
 * Packing's note on a line (12/11/26): how much is From freezer and how many
 * freezer boxes are packed on it, and a box on the "wrong" part (a fresh box
 * on a line all from the freezer, or a freezer box on an all-fresh line).
 * Allowed either way; the note is the record. Null for an all-fresh line with
 * no freezer box.
 */
export function packingFreezerNote(lineQty: number, freezer: number | undefined, unit: string, freezerBoxes: number, freshBoxes: number): string | null {
  const fz = freezerPart(lineQty, freezer);
  const boxWord = (n: number) => `${n} ${n === 1 ? "box" : "boxes"}`;
  if (!(fz > 0)) return freezerBoxes > 0 ? `${boxWord(freezerBoxes)} from the freezer on a fresh line` : null;
  const part = fz >= lineQty ? "All from freezer" : `From freezer: ${amountIn(fz, unit)}`;
  const bits = [part, `${boxWord(freezerBoxes)} from the freezer packed`];
  if (fz >= lineQty && freshBoxes > 0) bits.push(`${boxWord(freshBoxes)} fresh packed instead`);
  return bits.join(" · ");
}
