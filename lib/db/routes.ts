// Parties and routes (12/2/26): loads and writes for Setup > Routes, the
// Pallets page and Packing. Writes run as the signed-in person (RLS); each
// returns an error message for the screen, or null.

import type { SupabaseClient } from "@supabase/supabase-js";
import { todayISO } from "../dates";
import { sortLegs, sortRoutes, type PartyRole, type Route, type RouteLeg, type WeekRoute } from "../calc/routes";
import type { DocTick } from "../calc/shippingDocs";

export type PartyContact = { id: string; party_id: string; name: string; phone: string; email: string; sort: number };

export type Party = {
  id: string;
  name: string;
  short_name: string;
  code: string;
  address: string;
  email_group: string[];
  vendor_number: string;
  color: string;
  notes: string;
  active: boolean;
  roles: { role: PartyRole; active: boolean }[];
  contacts: PartyContact[];
};

function msg(error: { message: string } | null): string | null {
  if (!error) return null;
  if (/parties_code_uq|routes_code_uq/.test(error.message)) return "That code is already used. Pick another.";
  if (/routes_name_key/.test(error.message)) return "A route already has that name.";
  return error.message;
}

export type RoutesData = { parties: Party[]; routes: Route[] };

/** Every party (with roles and contacts) and every route (with legs in order). */
export async function loadRoutes(db: SupabaseClient): Promise<RoutesData> {
  const [parties, routes] = await Promise.all([
    db.from("parties").select("*, party_roles(role, active), party_contacts(id, party_id, name, phone, email, sort)").order("name"),
    db.from("routes").select("*, route_legs(*)"),
  ]);
  if (parties.error) throw new Error(parties.error.message);
  if (routes.error) throw new Error(routes.error.message);
  type PartyDb = Omit<Party, "roles" | "contacts"> & { party_roles: Party["roles"] | null; party_contacts: PartyContact[] | null };
  type RouteDb = Omit<Route, "legs"> & { route_legs: RouteLeg[] | null };
  return {
    parties: ((parties.data ?? []) as PartyDb[]).map(({ party_roles, party_contacts, ...p }) => ({
      ...p,
      email_group: p.email_group ?? [],
      roles: party_roles ?? [],
      contacts: [...(party_contacts ?? [])].sort((a, b) => a.sort - b.sort),
    })),
    routes: sortRoutes(((routes.data ?? []) as RouteDb[]).map(({ route_legs, ...r }) => ({ ...r, legs: sortLegs(route_legs ?? []) }))),
  };
}

/** A week's route changes. */
export async function loadWeekRoutes(db: SupabaseClient, week: string): Promise<(WeekRoute & { id: string })[]> {
  const { data, error } = await db.from("week_routes").select("id, customer_id, route_id, note").eq("week_id", week);
  if (error) throw new Error(error.message);
  return (data ?? []) as (WeekRoute & { id: string })[];
}

// ---------------------------------------------------------------------------
// Parties
// ---------------------------------------------------------------------------
type PartyFields = Partial<Pick<Party, "name" | "short_name" | "code" | "address" | "email_group" | "vendor_number" | "color" | "notes" | "active">>;

export async function addParty(db: SupabaseClient, name: string, role: PartyRole): Promise<string | null> {
  const { data, error } = await db.from("parties").insert({ name, short_name: name }).select("id").single();
  if (error) return msg(error);
  return msg((await db.from("party_roles").insert({ party_id: (data as { id: string }).id, role })).error);
}

export async function updateParty(db: SupabaseClient, id: string, patch: PartyFields): Promise<string | null> {
  return msg((await db.from("parties").update(patch).eq("id", id)).error);
}

/** Turn a role on (adds it), off (keeps it, inactive), or remove it. */
export async function setPartyRole(db: SupabaseClient, partyId: string, role: PartyRole, state: "on" | "inactive" | "off"): Promise<string | null> {
  if (state === "off") return msg((await db.from("party_roles").delete().eq("party_id", partyId).eq("role", role)).error);
  return msg((await db.from("party_roles").upsert({ party_id: partyId, role, active: state === "on" }, { onConflict: "party_id,role" })).error);
}

export async function addPartyContact(db: SupabaseClient, partyId: string, sort: number): Promise<string | null> {
  return msg((await db.from("party_contacts").insert({ party_id: partyId, sort })).error);
}

export async function updatePartyContact(db: SupabaseClient, id: string, patch: Partial<Pick<PartyContact, "name" | "phone" | "email">>): Promise<string | null> {
  return msg((await db.from("party_contacts").update(patch).eq("id", id)).error);
}

export async function deletePartyContact(db: SupabaseClient, id: string): Promise<string | null> {
  return msg((await db.from("party_contacts").delete().eq("id", id)).error);
}

// ---------------------------------------------------------------------------
// Routes and legs
// ---------------------------------------------------------------------------
export async function addRoute(db: SupabaseClient, name: string, sort: number): Promise<string | null> {
  return msg((await db.from("routes").insert({ name, short_name: name, sort })).error);
}

