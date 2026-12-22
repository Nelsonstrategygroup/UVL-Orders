// Shipping documents by party (12/2/26 plan, B3 and B4; 12/8/26 prompt:
// one PDF per party). Pure functions: from the week's routes, pallets, box
// records and invoices, work out every document and which party or location
// gets which, in order. Screens and the PDF maker only draw what this returns.
//
// Documents:
// - Bill of lading: one per route leg (and pallet ship date). Leg n goes from
//   leg n-1's party (leg 1: UVL) to leg n's party: the Plymouth leg is
//   Peterson -> Plymouth Poultry. Pallets, the stores on each, cases,
//   weight. No product, no prices.
// - Pallet labels: the route's pallets.
// - Check-off sheet (12/22/26): every case of one chain on a route, by its net
//   weight: a column per store, grouped by pallet. The distributor ticks each
//   case off. No product, no prices. Replaced the weight summary for Plymouth.
// - Weight summary (12/21/26): one chain's cases and weight on a route, by
//   pallet and by delivery, so the distributor can check it on one page. No
//   product, no prices.
// - Packing list: one per location: every box (product, box ID, net weight,
//   lot, pack date), store number, delivery date. No prices.
// - Invoice: the location's own invoice for the week. The only document with prices.
//
// Who gets what (party_documents; a row overrides the default):
// - A party: "bol" (default: yes when it's on a leg), "pallet_labels"
//   (default: no), "packing_lists" for the locations on its routes (default:
//   yes when a route ends at it), "invoices" of the locations on its routes
//   (default: no; only with a reason, the 12/2 price rule; it can be limited
//   to one customer, a chain covering its stores), "check_off" and
//   "weight_summary" of one chain (default: no). Plymouth Poultry gets PCC's
//   check-off sheet and the invoices of every location on its route, and no
//   packing lists: Plymouth asked for the invoices (12/22/26).
// - A location: its own "packing_lists" and "invoices" (default: yes; every
//   location is its own bill-to).
// A location's route is this week's (the week's change, else its default), so
// moving a location on or off a route moves its packing list with it.
// Counts and weights come only from the box records, as all the paperwork
// does. A deleted box has no record, so it's on nothing.

import { addDays, DAYS, longDate, shipDay, todayISO } from "../dates";
import { customersLine } from "./paperwork";
import { legShipDate, routeShipDate, sortLegs, sortRoutes, type Route } from "./routes";

export const DOC_TICKS = ["bol", "check_off", "weight_summary", "pallet_labels", "packing_lists", "invoices"] as const;
export type DocTick = (typeof DOC_TICKS)[number];

/** Documents that are always about one customer (a chain: its stores). */
export const isCustomerDoc = (k: DocTick): k is "check_off" | "weight_summary" => k === "check_off" || k === "weight_summary";

export const TICK_WORDS: Record<DocTick, string> = {
  bol: "Bill of lading for its leg",
  check_off: "Check-off sheet for one customer",
  weight_summary: "Weight summary for one customer",
  pallet_labels: "Pallet labels",
  packing_lists: "Packing lists for the locations on its route",
  invoices: "Invoices (prices)",
};

export type DocKind = "bol" | "check_off" | "weight_summary" | "pallet_labels" | "packing_list" | "invoice";

/** Which documents show a price. Only invoices, ever (12/2/26 price rule). */
export const SHOWS_PRICES: Record<DocKind, boolean> = { bol: false, check_off: false, weight_summary: false, pallet_labels: false, packing_list: false, invoice: true };

export const DOC_WORDS: Record<DocKind, string> = {
  bol: "Bill of lading",
  check_off: "Check-off sheet",
  weight_summary: "Weight summary",
  pallet_labels: "Pallet labels",
  packing_list: "Packing list",
  invoice: "Invoice",
};

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

export type SdContact = { name: string; phone: string; email: string };

export type SdParty = {
  id: string;
  name: string;
  shortName: string;
  address: string;
  contacts: SdContact[];
  active: boolean;
};

export type SdLocation = {
  id: string;
  /** As on the box label: "PCC #10 Issaquah". */
  name: string;
  /** "PCC" and "#10 Issaquah" (the store number is read from this). */
  labelName: string;
  labelLocation: string;
  /** Its chain's customer id; null when it's on its own. */
  chainId?: string | null;
  /** Its route this week; null: Direct. */
  routeId: string | null;
  /** The weekday it gets deliveries ("Saturday"), or null. */
  deliveryDay: string | null;
};

export type SdBox = {
  id: string;
  /** Null: not assigned to a store yet (on no packing list). */
  customerId: string | null;
  palletId: string | null;
  product: string;
  boxId: string;
  lot: string;
  /** Net weight; null when missing. */
  lb: number | null;
  /** When it was packed. */
  at: string;
  /** The pack date on its label (YYYY-MM-DD), when known; else the day it was packed. */
  packDate?: string | null;
};

export type SdPallet = {
  id: string;
  tag: string;
  shipDate: string | null;
  /** "route:<id>" or "customer:<id>". */
  shipKeys: string[];
};

export type SdInvoice = { id: string; customerId: string; number: string | null; status: string };

