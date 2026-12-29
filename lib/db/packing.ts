// Reads and writes for the Packing screen (stage 3: packing by weight).
// The packing role may read orders, order lines, products, weeks, customers,
// distributors (Ships to), and names; and read and write packing_lines (marks and
// counts), packing_weights, and packing_orders (pallet). Nothing else.

import type { SupabaseClient } from "@supabase/supabase-js";
import { boxName, groupLead, packedWith } from "../calc/packTogether";
import { qtyText } from "../orders";
import { customerRank, displayName } from "../calc/customers";
import { labelCustomer, labelList, reportLabels, type LabelList } from "../calc/labels";
import { orderTablesByCategory, type LabelCategory } from "../calc/labelCategories";
import { sheetRows, type SheetLabel, type SheetRow } from "../calc/packSheet";
import type { BoxSetup } from "../calc/boxes";
import { stockOf } from "../calc/caseItems";
import { num } from "../calc/num";
import { FROM_FREEZER, freezerPart } from "../calc/fromFreezer";
import { assignPulls, lineKey, type LinePull, type PullBox, type PullLine, type SavedPull } from "../calc/freezerPull";
import { toProductUnit } from "../calc/units";
import { boxCount, orderPacked, type BoxCount, type BoxCountRow, type PackLine, type Weight } from "../calc/packing";
import type { Qty } from "../calc/types";
import { withSource } from "./source";
import { destination, routeIdFor, routeOfParty, shipKeyFor, sortLegs, sortRoutes, type Route, type RouteLeg, type WeekRoute } from "../calc/routes";

export type PackProduct = {
  id: string;
  name: string;
  unit: string;
  sort: number;
  lb_per_unit: number | null;
  /** A remainder up to this many lb goes in the last full box (Le Trim). Missing on a copy kept before 12/21/26. */
  fold_in_lb?: number | null;
  /** Pieces in a pack (shanks: 2), so packs and pieces convert (11/10/26). Missing on a copy kept before then. */
  pieces_per_pack?: number | null;
  /** How many fit in one box; null if not known yet. */
  per_box: number | null;
  active: boolean;
  group_name: string;
  /** Packed in one box with the products of the same name (Organs); blank or missing: on its own. */
  packed_with?: string;
  /** A box of this also counts toward that product (Front Shanks: Mixed Shanks). Missing on a copy kept before 11/18/26. */
  fills_product_id?: string | null;
  /** A case of that product (ground lamb). Missing on a copy kept before 12/22/26. */
  case_of?: string | null;
  /** Normal box weight in lb; a scanned box outside it gets a warning. */
  box_lb_min: number | null;
  box_lb_max: number | null;
  /** Printed on box labels; blank means the name. */
  label_name: string;
  /** Weight blanks on the packing sheet when the box count isn't known; null: the setting. */
  pack_blanks: number | null;
  /** Its box label category and place in it (12/2/26); missing on a copy kept before then. */
  label_category_id?: string | null;
  label_sort?: number | null;
};

/** Marks on one line: an optional piece count, not filled, and a flag. */
export type LineMark = { count: number | null; shorted: boolean; flagged: boolean; flagNote: string };

export type PackWeight = Weight & {
  id: string;
  by: string | null;
  at: string;
  /** weigh (the weigh panel), scan, or manual (a label typed in). */
  source: string;
  gtin: string | null;
  serial: string | null;
  lot: string | null;
  case_no: string | null;
  pallet_id: string | null;
  /** Made on the phone; set for weights saved through the outbox. */
  client_id: string | null;
  /** Which box of the customer's product (its place on the packing sheet), and its label number (change request 10/26/26). */
  slot: number | null;
  label_no: number | null;
  /** The box type it went in (scan-to-pallet routing). */
  box_type_id?: string | null;
  /** A product not on the customer's order, and when (and by whom) it was checked as correct for the shipment (10/26/26). */
  off_order?: boolean;
  extra_ok_at?: string | null;
  extra_ok_by_name?: string | null;
  /** What Mohawk's label says, when the box counts as another product (11/18/26). */
  label_product_id?: string | null;
  /** The product was changed by hand: why, when and by whom (11/18/26). */
  correction_reason?: string | null;
  corrected_at?: string | null;
  corrected_by_name?: string | null;
};

