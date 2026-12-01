// A freezer box scanned on Scan boxes (Lucas, 11/30/26). Pure, so it works on
// the phone with no signal.
//
// - The label is a box in the freezer (same GTIN and serial): it comes out of
//   the freezer when it's saved to a store, like a fresh box. It can't be
//   saved as Unassigned; "Leave it in the freezer" saves nothing.
// - The label isn't in the freezer, but a box typed in with no label is the
//   same product (or packed together: HLK) and lot: ask "Is this the 39.85
//   lb Racks box from the freezer?", closest weight first.
// - The chosen store's order doesn't have the product: ask "This box is from
//   the freezer. Add it to [customer]'s order?" Yes packs it there (no order
//   line is made up: the invoice bills the box by its weight, "not on the
//   order"). No leaves it in the freezer.

import { rowKey } from "./freezerView";

export type ScanFreezerBox = {
  id: string;
  product_id: string;
  gtin: string | null;
  serial: string | null;
  lot: string | null;
  weight_lb: number | null;
  count_in_box: number | null;
  added_on: string;
};

type Prod = { id: string; packed_with?: string | null };

/** The freezer box with this label, if it's in the freezer. */
export function freezerBoxFor(boxes: ScanFreezerBox[], gtin: string, serial: string | null): ScanFreezerBox | null {
  if (!serial) return null;
  return boxes.find((b) => b.gtin === gtin && b.serial === serial) ?? null;
}

/**
 * Boxes typed into the freezer with no label that could be this scanned box:
 * the same product (or one packed with it) and the same lot. Closest weight first.
 */
export function maybeFreezerBoxes(
  boxes: ScanFreezerBox[],
  scanned: { productId: string; lot: string | null; weightLb: number | null },
  products: Map<string, Prod>,
): ScanFreezerBox[] {
  if (!scanned.lot) return [];
  const key = (pid: string) => rowKey(products.get(pid) ?? { id: pid });
  const want = key(scanned.productId);
  const w = scanned.weightLb ?? 0;
  return boxes
    .filter((b) => !b.serial && b.lot === scanned.lot && key(b.product_id) === want)
    .sort((a, b) => Math.abs((a.weight_lb ?? 0) - w) - Math.abs((b.weight_lb ?? 0) - w) || a.added_on.localeCompare(b.added_on));
}

/** Whether a freezer box needs the yes/no before going to this order: the order doesn't have the product (or what it counts toward). */
export function needsFreezerAsk(fromFreezer: boolean, onOrder: boolean): boolean {
  return fromFreezer && !onOrder;
}
