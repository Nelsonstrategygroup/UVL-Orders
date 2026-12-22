// The week's shipping documents, loaded for the PDFs (12/8/26 prompt, stage
// B). Reads with the person's own session, so Row Level Security applies.
// Builds the input lib/calc/shippingDocs.ts works from, plus what the pages
// print (company, ship-from, contacts, each party's address and contacts).
// Counts and weights come only from the box records, as on all paperwork.

import type { SupabaseClient } from "@supabase/supabase-js";
import { labelCustomer } from "../calc/labels";
import { boxIdOf } from "../calc/manifest";
import { normalizeShipKey, routeIdFor, routeOfParty, sortLegs, sortRoutes, type Route, type RouteLeg, type WeekRoute } from "../calc/routes";
import type { SdChoice, SdContact, SdInput, SdParty } from "../calc/shippingDocs";
import { loadPallets } from "./scanning";

export type ShipContext = {
  week: string;
  inv: string | null;
  /** "Umpqua Valley Lamb", from Setup. */
  company: string;
  /** Blank: a line to write it on. */
  shipFrom: string;
  /** The paperwork contacts (Setup > Routes > Paperwork), blank ones left out. */
  contacts: SdContact[];
  /** Each route's color, for the band on its documents. */
  routeColor: Map<string, string>;
};

export type ShippingWeek = { input: SdInput; ctx: ShipContext };

type CustomerDb = { id: string; name: string; active: boolean; parent_customer_id: string | null; route_id?: string | null; delivery_day?: string | null };
type BoxDb = {
  id: string;
  product_id: string;
  weight: number | string | null;
  lot: string | null;
  pack_date: string | null;
  serial: string | null;
  label_no: number | null;
  case_no: string | null;
  pallet_id: string | null;
  created_at: string;
  orders: { customer_id: string } | null;
};

const BOX_COLS = "id, product_id, weight, lot, pack_date, serial, label_no, case_no, pallet_id, created_at";

function must<T>(r: { data: T | null; error: { message: string } | null }, what: string): T {
  if (r.error) throw new Error(`Couldn't read ${what}: ${r.error.message}`);
  return r.data as T;
}

