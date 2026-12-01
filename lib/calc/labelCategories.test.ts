import { describe, expect, it } from "vitest";
import { categoryOf, moveTo, orderTablesByCategory, productsByCategory, type CategoryProduct, type LabelCategory } from "./labelCategories";

const cats: LabelCategory[] = [
  { id: "misc", name: "Misc", sort: 6, is_default: true },
  { id: "legs", name: "Legs", sort: 1, is_default: false },
  { id: "loins", name: "Loins", sort: 3, is_default: false },
  { id: "shanks", name: "Shanks", sort: 4, is_default: false },
];

const prods: CategoryProduct[] = [
  { id: "rack", name: "French Rack", sort: 300, label_category_id: "loins", label_sort: 70 },
  { id: "whole", name: "Whole Loin", sort: 195, label_category_id: "loins", label_sort: 10 },
  { id: "chops", name: "Chops 4 pk", sort: 200, label_category_id: "loins", label_sort: 40 },
  { id: "ao", name: "AO Legs", sort: 506, label_category_id: "legs", label_sort: 30 },
  { id: "bi", name: "BI Legs", sort: 505, label_category_id: "legs", label_sort: 10 },
  { id: "new", name: "New Thing", sort: 900, label_category_id: null, label_sort: null },
  { id: "heart", name: "Heart", sort: 710, label_category_id: "misc", label_sort: 70 },
  { id: "gone", name: "Old", sort: 5, label_category_id: "deleted-cat", label_sort: 1 },
];
const map = new Map(prods.map((p) => [p.id, p]));
const table = (id: string) => ({ product: { id, name: map.get(id)?.name ?? id, sort: map.get(id)?.sort ?? 0 } });

describe("label categories", () => {
  it("a product with no category, or one that's gone, prints in the default (Misc)", () => {
    expect(categoryOf(map.get("new"), cats)?.name).toBe("Misc");
    expect(categoryOf(map.get("gone"), cats)?.name).toBe("Misc");
    expect(categoryOf(map.get("ao"), cats)?.name).toBe("Legs");
    expect(categoryOf(map.get("ao"), [])).toBeNull();
  });

  it("puts tables in category print order, then each product's place", () => {
    const out = orderTablesByCategory(["new", "heart", "rack", "ao", "whole", "bi", "chops"].map(table), map, cats);
    expect(out.map((t) => t.product.id)).toEqual(["bi", "ao", "whole", "chops", "rack", "heart", "new"]);
    expect(out.map((t) => t.category)).toEqual(["Legs", "Legs", "Loins", "Loins", "Loins", "Misc", "Misc"]);
  });

  it("products with no place come after the placed ones, by the product order", () => {
    const out = orderTablesByCategory(["gone", "new", "heart"].map(table), map, cats);
    // heart is placed (70). gone's place (1) was in a category that's gone, so it has none in Misc.
    expect(out.map((t) => t.product.id)).toEqual(["heart", "gone", "new"]);
  });

  it("with no categories (an old phone copy), keeps the order as it was", () => {
    const out = orderTablesByCategory(["rack", "ao", "bi"].map(table), map, undefined);
    expect(out.map((t) => t.product.id)).toEqual(["rack", "ao", "bi"]);
    expect(out[0].category).toBe("");
  });

  it("a table for a product not in the list goes in the default, by its own sort", () => {
    const out = orderTablesByCategory([{ product: { id: "x", name: "X", sort: 1 } }, table("bi")], map, cats);
    expect(out.map((t) => [t.product.id, t.category])).toEqual([
      ["bi", "Legs"],
      ["x", "Misc"],
    ]);
  });

  it("lists every category for Setup, empty ones too", () => {
    const g = productsByCategory(prods, cats);
    expect(g.map((x) => [x.category.name, x.products.map((p) => p.id)])).toEqual([
      ["Legs", ["bi", "ao"]],
      ["Loins", ["whole", "chops", "rack"]],
      ["Shanks", []],
      ["Misc", ["heart", "gone", "new"]],
    ]);
  });

  it("moves an item to a new position", () => {
    expect(moveTo(["a", "b", "c", "d"], "a", 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveTo(["a", "b", "c", "d"], "d", 0)).toEqual(["d", "a", "b", "c"]);
    expect(moveTo(["a", "b"], "z", 9)).toEqual(["a", "b", "z"]);
  });
});
