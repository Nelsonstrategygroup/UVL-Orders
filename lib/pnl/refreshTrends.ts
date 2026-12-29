// Bring P&L Trends' saved weeks up to date and read them (used by the Trends
// page, the ten-week trend, and its PDF and CSV). The weeks are worked out
// with the person's own session, so RLS applies, by the Weekly P&L's own code.
// Only the save uses the service role, because nobody signed in writes
// pnl_week_summaries. The caller checks who may see Trends first.

import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { currentWeek } from "@/lib/dates";
import type { ValuedBox, ValuedTake } from "@/lib/calc/freezer";
import { freezerWeeks, type FreezerFigures, type FuelNote, type KillDate } from "@/lib/calc/tenWeeks";
import { weeksToRefresh } from "@/lib/calc/pnlTrendsView";
import { loadPnlShared } from "@/lib/pnl/weekResult";
import { loadTrendWeeks, toSummaryRow, type SummaryRow } from "@/lib/pnl/trends";
import { createAdminClient } from "@/lib/supabase/admin";

/** Open weeks are worked out again when their figures are older than this. */
const MAX_AGE_MS = 2 * 60_000;
/** Previewing locally against the live database: work the weeks out, but save nothing. */
const NO_SAVE = process.env.PNL_TRENDS_NO_SAVE === "1";
/** Weeks worked out at once (each reads about 25 tables). */
const AT_ONCE = 6;

export type Refreshed = { rows: SummaryRow[]; updated: number; failed: string[] };

/** The saved figures as they are. */
export async function readTrends(db: SupabaseClient): Promise<SummaryRow[]> {
  const { data, error } = await db.from("pnl_week_summaries").select("*").lte("week_id", currentWeek()).order("week_id");
  if (error) throw new Error(`Couldn't read the figures: ${error.message}`);
  return (data ?? []) as SummaryRow[];
}

/** Work out again the weeks whose figures may be out of date, save them, and return every week. */
export async function refreshTrends(db: SupabaseClient, force: boolean): Promise<Refreshed> {
  const [weeks, saved, closed] = await Promise.all([
    db.from("weeks").select("id").lte("id", currentWeek()).order("id"),
    db.from("pnl_week_summaries").select("week_id, status, computed_at"),
    db.from("pnl_closed_weeks").select("week_id"),
  ]);
  const err = weeks.error ?? saved.error ?? closed.error;
  if (err) throw new Error(`Couldn't read the weeks: ${err.message}`);

  const todo = weeksToRefresh(
    (weeks.data ?? []).map((w) => w.id as string),
    (saved.data ?? []) as { week_id: string; status: string; computed_at: string }[],
    new Set((closed.data ?? []).map((c) => c.week_id as string)),
    new Date(),
    MAX_AGE_MS,
    force,
  );

  const failed: string[] = [];
  const unsaved: SummaryRow[] = [];
  if (todo.length) {
    const shared = await loadPnlShared(db);
    const admin = NO_SAVE ? null : createAdminClient();
    for (let i = 0; i < todo.length; i += AT_ONCE) {
      const batch = todo.slice(i, i + AT_ONCE);
      const done = await Promise.all(
        batch.map((w) =>
          loadTrendWeeks(db, [w], shared)
            .then(([t]) => t)
            .catch(() => {
              failed.push(w);
              return null;
            }),
        ),
      );
      const rows = done.filter((t) => t != null).map((t) => ({ ...toSummaryRow(t), computed_at: new Date().toISOString() }));
      if (NO_SAVE) unsaved.push(...rows);
      else if (rows.length) {
        const { error } = await admin!.from("pnl_week_summaries").upsert(rows, { onConflict: "week_id" });
        if (error) throw new Error(`Couldn't save the figures: ${error.message}`);
      }
    }
  }

  const byWeek = new Map((await readTrends(db)).map((r) => [r.week_id, r]));
  for (const r of unsaved) byWeek.set(r.week_id, r);
  const rows = [...byWeek.values()].sort((a, b) => a.week_id.localeCompare(b.week_id));
  return { rows, updated: todo.length - failed.length, failed };
}

/** What the ten-week trend needs besides the figures: kill dates, and fuel entered outside the fuel category. */
export async function loadTenWeekExtras(db: SupabaseClient): Promise<{ kills: KillDate[]; fuelNotes: FuelNote[] }> {
  const [kills, notes, cats] = await Promise.all([
    db.from("kill_sheets").select("week_id, kill_date"),
    db.from("pnl_expenses").select("week_id, amount, note, category_id").ilike("note", "%fuel%"),
    db.from("expense_categories").select("id, name"),
  ]);
  const err = kills.error ?? notes.error ?? cats.error;
  if (err) throw new Error(`Couldn't read the kill dates and fuel: ${err.message}`);
  const fuelCats = new Set((cats.data ?? []).filter((c) => /fuel/i.test(c.name as string)).map((c) => c.id as string));
  return {
    kills: (kills.data ?? []) as KillDate[],
    fuelNotes: (notes.data ?? []).filter((n) => !fuelCats.has(n.category_id as string)).map((n) => ({ week_id: n.week_id as string, amount: n.amount as string, note: n.note as string })),
  };
}

/** Every row of a table, a thousand at a time (the most the server gives at once). */
async function everyRow<T>(db: SupabaseClient, table: string, columns: string, order: string): Promise<T[]> {
  const out: T[] = [];
  for (;;) {
    const { data, error } = await db.from(table).select(columns).order(order).range(out.length, out.length + 999);
    if (error) throw new Error(`Couldn't read the freezer's value: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if ((data ?? []).length < 1000) return out;
  }
}

/** What the freezer was worth week by week: every box at the value it went in at, less what came out. */
export async function loadFreezerWeeks(db: SupabaseClient): Promise<FreezerFigures> {
  type Box = ValuedBox & { qty_left: number | string };
  const [boxes, values, takes] = await Promise.all([
    everyRow<Box>(db, "freezer_boxes", "id, qty, qty_left, week_id, counts_as_income", "id"),
    everyRow<{ box_id: string; value: string | number | null }>(db, "freezer_box_values", "box_id, value", "box_id"),
    everyRow<ValuedTake>(db, "freezer_takes", "id, box_id, qty, week_id, put_back_at, put_back_week, put_back_credit", "id"),
  ]);
  const byBox = new Map(values.map((v) => [v.box_id, v.value]));
  return freezerWeeks(boxes.map((b) => ({ ...b, value: byBox.get(b.id) ?? null })), takes);
}
