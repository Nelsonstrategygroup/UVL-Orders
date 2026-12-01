// Box label sheet categories (Setup > Box label sheets, admins only): load
// and save. See lib/calc/labelCategories.ts for how they order the labels.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { LabelCategory } from "../calc/labelCategories";

export type LabelSetupProduct = {
  id: string;
  name: string;
  sort: number;
  active: boolean;
  packed_with: string | null;
  label_category_id: string | null;
  label_sort: number | null;
};

export async function loadLabelSetup(db: SupabaseClient): Promise<{ categories: LabelCategory[]; products: LabelSetupProduct[] }> {
  const [cats, prods] = await Promise.all([
    db.from("label_categories").select("id, name, sort, is_default").order("sort"),
    db.from("products").select("id, name, sort, active, packed_with, label_category_id, label_sort").order("sort"),
  ]);
  if (cats.error) throw new Error(cats.error.message);
  if (prods.error) throw new Error(prods.error.message);
  return {
    categories: (cats.data ?? []) as LabelCategory[],
    products: ((prods.data ?? []) as LabelSetupProduct[]).map((p) => ({ ...p, sort: Number(p.sort), label_sort: p.label_sort == null ? null : Number(p.label_sort) })),
  };
}

const firstError = (results: { error: { message: string } | null }[]) => results.find((r) => r.error)?.error?.message ?? null;

/** Each product's category and place (10, 20, 30... in the order given). */
export async function saveProductPlaces(
  db: SupabaseClient,
  places: { id: string; label_category_id: string | null; label_sort: number | null }[],
): Promise<string | null> {
  const results = await Promise.all(
    places.map((p) => db.from("products").update({ label_category_id: p.label_category_id, label_sort: p.label_sort }).eq("id", p.id)),
  );
  return firstError(results);
}

/** The categories' print order: the ids in order. */
export async function saveCategoryOrder(db: SupabaseClient, ids: string[]): Promise<string | null> {
  const results = await Promise.all(ids.map((id, i) => db.from("label_categories").update({ sort: i + 1 }).eq("id", id)));
  return firstError(results);
}

export async function renameCategory(db: SupabaseClient, id: string, name: string): Promise<string | null> {
  const { error } = await db.from("label_categories").update({ name: name.trim() }).eq("id", id);
  return error ? (error.code === "23505" ? "There's already a category with that name." : error.message) : null;
}

export async function addCategory(db: SupabaseClient, name: string, sort: number): Promise<string | null> {
  const { error } = await db.from("label_categories").insert({ name: name.trim(), sort });
  return error ? (error.code === "23505" ? "There's already a category with that name." : error.message) : null;
}

/** Its products go to the default category (Misc). */
export async function deleteCategory(db: SupabaseClient, id: string): Promise<string | null> {
  const { error } = await db.from("label_categories").delete().eq("id", id);
  return error?.message ?? null;
}
