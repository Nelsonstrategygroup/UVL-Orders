// Load "What's missing" (Lucas, 12/28/26; SPEC 23): each week's live Weekly
// P&L result, trimmed to what lib/calc/whatsMissing.ts reads. Read only, with
// the person's own session, so RLS applies. The caller checks who may see
// Trends first.

import type { SupabaseClient } from "@supabase/supabase-js";
import { groupLead } from "@/lib/calc/packTogether";
import { FIRST_WEEK } from "@/lib/calc/tenWeeks";
import { whatsMissing, type CheckedRow, type Missing, type MissWeek } from "@/lib/calc/whatsMissing";
import { currentWeek, todayISO } from "@/lib/dates";
import { loadBillingPrices } from "@/lib/db/invoicing";
import { loadTenWeekExtras } from "@/lib/pnl/refreshTrends";
import { trendWeekFrom } from "@/lib/pnl/trends";
import { loadPnlShared, loadPnlWeekResult, type PnlShared } from "@/lib/pnl/weekResult";

/** Weeks worked out at once (each reads about 25 tables), as on Trends. */
const AT_ONCE = 6;
/** Ten finished weeks and this one, with room for weeks with no processing. */
const LOOK_BACK = 16;
/** Customers who order most weeks: a week with nothing from them is asked about (Lucas, 12/28/26). */
const WATCH = ["Emerson"];

async function missWeek(db: SupabaseClient, week: string, shared: PnlShared, kills: { week_id: string; kill_date: string }[]): Promise<MissWeek> {
  const { status, result: r } = await loadPnlWeekResult(db, week, shared);
  const nameOf = (id: string) => shared.catalog.productById.get(id)?.name ?? id;
  const chainOf = (id: string) => shared.customers.byId.get(id)?.parent_customer_id ?? null;
  return {
    t: trendWeekFrom(week, r, status, shared),
    killDates: [...new Set(kills.filter((k) => k.week_id === week).map((k) => k.kill_date))].sort(),
    checks: r.checks,
    noPrice: r.ii.rows
      .filter((x) => x.status === "packed" && !x.donation)
      .flatMap((x) =>
        x.lines
          .filter((l) => l.priceNeeded && l.product_id)
          .map((l) => ({
            productId: l.product_id!,
            product: nameOf(l.product_id!),
            customerId: x.customerId,
            chainId: chainOf(x.customerId),
            location: x.name,
            quantity: l.quantity == null ? null : String(l.quantity),
            unit: l.price_unit,
            boxes: l.boxes ?? 0,
          })),
      ),
    noPriceBoxes: [...(r.p.freezerIn?.noValue ?? []), ...(r.p.freezerOut?.noValue ?? [])]
      .filter((b) => b.note.includes("no default price"))
      .map((b) => ({ productId: b.productId, product: nameOf(b.productId), lb: b.weightLb })),
    categories: r.p.categories,
    pallets: r.checks.flatMap((c) => {
      const m = /^Pallet (.*?) \((.*)\): no truck run/.exec(c.text);
      return m ? [{ tag: m[1], places: m[2] }] : [];
    }),
    notPacked: r.ii.notPacked.map((x) => ({
      customerId: x.customerId,
      name: x.name,
      lines: r.data.invoiceData.packed.filter((l) => l.customer_id === x.customerId && l.kind === "shorted"),
    })),
    orderedBy: r.ii.rows.map((x) => x.customerId),
  };
}

export async function loadWhatsMissing(db: SupabaseClient): Promise<{ missing: Missing; checked: CheckedRow[] }> {
  const current = currentWeek();
  const [weeks, checked, extras, prices, shared] = await Promise.all([
    db.from("weeks").select("id").gte("id", FIRST_WEEK).lte("id", current).order("id", { ascending: false }).limit(LOOK_BACK),
    db.from("pnl_checked_items").select("id, item_key, label, checked_by_name, checked_at").is("undone_at", null),
    loadTenWeekExtras(db),
    loadBillingPrices(db),
    loadPnlShared(db),
  ]);
  const err = weeks.error ?? checked.error;
  if (err) throw new Error(`Couldn't read the report: ${err.message}`);

  const ids = (weeks.data ?? []).map((w) => w.id as string);
  const done: MissWeek[] = [];
  // A week that can't be read stops the report: a gap must never look like nothing is missing.
  for (let i = 0; i < ids.length; i += AT_ONCE) done.push(...(await Promise.all(ids.slice(i, i + AT_ONCE).map((w) => missWeek(db, w, shared, extras.kills)))));

  const categories = new Map(shared.setup.categories.map((c) => [c.id, c]));
  const missing = whatsMissing({
    weeks: done,
    fuelNotes: extras.fuelNotes,
    prices,
    priceAs: (id) => {
      const lead = groupLead(id, shared.catalog.products) ?? id;
      return { id: lead, name: shared.catalog.productById.get(lead)?.name ?? lead };
    },
    watch: WATCH.flatMap((name) => {
      const c = shared.customers.list.find((x) => x.name.trim().toLowerCase() === name.toLowerCase() && !x.parent_customer_id);
      return c ? [{ id: c.id, name: c.name, ids: [c.id, ...shared.customers.list.filter((x) => x.parent_customer_id === c.id).map((x) => x.id)] }] : [];
    }),
    categoryName: (id) => categories.get(id)?.name.replace(/^Truck, /, "").toLowerCase() ?? "other costs",
    baseOf: (id) => categories.get(id)?.base_category_ids ?? [],
    current,
    today: todayISO(),
  });
  return { missing, checked: (checked.data ?? []) as CheckedRow[] };
}
