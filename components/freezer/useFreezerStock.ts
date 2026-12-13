"use client";

// What's in the freezer and what's free (Freezer's top table), with order
// lines From freezer holding stock (12/11/26). Shared by the Freezer page and
// the order screen, so both say the same thing. Kept current live.

import { useCallback, useMemo } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useLive } from "@/components/data/useLive";
import { useStaffData } from "@/components/data/StaffData";
import { displayName } from "@/lib/calc/customers";
import { halfWholeNeeds } from "@/lib/calc/halfWhole";
import { freezerRows, type FreezerRow } from "@/lib/calc/freezerView";
import { orderHolds, type Hold } from "@/lib/calc/fromFreezer";
import { currentWeek } from "@/lib/dates";
import { loadFreezerOrderLines, loadFreezerScreen } from "@/lib/db/freezer";
import { loadHalfWhole } from "@/lib/db/halfwhole";
import type { Customer } from "@/lib/db/types";

async function loadStock(db: SupabaseClient, withValues: boolean) {
  const [hw, screen, orders] = await Promise.all([loadHalfWhole(db), loadFreezerScreen(db, withValues), loadFreezerOrderLines(db, currentWeek())]);
  return { hw, screen, orders };
}
export type FreezerStock = Awaited<ReturnType<typeof loadStock>>;

/** Order lines From freezer as holds on stock, each named for its customer ("PCC #02 Kirkland" style). */
export function holdsOf(
  orders: FreezerStock["orders"],
  productById: Map<string, { unit: string; lb_per_unit?: number | null; pieces_per_pack?: number | null }>,
  byId: Map<string, Customer> | undefined,
): Hold[] {
  return orderHolds(
    orders.lines.map((l) => {
      const c = byId?.get(l.customer_id);
      return {
        id: l.order_id,
        customer: c && byId ? displayName(c, byId) : "a customer",
        lines: { [l.product_id]: l.qty },
        units: l.unit ? { [l.product_id]: l.unit } : {},
        freezer: { [l.product_id]: l.freezer_qty },
      };
    }),
    productById,
    orders.packed,
  );
}

/** The freezer's rows (one per product, or HLK), the holds from order lines, and the loaded data. */
export function useFreezerStock(opts: { showAll?: boolean; withValues?: boolean } = {}) {
  const { catalog, customers } = useStaffData();
  const withValues = !!opts.withValues;
  const load = useCallback((d: SupabaseClient) => loadStock(d, withValues), [withValues]);
  const live = useLive(`freezer-stock:${withValues}`, load, [
    "freezer_log",
    "half_whole_orders",
    "freezer_boxes",
    "freezer_takes",
    "freezer_counts",
    "order_lines",
    "packing_weights",
  ]);
  const view = useMemo(() => {
    if (!catalog || !live.data) return null;
    const { onHand, need } = halfWholeNeeds(live.data.hw.freezer, live.data.hw.orders, catalog.parts, catalog.products);
    const holds = holdsOf(live.data.orders, catalog.productById, customers?.byId);
    const inNow = live.data.screen.boxes.filter((b) => b.qty_left > 0);
    const rows = freezerRows({ products: catalog.products, boxes: inNow, need, onHand, showAll: !!opts.showAll, orderHolds: holds });
    const byProduct = new Map<string, FreezerRow>();
    for (const r of rows) for (const id of r.productIds) byProduct.set(id, r);
    return { rows, byProduct, holds, onHand };
  }, [catalog, customers, live.data, opts.showAll]);
  return { ...live, view };
}