export type PackOrder = {
  id: string;
  customerId: string;
  customerName: string;
  /** Box label line 1: "PCC #02 Kirkland". */
  labelCustomer: string;
  /** On a printed label: the customer ("PCC", or the business), and the location ("#02 Kirkland", or ""). */
  labelName: string;
  labelLocation: string;
  /** Distributor, then name. */
  sortKey: string;
  /** The customer's standing notes (delivery times and so on). */
  standingNotes: string;
  /** Notes on this week's order. */
  orderNotes: string;
  /** Where its route ends ("Plymouth Poultry"), or null for Direct (Ships to 10/26/26; routes 12/2/26). */
  group: string | null;
  /** Its route this week (the week's change, else its default); null: Direct. Missing on a copy kept before routes. */
  routeId?: string | null;
  spot: string;
  /** Its shipment: "route:<id>" on a route, "customer:<id>" for Direct ("point:<id>" before routes). */
  shipKey: string;
  /** Where its shipment goes: the party its route ends at (the distributor), or null for Direct. */
  shipsToPointId: string | null;
  lines: Qty;
  /** Lines taken in another unit than the product's own ("lb" for a piece product). */
  units: Record<string, string>;
  /**
   * From freezer (12/11/26): how much of each line comes out of the freezer,
   * in the same unit as `lines`. Part of `lines`, not on top of it. Missing: all fresh.
   */
  freezer?: Qty;
  marks: Record<string, LineMark>;
  weights: PackWeight[];
  pallet: string;
  /** Who last weighed or marked something, and when. */
  lastBy: string | null;
  lastAt: string | null;
};

export type PackingData = {
  week: string;
  processDate: string | null;
  /** When box labels were printed for this week, and their fingerprint. */
  labelsHash: string | null;
  labelsPrintedAt: string | null;
  /** When the week's pallet paperwork was last sent to print (SPEC 19; missing on older copies). */
  paperworkPrintedAt?: string | null;
  /** Boxes put back from Deleted boxes: who and when, by box id (SPEC 19). */
  restored?: Map<string, { at: string; by: string }>;
  /** Boxes that came out of the freezer: no Delete scan for them (use the freezer). */
  fromFreezer?: Set<string>;
  /** The cut sheet's INV#, if set (printed on the box label list). */
  invNumber: string | null;
  products: Map<string, PackProduct>;
  /** Orders with something on them, by distributor, then by name. */
  orders: PackOrder[];
  /** Boxes scanned this week that no open order needed (no customer yet). */
  unassigned: PackWeight[];
  /** Distributors (where routes end), by id. */
  points: Map<string, string>;
  /** Routes with their legs (12/2/26); missing on a copy kept before routes. */
  routes?: Route[];
  /** Party names, by id (12/2/26). */
  partyNames?: Map<string, string>;
  /** The week's route changes (Pallets page). */
  weekRoutes?: WeekRoute[];
  /** A distributor's id to the route ending there, for pallets started before routes. */
  routeOf?: Map<string, string>;
  /** Distributors with their paperwork details (short name, code, carrier, color), by id (11/2/26). Missing on a copy saved on a phone before then. */
  distributors?: Map<string, Distributor>;
  /** The primary and secondary contacts printed on the paperwork (blank ones left out). */
  contacts?: Contact[];
  /** For the pallet manifest: the company name and the ship-from address (blank: a line to write it on). */
  company: string;
  shipFrom: string;
  /** Box label numbers given out for the week, by box (customer|product|box). Empty until the Box Label Report or the packing sheet hands them out. */
  labelNumbers: Map<string, number>;
  /** Weight blanks on the packing sheet: when the box count isn't known, and spares after known boxes. */
  blanks: { unknown: number; spare: number };
  /** Box label categories (12/2/26), in any order; missing on a copy kept before then (labels print by product group). */
  labelCategories?: LabelCategory[];
  /**
   * Freezer pulls (12/13/26): the boxes in the freezer and the week's saved pulls, so the From freezer
   * labels say which box to pull. Missing (a copy kept before then, or no access to the freezer): freezer
   * parts are boxed like fresh, as before.
   */
  freezerStock?: { boxes: PullBox[]; saved: SavedPull[] };
};

/** A distributor as the paperwork needs it (Setup > Ships to; 11/2/26). */
export type Distributor = {
  id: string;
  name: string;
  /** "Plymouth": pallets are "Plymouth 1 of 3". */
  shortName: string;
  /** "PP": large on the cross dock sheet and pallet labels. */
  code: string;
  carrier: string;
  crossDock: string;
  /** #RRGGBB. */
  color: string;
  active: boolean;
};

/** A contact printed on the paperwork. */
export type Contact = { name: string; phone: string; email: string };

/** A consolidation_points row as a Distributor; fields missing before their migration fall back. */
export function toDistributor(g: { id: string; name: string; short_name?: string; code?: string; carrier?: string; cross_dock?: string; color?: string; active?: boolean }): Distributor {
  return {
    id: g.id,
    name: g.name,
    shortName: (g.short_name ?? "").trim() || g.name,
    code: (g.code ?? "").trim(),
    carrier: (g.carrier ?? "").trim(),
    crossDock: (g.cross_dock ?? "").trim(),
    color: /^#[0-9a-f]{6}$/i.test(g.color ?? "") ? g.color! : "#3B5E27",
    active: g.active ?? true,
  };
}

function must<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

