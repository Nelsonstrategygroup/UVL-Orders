// Routes (Lucas, 12/2/26; docs/shipping-documents-plan.md). A route is a name
// and legs in order; each leg goes to a party (a cross dock, a carrier, a
// distributor) on a ship day. A location's route is its default (Setup >
// Routes) unless the week changes it (Pallets page); no route means Direct.
// Scanning keys a box's shipment by its route ("route:<id>"), or by the
// location for Direct ("customer:<id>"). Shipments made before routes were
// keyed by a distributor ("point:<id>"): normalizeShipKey() puts those on
// the route that ends at that distributor.

import { addDays } from "@/lib/dates";

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const PARTY_ROLES = ["customer", "carrier", "cross_dock", "distributor", "other"] as const;
export type PartyRole = (typeof PARTY_ROLES)[number];
export const LEG_ROLES = ["cross_dock", "carrier", "distributor"] as const;
export type LegRole = (typeof LEG_ROLES)[number];

export const ROLE_WORDS: Record<PartyRole, string> = {
  customer: "Customer",
  carrier: "Carrier",
  cross_dock: "Cross dock",
  distributor: "Distributor",
  other: "Billed for services",
};

export type RouteLeg = {
  id: string;
  route_id: string;
  leg_no: number;
  to_party_id: string;
  role: LegRole;
  ship_weekday: Weekday | null;
  ship_days_after: number | null;
  freight_category_id: string | null;
  note: string;
};

export type Route = {
  id: string;
  name: string;
  code: string;
  short_name: string;
  color: string;
  sort: number;
  active: boolean;
  note: string;
  /** In order (leg_no). */
  legs: RouteLeg[];
};

export type WeekRoute = { customer_id: string; route_id: string | null; note: string };

/** Legs in order. */
export function sortLegs<T extends Pick<RouteLeg, "leg_no">>(legs: T[]): T[] {
  return [...legs].sort((a, b) => a.leg_no - b.leg_no);
}

/** Routes by sort, then name. */
export function sortRoutes<T extends Pick<Route, "sort" | "name">>(routes: T[]): T[] {
  return [...routes].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
}

/** Where the route ends: its last leg's party (Plymouth Poultry). Null with no legs. */
export function destination(r: Pick<Route, "legs">): string | null {
  const legs = sortLegs(r.legs);
  return legs.length ? legs[legs.length - 1].to_party_id : null;
}

/** The day a leg ships in a week (packing Monday), or null when it has no ship day. */
export function legShipDate(leg: Pick<RouteLeg, "ship_weekday" | "ship_days_after">, week: string): string | null {
  if (leg.ship_days_after != null) return addDays(week, leg.ship_days_after);
  if (leg.ship_weekday) return addDays(week, WEEKDAYS.indexOf(leg.ship_weekday));
  return null;
}

/** The route's ship date in a week: the first leg with a ship day. (As public.route_ship_date.) */
export function routeShipDate(r: Pick<Route, "legs">, week: string): string | null {
  for (const l of sortLegs(r.legs)) {
    const d = legShipDate(l, week);
    if (d) return d;
  }
  return null;
}

/** A new pallet's ship date: the route's, else the Tuesday after packing (as start_pallet). */
export function defaultShipDate(r: Pick<Route, "legs"> | null, week: string): string {
  return (r && routeShipDate(r, week)) || addDays(week, 1);
}

/** A leg's ship day in words: "Tue", "Mon + 2 days", or "". */
export function shipDayWords(leg: Pick<RouteLeg, "ship_weekday" | "ship_days_after">): string {
  if (leg.ship_days_after != null) return leg.ship_days_after === 0 ? "Packing day" : `${leg.ship_days_after} day${leg.ship_days_after === 1 ? "" : "s"} after packing`;
  return leg.ship_weekday ?? "";
}

/**
 * A location's route this week: the week's change if there is one (null:
 * Direct that week), else its default. A store with no route of its own uses
 * its chain's.
 */
export function routeIdFor(
  customerId: string,
  customers: Map<string, { route_id?: string | null; parent_customer_id?: string | null }>,
  weekRoutes: WeekRoute[] = [],
): string | null {
  const w = weekRoutes.find((x) => x.customer_id === customerId);
  if (w) return w.route_id;
  const c = customers.get(customerId);
  if (!c) return null;
  if (c.route_id) return c.route_id;
  return (c.parent_customer_id && customers.get(c.parent_customer_id)?.route_id) || null;
}

/** The shipment a location's boxes go in: its route, or itself (Direct). */
export function shipKeyFor(customerId: string, routeId: string | null): string {
  return routeId ? `route:${routeId}` : `customer:${customerId}`;
}

/** A shipment shared by several locations (a route; before routes, a distributor). */
export function isSharedShipKey(key: string): boolean {
  return key.startsWith("route:") || key.startsWith("point:");
}

/** Each party a route ends at, and the route (the first by sort): for shipments made before routes. */
export function routeOfParty(routes: Route[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const r of sortRoutes(routes.filter((x) => x.active)).concat(sortRoutes(routes.filter((x) => !x.active)))) {
    const d = destination(r);
    if (d && !m.has(d)) m.set(d, r.id);
  }
  return m;
}

/** "point:<id>" from before routes, on the route ending there; anything else as it is. */
export function normalizeShipKey(key: string, routeOf: Map<string, string>): string {
  if (!key.startsWith("point:")) return key;
  const r = routeOf.get(key.slice(6));
  return r ? `route:${r}` : key;
}

/** start_pallet's ship-to for a shipment key. */
export function shipToFor(key: string): { ship_to_customer_id: string | null; ship_to_point_id: string | null; route_id: string | null } {
  const [kind, id] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
  if (kind === "route") return { ship_to_customer_id: null, ship_to_point_id: null, route_id: id };
  if (kind === "point") return { ship_to_customer_id: null, ship_to_point_id: id, route_id: null };
  return { ship_to_customer_id: id, ship_to_point_id: null, route_id: null };
}

/** The route in one line: "Heritage → Peterson → Plymouth Poultry". */
export function routeLine(r: Pick<Route, "legs">, partyName: (id: string) => string): string {
  return sortLegs(r.legs)
    .map((l) => partyName(l.to_party_id))
    .join(" → ");
}

/** Move one item in a list (drag and drop, or the up and down buttons). */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= list.length || to < 0 || to >= list.length) return list;
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x);
  return out;
}
