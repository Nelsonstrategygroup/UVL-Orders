// What happens after a box label is read (SPEC 11.3 to 11.5). Pure: the scan
// screen asks decideScan() what to do next and shows that.
//
// Order of checks:
//   1. The label must read (parseLabel); otherwise "scan again".
//   2. The same box (GTIN + serial) must not be recorded already.
//   3. The GTIN must be known; otherwise warn and offer a rescan first
//      (wrong label scanned, wrong label on the box, wrong box on the pallet).
//   4. The product should be on this customer's order; otherwise ask. (Not
//      when routing: the customer is suggested after the scan.)
//   5. Every box needs a lot (the day's lot: Lucas, 12/21/26). In this order:
//      a freezer box keeps the lot on its freezer record; the barcode's (AI 10);
//      one typed for this box only; packed today, the day's lot, asked for once;
//      packed another day, the lot remembered for the same GTIN + pack date;
//      or typed from the label.
//   6. A weight outside the product's normal range is a warning, never a block.

import { fmt } from "../calc/num";
import { niceDate } from "../dates";
import { boxKey, parseLabel, type Gs1Box } from "./gs1";

export type ScanProduct = { id: string; name: string; box_lb_min?: number | null; box_lb_max?: number | null };

export type ScanContext = {
  /** GTIN -> product id. */
  gtinMap: Map<string, string>;
  /** "GTIN|YYYY-MM-DD" -> lot. */
  lots: Map<string, string>;
  /** Today in Pacific time: a box packed today is fresh and uses the day's lot. */
  today: string;
  /** The day's lot; null until someone types it. */
  dayLot: string | null;
  /** Boxes in the freezer, by "GTIN:serial" -> the lot on the freezer record (null: none recorded). */
  freezerLots?: Map<string, string | null>;
  /** Boxes already recorded or waiting to upload: "GTIN:serial" -> who has it. */
  known: Map<string, string>;
  /** Labels used in earlier weeks: "GTIN:serial" -> "Emerson, packing Mon Nov 9". The server would refuse them. */
  usedBefore?: Map<string, string>;
  /** Product ids on the chosen customer's order; null when the app suggests the customer after the scan (routing). */
  onOrder: Set<string> | null;
  products: Map<string, ScanProduct>;
};

export type ScanStep =
  | { kind: "misread"; message: string }
  | { kind: "duplicate"; message: string; box: Gs1Box }
  | { kind: "used-before"; message: string; box: Gs1Box }
  | { kind: "unknown-gtin"; message: string; box: Gs1Box }
  | { kind: "off-order"; message: string; box: Gs1Box; productId: string }
  | { kind: "need-lot"; message: string; box: Gs1Box; productId: string }
  | { kind: "need-day-lot"; message: string; box: Gs1Box; productId: string }
  | { kind: "ready"; box: Gs1Box; productId: string; lot: string; lotFrom: LotFrom; warnings: string[] };

/** Where a box's lot came from. */
export type LotFrom = "freezer" | "label" | "typed" | "day" | "known";

export const lotKey = (gtin: string, packDate: string | null) => `${gtin}|${packDate ?? ""}`;

/** A lot typed from the label: 6 digits. */
export const LOT_PATTERN = /^\d{6}$/;

/** The lot for a box, as far as it's known without asking (the order is at the top of this file). */
export function lotFor(
  box: Pick<Gs1Box, "gtin" | "serial" | "packDate" | "lot">,
  ctx: Pick<ScanContext, "lots" | "today" | "dayLot" | "freezerLots">,
  typed?: string,
): { lot: string; from: LotFrom } | null {
  const inFreezer = box.serial ? ctx.freezerLots?.get(`${box.gtin}:${box.serial}`) : undefined;
  if (inFreezer) return { lot: inFreezer, from: "freezer" };
  if (box.lot) return { lot: box.lot, from: "label" };
  const t = typed?.trim();
  if (t && LOT_PATTERN.test(t)) return { lot: t, from: "typed" };
  if (isFresh(box, ctx)) return ctx.dayLot ? { lot: ctx.dayLot, from: "day" } : null;
  const known = ctx.lots.get(lotKey(box.gtin, box.packDate));
  return known ? { lot: known, from: "known" } : null;
}

/** Packed today. Every fresh box since scanning began had that day's pack date (checked 12/21/26). */
export const isFresh = (box: Pick<Gs1Box, "packDate">, ctx: Pick<ScanContext, "today">) => box.packDate === ctx.today;

/** The warning for a weight outside the product's normal box range, or null. */
export function weightWarning(weightLb: number | null, p: ScanProduct | undefined): string | null {
  if (weightLb == null || !p) return null;
  const lo = p.box_lb_min ?? null;
  const hi = p.box_lb_max ?? null;
  if (lo != null && weightLb < lo) return `${fmt(weightLb)} lb is light for ${p.name} (usually ${fmt(lo)} to ${fmt(hi ?? lo)} lb). Check the box.`;
  if (hi != null && weightLb > hi) return `${fmt(weightLb)} lb is heavy for ${p.name} (usually ${fmt(lo ?? hi)} to ${fmt(hi)} lb). Check the box.`;
  return null;
}

/**
 * The next step for a scan. `answers` carries what the packer already said
 * for this box: that it's right to add it to this order, the product chosen
 * for an unknown GTIN, and a typed lot.
 */
export function decideScan(
  raw: string | Gs1Box,
  ctx: ScanContext,
  answers: { addOffOrder?: boolean; productId?: string; lot?: string } = {},
): ScanStep {
  let box: Gs1Box;
  if (typeof raw === "string") {
    const r = parseLabel(raw);
    if (!r.ok) return { kind: "misread", message: r.message };
    box = r.box;
  } else box = raw;

  const key = boxKey(box);
  const who = key ? ctx.known.get(key) : undefined;
  if (who !== undefined)
    return { kind: "duplicate", message: `This box is already scanned${who ? ` for ${who}` : ""}. Don't pack it twice.`, box };
  const earlier = key ? ctx.usedBefore?.get(key) : undefined;
  if (earlier) return { kind: "used-before", message: `This label was already used for ${earlier}. This scan was not saved.`, box };

  const productId = ctx.gtinMap.get(box.gtin) ?? answers.productId;
  if (!productId)
    return {
      kind: "unknown-gtin",
      message: "This product isn't known. Check that the label belongs on this box and the box belongs on this pallet, then scan again.",
      box,
    };
  const product = ctx.products.get(productId);
  const name = product?.name ?? "This product";

  if (ctx.onOrder && !ctx.onOrder.has(productId) && !answers.addOffOrder)
    return { kind: "off-order", message: `${name} isn't on this customer's order.`, box, productId };

  const found = lotFor(box, ctx, answers.lot);
  if (!found && isFresh(box, ctx))
    return { kind: "need-day-lot", message: "What's today's lot? Type the 6 digits printed on the label.", box, productId };
  if (!found)
    return {
      kind: "need-lot",
      message: `${box.packDate ? `This box was packed ${niceDate(box.packDate)}, not today. ` : ""}Type the 6-digit lot printed on the ${name} label.`,
      box,
      productId,
    };
  const { lot, from: lotFrom } = found;

  const warnings: string[] = [];
  const w = weightWarning(box.weightLb, product);
  if (w) warnings.push(w);
  if (box.weightLb == null) warnings.push("The label has no weight.");
  return { kind: "ready", box, productId, lot, lotFrom, warnings };
}