/** Each line of an order as the packing rules see it. */
export function packLines(o: PackOrder, products: Map<string, PackProduct>): [string, PackLine][] {
  return Object.entries(o.lines)
    .filter(([, q]) => q > 0)
    .sort(([a], [b]) => (products.get(a)?.sort ?? 1e9) - (products.get(b)?.sort ?? 1e9))
    .map(([pid, q]) => {
      const m = o.marks[pid];
      // Packed together (Organs): a box of any of them counts for each.
      const group = packedWith(pid, products);
      const weight = o.weights.filter((w) => group.includes(w.product_id)).reduce((s, w) => s + w.weight, 0);
      const others = group.filter((id) => id !== pid).map((id) => products.get(id)?.name ?? id);
      // A piece product taken in pounds: the whole pieces it comes to (Lucas, 11/7/26).
      const prod = products.get(pid);
      const unit = o.units[pid] ?? prod?.unit ?? "each";
      const pieces = prod && unit === "lb" && prod.unit !== "lb" && (prod.lb_per_unit ?? 0) > 0 ? toProductUnit(q, unit, prod) : undefined;
      return [
        pid,
        {
          ordered: q,
          unit,
          ...(pieces != null ? { pieces, pieceUnit: prod!.unit } : {}),
          weight,
          count: m?.count ?? null,
          shorted: m?.shorted ?? false,
          flagged: m?.flagged ?? false,
          flagNote: m?.flagNote ?? "",
          together: others.length ? others.join(", ") : undefined,
        },
      ];
    });
}

type WeightRow = {
  id: string;
  product_id: string;
  weight: number;
  box_no: number | null;
  slot: number | null;
  label_no: number | null;
  box_type_id: string | null;
  off_order?: boolean;
  extra_ok_by?: string | null;
  extra_ok_at?: string | null;
  created_by: string | null;
  created_at: string;
  source: string;
  gtin: string | null;
  serial: string | null;
  lot: string | null;
  case_no: string | null;
  pallet_id: string | null;
  client_id: string | null;
  label_product_id?: string | null;
  corrected_at?: string | null;
  corrected_by?: string | null;
  correction_reason?: string | null;
};

const WEIGHT_COLS =
  "id, product_id, weight, box_no, slot, label_no, box_type_id, off_order, extra_ok_by, extra_ok_at, created_by, created_at, source, gtin, serial, lot, case_no, pallet_id, client_id, label_product_id, corrected_at, corrected_by, correction_reason";