export async function loadShippingWeek(db: SupabaseClient, week: string): Promise<ShippingWeek> {
  const [weekRow, settings, customersRes, partiesRes, routesRes, weekRoutesRes, choicesRes, productsRes, ordersRes, boxesRes, looseRes, invoicesRes, pallets] =
    await Promise.all([
      db.from("weeks").select("invoice_number").eq("id", week).maybeSingle(),
      // Everything, so a setting added later can't break the documents.
      db.from("app_settings").select("*").maybeSingle(),
      db.from("customers").select("*"),
      db.from("parties").select("*, party_contacts(name, phone, email, sort)"),
      db.from("routes").select("*, route_legs(*)"),
      db.from("week_routes").select("customer_id, route_id, note").eq("week_id", week),
      db.from("party_documents").select("*"),
      db.from("products").select("id, name"),
      db.from("orders").select("customer_id").eq("week_id", week),
      db.from("packing_weights").select(`${BOX_COLS}, orders!inner (customer_id, week_id)`).eq("orders.week_id", week),
      db.from("packing_weights").select(BOX_COLS).eq("week_id", week).is("order_id", null),
      // The weekly invoices only: a stand-alone sale doesn't ship with the week.
      db.from("invoices").select("id, customer_id, number, status, sale_no").eq("week_id", week).is("sale_no", null),
      loadPallets(db, week),
    ]);

  const custList = must(customersRes, "customers") as CustomerDb[];
  const byId = new Map(custList.map((c) => [c.id, c]));
  const routes = sortRoutes(
    (must(routesRes, "routes") as (Omit<Route, "legs"> & { route_legs: RouteLeg[] | null })[]).map(({ route_legs, ...r }) => ({
      ...r,
      legs: sortLegs(route_legs ?? []),
    })),
  );
  const weekRoutes = must(weekRoutesRes, "this week's routes") as WeekRoute[];
  type PartyDb = { id: string; name: string; short_name: string; address: string; active: boolean; party_contacts: (SdContact & { sort: number })[] | null };
  const parties = new Map<string, SdParty>(
    (must(partiesRes, "companies") as PartyDb[]).map((p) => [
      p.id,
      {
        id: p.id,
        name: p.name,
        shortName: p.short_name || p.name,
        address: p.address ?? "",
        contacts: [...(p.party_contacts ?? [])]
          .sort((a, b) => a.sort - b.sort)
          .map((c) => ({ name: c.name.trim(), phone: c.phone.trim(), email: c.email.trim() }))
          .filter((c) => c.name || c.phone || c.email),
        active: p.active,
      },
    ]),
  );
  const choices: SdChoice[] = (must(choicesRes, "who gets what") as { party_id: string | null; customer_id: string | null; kind: SdChoice["kind"]; gets: boolean; reason: string | null; only_customer_id?: string | null }[]).map(
    (c) => ({ partyId: c.party_id, customerId: c.customer_id, kind: c.kind, gets: c.gets, reason: c.reason ?? "", onlyCustomerId: c.only_customer_id ?? null }),
  );
  const productName = new Map((must(productsRes, "products") as { id: string; name: string }[]).map((p) => [p.id, p.name]));

  const boxRows = [...(must(boxesRes, "boxes") as unknown as BoxDb[]), ...(must(looseRes, "boxes") as unknown as BoxDb[]).map((b) => ({ ...b, orders: null }))];
  const boxes: SdInput["boxes"] = boxRows.map((b) => ({
    id: b.id,
    customerId: b.orders?.customer_id ?? null,
    palletId: b.pallet_id,
    product: productName.get(b.product_id) ?? "Product",
    boxId: boxIdOf(b),
    lot: b.lot ?? "",
    lb: b.weight == null || b.weight === "" ? null : Number(b.weight),
    at: b.created_at,
    packDate: b.pack_date,
  }));

  // The week's locations: everyone with an order or a box, in name order (PCC's stores by number).
  const ids = new Set<string>([
    ...(must(ordersRes, "orders") as { customer_id: string }[]).map((o) => o.customer_id),
    ...boxes.map((b) => b.customerId).filter((x): x is string => !!x),
  ]);
  const locations: SdInput["locations"] = [...ids]
    .map((id) => byId.get(id))
    .filter((c): c is CustomerDb => !!c)
    .map((c) => {
      const parent = c.parent_customer_id ? byId.get(c.parent_customer_id) : undefined;
      return {
        id: c.id,
        name: labelCustomer(c.name, parent?.name),
        labelName: parent ? parent.name.trim() : c.name.trim(),
        labelLocation: parent ? c.name.trim() : "",
        chainId: c.parent_customer_id,
        routeId: routeIdFor(c.id, byId, weekRoutes),
        // A store with no day of its own takes its chain's.
        deliveryDay: c.delivery_day ?? parent?.delivery_day ?? null,
        sortName: parent ? `${parent.name}: ${c.name}` : c.name,
      };
    })
    .sort((a, b) => a.sortName.localeCompare(b.sortName, undefined, { numeric: true, sensitivity: "base" }))
    .map((l) => ({ id: l.id, name: l.name, labelName: l.labelName, labelLocation: l.labelLocation, chainId: l.chainId, routeId: l.routeId, deliveryDay: l.deliveryDay }));

  // Pallets: a ship-to from before routes goes on the route ending at its distributor.
  const routeOf = routeOfParty(routes);
  const sdPallets: SdInput["pallets"] = pallets.map((p) => ({
    id: p.id,
    tag: p.tag,
    shipDate: p.ship_date ?? null,
    shipKeys: p.shipKeys.map((k) => normalizeShipKey(k, routeOf)),
  }));

  const invoices = (must(invoicesRes, "invoices") as { id: string; customer_id: string; number: string | null; status: string }[]).map((i) => ({
    id: i.id,
    customerId: i.customer_id,
    number: i.number,
    status: i.status,
  }));

  const wr = must(weekRow, "the week") as { invoice_number: number | null } | null;
  const set = must(settings, "settings") as
    | ({ company_name?: string; ship_from_address?: string } & Partial<Record<`contact${1 | 2}_${"name" | "phone" | "email"}`, string>>)
    | null;
  const inv = wr?.invoice_number == null ? null : String(wr.invoice_number);
  return {
    input: { week, inv, routes, parties, locations, boxes, pallets: sdPallets, invoices, choices },
    ctx: {
      week,
      inv,
      company: set?.company_name?.trim() || "Umpqua Valley Lamb",
      shipFrom: set?.ship_from_address?.trim() ?? "",
      contacts: ([1, 2] as const)
        .map((n) => ({
          name: (set?.[`contact${n}_name`] ?? "").trim(),
          phone: (set?.[`contact${n}_phone`] ?? "").trim(),
          email: (set?.[`contact${n}_email`] ?? "").trim(),
        }))
        .filter((c) => c.name || c.phone || c.email),
      routeColor: new Map(routes.map((r) => [r.id, r.color])),
    },
  };
}