export type SdChoice = { partyId: string | null; customerId: string | null; kind: DocTick; gets: boolean; reason: string; /** Only this customer's (a chain: its stores'): whose invoices, whose weight summary. */ onlyCustomerId?: string | null };

export type SdInput = {
  /** Packing Monday (weeks.id). */
  week: string;
  /** The week's invoice number ("3006"), or null. */
  inv: string | null;
  routes: Route[];
  parties: Map<string, SdParty>;
  /** In the week's customer order. */
  locations: SdLocation[];
  boxes: SdBox[];
  pallets: SdPallet[];
  invoices: SdInvoice[];
  choices: SdChoice[];
};

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

export type DocPallet = {
  palletId: string;
  tag: string;
  /** "Plymouth 1": numbered among the route's pallets that week, by tag. */
  name: string;
  n: number;
  of: number;
  /** "PCC #2, 10, Key City Market". */
  customers: string;
  cases: number;
  lb: number;
  /** Boxes with no weight. */
  missing: number;
};

/** One step of the route, for the route line on a document. */
export type RouteStop = { name: string; here: boolean };

export type BolDoc = {
  kind: "bol";
  key: string;
  /** "3006-PP-3". */
  number: string;
  routeId: string;
  routeName: string;
  legNo: number;
  /** Null: UVL (leg 1 starts at the ship-from). */
  fromPartyId: string | null;
  toPartyId: string;
  role: string;
  shipDate: string;
  stops: RouteStop[];
  pallets: DocPallet[];
  cases: number;
  lb: number;
  missing: number;
};

export type PalletLabelsDoc = {
  kind: "pallet_labels";
  key: string;
  routeId: string;
  routeName: string;
  /** Who the pallets go to: the route's last party. */
  toPartyId: string | null;
  shipDate: string;
  pallets: DocPallet[];
};

export type WeightSummaryPallet = {
  palletId: string;
  /** "Plymouth 3", 3 of 3, "P3": as on the bill of lading. */
  name: string;
  n: number;
  of: number;
  tag: string;
  /** "PCC #2, 10". */
  stores: string;
  cases: number;
  lb: number;
  /** Everyone else's boxes on the pallet: noted, never counted. */
  otherCases: number;
  otherLb: number;
};

export type WeightSummaryStore = {
  customerId: string;
  customer: string;
  storeNumber: string;
  deliveryDate: string | null;
  /** "P1", "P1, P3"; a box on no pallet: "No pallet". */
  pallets: string;
  cases: number;
  lb: number;
};

export type WeightSummaryDoc = {
  kind: "weight_summary";
  key: string;
  routeId: string;
  routeName: string;
  chainId: string;
  /** "PCC". */
  chain: string;
  shipDate: string;
  stops: RouteStop[];
  pallets: WeightSummaryPallet[];
  stores: WeightSummaryStore[];
  palletCases: number;
  palletLb: number;
  storeCases: number;
  storeLb: number;
  /** Its boxes with no weight. */
  missing: number;
  /** The two sections disagree: what the page and the screen say; "" when they match. */
  mismatch: string;
};

/** One store's cases on one pallet: a column of the check-off sheet. */
export type CheckOffColumn = {
  customerId: string;
  /** "10", or "" when the name has no number. */
  storeNumber: string;
  /** "Issaquah". */
  store: string;
  /** Net weights, heaviest first; a case with no weight (null) last. */
  weights: (number | null)[];
  lb: number;
};

export type CheckOffGroup = {
  /** Null: its cases on no pallet of this route. */
  palletId: string | null;
  tag: string;
  /** 3 of 3, as on the bill of lading. */
  n: number;
  of: number;
  columns: CheckOffColumn[];
  cases: number;
  lb: number;
  /** Everyone else's cases on the pallet: noted, never listed. */
  otherCases: number;
};

export type CheckOffDoc = {
  kind: "check_off";
  key: string;
  routeId: string;
  routeName: string;
  chainId: string;
  /** "PCC". */
  chain: string;
  shipDate: string;
  /** The stores' delivery dates (usually one). */
  deliveryDates: string[];
  stops: RouteStop[];
  groups: CheckOffGroup[];
  cases: number;
  lb: number;
  /** Pallets with its cases. */
  pallets: number;
  /** Cases with no weight. */
  missing: number;
  /** Its cases on this route's pallets for stores that aren't on the route this week: on the bill of lading, not on the sheet. */
  offRoute: number;
};

export type PackingListRow = { id: string; product: string; boxId: string; lb: number | null; lot: string; packDate: string; pallet: string };

export type PackingListDoc = {
  kind: "packing_list";
  key: string;
  customerId: string;
  customer: string;
  /** "10" for "#10 Issaquah"; "" when the name has none. */
  storeNumber: string;
  routeId: string | null;
  routeName: string;
  stops: RouteStop[];
  shipDate: string;
  /** The first delivery weekday on or after the ship date; null when none is set. */
  deliveryDate: string | null;
  rows: PackingListRow[];
  boxes: number;
  lb: number;
  missing: number;
  /** For "in pallet order": the lowest pallet number its boxes are on (route order), else last. */
  firstPallet: number;
};

