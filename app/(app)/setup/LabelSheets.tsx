"use client";

// Setup > Box label sheets (Kathy, 11/29/26; Lucas, 11/30/26). Admins only.
// Kathy files the printed box labels by category, so "Print all" can start
// each category on a new sheet. Here she sets the categories, the order they
// print in, and which products go in each and in what order: drag the ≡
// handle (mouse or finger), or use the arrows and "Move to". Products
// packed in one box (Heart, Liver, Kidney) print as one label and move
// together. A product with no category prints in the default one (Misc).

import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getDb } from "@/components/data/StaffData";
import { useLive } from "@/components/data/useLive";
import { useToast } from "@/components/Toast";
import { moveTo, productsByCategory, sortCategories, type LabelCategory } from "@/lib/calc/labelCategories";
import { packedWith } from "@/lib/calc/packTogether";
import {
  addCategory,
  deleteCategory,
  loadLabelSetup,
  renameCategory,
  saveCategoryOrder,
  saveProductPlaces,
  type LabelSetupProduct,
} from "@/lib/db/labelCategories";

/** One row in a category: a product, or products packed in one box (one label), under the first of them. */
type Item = { key: string; ids: string[]; name: string; active: boolean };

type Drag = { kind: "item"; key: string; label: string; x: number; y: number } | { kind: "cat"; id: string; label: string; x: number; y: number };
/** Where a drop lands: before an item (or a category), or at the end when `before` is null. */
type Drop = { kind: "item"; cat: string; before: string | null } | { kind: "cat"; before: string | null };

function itemsOf(products: LabelSetupProduct[], cats: LabelCategory[]): { category: LabelCategory; items: Item[] }[] {
  return productsByCategory(products, cats).map(({ category, products: list }) => {
    const items: Item[] = [];
    for (const p of list) {
      const ids = packedWith(p.id, products);
      // Packed together: listed once, where the first of them is.
      if (ids[0] !== p.id) continue;
      const members = ids.map((id) => products.find((x) => x.id === id)!).filter(Boolean);
      items.push({ key: p.id, ids, name: members.map((m) => m.name).join(", "), active: members.some((m) => m.active) });
    }
    return { category, items };
  });
}

