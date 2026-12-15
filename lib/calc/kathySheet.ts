// Kathy's Order Sheets (12/15/26, Lucas): the order sheet cut down to what a
// location has ordered lately, with the rest of the page left for writing in.
// Pure, so the rule is tested here and the page only draws it.

import { addDays } from "../dates";
import type { Qty } from "./types";

/** A past order, as the week data loads it (status "ordered" weeks before the one printed). */
export type RecentOrder = { customer_id: string; week: string; status: string; donation?: boolean; lines: Qty };

/** Weeks to look back when the setting is missing (Setup > Order sheets). */
export const DEFAULT_ORDER_SHEET_WEEKS = 12;
/** The week data loads this many weeks of past orders, so the setting can't go further back. */
export const MAX_ORDER_SHEET_WEEKS = 26;

/** The setting, kept to 1 to 26 whole weeks. */
export function orderSheetWeeks(v: number | null | undefined): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 1) return DEFAULT_ORDER_SHEET_WEEKS;
  return Math.min(MAX_ORDER_SHEET_WEEKS, n);
}

/**
 * The products on a location's sheet for `week`: anything it ordered (more
 * than zero) in the `weeks` packing weeks before it, plus anything already on
 * this week's order. Only orders marked "ordered" count. Donations don't
 * count. A shorted line still counts: order lines keep what was ordered,
 * shorts are kept with packing.
 */
export function recentProducts(orders: RecentOrder[], customerId: string, week: string, weeks: number, thisWeek: Qty = {}): Set<string> {
  const from = addDays(week, -7 * weeks);
  const out = new Set<string>();
  for (const o of orders) {
    if (o.customer_id !== customerId || o.status !== "ordered" || o.donation) continue;
    if (o.week < from || o.week >= week) continue;
    for (const [p, q] of Object.entries(o.lines)) if (q > 0) out.add(p);
  }
  for (const [p, q] of Object.entries(thisWeek)) if (q > 0) out.add(p);
  return out;
}

/** Fewer blank lines than this at the bottom of a page: start another page of them instead. */
export const MIN_BLANK_LINES = 2;

/**
 * How many blank "Something else" lines finish the sheet at the bottom of a
 * page. All sizes in the same unit (the page measures them in pixels):
 * `used` is the sheet's height with no blank lines, `page` one printed
 * page's height inside the margins, `row` one blank line. `perExtraPage` is
 * what each page after the first loses (repeated column headings, the break).
 */
export function blankLines({ used, page, row, perExtraPage = 0 }: { used: number; page: number; row: number; perExtraPage?: number }): {
  lines: number;
  pages: number;
} {
  if (!(page > 0) || !(row > 0)) return { lines: 0, pages: 1 };
  const fit = (pages: number) => Math.floor((pages * page - used - perExtraPage * (pages - 1)) / row);
  let pages = Math.max(1, Math.ceil(used / page));
  while (fit(pages) < 0) pages++;
  if (fit(pages) < MIN_BLANK_LINES) pages++;
  return { lines: fit(pages), pages };
}