export async function updateRoute(
  db: SupabaseClient,
  id: string,
  patch: Partial<Pick<Route, "name" | "code" | "short_name" | "color" | "sort" | "active" | "note">>,
): Promise<string | null> {
  return msg((await db.from("routes").update(patch).eq("id", id)).error);
}

export async function addLeg(db: SupabaseClient, routeId: string, legNo: number, partyId: string, role: RouteLeg["role"]): Promise<string | null> {
  return msg((await db.from("route_legs").insert({ route_id: routeId, leg_no: legNo, to_party_id: partyId, role })).error);
}

export async function updateLeg(
  db: SupabaseClient,
  id: string,
  patch: Partial<Pick<RouteLeg, "to_party_id" | "role" | "ship_weekday" | "ship_days_after" | "freight_category_id" | "note">>,
): Promise<string | null> {
  return msg((await db.from("route_legs").update(patch).eq("id", id)).error);
}

/** Delete a leg; the ones after it move up. */
export async function deleteLeg(db: SupabaseClient, route: Route, legId: string): Promise<string | null> {
  const err = msg((await db.from("route_legs").delete().eq("id", legId)).error);
  if (err) return err;
  const rest = route.legs.filter((l) => l.id !== legId).map((l) => l.id);
  return rest.length ? setLegOrder(db, route.id, rest) : null;
}

/** The legs in their new order (drag and drop, or up and down). */
export async function setLegOrder(db: SupabaseClient, routeId: string, legIds: string[]): Promise<string | null> {
  return msg((await db.rpc("set_route_leg_order", { p_route: routeId, p_legs: legIds })).error);
}

/** A location's default route (blank: Direct). Several at once (a chain's stores). */
export async function setDefaultRoute(db: SupabaseClient, customerIds: string[], routeId: string | null): Promise<string | null> {
  if (!customerIds.length) return null;
  return msg((await db.from("customers").update({ route_id: routeId }).in("id", customerIds)).error);
}

/** A location's route for one week only, with a note; clear: back to its default. */
export async function setWeekRoute(
  db: SupabaseClient,
  week: string,
  customerId: string,
  change: { routeId: string | null; note: string } | null,
): Promise<string | null> {
  if (!change) return msg((await db.from("week_routes").delete().eq("week_id", week).eq("customer_id", customerId)).error);
  if (!change.note.trim()) return "Add a note: why it goes another way this week.";
  return msg(
    (
      await db
        .from("week_routes")
        .upsert({ week_id: week, customer_id: customerId, route_id: change.routeId, note: change.note.trim() }, { onConflict: "week_id,customer_id" })
    ).error,
  );
}

/** Freight categories (P&L Setup) a leg can use. Admins only can read them; others get none. */
export async function loadFreightCategories(
  db: SupabaseClient,
): Promise<{ id: string; name: string; method: string; rate: number | null; per: string; from: string | null }[]> {
  const { data, error } = await db
    .from("expense_categories")
    .select("id, name, method, active, expense_category_rates(amount, effective_from)")
    .in("method", ["freight_pallet", "freight_weight"]);
  if (error) return [];
  type Row = { id: string; name: string; method: string; active: boolean; expense_category_rates: { amount: number | null; effective_from: string }[] | null };
  const today = todayISO();
  return ((data ?? []) as Row[])
    .filter((c) => c.active)
    .map((c) => {
      const now = (c.expense_category_rates ?? []).filter((r) => r.effective_from <= today).sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0];
      return {
        id: c.id,
        name: c.name,
        method: c.method,
        rate: now?.amount == null ? null : Number(now.amount),
        per: c.method === "freight_pallet" ? "per pallet" : "per lb of pallet weight",
        from: now?.effective_from ?? null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Who gets which shipping documents (party_documents, 12/8/26)
// ---------------------------------------------------------------------------
export type PartyDocRow = { id: string; party_id: string | null; customer_id: string | null; kind: DocTick; gets: boolean; reason: string };

export async function loadPartyDocuments(db: SupabaseClient): Promise<PartyDocRow[]> {
  const { data, error } = await db.from("party_documents").select("id, party_id, customer_id, kind, gets, reason");
  if (error) throw new Error(error.message);
  return (data ?? []) as PartyDocRow[];
}

/** Tick or untick a document for a party. Invoices need a reason (the price rule). */
export async function setPartyDocument(db: SupabaseClient, partyId: string, kind: DocTick, gets: boolean, reason = ""): Promise<string | null> {
  if (kind === "invoices" && gets && !reason.trim()) return "Say why this company gets invoices (prices) first.";
  const found = await db.from("party_documents").select("id").eq("party_id", partyId).eq("kind", kind).maybeSingle();
  if (found.error) return msg(found.error);
  const row = { gets, reason: reason.trim() };
  if (found.data) return msg((await db.from("party_documents").update(row).eq("id", (found.data as { id: string }).id)).error);
  return msg((await db.from("party_documents").insert({ party_id: partyId, kind, ...row })).error);
}