export async function loadPacking(db: SupabaseClient, week: string): Promise<PackingData> {
  const [weekRow, orders, customers, groups, products, people, sheet, labels, settings, loose, labelCats, routesRes, partiesRes, weekRoutesRes, restoredRes, freezerRes, printedRes] = await Promise.all([
    db.from("weeks").select("process_date, labels_hash, labels_printed_at").eq("id", week).maybeSingle(),
    db
      .from("orders")
      .select(
        // Every line column, so freezer_qty (12/11/26) can't break Packing before its migration runs.
        `id, customer_id, notes, order_lines(*), packing_lines(product_id, packed_qty, shorted, flagged, flag_note, packed_by, packed_at), packing_weights(${WEIGHT_COLS}), packing_orders(pallet, updated_by, updated_at, created_at)`,
      )
      .eq("week_id", week),
    // Everything, so route_id (12/2/26) can't break Packing before its migration runs.
    db.from("customers").select("*"),
    // Everything, so the paperwork's fields (short name, code, color) can't break Packing before their migration runs.
    db.from("consolidation_points").select("*"),
    // Everything, so the label category columns (12/2/26) can't break Packing before their migration runs.
    db.from("products").select("*").order("sort"),
    db.from("profiles").select("id, display_name"),
    // The INV#: the week's invoice number (the same on the cut sheet, manifest and invoices).
    db.from("weeks").select("invoice_number").eq("id", week).maybeSingle(),
    db.from("box_labels").select("number, key").eq("week_id", week),
    // Everything, so a setting added later (ship_from_address) can't break Packing before its migration runs.
    db.from("app_settings").select("*").maybeSingle(),
    db
      .from("packing_weights")
      .select(WEIGHT_COLS)
      .eq("week_id", week)
      .is("order_id", null),
    // Box label categories (12/2/26): without them the labels print by product group, as before.
    db.from("label_categories").select("id, name, sort, is_default"),
    // Routes (12/2/26). Before their migration these fail, and Packing uses Ships to as before.
    db.from("routes").select("*, route_legs(*)"),
    db.from("parties").select("*"),
    db.from("week_routes").select("customer_id, route_id, note").eq("week_id", week),
    // Deleted records (12/7/26). Before their migration these fail, and Packing works as before.
    db.rpc("restored_boxes", { p_week: week }),
    db.from("freezer_takes").select("packing_weight_id").eq("week_id", week).is("put_back_at", null).not("packing_weight_id", "is", null),
    db.from("weeks").select("paperwork_printed_at").eq("id", week).maybeSingle(),
  ]);
  const freezerStock = await loadFreezerStock(db, week);

  const custList = must(customers) as {
    id: string;
    name: string;
    active: boolean;
    call_day: string | null;
    parent_customer_id: string | null;
    notes: string;
    ships_to_point_id: string | null;
    route_id?: string | null;
  }[];
  const byId = new Map(custList.map((c) => [c.id, c]));
  // Routes (12/2/26): where each route ends is the "distributor" the paperwork names,
  // with the route's carrier and cross dock. Without them (before the migration): Ships to.
  const useRoutes = !routesRes.error && !partiesRes.error;
  const routes: Route[] = useRoutes
    ? sortRoutes(
        ((routesRes.data ?? []) as (Omit<Route, "legs"> & { route_legs: RouteLeg[] | null })[]).map(({ route_legs, ...r }) => ({
          ...r,
          legs: sortLegs(route_legs ?? []),
        })),
      )
    : [];
  const partyList = useRoutes ? ((partiesRes.data ?? []) as (Partial<Distributor> & { id: string; name: string; short_name?: string; code?: string; color?: string; active?: boolean })[]) : [];
  const partyNames = new Map(partyList.map((x) => [x.id, x.name]));
  const weekRoutes = useRoutes && !weekRoutesRes.error ? ((weekRoutesRes.data ?? []) as WeekRoute[]) : [];
  const routeById = new Map(routes.map((r) => [r.id, r]));
  const pointList = useRoutes ? partyList : ((must(groups) ?? []) as (Partial<Distributor> & { id: string; name: string })[]);
  const pointName = new Map(pointList.map((g) => [g.id, g.name]));
  const distributors = new Map(pointList.map((g) => [g.id, toDistributor(g)]));
  if (useRoutes)
    for (const r of [...routes].reverse()) {
      // The first route (by sort) ending at a party gives its carrier and cross dock.
      const end = destination(r);
      const d = end ? distributors.get(end) : undefined;
      if (!end || !d) continue;
      const named = (role: RouteLeg["role"]) => r.legs.filter((l) => l.role === role && l.to_party_id !== end).map((l) => partyNames.get(l.to_party_id) ?? "").filter(Boolean).join(", ");
      distributors.set(end, { ...d, carrier: named("carrier") || d.carrier, crossDock: named("cross_dock") || d.crossDock, color: r.color || d.color });
    }
  const names = new Map((must(people) as { id: string; display_name: string }[]).map((p) => [p.id, p.display_name]));
  const toWeight = (w: WeightRow): PackWeight => ({
    id: w.id,
    product_id: w.product_id,
    weight: num(w.weight),
    box_no: w.box_no,
    slot: w.slot,
    label_no: w.label_no,
    box_type_id: w.box_type_id ?? null,
    off_order: !!w.off_order,
    extra_ok_at: w.extra_ok_at ?? null,
    extra_ok_by_name: w.extra_ok_by ? (names.get(w.extra_ok_by) ?? "Someone") : null,
    by: w.created_by ? (names.get(w.created_by) ?? "Someone") : null,
    at: w.created_at,
    source: w.source ?? "weigh",
    gtin: w.gtin,
    serial: w.serial,
    lot: w.lot,
    case_no: w.case_no,
    pallet_id: w.pallet_id,
    client_id: w.client_id,
    label_product_id: w.label_product_id ?? null,
    correction_reason: w.correction_reason ?? null,
    corrected_at: w.corrected_at ?? null,
    corrected_by_name: w.corrected_by ? (names.get(w.corrected_by) ?? "Someone") : null,
  });

  type Row = {
    id: string;
    customer_id: string;
    notes: string;
    order_lines: {
      product_id: string;
      qty: number;
      unit: string | null;
      only_if_extra?: boolean;
      fill_qty?: number | string | null;
      freezer_qty?: number | string | null;
    }[];
    packing_lines: {
      product_id: string;
      packed_qty: number | null;
      shorted: boolean;
      flagged: boolean;
      flag_note: string;
      packed_by: string | null;
      packed_at: string;
    }[];
    packing_weights: WeightRow[];
    packing_orders:
      | { pallet: string; updated_by: string | null; updated_at: string | null; created_at: string }
      | { pallet: string; updated_by: string | null; updated_at: string | null; created_at: string }[]
      | null;
  };

  const list: PackOrder[] = [];
  const unitOf = new Map(((must(products) as PackProduct[]) ?? []).map((x) => [x.id, x]));
  for (const o of must(orders) as Row[]) {
    const lines: Qty = {};
    const units: Record<string, string> = {};
    let freezer: Qty | undefined;
    for (const l of o.order_lines ?? []) {
      if (num(l.qty) <= 0) continue;
      const fz = freezerPart(num(l.qty), num(l.freezer_qty ?? 0));
      // "Only if extra" (11/8/26): packed as what it will get, in the product's own unit; nothing: not on Packing.
      // Its freezer part is firm (12/11/26), so it's packed on top, in the product's own unit too.
      if (l.only_if_extra) {
        const p = unitOf.get(l.product_id);
        const fzOwn = fz > 0 ? (p ? toProductUnit(fz, l.unit ?? undefined, { unit: p.unit, lb_per_unit: p.lb_per_unit == null ? null : num(p.lb_per_unit), pieces_per_pack: p.pieces_per_pack == null ? null : num(p.pieces_per_pack) }) : fz) : 0;
        const got = num(l.fill_qty ?? 0) + fzOwn;
        if (got > 0) lines[l.product_id] = got;
        if (fzOwn > 0) (freezer ??= {})[l.product_id] = fzOwn;
        continue;
      }
      lines[l.product_id] = num(l.qty);
      if (l.unit) units[l.product_id] = l.unit;
      if (fz > 0) (freezer ??= {})[l.product_id] = fz;
    }
    if (!Object.keys(lines).length) continue;

    let lastAt: string | null = null;
    let lastBy: string | null = null;
    const touch = (at: string | null, by: string | null) => {
      if (at && (!lastAt || at > lastAt)) {
        lastAt = at;
        lastBy = by;
      }
    };
    const marks: Record<string, LineMark> = {};
    for (const p of o.packing_lines ?? []) {
      marks[p.product_id] = {
        count: p.packed_qty == null ? null : num(p.packed_qty),
        shorted: p.shorted,
        flagged: p.flagged,
        flagNote: p.flag_note ?? "",
      };
      touch(p.packed_at, p.packed_by);
    }
    const weights: PackWeight[] = (o.packing_weights ?? [])
      .map((w) => toWeight(w))
      .sort((a, b) => a.at.localeCompare(b.at));
    for (const w of o.packing_weights ?? []) touch(w.created_at, w.created_by);
    // packing_orders is one-to-one with orders, so it may come back as an object or a one-item list.
    const po = Array.isArray(o.packing_orders) ? o.packing_orders[0] : o.packing_orders;
    if (po) touch(po.updated_at ?? po.created_at, po.updated_by);

    const cust = byId.get(o.customer_id);
    const routeId = useRoutes ? routeIdFor(o.customer_id, byId, weekRoutes) : null;
    const route = routeId ? routeById.get(routeId) : undefined;
    const pointId = useRoutes ? (route ? destination(route) : null) : (cust?.ships_to_point_id ?? null);
    const group = pointId ? { name: pointName.get(pointId) ?? "Distributor" } : undefined;
    const name = cust ? displayName(cust, byId) : "Unknown customer";
    const parent = cust?.parent_customer_id ? byId.get(cust.parent_customer_id) : undefined;
    const labelName = cust ? labelCustomer(cust.name, parent?.name) : name;
    list.push({
      id: o.id,
      customerId: o.customer_id,
      customerName: name,
      labelCustomer: labelName,
      labelName: parent ? parent.name.trim() : (cust?.name ?? name).trim(),
      labelLocation: parent && cust ? cust.name.trim() : "",
      sortKey: "",
      standingNotes: (cust?.notes ?? "").trim(),
      orderNotes: (o.notes ?? "").trim(),
      group: group?.name ?? null,
      spot: "",
      shipKey: useRoutes ? shipKeyFor(o.customer_id, route ? routeId : null) : pointId ? `point:${pointId}` : `customer:${o.customer_id}`,
      shipsToPointId: pointId,
      routeId: route ? routeId : null,
      lines,
      units,
      ...(freezer ? { freezer } : {}),
      marks,
      weights,
      pallet: po?.pallet ?? "",
      lastBy: lastBy ? (names.get(lastBy) ?? "Someone") : null,
      lastAt,
    });
  }

  // The shared customer order (Lucas, 11/6/26): customers with locations
  // first, then everyone else by name. Screens that show distributor
  // headings (Packing, Plan pallets) keep each distributor's customers
  // together themselves.
  const rank = customerRank(byId);
  list.sort((a, b) => (rank.get(a.customerId) ?? 1e9) - (rank.get(b.customerId) ?? 1e9));
  list.forEach((o, i) => (o.sortKey = String(i).padStart(6, "0")));

  const prods = ((must(products) as PackProduct[]) ?? []).map((x) => ({
    ...x,
    lb_per_unit: x.lb_per_unit == null ? null : num(x.lb_per_unit),
    fold_in_lb: x.fold_in_lb == null ? null : num(x.fold_in_lb),
    pieces_per_pack: x.pieces_per_pack == null ? null : num(x.pieces_per_pack),
    per_box: x.per_box == null ? null : num(x.per_box),
    box_lb_min: x.box_lb_min == null ? null : num(x.box_lb_min),
    box_lb_max: x.box_lb_max == null ? null : num(x.box_lb_max),
    pack_blanks: x.pack_blanks == null ? null : num(x.pack_blanks),
    label_sort: x.label_sort == null ? null : num(x.label_sort),
  }));
  const set = must(settings) as {
    pack_unknown_blanks: number;
    pack_spare_blanks: number;
    company_name?: string;
    ship_from_address?: string;
  } & Partial<Record<`contact${1 | 2}_${"name" | "phone" | "email"}`, string>> | null;
  const wr = must(weekRow) as { process_date: string | null; labels_hash: string | null; labels_printed_at: string | null } | null;
  const invN = sheet.error ? null : ((sheet.data as { invoice_number: number | null } | null)?.invoice_number ?? null);
  const inv = invN == null ? null : String(invN);
  return {
    week,
    processDate: wr?.process_date ?? null,
    labelsHash: wr?.labels_hash ?? null,
    labelsPrintedAt: wr?.labels_printed_at ?? null,
    paperworkPrintedAt: printedRes.error ? null : ((printedRes.data as { paperwork_printed_at: string | null } | null)?.paperwork_printed_at ?? null),
    restored: new Map(
      (restoredRes.error ? [] : ((restoredRes.data ?? []) as { box_id: string; restored_at: string; restored_by_name: string }[])).map((r) => [
        r.box_id,
        { at: r.restored_at, by: r.restored_by_name },
      ]),
    ),
    fromFreezer: new Set((freezerRes.error ? [] : ((freezerRes.data ?? []) as { packing_weight_id: string }[])).map((r) => r.packing_weight_id)),
    invNumber: inv?.trim() || null,
    products: new Map(prods.map((p) => [p.id, p])),
    labelCategories: labelCats.error ? [] : ((labelCats.data ?? []) as LabelCategory[]),
    unassigned: ((loose.error ? [] : loose.data) as WeightRow[]).map((w) => toWeight(w)),
    points: pointName,
    distributors,
    ...(useRoutes ? { routes, partyNames, weekRoutes, routeOf: routeOfParty(routes) } : {}),
    contacts: [1, 2]
      .map((n) => ({
        name: (set?.[`contact${n as 1 | 2}_name`] ?? "").trim(),
        phone: (set?.[`contact${n as 1 | 2}_phone`] ?? "").trim(),
        email: (set?.[`contact${n as 1 | 2}_email`] ?? "").trim(),
      }))
      .filter((c) => c.name || c.phone || c.email),
    company: set?.company_name?.trim() || "Umpqua Valley Lamb",
    shipFrom: set?.ship_from_address?.trim() ?? "",
    labelNumbers: new Map((must(labels) as { number: number; key: string }[]).map((l) => [l.key, l.number])),
    blanks: { unknown: set?.pack_unknown_blanks ?? 3, spare: set?.pack_spare_blanks ?? 1 },
    orders: list,
    ...(freezerStock ? { freezerStock } : {}),
  };
}