export default function LabelSheets() {
  const db = getDb();
  const toast = useToast();
  const load = useCallback((d: SupabaseClient) => loadLabelSetup(d), []);
  const { data, error, refresh } = useLive("label-sheets", load, ["label_categories", "products"]);
  // Shown at once while saving; the saved copy replaces it.
  const [local, setLocal] = useState<{ categories: LabelCategory[]; products: LabelSetupProduct[] } | null>(null);
  const [showOff, setShowOff] = useState(false);
  const [newName, setNewName] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const dropRef = useRef<Drop | null>(null);

  const state = local ?? data;
  const cats = state ? sortCategories(state.categories) : [];
  const groups = state ? itemsOf(state.products, state.categories) : [];

  async function saved(err: string | null, msg?: string, undo?: () => void) {
    if (err) toast(`Couldn't save: ${err}`);
    else if (msg) toast(msg, undo);
    await refresh();
    setLocal(null);
  }

  /** Put an item in a category, before another item (or at the end); renumbers that category's places. */
  async function moveItem(key: string, catId: string, before: string | null) {
    if (!state) return;
    const g = groups.find((x) => x.category.id === catId);
    const item = groups.flatMap((x) => x.items).find((i) => i.key === key);
    if (!g || !item) return;
    const keys = g.items.map((i) => i.key).filter((k) => k !== key);
    const at = before ? keys.indexOf(before) : keys.length;
    const order = moveTo(keys, key, at < 0 ? keys.length : at);
    const itemOf = new Map(groups.flatMap((x) => x.items).map((i) => [i.key, i]));
    const places = order.flatMap((k, i) => itemOf.get(k)!.ids.map((id) => ({ id, label_category_id: catId, label_sort: (i + 1) * 10 })));
    const was = state.products.filter((p) => places.some((q) => q.id === p.id)).map((p) => ({ id: p.id, label_category_id: p.label_category_id, label_sort: p.label_sort }));
    const unchanged = was.every((w) => places.some((p) => p.id === w.id && p.label_category_id === w.label_category_id && p.label_sort === w.label_sort));
    if (unchanged) return;
    const placeOf = new Map(places.map((p) => [p.id, p]));
    setLocal({ ...state, products: state.products.map((p) => (placeOf.has(p.id) ? { ...p, ...placeOf.get(p.id)! } : p)) });
    const from = groups.find((x) => x.items.some((i) => i.key === key))!.category;
    const msg = from.id === catId ? `Moved ${item.name}.` : `Moved ${item.name} to ${g.category.name}.`;
    await saved(await saveProductPlaces(db, places), msg, () => void saveProductPlaces(db, was).then((e) => saved(e, "Put back.")));
  }

  async function moveCat(id: string, before: string | null) {
    if (!state) return;
    const ids = cats.map((c) => c.id).filter((x) => x !== id);
    const at = before ? ids.indexOf(before) : ids.length;
    const order = moveTo(ids, id, at < 0 ? ids.length : at);
    if (order.join() === cats.map((c) => c.id).join()) return;
    const was = cats.map((c) => c.id);
    setLocal({ ...state, categories: state.categories.map((c) => ({ ...c, sort: order.indexOf(c.id) + 1 })) });
    await saved(await saveCategoryOrder(db, order), "Print order saved.", () => void saveCategoryOrder(db, was).then((e) => saved(e, "Put back.")));
  }

  // Dragging with a mouse or a finger: follow the pointer, show where it would land, drop on release.
  useEffect(() => {
    if (!drag) return;
    const find = (x: number, y: number): Drop | null => {
      const el = document.elementFromPoint(x, y);
      if (!el) return null;
      if (drag.kind === "cat") {
        const card = el.closest<HTMLElement>("[data-cat]");
        if (!card) return null;
        const r = card.getBoundingClientRect();
        const id = card.dataset.cat!;
        if (y < r.top + r.height / 2) return { kind: "cat", before: id };
        const next = cats[cats.findIndex((c) => c.id === id) + 1];
        return { kind: "cat", before: next?.id ?? null };
      }
      const row = el.closest<HTMLElement>("[data-item]");
      if (row) {
        const cat = row.dataset.in!;
        const r = row.getBoundingClientRect();
        if (y < r.top + r.height / 2) return { kind: "item", cat, before: row.dataset.item! };
        const shown = [...document.querySelectorAll<HTMLElement>(`[data-in="${cat}"]`)].map((e) => e.dataset.item!);
        return { kind: "item", cat, before: shown[shown.indexOf(row.dataset.item!) + 1] ?? null };
      }
      const card = el.closest<HTMLElement>("[data-cat]");
      return card ? { kind: "item", cat: card.dataset.cat!, before: null } : null;
    };
    const onMove = (e: PointerEvent) => {
      e.preventDefault();
      setDrag((d) => (d ? { ...d, x: e.clientX, y: e.clientY } : d));
      const d = find(e.clientX, e.clientY);
      dropRef.current = d;
      setDrop(d);
      // Near the top or bottom of the window: scroll.
      if (e.clientY < 70) window.scrollBy(0, -14);
      else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 14);
    };
    const onUp = () => {
      const d = dropRef.current;
      setDrag(null);
      setDrop(null);
      dropRef.current = null;
      if (!d) return;
      // Dropped just before itself: where it already is.
      if (drag.kind === "item" && d.kind === "item" && d.before !== drag.key) void moveItem(drag.key, d.cat, d.before);
      if (drag.kind === "cat" && d.kind === "cat") void moveCat(drag.id, d.before);
    };
    const onCancel = () => {
      setDrag(null);
      setDrop(null);
      dropRef.current = null;
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
    // The handlers read this render's state; a new drag starts a new effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drag?.kind, drag && (drag.kind === "item" ? drag.key : drag.id)]);

  if (error) return <p className="note bad mt-3">Couldn&apos;t load the label categories: {error}</p>;
  if (!state) return <div className="empty">Loading...</div>;
  if (!cats.length) return <p className="note mt-3">The label categories aren&apos;t set up yet.</p>;

  const offCount = state.products.filter((p) => !p.active).length;
  const dragging = drag?.kind === "item" ? drag.key : null;
  const line = <div className="lc-drop" aria-hidden="true" />;

  return (
    <div className={drag ? "lc-dragging" : undefined}>
      <p className="small muted mt-0">
        <b>Print all</b> on the Box Label Report starts each category on a new sheet, in this order. Within a category, labels go in
        this product order, then by customer. Drag the <span aria-hidden="true">≡</span> handle to move something, or use the arrows
        and &quot;Move to&quot;. Products not in a category print in the one marked &quot;new products go here&quot;.
      </p>
      {offCount > 0 && (
        <label className="mb-3 flex items-center gap-2">
          <input type="checkbox" className="h-5 w-5 accent-forest" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} />
          <span className="small">Show products no longer offered ({offCount})</span>
        </label>
      )}

      <div className="grid gap-3">
        {groups.map(({ category: c, items }, ci) => {
          const shown = items.filter((i) => showOff || i.active);
          return (
            <div key={c.id}>
              {drop?.kind === "cat" && drop.before === c.id && line}
              <section className={`panel lc-cat${drag?.kind === "cat" && drag.id === c.id ? " lc-lifted" : ""}`} data-cat={c.id} aria-label={c.name}>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="lc-handle"
                    aria-label={`Drag ${c.name} to change the print order`}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      setDrag({ kind: "cat", id: c.id, label: c.name, x: e.clientX, y: e.clientY });
                    }}
                  >
                    ≡
                  </button>
                  <span className="lc-num" aria-hidden="true">
                    {ci + 1}
                  </span>
                  <input
                    className="field lc-name"
                    defaultValue={c.name}
                    key={`${c.id}-${c.name}`}
                    aria-label={`Name of category ${ci + 1}`}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (!v) e.target.value = c.name;
                      else if (v !== c.name) void renameCategory(db, c.id, v).then((err) => saved(err, `Renamed to ${v}.`));
                    }}
                  />
                  {c.is_default && <span className="small muted">new products go here</span>}
                  <span className="ml-auto flex gap-1">
                    <button type="button" className="btn ghost lc-arrow" disabled={ci === 0} aria-label={`Print ${c.name} earlier`} onClick={() => void moveCat(c.id, cats[ci - 1].id)}>
                      ↑
                    </button>
                    <button
                      type="button"
                      className="btn ghost lc-arrow"
                      disabled={ci === cats.length - 1}
                      aria-label={`Print ${c.name} later`}
                      onClick={() => void moveCat(c.id, cats[ci + 2]?.id ?? null)}
                    >
                      ↓
                    </button>
                    {!c.is_default && (
                      <button
                        type="button"
                        className="btn ghost"
                        onClick={() => {
                          const home = cats.find((x) => x.is_default)?.name ?? "the default category";
                          if (!confirm(`Delete ${c.name}? Its products go to ${home}.`)) return;
                          void deleteCategory(db, c.id).then((err) => saved(err, `Deleted ${c.name}.`));
                        }}
                      >
                        Delete
                      </button>
                    )}
                  </span>
                </div>

                <ol className="lc-list">
                  {shown.map((it, i) => (
                    <li key={it.key}>
                      {drop?.kind === "item" && drop.cat === c.id && drop.before === it.key && dragging !== it.key && line}
                      <div className={`lc-row${dragging === it.key ? " lc-lifted" : ""}${it.active ? "" : " lc-off"}`} data-item={it.key} data-in={c.id}>
                        <button
                          type="button"
                          className="lc-handle"
                          aria-label={`Drag ${it.name}`}
                          onPointerDown={(e) => {
                            e.preventDefault();
                            setDrag({ kind: "item", key: it.key, label: it.name, x: e.clientX, y: e.clientY });
                          }}
                        >
                          ≡
                        </button>
                        <span className="min-w-0 flex-1">
                          {it.name}
                          {it.ids.length > 1 && <span className="small muted"> (one label)</span>}
                          {!it.active && <span className="small muted"> (not offered)</span>}
                        </span>
                        <button type="button" className="btn ghost lc-arrow" disabled={i === 0} aria-label={`Move ${it.name} up`} onClick={() => void moveItem(it.key, c.id, shown[i - 1].key)}>
                          ↑
                        </button>
                        <button
                          type="button"
                          className="btn ghost lc-arrow"
                          disabled={i === shown.length - 1}
                          aria-label={`Move ${it.name} down`}
                          onClick={() => void moveItem(it.key, c.id, shown[i + 2]?.key ?? null)}
                        >
                          ↓
                        </button>
                        <select
                          className="field lc-move"
                          value=""
                          aria-label={`Move ${it.name} to another category`}
                          onChange={(e) => e.target.value && void moveItem(it.key, e.target.value, null)}
                        >
                          <option value="">Move to...</option>
                          {cats
                            .filter((x) => x.id !== c.id)
                            .map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    </li>
                  ))}
                  {drop?.kind === "item" && drop.cat === c.id && drop.before === null && <li>{line}</li>}
                  {!shown.length && <li className="small muted lc-empty">Nothing here yet. Drag a product here.</li>}
                </ol>
              </section>
              {ci === cats.length - 1 && drop?.kind === "cat" && drop.before === null && line}
            </div>
          );
        })}
      </div>

      <form
        className="mt-4 flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const v = newName.trim();
          if (!v) return;
          const sort = Math.max(0, ...cats.map((c) => c.sort)) + 1;
          void addCategory(db, v, sort).then((err) => {
            if (!err) setNewName("");
            return saved(err, `Added ${v}. It prints last; move it where it goes.`);
          });
        }}
      >
        <label className="grid gap-1">
          <span className="lbl m-0">New category</span>
          <input className="field" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Chops" />
        </label>
        <button type="submit" className="btn ghost" disabled={!newName.trim()}>
          Add category
        </button>
      </form>

      {drag && (
        <div className="lc-ghost" style={{ left: drag.x + 12, top: drag.y + 8 }} aria-hidden="true">
          {drag.label}
        </div>
      )}
    </div>
  );
}
