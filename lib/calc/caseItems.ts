// Ground lamb by the case (Lucas, 12/22/26; SPEC 12.3). A case item ("Ground
// Lamb 5 lb, 30 lb case") names the pack item it's made of (case_of). It uses
// that item's price, barcode and freezer stock; the database does the same
// (migration 20261227000100). Pure, for the screens and the tests.

import type { PriceRow } from "./prices";

export type CaseProduct = {
  id: string;
  unit: string;
  sort?: number;
  lb_per_unit?: number | null;
  case_of?: string | null;
};

type Products<P> = Map<string, P> | P[];
const listOf = <P>(products: Products<P>): P[] => (Array.isArray(products) ? products : [...products.values()]);

/** Offered on new orders: turned on, and not hidden from them (the ground lamb pack items since 12/22/26). */
export const orderable = (p: { active: boolean; hide_from_orders?: boolean | null }): boolean => p.active && !p.hide_from_orders;

/** A box may be this far from the case size and still be that case. The database has the same. */
export const CASE_WEIGHT_SLACK = 0.25;

/**
 * The case line on an order that a box labeled `labelId` is: the one nearest
 * its weight, within a quarter of the case size (an 18 lb box is never a 36 lb
 * case). No weight yet: the first one. Null: no case line fits.
 */
export function caseLineFor<P extends CaseProduct>(labelId: string, lines: Record<string, number>, products: Products<P>, weight?: number | null): string | null {
  const fits = listOf(products)
    .filter((p) => p.case_of === labelId && (lines[p.id] ?? 0) > 0)
    .map((p) => {
      const size = p.lb_per_unit ?? 0;
      return { p, size, off: weight && weight > 0 ? Math.abs(weight - size) : 0 };
    })
    .filter((x) => x.off <= x.size * CASE_WEIGHT_SLACK)
    .sort((a, b) => a.off - b.off || (a.p.sort ?? 0) - (b.p.sort ?? 0) || a.p.id.localeCompare(b.p.id));
  return fits[0]?.p.id ?? null;
}

/**
 * Where a product's freezer stock is kept, and how much of it one unit is: a
 * 30 lb case of 5 lb packs is 6 of the pack item. Itself and 1 for the rest.
 */
export function stockOf<P extends CaseProduct>(productId: string, products: Products<P>): { id: string; per: number } {
  const get = (id: string) => (Array.isArray(products) ? products.find((p) => p.id === id) : products.get(id));
  const p = get(productId);
  const base = p?.case_of ? get(p.case_of) : undefined;
  const lb = p?.lb_per_unit ?? 0;
  const baseLb = base?.unit === "lb" ? 1 : (base?.lb_per_unit ?? 0);
  return base && lb > 0 && baseLb > 0 ? { id: base.id, per: lb / baseLb } : { id: productId, per: 1 };
}

/** The products a customer usually buys, plus the case items of any pack item among them. */
export function withCaseItems<P extends CaseProduct>(ids: Iterable<string>, products: Products<P>): Set<string> {
  const out = new Set(ids);
  for (const p of listOf(products)) if (p.case_of && out.has(p.case_of)) out.add(p.id);
  return out;
}

/** The prices with each pack item's rows repeated for its case items, so an invoice line for a case finds its price. For billing only: never shown or saved. */
export function withCasePrices(prices: PriceRow[], products: Pick<CaseProduct, "id" | "case_of">[]): PriceRow[] {
  const cases = products.filter((p) => p.case_of);
  if (!cases.length) return prices;
  return [...prices, ...cases.flatMap((c) => prices.filter((r) => r.product_id === c.case_of).map((r) => ({ ...r, product_id: c.id })))];
}