const n0 = (v: unknown) => (v == null ? null : Number(v));
const toPullBox = (r: Record<string, unknown>): PullBox => ({
  id: String(r.id),
  product_id: String(r.product_id),
  gtin: (r.gtin as string | null) ?? null,
  serial: (r.serial as string | null) ?? null,
  lot: (r.lot as string | null) ?? null,
  pack_date: (r.pack_date as string | null) ?? null,
  added_on: String(r.added_on),
  weight_lb: n0(r.weight_lb),
  qty: Number(r.qty),
  qty_left: Number(r.qty_left),
  count_in_box: n0(r.count_in_box),
});

/** The boxes in the freezer and the week's saved pulls (12/13/26). Null if the freezer can't be read; no saved pulls before their migration. */
export async function loadFreezerStock(db: SupabaseClient, week: string): Promise<PackingData["freezerStock"] | null> {
  const [boxes, saved] = await Promise.all([
    db
      .from("freezer_boxes")
      .select("id, product_id, gtin, serial, lot, pack_date, added_on, weight_lb, qty, qty_left, count_in_box")
      .gt("qty_left", 0)
      .order("id")
      .range(0, 4999),
    db.rpc("freezer_pulls_for_week", { p_week: week }),
  ]);
  if (boxes.error) return null;
  return {
    boxes: ((boxes.data ?? []) as Record<string, unknown>[]).map(toPullBox),
    saved: saved.error
      ? []
      : ((saved.data ?? []) as Record<string, unknown>[]).map((r) => ({
          order_id: String(r.order_id),
          product_id: String(r.product_id),
          box_id: String(r.box_id),
          position: Number(r.position),
          gone: !!r.gone,
          box: toPullBox({ ...r, id: r.box_id, product_id: r.box_product_id }),
        })),
  };
}

