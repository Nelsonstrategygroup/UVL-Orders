// check_order's work, shared with save_draft_order (which checks again
// before saving, so a draft is always a clean order). Server only.

import "server-only";
import { spokenName } from "./customerMatch";
import { checkOrder, usualAmounts, type CheckResult } from "./orderCheck";
import { loadCatalog, loadCustomers, recentLines, voiceWeek, type VoiceCustomer } from "./orderData";

export type LocationRef = { ok: true; location: VoiceCustomer; name: string } | { ok: false; message: string };

/** A location that orders (active, and not a chain whose stores order), by the ID find_customer gave. */
export function orderingLocation(id: unknown, customers: VoiceCustomer[]): LocationRef {
  const c = typeof id === "string" ? customers.find((x) => x.id === id) : undefined;
  if (!c) return { ok: false, message: "I don't know that location. Use find_customer first." };
  if (!c.active) return { ok: false, message: `${c.name} is turned off in the app.` };
  if (customers.some((x) => x.active && x.parent_customer_id === c.id)) {
    return { ok: false, message: `${c.name} orders store by store. Which store?` };
  }
  return { ok: true, location: c, name: spokenName(c, new Map(customers.map((x) => [x.id, x]))) };
}

export async function runCheck(
  locationId: unknown,
  weekRaw: unknown,
  lines: unknown,
): Promise<{ ok: false; message: string } | { ok: true; week: string; location: VoiceCustomer; name: string; label: string; result: CheckResult }> {
  const customers = await loadCustomers();
  const loc = orderingLocation(locationId, customers);
  if (!loc.ok) return loc;
  const week = await voiceWeek(weekRaw);
  if (!week.ok) return week;
  const [{ catalog, aliases }, history] = await Promise.all([loadCatalog(), recentLines(loc.location.id, week.week)]);
  const result = checkOrder(Array.isArray(lines) ? lines : [], catalog, aliases, {
    location: loc.name,
    weekLabel: week.label!,
    voiceCheck: loc.location.voice_check,
    hasHistory: history.orders > 0,
    usual: usualAmounts(history.lines, catalog),
  });
  return { ok: true, week: week.week, location: loc.location, name: loc.name, label: week.label!, result };
}
