// Box label sheets by category (Kathy, 11/29/26). Kathy files the printed
// labels by category in hanging folders, so the labels go out category by
// category (Legs, Shoulders, Loins...), each product in its place in its
// category, then customers as before. Categories and places are set in
// Setup > Box label sheets (label_categories, products.label_category_id /
// label_sort). A product with no category goes in the default one (Misc).

export type LabelCategory = { id: string; name: string; sort: number; is_default: boolean };

export type CategoryProduct = {
  id: string;
  name: string;
  sort: number;
  label_category_id?: string | null;
  label_sort?: number | null;
};

/** The category a product prints in: its own, or the default one; null when there are no categories. */
export function categoryOf(p: CategoryProduct | undefined, cats: LabelCategory[]): LabelCategory | null {
  const own = p?.label_category_id ? cats.find((c) => c.id === p.label_category_id) : undefined;
  return own ?? cats.find((c) => c.is_default) ?? cats[cats.length - 1] ?? null;
}

/** Within a category: its place (blank places after the set ones), then the product order, then name. */
export function compareInCategory(a: CategoryProduct, b: CategoryProduct): number {
  const la = a.label_sort ?? Number.POSITIVE_INFINITY;
  const lb = b.label_sort ?? Number.POSITIVE_INFINITY;
  if (la !== lb) return la < lb ? -1 : 1;
  return a.sort - b.sort || a.name.localeCompare(b.name);
}

/** A place only counts in the product's own category: one whose category is gone (now in the default) has none. */
function placed<P extends CategoryProduct>(p: P, cats: LabelCategory[]): P {
  return p.label_category_id && cats.some((c) => c.id === p.label_category_id) ? p : { ...p, label_sort: null };
}

const byPrintOrder = (a: LabelCategory, b: LabelCategory) => a.sort - b.sort || a.name.localeCompare(b.name);

/** Categories in print order. */
export function sortCategories(cats: LabelCategory[]): LabelCategory[] {
  return [...cats].sort(byPrintOrder);
}

/**
 * Products grouped by category in print order, each in its place. Every
 * category is listed, empty or not (for Setup).
 */
export function productsByCategory<P extends CategoryProduct>(products: P[], cats: LabelCategory[]): { category: LabelCategory; products: P[] }[] {
  const groups = sortCategories(cats).map((category) => ({ category, products: [] as P[] }));
  for (const p of products) {
    const c = categoryOf(p, cats);
    groups.find((g) => g.category.id === c?.id)?.products.push(p);
  }
  for (const g of groups) g.products.sort((a, b) => compareInCategory(placed(a, cats), placed(b, cats)));
  return groups;
}

/**
 * Label tables (one per product) put in category order: categories by their
 * print order, products by their place. Each table gets its category's name.
 * With no categories (a phone's copy kept before 12/2/26), the order is left
 * as it was. A table's product is looked up by id; one not found goes in the
 * default category, by its own sort.
 */
export function orderTablesByCategory<T extends { product: { id: string; name: string; sort: number } }>(
  tables: T[],
  products: Map<string, CategoryProduct>,
  cats: LabelCategory[] | undefined,
): (T & { category: string })[] {
  if (!cats?.length) return tables.map((t) => ({ ...t, category: "" }));
  const sorted = sortCategories(cats);
  const rank = new Map(sorted.map((c, i) => [c.id, i]));
  const keyed = tables.map((t, i) => {
    const p = placed(products.get(t.product.id) ?? { ...t.product }, cats);
    const c = categoryOf(p, cats)!;
    return { t: { ...t, category: c.name }, p, rank: rank.get(c.id) ?? sorted.length, i };
  });
  keyed.sort((a, b) => a.rank - b.rank || compareInCategory(a.p, b.p) || a.i - b.i);
  return keyed.map((k) => k.t);
}

/**
 * Moving things in Setup: the list `ids` with `id` moved to position `to`
 * (0-based, in the list without it). Returns the new list.
 */
export function moveTo(ids: string[], id: string, to: number): string[] {
  const rest = ids.filter((x) => x !== id);
  const at = Math.max(0, Math.min(rest.length, to));
  return [...rest.slice(0, at), id, ...rest.slice(at)];
}