/** Save the boxes these lines pull (when labels or the pick list print). */
export async function saveFreezerPulls(
  db: SupabaseClient,
  week: string,
  lines: { order_id: string; product_id: string; box_ids: string[] }[],
): Promise<string | null> {
  if (!lines.length) return null;
  const { error } = await db.rpc("save_freezer_pulls", { p_week: week, p_lines: lines });
  return error ? error.message : null;
}

/**
 * Which freezer box each From freezer line pulls, oldest first (12/13/26), in the labels' order.
 * Null without the freezer (a copy kept before then): freezer parts are boxed like fresh.
 * Packed-together products (Organs) keep their one write-in label.
 */
export function freezerPulls(data: PackingData): Map<string, LinePull> | null {
  if (!data.freezerStock) return null;
  const lines: PullLine[] = [];
  for (const o of [...data.orders].sort((a, b) => a.sortKey.localeCompare(b.sortKey))) {
    for (const [pid, fz] of Object.entries(o.freezer ?? {})) {
      const part = freezerPart(num(o.lines[pid]), fz);
      const p = data.products.get(pid);
      if (!(part > 0) || !p || packedWith(pid, data.products).length > 1) continue;
      const need = toProductUnit(part, o.units[pid], {
        unit: p.unit,
        lb_per_unit: p.lb_per_unit == null ? null : num(p.lb_per_unit),
        pieces_per_pack: p.pieces_per_pack == null ? null : num(p.pieces_per_pack),
      });
      const stock = stockOf(pid, data.products);
      if (need > 0) lines.push({ orderId: o.id, productId: pid, customer: o.labelCustomer, need: need * stock.per, ...(stock.id !== pid ? { stockId: stock.id } : {}) });
    }
  }
  const pulls = assignPulls(lines, data.freezerStock.boxes, data.freezerStock.saved, (pid) => data.products.get(pid)?.unit ?? "each");
  // A case line pulls its pack item's boxes (12/22/26); the labels and pick list say it in cases.
  for (const l of lines) {
    if (!l.stockId) continue;
    const { per } = stockOf(l.productId, data.products);
    const lp = pulls.get(lineKey(l.orderId, l.productId));
    if (!lp) continue;
    const cases = (n: number) => Math.round((n / per) * 1000) / 1000;
    pulls.set(lineKey(l.orderId, l.productId), { ...lp, short: cases(lp.short), pulls: lp.pulls.map((x) => ({ ...x, covers: cases(x.covers) })) });
  }
  return pulls;
}