export type InvoiceDoc = {
  kind: "invoice";
  key: string;
  invoiceId: string;
  customerId: string;
  customer: string;
  number: string | null;
  /** Set when it goes to anyone but its own location: the reason logged for it. */
  overrideReason: string;
};

export type ShipDoc = BolDoc | CheckOffDoc | WeightSummaryDoc | PalletLabelsDoc | PackingListDoc | InvoiceDoc;

export type Recipient = { kind: "party" | "location"; id: string; name: string };

export type ShipPackage = {
  recipient: Recipient;
  /** In order: bills of lading, check-off sheet, weight summary, pallet labels, then each location in pallet order: its packing list, its invoice. */
  docs: ShipDoc[];
  /** The earliest ship date among its documents (for the file name). */
  shipDate: string;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
/** "1,159.15". */
export const lbNumber = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** The stores these boxes are for, in one line: "PCC #2, 10". */
const storesLine = (boxes: SdBox[], locById: Map<string, SdLocation>) =>
  customersLine({
    boxes: boxes.map((b) => {
      const l = locById.get(b.customerId!);
      return { ...b, customer: l?.name ?? "", labelName: l?.labelName ?? "", labelLocation: l?.labelLocation ?? "", pointId: null };
    }),
    planned: [],
  });
const round2 = (n: number) => Math.round(n * 100) / 100;
const sumLb = (list: { lb: number | null }[]) => round2(list.reduce((s, b) => s + (b.lb ?? 0), 0));

/** The store number in a location name: "#10 Issaquah" -> "10". */
export function storeNumber(labelLocation: string): string {
  return labelLocation.match(/^#\s*(\d+)/)?.[1] ?? "";
}

/** The first `weekday` on or after `date`; null when weekday isn't a day name. */
export function nextWeekday(date: string, weekday: string | null): string | null {
  const want = DAYS.indexOf((weekday ?? "") as (typeof DAYS)[number]);
  if (want < 0) return null;
  const have = new Date(`${date}T12:00:00Z`).getUTCDay();
  return addDays(date, (want - have + 7) % 7);
}

/** A box's pack date (Pacific). */
const packDate = (at: string) => (at ? todayISO(new Date(at)) : "");

/** Characters a file name can't hold on Windows or Mac. */
export const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim();

export const invWords = (inv: string | null) => (inv ? `Inv ${inv}` : "Inv");

/** "Inv 3006 - Plymouth Poultry - Shipping documents - 2026-12-08.pdf", with " - Revised" when revised. */
export function packageFileName(inv: string | null, recipientName: string, shipDate: string, revised = false): string {
  return `${fileSafe(`${invWords(inv)} - ${recipientName} - Shipping documents - ${shipDate}${revised ? " - Revised" : ""}`)}.pdf`;
}

/** One document's file: "Inv 3006 - PCC #10 Issaquah - Packing list - 2026-12-08.pdf". */
export function docFileName(inv: string | null, doc: ShipDoc): string {
  const what =
    doc.kind === "bol"
      ? `Bill of lading ${doc.number} - ${doc.shipDate}`
      : doc.kind === "check_off"
        ? `${doc.chain} check-off sheet - ${doc.shipDate}`
      : doc.kind === "weight_summary"
        ? `${doc.chain} weight summary - ${doc.shipDate}`
      : doc.kind === "pallet_labels"
        ? `${doc.routeName} - Pallet labels - ${doc.shipDate}`
        : doc.kind === "packing_list"
          ? `${doc.customer} - Packing list - ${doc.shipDate}`
          : `${doc.customer} - Invoice ${doc.number ?? "draft"}`;
  return `${fileSafe(`${invWords(inv)} - ${what}`)}.pdf`;
}

/** The documents' ship dates, earliest first. */
function earliest(dates: string[], fallback: string): string {
  return [...dates].filter(Boolean).sort()[0] ?? fallback;
}

// ---------------------------------------------------------------------------
// Who gets what
// ---------------------------------------------------------------------------

/** Parties a route's legs go to, and the one it ends at. */
function routeParties(routes: Route[]) {
  const onLeg = new Map<string, Route[]>();
  const endsAt = new Map<string, Route[]>();
  for (const r of routes) {
    const legs = sortLegs(r.legs);
    for (const l of legs) onLeg.set(l.to_party_id, [...(onLeg.get(l.to_party_id) ?? []), r]);
    const last = legs[legs.length - 1];
    if (last) endsAt.set(last.to_party_id, [...(endsAt.get(last.to_party_id) ?? []), r]);
  }
  return { onLeg, endsAt };
}

/** A party's default for a document (no row in party_documents). */
export function partyDefault(kind: DocTick, partyId: string, routes: Route[]): boolean {
  const { onLeg, endsAt } = routeParties(routes);
  if (kind === "bol") return onLeg.has(partyId);
  if (kind === "packing_lists") return endsAt.has(partyId);
  return false;
}

/** Whether a location is this customer, or one of its stores. */
const isOf = (l: SdLocation | undefined, customerId: string) => !!l && (l.id === customerId || l.chainId === customerId);

/** A location's default: its own packing list and invoice. */
export function locationDefault(kind: DocTick): boolean {
  return kind === "packing_lists" || kind === "invoices";
}

/** Whether a party gets a document, and the reason logged for an invoice. */
export function partyGets(partyId: string, kind: DocTick, input: Pick<SdInput, "choices" | "routes">): { gets: boolean; reason: string; onlyCustomerId: string | null } {
  const row = input.choices.find((c) => c.partyId === partyId && c.kind === kind);
  if (!row) return { gets: partyDefault(kind, partyId, input.routes), reason: "", onlyCustomerId: null };
  const onlyCustomerId = row.onlyCustomerId ?? null;
  // Prices go to a party that isn't the bill-to only with a reason (12/2/26).
  if (kind === "invoices" && row.gets && !row.reason.trim()) return { gets: false, reason: "", onlyCustomerId };
  // A check-off sheet or weight summary is always one customer's.
  if (isCustomerDoc(kind) && !onlyCustomerId) return { gets: false, reason: "", onlyCustomerId };
  return { gets: row.gets, reason: row.reason.trim(), onlyCustomerId };
}

export function locationGets(customerId: string, kind: DocTick, choices: SdChoice[]): boolean {
  if (kind === "bol" || kind === "pallet_labels" || isCustomerDoc(kind)) return false;
  const row = choices.find((c) => c.customerId === customerId && c.kind === kind);
  return row ? row.gets : locationDefault(kind);
}

// ---------------------------------------------------------------------------
// The documents
// ---------------------------------------------------------------------------

/** Every document of the week, by key, and each route's pallets. */
export function weekDocs(input: SdInput) {
  const routes = sortRoutes(input.routes);
  const partyName = (id: string | null) => (id ? (input.parties.get(id)?.name ?? "Unknown company") : "Umpqua Valley Lamb");
  const locById = new Map(input.locations.map((l) => [l.id, l]));
  const locOrder = new Map(input.locations.map((l, i) => [l.id, i]));
  const palletById = new Map(input.pallets.map((p) => [p.id, p]));
  const boxesOn = new Map<string, SdBox[]>();
  for (const b of input.boxes) if (b.palletId) boxesOn.set(b.palletId, [...(boxesOn.get(b.palletId) ?? []), b]);

  // Each route's pallets that week, by tag: a pallet's place is its number (as the cross dock sheet).
  const routePallets = new Map<string, DocPallet[]>();
  const palletNo = new Map<string, number>();
  const palletDate = new Map<string, string>();
  for (const r of routes) {
    const mine = input.pallets
      .filter((p) => p.shipKeys.includes(`route:${r.id}`) && (boxesOn.get(p.id)?.length ?? 0) > 0)
      .sort((a, b) => byName(a.tag, b.tag));
    const short = r.short_name.trim() || r.name;
    routePallets.set(
      r.id,
      mine.map((p, i) => {
        const boxes = (boxesOn.get(p.id) ?? []).filter((b) => b.customerId);
        palletNo.set(p.id, i + 1);
        palletDate.set(p.id, p.shipDate ?? routeShipDate(r, input.week) ?? shipDay(input.week));
        return {
          palletId: p.id,
          tag: p.tag,
          name: `${short} ${i + 1}`,
          n: i + 1,
          of: mine.length,
          customers: storesLine(boxes, locById),
          cases: boxes.length,
          lb: sumLb(boxes),
          missing: boxes.filter((b) => b.lb == null).length,
        };
      }),
    );
  }

  const stopsOf = (r: Route, hereParty: string | null, end: string | null): RouteStop[] => [
    ...sortLegs(r.legs).map((l) => ({ name: partyName(l.to_party_id), here: l.to_party_id === hereParty })),
    ...(end ? [{ name: end, here: false }] : []),
  ];

  // Bills of lading: per route leg, per pallet ship date.
  const bols: BolDoc[] = [];
  const labels: PalletLabelsDoc[] = [];
  for (const r of routes) {
    const pallets = routePallets.get(r.id) ?? [];
    if (!pallets.length) continue;
    const byDate = new Map<string, DocPallet[]>();
    for (const p of pallets) {
      const d = palletDate.get(p.palletId)!;
      byDate.set(d, [...(byDate.get(d) ?? []), p]);
    }
    const dates = [...byDate.keys()].sort();
    const legs = sortLegs(r.legs);
    const code = r.code.trim() || r.short_name.trim() || r.name;
    dates.forEach((d, di) => {
      const list = byDate.get(d)!;
      legs.forEach((l, li) => {
        const shipDate = li === 0 ? d : (legShipDate(l, input.week) ?? d);
        bols.push({
          kind: "bol",
          key: `bol:${r.id}:${l.leg_no}:${d}`,
          number: `${input.inv ?? "Wk"}-${code}-${l.leg_no}${dates.length > 1 ? `-${di + 1}` : ""}`,
          routeId: r.id,
          routeName: r.name,
          legNo: l.leg_no,
          fromPartyId: li === 0 ? null : legs[li - 1].to_party_id,
          toPartyId: l.to_party_id,
          role: l.role,
          shipDate: shipDate < d ? d : shipDate,
          stops: stopsOf(r, l.to_party_id, null),
          pallets: list,
          cases: list.reduce((s, p) => s + p.cases, 0),
          lb: round2(list.reduce((s, p) => s + p.lb, 0)),
          missing: list.reduce((s, p) => s + p.missing, 0),
        });
      });
    });
    labels.push({
      kind: "pallet_labels",
      key: `labels:${r.id}`,
      routeId: r.id,
      routeName: r.name,
      toPartyId: legs[legs.length - 1]?.to_party_id ?? null,
      shipDate: earliest(dates, shipDay(input.week)),
      pallets,
    });
  }

  // Packing lists: one per location with boxes.
  const lists: PackingListDoc[] = [];
  const byLoc = new Map<string, SdBox[]>();
  for (const b of input.boxes) if (b.customerId) byLoc.set(b.customerId, [...(byLoc.get(b.customerId) ?? []), b]);
  for (const l of input.locations) {
    const boxes = byLoc.get(l.id);
    if (!boxes?.length) continue;
    const r = l.routeId ? routes.find((x) => x.id === l.routeId) : undefined;
    const dates = boxes.map((b) => (b.palletId ? palletDate.get(b.palletId) ?? palletById.get(b.palletId)?.shipDate ?? "" : "")).filter(Boolean);
    const shipDate = earliest(dates, (r && routeShipDate(r, input.week)) || shipDay(input.week));
    const rows = boxes
      .map((b) => ({
        id: b.id,
        product: b.product,
        boxId: b.boxId,
        lb: b.lb,
        lot: b.lot.trim(),
        packDate: b.packDate || packDate(b.at),
        pallet: b.palletId ? (palletById.get(b.palletId)?.tag ?? "") : "",
      }))
      .sort((a, b) => byName(a.product, b.product) || byName(a.boxId, b.boxId));
    const nums = boxes.map((b) => (b.palletId ? palletNo.get(b.palletId) : undefined)).filter((n): n is number => n != null);
    lists.push({
      kind: "packing_list",
      key: `pl:${l.id}`,
      customerId: l.id,
      customer: l.name,
      storeNumber: storeNumber(l.labelLocation),
      routeId: r?.id ?? null,
      routeName: r?.name ?? "Direct",
      stops: r ? stopsOf(r, null, l.name) : [{ name: l.name, here: true }],
      shipDate,
      deliveryDate: nextWeekday(shipDate, l.deliveryDay),
      rows,
      boxes: rows.length,
      lb: sumLb(rows),
      missing: rows.filter((x) => x.lb == null).length,
      firstPallet: nums.length ? Math.min(...nums) : Number.MAX_SAFE_INTEGER,
    });
  }
  // Pallet order, then the week's customer order.
  lists.sort((a, b) => a.firstPallet - b.firstPallet || (locOrder.get(a.customerId) ?? 0) - (locOrder.get(b.customerId) ?? 0));

  const chainsFor = (kind: DocTick) => [...new Set(input.choices.filter((c) => c.partyId && c.kind === kind && c.gets && c.onlyCustomerId).map((c) => c.onlyCustomerId!))];
  /** The day the last leg of a route ships: the date on its distributor's documents. */
  const lastLegDate = (r: Route) => {
    const last = sortLegs(r.legs).at(-1);
    return earliest(
      bols.filter((x) => x.routeId === r.id && x.legNo === last?.leg_no).map((x) => x.shipDate),
      routeShipDate(r, input.week) ?? shipDay(input.week),
    );
  };

  // Check-off sheets: one per route and chain that some party is ticked for.
  const checkOffs: CheckOffDoc[] = [];
  for (const r of routes)
    for (const chainId of chainsFor("check_off")) {
      // Its stores on this route this week, in packing list order. Every case of theirs is on the sheet once.
      const stores = lists.filter((l) => l.routeId === r.id && isOf(locById.get(l.customerId), chainId));
      if (!stores.length) continue;
      const onSheet = new Set(stores.map((l) => l.customerId));
      const pallets = routePallets.get(r.id) ?? [];
      const mine = new Set(pallets.map((p) => p.palletId));
      const columns = (on: (b: SdBox) => boolean): CheckOffColumn[] =>
        stores.flatMap((l) => {
          const boxes = (byLoc.get(l.customerId) ?? []).filter(on);
          if (!boxes.length) return [];
          const label = locById.get(l.customerId)?.labelLocation ?? "";
          return [
            {
              customerId: l.customerId,
              storeNumber: l.storeNumber,
              store: label.replace(/^#\s*\d+\s*/, "").trim() || (l.storeNumber ? "" : l.customer),
              weights: boxes.map((b) => b.lb).sort((a, b) => (b ?? -1) - (a ?? -1)),
              lb: sumLb(boxes),
            },
          ];
        });
      const group = (palletId: string | null, tag: string, n: number, of: number, cols: CheckOffColumn[], otherCases: number): CheckOffGroup[] =>
        cols.length ? [{ palletId, tag, n, of, columns: cols, cases: cols.reduce((s, c) => s + c.weights.length, 0), lb: sumLb(cols), otherCases }] : [];
      let offRoute = 0;
      const groups = pallets.flatMap((p) => {
        const others = (boxesOn.get(p.palletId) ?? []).filter((b) => b.customerId && !onSheet.has(b.customerId));
        const chainOthers = others.filter((b) => isOf(locById.get(b.customerId!), chainId)).length;
        offRoute += chainOthers;
        return group(p.palletId, p.tag, p.n, p.of, columns((b) => b.palletId === p.palletId), others.length - chainOthers);
      });
      const onPallets = groups.length;
      groups.push(...group(null, "", 0, 0, columns((b) => !b.palletId || !mine.has(b.palletId)), 0));
      checkOffs.push({
        kind: "check_off",
        key: `co:${r.id}:${chainId}`,
        routeId: r.id,
        routeName: r.name,
        chainId,
        chain: locById.get(stores[0].customerId)?.labelName ?? "Customer",
        shipDate: lastLegDate(r),
        deliveryDates: [...new Set(stores.map((l) => l.deliveryDate).filter((d): d is string => !!d))].sort(),
        stops: stopsOf(r, null, null),
        groups,
        cases: groups.reduce((s, g) => s + g.cases, 0),
        lb: sumLb(groups),
        pallets: onPallets,
        missing: stores.reduce((s, l) => s + l.missing, 0),
        offRoute,
      });
    }

  // Weight summaries: one per route and chain that some party is ticked for.
  const summaries: WeightSummaryDoc[] = [];
  for (const r of routes)
    for (const chainId of chainsFor("weight_summary")) {
      // By delivery: its stores on this route this week, in packing list order.
      const stores = lists
        .filter((l) => l.routeId === r.id && isOf(locById.get(l.customerId), chainId))
        .map((l) => ({
          customerId: l.customerId,
          customer: l.customer,
          storeNumber: l.storeNumber,
          deliveryDate: l.deliveryDate,
          pallets: [...new Set(l.rows.map((x) => x.pallet || "No pallet"))].sort(byName).join(", "),
          cases: l.boxes,
          lb: l.lb,
        }));
      // By pallet: its boxes on this route's pallets, whatever its stores' routes are. A store moved off the route
      // with boxes still on a pallet makes the two sections differ, which is worth knowing.
      const pallets = (routePallets.get(r.id) ?? []).flatMap((p) => {
        const on = (boxesOn.get(p.palletId) ?? []).filter((b) => b.customerId);
        const mine = on.filter((b) => isOf(locById.get(b.customerId!), chainId));
        if (!mine.length) return [];
        const other = on.filter((b) => !mine.includes(b));
        return [{ palletId: p.palletId, name: p.name, n: p.n, of: p.of, tag: p.tag, stores: storesLine(mine, locById), cases: mine.length, lb: sumLb(mine), otherCases: other.length, otherLb: sumLb(other) }];
      });
      if (!stores.length && !pallets.length) continue;
      const sum = (list: { cases: number; lb: number }[]) => ({ cases: list.reduce((s, x) => s + x.cases, 0), lb: sumLb(list) });
      const a = sum(pallets);
      const b = sum(stores);
      const offLb = round2(Math.abs(a.lb - b.lb));
      const offCases = Math.abs(a.cases - b.cases);
      const first = locById.get(stores[0]?.customerId ?? "") ?? input.locations.find((l) => isOf(l, chainId));
      summaries.push({
        kind: "weight_summary",
        key: `ws:${r.id}:${chainId}`,
        routeId: r.id,
        routeName: r.name,
        chainId,
        chain: first?.labelName ?? "Customer",
        shipDate: lastLegDate(r),
        stops: stopsOf(r, null, null),
        pallets,
        stores,
        palletCases: a.cases,
        palletLb: a.lb,
        storeCases: b.cases,
        storeLb: b.lb,
        missing: input.boxes.filter((x) => x.lb == null && x.customerId && stores.some((s) => s.customerId === x.customerId)).length,
        mismatch: offLb || offCases ? `Totals don't match by ${lbNumber(offLb)} lb${offCases ? ` (${count(offCases, "case")})` : ""}` : "",
      });
    }

  const invoices: InvoiceDoc[] = input.invoices
    .filter((i) => i.status !== "void")
    .sort((a, b) => (locOrder.get(a.customerId) ?? 1e9) - (locOrder.get(b.customerId) ?? 1e9) || byName(a.number ?? "", b.number ?? ""))
    .map((i) => ({
      kind: "invoice",
      key: `inv:${i.id}`,
      invoiceId: i.id,
      customerId: i.customerId,
      customer: locById.get(i.customerId)?.name ?? "A customer",
      number: i.number,
      overrideReason: "",
    }));

  return { routes, bols, checkOffs, summaries, labels, lists, invoices, routePallets, partyName };
}

/**
 * Every party's and location's package for the week, in order: parties along
 * the routes (route order, leg order), other parties with documents, then
 * locations in the week's customer order. Only those with a document.
 */
export function shippingPackages(input: SdInput): ShipPackage[] {
  const w = weekDocs(input);
  const locOf = new Map(input.locations.map((l) => [l.id, l]));
  const out: ShipPackage[] = [];
  const fallback = shipDay(input.week);

  // Parties: along the routes first, then any other active party ticked for something.
  const partyIds = [
    ...new Set([
      ...w.routes.flatMap((r) => sortLegs(r.legs).map((l) => l.to_party_id)),
      ...input.choices.filter((c) => c.partyId && c.gets).map((c) => c.partyId!),
    ]),
  ];

  for (const pid of partyIds) {
    const party = input.parties.get(pid);
    if (!party) continue;
    const routesThrough = w.routes.filter((r) => r.legs.some((l) => l.to_party_id === pid));
    const through = new Set(routesThrough.map((r) => r.id));
    const docs: ShipDoc[] = [];
    if (partyGets(pid, "bol", input).gets) docs.push(...w.bols.filter((b) => b.toPartyId === pid));
    const co = partyGets(pid, "check_off", input);
    const sheets = co.gets ? w.checkOffs.filter((s) => s.chainId === co.onlyCustomerId && through.has(s.routeId)) : [];
    docs.push(...sheets);
    const ws = partyGets(pid, "weight_summary", input);
    if (ws.gets) docs.push(...w.summaries.filter((s) => s.chainId === ws.onlyCustomerId && through.has(s.routeId)));
    if (partyGets(pid, "pallet_labels", input).gets) docs.push(...w.labels.filter((l) => through.has(l.routeId)));
    const onRoutes = new Set(input.locations.filter((l) => l.routeId && through.has(l.routeId)).map((l) => l.id));
    const lists = partyGets(pid, "packing_lists", input).gets ? w.lists.filter((l) => onRoutes.has(l.customerId)) : [];
    const inv = partyGets(pid, "invoices", input);
    const invs = inv.gets
      ? w.invoices
          .filter((i) => onRoutes.has(i.customerId) && (!inv.onlyCustomerId || isOf(locOf.get(i.customerId), inv.onlyCustomerId)))
          .map((i) => ({ ...i, overrideReason: inv.reason }))
      : [];
    // Each store's packing list, then its invoice (Lucas, 12/21/26). An invoice with no packing list comes last.
    for (const l of lists) docs.push(l, ...invs.filter((i) => i.customerId === l.customerId));
    // With a check-off sheet, those follow the sheet's store order, then everyone else by name (12/22/26).
    const place = new Map([...new Set(sheets.flatMap((s) => s.groups.flatMap((g) => g.columns.map((c) => c.customerId))))].map((id, i) => [id, i]));
    const at = (i: InvoiceDoc) => place.get(i.customerId) ?? place.size;
    docs.push(...invs.filter((i) => !lists.some((l) => l.customerId === i.customerId)).sort((a, b) => at(a) - at(b)));
    if (!docs.length) continue;
    out.push({ recipient: { kind: "party", id: pid, name: party.name }, docs, shipDate: packageDate(docs, fallback) });
  }

  for (const l of input.locations) {
    const docs: ShipDoc[] = [];
    if (locationGets(l.id, "packing_lists", input.choices)) docs.push(...w.lists.filter((x) => x.customerId === l.id));
    if (locationGets(l.id, "invoices", input.choices)) docs.push(...w.invoices.filter((x) => x.customerId === l.id));
    if (!docs.length) continue;
    out.push({ recipient: { kind: "location", id: l.id, name: l.name }, docs, shipDate: packageDate(docs, fallback) });
  }
  return out;
}

function packageDate(docs: ShipDoc[], fallback: string): string {
  return earliest(
    docs.map((d) => (d.kind === "invoice" ? "" : d.shipDate)),
    fallback,
  );
}

/**
 * The price rule, checked on a finished package: an invoice only goes to its
 * own location, or with a logged reason. Returns what's wrong; [] when fine.
 */
export function priceProblems(pkg: ShipPackage): string[] {
  return pkg.docs
    .filter((d) => SHOWS_PRICES[d.kind])
    .filter((d) => d.kind === "invoice" && !(pkg.recipient.kind === "location" && pkg.recipient.id === d.customerId) && !d.overrideReason.trim())
    .map((d) => `${pkg.recipient.name} would get ${d.kind === "invoice" ? `${d.customer}'s invoice` : "prices"} with no reason logged.`);
}

/** Warnings before printing (on screen only): boxes on no pallet, pallets on no route, a location's boxes on another route's pallet. */
export function shippingWarnings(input: SdInput): string[] {
  const out: string[] = [];
  const loc = new Map(input.locations.map((l) => [l.id, l]));
  const pallet = new Map(input.pallets.map((p) => [p.id, p]));
  const noStore = input.boxes.filter((b) => !b.customerId).length;
  if (noStore) out.push(`${noStore} box${noStore === 1 ? " isn't" : "es aren't"} assigned to a store, so ${noStore === 1 ? "it's" : "they're"} on no packing list.`);
  const loose = new Map<string, number>();
  for (const b of input.boxes) if (b.customerId && !b.palletId) loose.set(b.customerId, (loose.get(b.customerId) ?? 0) + 1);
  for (const [id, n] of loose) out.push(`${loc.get(id)?.name ?? "A store"}: ${n} box${n === 1 ? " is" : "es are"} on no pallet, so not on any bill of lading.`);
  const wrong = new Map<string, Set<string>>();
  for (const b of input.boxes) {
    if (!b.customerId || !b.palletId) continue;
    const l = loc.get(b.customerId);
    const p = pallet.get(b.palletId);
    if (!l || !p) continue;
    const want = l.routeId ? `route:${l.routeId}` : `customer:${l.id}`;
    if (!p.shipKeys.includes(want)) wrong.set(l.name, new Set([...(wrong.get(l.name) ?? []), p.tag]));
  }
  for (const [name, tags] of wrong) out.push(`${name} has boxes on ${[...tags].join(", ")}, which ${tags.size === 1 ? "isn't" : "aren't"} on its route this week.`);
  const docs = weekDocs(input);
  for (const s of docs.checkOffs) {
    if (s.missing) out.push(`${s.chain} check-off sheet: ${count(s.missing, "box has", "boxes have")} no weight, so ${s.missing === 1 ? "it prints" : "they print"} with a blank line and the pounds are too low.`);
    if (s.offRoute)
      out.push(`${s.chain} check-off sheet: ${count(s.offRoute, "case is", "cases are")} on a ${s.routeName} pallet for a store that isn't on that route this week. ${s.offRoute === 1 ? "It's" : "They're"} on the bill of lading but not on the sheet.`);
  }
  for (const s of docs.summaries) {
    if (s.mismatch) out.push(`${s.chain} weight summary: ${s.mismatch}. By pallet ${lbNumber(s.palletLb)} lb, by delivery ${lbNumber(s.storeLb)} lb.`);
    if (s.missing) out.push(`${s.chain} weight summary: ${count(s.missing, "box has", "boxes have")} no weight, so the weights are too low.`);
  }
  return out;
}

/** What a package holds, in a stable form: saving it again with the same text isn't a revision. */
export function packageContent(pkg: ShipPackage): string {
  return JSON.stringify(pkg.docs);
}

// ---------------------------------------------------------------------------
// For the Shipping documents page (stage C)
// ---------------------------------------------------------------------------

/** One line for a document in a list: "Bill of lading 3006-PP-3: Peterson to Plymouth Poultry, Tuesday, Dec 8 · 3 pallets". */
export function docLine(doc: ShipDoc, partyName: (id: string | null) => string): string {
  if (doc.kind === "bol")
    return `Bill of lading ${doc.number}: ${partyName(doc.fromPartyId)} to ${partyName(doc.toPartyId)}, ${longDate(doc.shipDate)} · ${count(doc.pallets.length, "pallet")}, ${count(doc.cases, "case")}`;
  if (doc.kind === "check_off") return `${doc.chain} check-off sheet · ${count(doc.pallets, "pallet")}, ${count(doc.cases, "case")}, ${lbNumber(doc.lb)} lb`;
  if (doc.kind === "weight_summary") return `${doc.chain} weight summary · ${count(doc.pallets.length, "pallet")}, ${count(doc.storeCases, "case")}, ${lbNumber(doc.storeLb)} lb`;
  if (doc.kind === "pallet_labels") return `Pallet labels: ${doc.routeName}, ${count(doc.pallets.length, "pallet")}`;
  if (doc.kind === "packing_list") return `Packing list: ${doc.customer} · ${count(doc.boxes, "box", "boxes")}`;
  return `Invoice ${doc.number ?? "(no number yet)"}: ${doc.customer} (prices)${doc.overrideReason ? ` · why they get it: ${doc.overrideReason}` : ""}`;
}

/** The address of a PDF (app/api/shipping-docs). */
export function docsUrl(week: string, o: { to?: Recipient; doc?: string; all?: boolean; asPdf?: boolean; /** A check-off sheet as an Excel file. */ asExcel?: boolean; inline?: boolean }): string {
  const q = new URLSearchParams({ week });
  if (o.to) q.set("to", `${o.to.kind}:${o.to.id}`);
  if (o.doc) q.set("doc", o.doc);
  if (o.all) q.set("all", "1");
  if (o.asPdf) q.set("as", "pdf");
  if (o.asExcel) q.set("as", "xlsx");
  if (o.inline) q.set("inline", "1");
  return `/api/shipping-docs?${q.toString()}`;
}

/** What a package holds, in a few words: "Bill of lading 3006-PP-3, 17 packing lists". */
export function packageSummary(docs: ShipDoc[]): string {
  const bols = docs.filter((d): d is BolDoc => d.kind === "bol").map((d) => `Bill of lading ${d.number}`);
  const n = (kind: ShipDoc["kind"]) => docs.filter((d) => d.kind === kind).length;
  return [
    ...bols,
    ...docs.filter((d): d is CheckOffDoc => d.kind === "check_off").map((d) => `${d.chain} check-off sheet`),
    ...docs.filter((d): d is WeightSummaryDoc => d.kind === "weight_summary").map((d) => `${d.chain} weight summary`),
    n("pallet_labels") ? "pallet labels" : "",
    n("packing_list") ? count(n("packing_list"), "packing list") : "",
    n("invoice") ? count(n("invoice"), "invoice") : "",
  ]
    .filter(Boolean)
    .join(", ");
}

/** Saved copies (stage D): which version a save makes. Same pages as the last copy: none (it's that copy again). */
export function nextVersion(last: { version: number; content_hash: string } | null, hash: string): { version: number; isNew: boolean; revised: boolean } {
  if (last && last.content_hash === hash) return { version: last.version, isNew: false, revised: last.version > 1 };
  const version = (last?.version ?? 0) + 1;
  return { version, isNew: true, revised: version > 1 };
}
