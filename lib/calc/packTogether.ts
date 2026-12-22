// Products packed together in one box (Lucas, 10/29/26): Heart, Liver and
// Kidney go in the same box. One box of any of them is the store's order for
// all of them; box sizes don't apply to them for now. Set on each product
// (Setup > Products, "Packed in one box with"). Billed as one invoice line
// under the group's first product, by weight, at one price.

import { caseLineFor } from "./caseItems";

export type TogetherProduct = {
  id: string;
  sort: number;
  packed_with?: string | null;
  /** A box of this also counts toward that product (Front and Hind Shanks: Mixed Shanks; 11/18/26). */
  fills_product_id?: string | null;
  /** A case of that product (ground lamb; 12/22/26). */
  case_of?: string | null;
  unit?: string;
  lb_per_unit?: number | null;
};

const groupName = (p: TogetherProduct | undefined) => (p?.packed_with ?? "").trim();

/** Every product packed in one box with this one, itself included, in sort order. Just itself when it's packed on its own. */
export function packedWith<P extends TogetherProduct>(productId: string, products: Map<string, P> | P[]): string[] {
  const list = Array.isArray(products) ? products : [...products.values()];
  const me = list.find((p) => p.id === productId);
  const g = groupName(me);
  if (!g) return [productId];
  return list
    .filter((p) => groupName(p) === g)
    .sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id))
    .map((p) => p.id);
}

/** Packed together with something else. */
export const isTogether = <P extends TogetherProduct>(productId: string, products: Map<string, P> | P[]) =>
  packedWith(productId, products).length > 1;

/** The product a group is priced and billed under: its first by sort (the database does the same). */
export const groupLead = <P extends TogetherProduct>(productId: string, products: Map<string, P> | P[]) =>
  packedWith(productId, products)[0];

/**
 * On this order: the product itself, another packed in the same box, or the
 * product its boxes count toward (a Front Shanks box on an order for Mixed
 * Shanks; Kathy's rule, 11/18/26). Returns which one, or null. When a store
 * has both lines the database decides once the product's own line is filled.
 * A ground lamb box on an order for cases is the case nearest its weight
 * (12/22/26); without a weight, whichever case is on the order.
 */
export function onOrderAs<P extends TogetherProduct>(productId: string, lines: Record<string, number>, products: Map<string, P> | P[], weight?: number | null): string | null {
  if ((lines[productId] ?? 0) > 0) return productId;
  const inBox = packedWith(productId, products).find((id) => (lines[id] ?? 0) > 0);
  if (inBox) return inBox;
  const list = Array.isArray(products) ? products : [...products.values()];
  const inCase = caseLineFor(productId, lines, list as (P & { unit: string })[], weight);
  if (inCase) return inCase;
  const fills = list.find((p) => p.id === productId)?.fills_product_id;
  return fills && (lines[fills] ?? 0) > 0 ? fills : null;
}

/** Every product a box of which belongs on this order. */
export function productsOnOrder<P extends TogetherProduct>(lines: Record<string, number>, products: Map<string, P> | P[]): Set<string> {
  const list = Array.isArray(products) ? products : [...products.values()];
  return new Set([...Object.keys(lines).filter((id) => (lines[id] ?? 0) > 0), ...list.filter((p) => onOrderAs(p.id, lines, list)).map((p) => p.id)]);
}

/** The product a box goes back to when it changes store: what its label says, unless someone corrected it by hand. */
export const boxLabelProduct = (w: { product_id: string; label_product_id?: string | null; correction_reason?: string | null }): string =>
  w.correction_reason ? w.product_id : (w.label_product_id ?? w.product_id);

/** The group's own name from Setup ("HLK"), for places with no room for the products; "" when packed on its own. */
export const groupShort = <P extends TogetherProduct>(productId: string, products: Map<string, P> | P[]): string => {
  const list = Array.isArray(products) ? products : [...products.values()];
  return groupName(list.find((p) => p.id === productId));
};

/**
 * What a box is called wherever it's shown (Packing, Scan boxes, manifests,
 * reports; Lucas, 11/10/26). A product packed on its own: its name. Products
 * packed in one box (Heart, Liver, Kidney): the ones on this store's order,
 * "Heart / Liver / Kidney", or "Liver / Kidney" for a store that ordered no
 * hearts; all of them when the order isn't known or has none of them. The
 * box's own product (whichever one Mohawk's barcode was taught as) doesn't
 * matter.
 */
export function boxName<P extends TogetherProduct & { name: string }>(
  productId: string,
  products: Map<string, P> | P[],
  lines?: Record<string, number> | null,
): string {
  const list = Array.isArray(products) ? products : [...products.values()];
  const nameOf = (id: string) => list.find((p) => p.id === id)?.name ?? id;
  const group = packedWith(productId, list);
  if (group.length < 2) return nameOf(productId);
  const mine = lines ? group.filter((id) => (lines[id] ?? 0) > 0) : [];
  return (mine.length ? mine : group).map(nameOf).join(" / ");
}