/** Record one weight (one box or case, or the whole line). Returns its id. */
export async function addWeight(
  db: SupabaseClient,
  orderId: string,
  productId: string,
  weight: number,
  boxNo: number | null,
  box: { slot: number | null; label_no: number | null } = { slot: null, label_no: null },
): Promise<{ id: string | null; error: string | null }> {
  const { data, error } = await db
    .from("packing_weights")
    .insert({ order_id: orderId, product_id: productId, weight, box_no: boxNo, ...box })
    .select("id")
    .single();
  return { id: (data?.id as string | undefined) ?? null, error: error ? error.message : null };
}

export async function removeWeight(db: SupabaseClient, id: string): Promise<string | null> {
  const { error } = await db.from("packing_weights").delete().eq("id", id);
  return error ? error.message : null;
}

/** Save a line's marks: piece count, not filled, flag and note. */
export async function saveMark(
  db: SupabaseClient,
  orderId: string,
  productId: string,
  m: LineMark,
): Promise<string | null> {
  const { error } = await db.from("packing_lines").upsert(
    {
      order_id: orderId,
      product_id: productId,
      packed_qty: m.count,
      shorted: m.shorted,
      flagged: m.flagged,
      flag_note: m.flagNote,
    },
    { onConflict: "order_id,product_id" },
  );
  return error ? error.message : null;
}

/** Save the pallet a customer's order went on. */
export async function savePallet(db: SupabaseClient, orderId: string, pallet: string): Promise<string | null> {
  const { error } = await db.from("packing_orders").upsert({ order_id: orderId, pallet }, { onConflict: "order_id" });
  return error ? error.message : null;
}

/** The box label list for a week's packing data (SPEC 12.5). With `palletOf` (customer -> planned pallet tag), each label carries its store's pallet. */
export function packingLabels(
  data: PackingData,
  boxes: BoxSetup,
  palletOf?: Map<string, string>,
  pulls: Map<string, LinePull> | null = freezerPulls(data),
): LabelList {
  const pullsOf = (o: PackOrder) => {
    const mine = Object.keys(o.freezer ?? {}).flatMap((pid) => {
      const lp = pulls?.get(lineKey(o.id, pid));
      return lp ? [[pid, lp] as [string, LinePull]] : [];
    });
    return mine.length ? { freezerPulls: Object.fromEntries(mine) } : {};
  };
  const list = labelList(
    data.orders.map((o) => ({
      ...pullsOf(o),
      ...(palletOf ? { pallet: palletOf.get(o.customerId) ?? null } : {}),
      customer: o.labelCustomer,
      customerId: o.customerId,
      name: o.labelName,
      location: o.labelLocation,
      sortKey: o.sortKey,
      lines: o.lines,
      units: o.units,
      ...(o.freezer ? { freezer: o.freezer } : {}),
    })),
    data.products,
    boxes,
  );
  // Category by category (Kathy, 11/29/26), so every screen numbers the boxes in the same order.
  // From freezer (12/11/26): after every category, on a sheet of their own.
  const fresh = list.tables.filter((t) => !t.fromFreezer);
  const frozen = list.tables.filter((t) => t.fromFreezer);
  return {
    ...list,
    tables: [
      ...orderTablesByCategory(fresh, data.products, data.labelCategories),
      ...orderTablesByCategory(frozen, data.products, data.labelCategories).map((t) => ({ ...t, category: FROM_FREEZER, subCategory: t.category })),
    ],
  };
}

/** The box rows the packing sheet needs, from the week's box label list. */
export function sheetLabels(data: PackingData, boxes: BoxSetup): SheetLabel[] {
  return reportLabels(packingLabels(data, boxes)).map((r) => ({ key: r.key, boxNo: r.boxNo, boxCount: r.boxCount, noBox: r.noBox, boxTypeId: r.boxTypeId }));
}

/**
 * One customer's rows on the packing sheet (lib/calc/packSheet.ts): the
 * order's products in packing order, then any product boxed for them that
 * isn't on the order (scanned anyway).
 */
export function orderSheet(o: PackOrder, data: PackingData, labels: SheetLabel[], extra?: Record<string, number>): SheetRow[] {
  // Products packed together (Organs) are one row, under the group's first product, holding all their boxes.
  const lead = (pid: string) => groupLead(pid, data.products);
  const ids: string[] = [];
  for (const [pid] of packLines(o, data.products)) if (!ids.includes(lead(pid))) ids.push(lead(pid));
  for (const w of o.weights) if (!ids.includes(lead(w.product_id))) ids.push(lead(w.product_id));
  const weights = o.weights.map((w) => (lead(w.product_id) === w.product_id ? w : { ...w, product_id: lead(w.product_id) }));
  const perProduct = new Map([...data.products.values()].map((p) => [p.id, p.pack_blanks ?? null]));
  return sheetRows({ customerId: o.customerId, productIds: ids, weights }, labels, data.labelNumbers, { ...data.blanks, perProduct }, extra);
}

/** The sheet row a product's boxes go in: its own, or its group's (Organs) under the group's first product. */
export const sheetRowId = (pid: string, data: PackingData) => groupLead(pid, data.products);

/**
 * A sheet row's name, and for a group what each product ordered ("8 Heart,
 * 8 Liver, 6 Kidney"; null for a product on its own), and the products in it.
 */
export function sheetRowText(o: PackOrder, data: PackingData, pid: string): { name: string; ordered: string | null; members: string[] } {
  const members = packedWith(pid, data.products);
  const nameOf = (id: string) => data.products.get(id)?.name ?? id;
  if (members.length < 2) return { name: nameOf(pid), ordered: null, members: [pid] };
  const on = members.filter((id) => (o.lines[id] ?? 0) > 0);
  return {
    name: members.map(nameOf).join(", "),
    ordered: on.length ? on.map((id) => `${qtyText(o.lines[id], o.units[id] ?? data.products.get(id)?.unit ?? "each")} ${nameOf(id)}`).join(", ") : null,
    members,
  };
}

/**
 * Change a mislabeled box's product, with the reason (11/18/26). Needs signal:
 * the database keeps the label's product, who and when. Picking the label's
 * product again undoes it. orderLine (12/1/26): the order was wrong too, so
 * its line for the box's old product becomes the new product, same quantity.
 */
export async function correctBoxProduct(
  db: SupabaseClient,
  weightId: string,
  productId: string,
  reason: string,
  orderLine = false,
): Promise<string | null> {
  const { error } = await db.rpc("correct_box_product", {
    p_box: weightId,
    p_product: productId,
    p_reason: reason,
    p_order_line: orderLine,
  });
  return error ? error.message : null;
}

/** Give an unassigned box to a customer's order (Pallets, by Kathy). */
export async function assignBox(db: SupabaseClient, weightId: string, orderId: string): Promise<string | null> {
  const { error } = await withSource(
    db.from("packing_weights").update({ order_id: orderId, week_id: null, route: "picked" }).eq("id", weightId),
    "give to (Pallets)",
  );
  return error ? error.message : null;
}

/**
 * A store's boxes expected (from its box labels) against boxes packed, for
 * its Packing card (11/10/26). One row per product; Heart, Liver and Kidney
 * are one row and one box.
 */
export function orderBoxCount(o: PackOrder, data: PackingData, labels: SheetLabel[]): BoxCount {
  const lines = new Map(packLines(o, data.products));
  const rows: BoxCountRow[] = orderSheet(o, data, labels).map((r) => {
    const group = packedWith(r.productId, data.products);
    const mine = group.filter((id) => lines.has(id));
    const line = mine.length ? lines.get(mine[0])! : undefined;
    const together = group.length > 1;
    return {
      name: boxName(r.productId, data.products, o.lines),
      onOrder: !!line,
      // Packed in one box: one box for the store, whatever its barcode.
      planned: together ? 1 : r.known ? r.boxCount : null,
      packed: r.blanks.filter((b) => b.weight).length,
      byWeight: !together && line?.unit === "lb" ? { ordered: line.ordered, packed: line.weight } : undefined,
      shorted: mine.length > 0 && mine.every((id) => lines.get(id)!.shorted),
      counted: mine.some((id) => lines.get(id)!.count != null),
    };
  });
  return boxCount(rows, orderPacked([...lines.values()]));
}
