// Spreadsheet downloads for people (not the full backup in lib/export.ts):
// names instead of ID codes, one row per product ordered. CSV with a BOM so
// Excel opens it with the right characters.

import { billedThrough, mainContact, rolesLabel } from "./calc/contacts";
import { compareCustomerIds, displayName, sortByDisplayName } from "./calc/customers";
import { STATUS_LABEL } from "./orders";
import type { Customer, Order, OrderStatus, Qty, Units } from "./db/types";
import { lineUnit, toProductUnit, unitWord } from "./calc/units";
import { csvCell } from "./import/csv";
import { boxCellText, type BoxLimit, type BoxType } from "./calc/boxes";
import { fmt } from "./calc/num";
import { freezerPart } from "./calc/fromFreezer";
import type { CarcassReport } from "./calc/carcassReport";
import { DONATION_LINE } from "./calc/invoice";
import { packedWith } from "./calc/packTogether";

export type Cell = string | number | null | undefined;
type ProductLite = { id: string; name: string; unit: string; sort: number; lb_per_unit?: number | null; packed_with?: string | null };

/** A download: column names and rows, saved as CSV or Excel. */
export type Table = {
  header: string[];
  rows: Cell[][];
  /** Excel: keep the first column (names) on screen and on every printed page. */
  freezeFirstColumn?: boolean;
  /** Rows that aren't data: a group heading ("section") or the totals line ("total"). Pages show them differently. */
  rowKinds?: ("section" | "total" | undefined)[];
  /** The top row of the file, above the column names: "INV# 3001 · Order grid · Packing Mon Oct 26" (Lucas, 10/31/26). */
  title?: string;
};

function table(header: string[], rows: Cell[][]): Table {
  return { header, rows };
}

/** A table as a CSV file Excel opens cleanly. */
export function tableCsv(t: Table): string {
  return csvFile(t.header, t.rows, t.title);
}

/** Rows to a CSV file Excel opens cleanly. */
export function csvFile(header: string[], rows: Cell[][], title?: string): string {
  const line = (r: Cell[]) => r.map((v) => csvCell(v ?? "")).join(",");
  return "﻿" + [...(title ? [line([title])] : []), line(header), ...rows.map(line)].join("\r\n") + "\r\n";
}

/** A safe file name: "PCC Community Markets: Fremont" -> "PCC-Community-Markets-Fremont". */
export function fileSafe(s: string): string {
  return s.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "customer";
}

/** Products in an order, in catalog order; unknown products last by id. */
function orderedLines(lines: Qty, products: ProductLite[]): { product: ProductLite | null; id: string; qty: number }[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  return Object.entries(lines)
    .filter(([, q]) => q)
    .map(([id, qty]) => ({ id, qty, product: byId.get(id) ?? null }))
    .sort((a, b) => (a.product?.sort ?? 1e9) - (b.product?.sort ?? 1e9) || a.id.localeCompare(b.id));
}

/** Each week's invoice number (weeks.invoice_number), for reports over many weeks: "3001", or "" when the week has none. */
export type WeekInvs = Map<string, number | string | null>;
const invOf = (invs: WeekInvs | undefined, week: string): string => {
  const n = invs?.get(week);
  return n == null ? "" : String(n);
};

export const HISTORY_COLUMNS = ["Customer", "Week of", "INV#", "Answer", "Product", "Quantity", "Unit", "Packed (lb)", "Order notes"];

/** One customer's order history: a row per product per week, newest week first. */
export function customerHistoryTable(
  name: string,
  orders: { week: string; status: OrderStatus; notes: string; lines: Qty; units?: Units; packed: Qty }[],
  products: ProductLite[],
  invs?: WeekInvs,
): Table {
  const rows: Cell[][] = [];
  for (const o of [...orders].sort((a, b) => b.week.localeCompare(a.week))) {
    const lines = orderedLines(o.lines, products);
    const inv = invOf(invs, o.week);
    if (!lines.length) rows.push([name, o.week, inv, STATUS_LABEL[o.status], "", "", "", "", o.notes]);
    for (const l of lines)
      rows.push([name, o.week, inv, STATUS_LABEL[o.status], l.product?.name ?? l.id, l.qty, lineUnit(l.id, l.product ?? undefined, o.units), o.packed[l.id] ?? "", o.notes]);
  }
  return table(HISTORY_COLUMNS, rows);
}

export const WEEK_COLUMNS = [
  "Week of",
  "Customer",
  "Chain",
  "Type",
  "Call day",
  "Contact",
  "Phone",
  "Email",
  "Bill to",
  "Answer",
  "Product",
  "Quantity",
  "Unit",
  "Packed (lb)",
  "Order notes",
  "Standing notes",
];

/**
 * The week's orders with customer details: a row per product ordered, and
 * one row for each customer with no products (no order, call back, not
 * called yet), so the list shows everyone. Sorted by customer name.
 */
export function weekOrdersTable(
  week: string,
  customers: Customer[],
  byId: Map<string, Customer>,
  orders: Map<string, Order>,
  packed: Map<string, Qty>,
  products: ProductLite[],
): Table {
  const rows: Cell[][] = [];
  const list = sortByDisplayName(customers, byId);
  for (const c of list) {
    const o = orders.get(c.id);
    const who = mainContact(c.contacts);
    const email = c.contacts.find((k) => k.name === who?.name && k.email)?.email ?? c.contacts.find((k) => k.email)?.email ?? "";
    const parent = c.parent_customer_id ? byId.get(c.parent_customer_id) : undefined;
    const billTo = billedThrough(c, byId)?.parent.name ?? "";
    const info: Cell[] = [week, c.name, parent?.name ?? "", c.type, c.call_day ?? "", who?.name ?? "", who?.phone ?? "", email, billTo];
    const status = STATUS_LABEL[o?.status ?? "todo"];
    const lines = o ? orderedLines(o.lines, products) : [];
    const got = o ? (packed.get(o.id) ?? {}) : {};
    if (!lines.length) rows.push([...info, status, "", "", "", "", o?.notes ?? "", c.notes]);
    for (const l of lines)
      rows.push([...info, status, l.product?.name ?? l.id, l.qty, lineUnit(l.id, l.product ?? undefined, o!.units), got[l.id] ?? "", o!.notes, c.notes]);
  }
  return table(WEEK_COLUMNS, rows);
}

// ---------------------------------------------------------------------------
// Product totals for a week: a pick list, and what to check Mohawk's cut against.
// ---------------------------------------------------------------------------

export const PRODUCT_TOTAL_COLUMNS = [
  "Week of",
  "Product",
  "Group",
  "Unit",
  "Customers",
  "Ordered",
  "Includes requested",
  "For half and whole",
  "From freezer",
  "Total to cut",
  "Packed (lb)",
  "Short (lb)",
];

export function productTotalsTable(
  week: string,
  products: (ProductLite & { group_name: string })[],
  orders: Order[],
  packed: Map<string, Qty>,
  halfWholeShort: Qty,
  /** Lines requested for this week, not confirmed yet: counted, and shown on their own (10/22/26). */
  requested: { product_id: string; qty: number; unit: string | null; freezer_qty?: number | null }[] = [],
): Table {
  const rows: Cell[][] = [];
  for (const p of [...products].sort((a, b) => a.sort - b.sort)) {
    let ordered = 0;
    let got = 0;
    let customers = 0;
    // From freezer (12/11/26): on the orders, not cut.
    let frozen = 0;
    for (const o of orders) {
      // In the product's own unit (pounds of a piece product become pieces).
      const q = toProductUnit(o.lines[p.id] ?? 0, o.units?.[p.id], p);
      if (!q) continue;
      customers++;
      ordered += q;
      const fz = freezerPart(o.lines[p.id] ?? 0, o.freezer?.[p.id]);
      if (fz > 0) frozen += toProductUnit(fz, o.units?.[p.id], p);
      got += packed.get(o.id)?.[p.id] ?? 0;
    }
    let asked = 0;
    for (const r of requested) {
      if (r.product_id !== p.id) continue;
      asked += toProductUnit(r.qty, r.unit ?? undefined, p);
      const fz = freezerPart(r.qty, r.freezer_qty);
      if (fz > 0) frozen += toProductUnit(fz, r.unit ?? undefined, p);
    }
    const hw = halfWholeShort[p.id] ?? 0;
    if (!ordered && !hw && !asked) continue;
    // Short in pounds only makes sense for products ordered by the pound.
    const short = p.unit === "lb" ? Math.max(0, ordered - got) : 0;
    const fz = Math.round(frozen * 1000) / 1000;
    rows.push([week, p.name, p.group_name, p.unit, customers, ordered + asked, asked || "", hw || "", fz || "", Math.round((ordered + asked + hw - fz) * 1000) / 1000, got || "", short || ""]);
  }
  return table(PRODUCT_TOTAL_COLUMNS, rows);
}

// ---------------------------------------------------------------------------
// Customer list: an address book, one row per contact.
// ---------------------------------------------------------------------------

export const CUSTOMER_LIST_COLUMNS = [
  "Customer",
  "Chain",
  "Type",
  "Call day",
  "Active",
  "Bills for all locations",
  "Bill to",
  "Contact",
  "Handles",
  "Phone",
  "Email",
  "Standing notes",
];

export function customerListTable(customers: Customer[], byId: Map<string, Customer>): Table {
  const rows: Cell[][] = [];
  const list = sortByDisplayName(customers, byId);
  for (const c of list) {
    const parent = c.parent_customer_id ? byId.get(c.parent_customer_id) : undefined;
    const info: Cell[] = [
      c.name,
      parent?.name ?? "",
      c.type,
      c.call_day ?? "",
      c.active ? "Yes" : "No",
      c.bills_for_locations ? "Yes" : "",
      billedThrough(c, byId)?.parent.name ?? "",
    ];
    if (!c.contacts.length) rows.push([...info, "", "", "", "", c.notes]);
    for (const k of c.contacts) rows.push([...info, k.name, rolesLabel(k.roles), k.phone, k.email, c.notes]);
  }
  return table(CUSTOMER_LIST_COLUMNS, rows);
}

// ---------------------------------------------------------------------------
// Sales over a date range: quantities by customer and product (no prices yet).
// ---------------------------------------------------------------------------

export const SALES_COLUMNS = ["From week", "To week", "Customer", "Chain", "Product", "Unit", "Total", "Weeks ordered", "First week", "Last week", "INV#"];

/** The invoice numbers of a row's first and last week: "3000 to 3001", "3001", or one of them when the other has none. */
function invSpan(a: string, b: string): string {
  return a && b && a !== b ? `${a} to ${b}` : a || b;
}

export function salesTable(
  from: string,
  to: string,
  orders: { customer_id: string; week: string; lines: Qty; units?: Units }[],
  byId: Map<string, Customer>,
  products: ProductLite[],
  invs?: WeekInvs,
): Table {
  const prodBy = new Map(products.map((p) => [p.id, p]));
  type Acc = { total: number; weeks: Set<string>; first: string; last: string };
  const acc = new Map<string, Acc>(); // customer|product
  for (const o of orders) {
    for (const [pid, raw] of Object.entries(o.lines)) {
      const prod = prodBy.get(pid);
      const q = prod ? toProductUnit(raw, o.units?.[pid], prod) : raw;
      if (!q) continue;
      const k = `${o.customer_id}|${pid}`;
      const a = acc.get(k) ?? { total: 0, weeks: new Set<string>(), first: o.week, last: o.week };
      a.total += q;
      a.weeks.add(o.week);
      if (o.week < a.first) a.first = o.week;
      if (o.week > a.last) a.last = o.week;
      acc.set(k, a);
    }
  }
  const prodById = new Map(products.map((p) => [p.id, p]));
  const rows = [...acc.entries()].map(([k, a]) => {
    const [cid, pid] = k.split("|");
    const c = byId.get(cid);
    const p = prodById.get(pid);
    const parent = c?.parent_customer_id ? byId.get(c.parent_customer_id) : undefined;
    return {
      cid,
      sortProduct: p?.sort ?? 1e9,
      row: [from, to, c?.name ?? "(deleted customer)", parent?.name ?? "", p?.name ?? pid, p?.unit ?? "", a.total, a.weeks.size, a.first, a.last, invSpan(invOf(invs, a.first), invOf(invs, a.last))] as Cell[],
    };
  });
  const byCustomer = compareCustomerIds(byId);
  rows.sort((x, y) => byCustomer(x.cid, y.cid) || x.sortProduct - y.sortProduct);
  return table(SALES_COLUMNS, rows.map((r) => r.row));
}

// ---------------------------------------------------------------------------
// Packing record for a week: ordered against packed, with who and when.
// ---------------------------------------------------------------------------

export const PACKING_COLUMNS = [
  "Week of",
  "Customer",
  "Chain",
  "Product",
  "Ordered",
  "Unit",
  "Packed (lb)",
  "Pieces packed",
  "Short",
  "Over",
  "Not filled",
  "Flag",
  "Box weights",
  "Weighed by",
  "Last weighed",
  "Pallet",
];

/**
 * A row per order line: what was weighed (and counted), short or over
 * (pounds for pound orders, pieces when counted), not filled, flags, boxes,
 * and who weighed it.
 */
export function packingRecordTable(
  week: string,
  records: {
    customer_id: string;
    status: OrderStatus;
    lines: Qty;
    units?: Units;
    weights: { product_id: string; weight: number; box_no: number | null; slot?: number | null; label_no?: number | null; by: string; at: string }[];
    marks: Record<string, { count: number | null; shorted: boolean; flagged: boolean; flagNote: string }>;
    pallet: string;
  }[],
  byId: Map<string, Customer>,
  products: ProductLite[],
  formatTime: (iso: string) => string,
): Table {
  const rows: Cell[][] = [];
  const byCustomer = compareCustomerIds(byId);
  const list = records
    .filter((r) => r.status === "ordered" && Object.values(r.lines).some(Boolean))
    .sort((a, b) => byCustomer(a.customer_id, b.customer_id));
  for (const r of list) {
    const c = byId.get(r.customer_id);
    const parent = c?.parent_customer_id ? byId.get(c.parent_customer_id) : undefined;
    for (const l of orderedLines(r.lines, products)) {
      const unit = lineUnit(l.id, l.product ?? undefined, r.units);
      // Packed in one box (Heart, Liver, Kidney): the box is on the first of them
      // on the order, whichever product its barcode is; the others point to it (11/10/26).
      const group = packedWith(l.id, products).filter((id) => (r.lines[id] ?? 0) > 0);
      const boxWith = group.length > 1 && group[0] !== l.id ? (products.find((p) => p.id === group[0])?.name ?? group[0]) : null;
      const inBox = group.length > 1 ? packedWith(l.id, products) : [l.id];
      const ws = boxWith ? [] : r.weights.filter((w) => inBox.includes(w.product_id));
      const lb = ws.reduce((s, w) => s + w.weight, 0);
      const m = r.marks[l.id];
      const packed = unit === "lb" ? (ws.length ? lb : null) : (m?.count ?? null);
      const diff = packed == null ? 0 : Math.round((packed - l.qty) * 100) / 100;
      const last = ws.reduce<(typeof ws)[number] | null>((x, w) => (!x || w.at > x.at ? w : x), null);
      // Each box's weight on its own (change request 10/26/26): "#14 22.4 · #15 21.9 · 20.8", in box order.
      const boxWeights = [...ws]
        .sort((a, b) => (a.slot ?? 1e9) - (b.slot ?? 1e9) || a.at.localeCompare(b.at))
        .map((w) => `${w.label_no != null ? `#${w.label_no} ` : ""}${fmt(w.weight)}`)
        .join(" · ");
      rows.push([
        week,
        c?.name ?? "(deleted customer)",
        parent?.name ?? "",
        l.product?.name ?? l.id,
        l.qty,
        unit,
        ws.length ? Math.round(lb * 100) / 100 : "",
        m?.count ?? "",
        diff < 0 ? -diff : "",
        diff > 0 ? diff : "",
        m?.shorted ? "Yes" : "",
        m?.flagged ? m.flagNote || "Yes" : "",
        boxWith ? `In one box with ${boxWith}` : boxWeights,
        last?.by ?? "",
        last ? formatTime(last.at) : "",
        r.pallet,
      ]);
    }
  }
  return table(PACKING_COLUMNS, rows);
}

// ---------------------------------------------------------------------------
// Freezer on hand.
// ---------------------------------------------------------------------------

export const FREEZER_COLUMNS = ["As of", "Product", "Group", "Counted in", "On hand", "Held for half and whole", "Free"];

export function freezerTable(
  asOf: string,
  products: (ProductLite & { group_name: string; countUnit: string })[],
  onHand: Qty,
  held: Qty,
): Table {
  const rows: Cell[][] = [...products]
    .sort((a, b) => a.sort - b.sort)
    .map((p) => {
      const oh = onHand[p.id] ?? 0;
      const h = held[p.id] ?? 0;
      return [asOf, p.name, p.group_name, p.countUnit, oh, h || "", oh - h];
    });
  return table(FREEZER_COLUMNS, rows);
}

// CSV versions of each report.
export const customerHistoryCsv = (...a: Parameters<typeof customerHistoryTable>): string => tableCsv(customerHistoryTable(...a));
export const weekOrdersCsv = (...a: Parameters<typeof weekOrdersTable>): string => tableCsv(weekOrdersTable(...a));
export const productTotalsCsv = (...a: Parameters<typeof productTotalsTable>): string => tableCsv(productTotalsTable(...a));
export const customerListCsv = (...a: Parameters<typeof customerListTable>): string => tableCsv(customerListTable(...a));
export const salesCsv = (...a: Parameters<typeof salesTable>): string => tableCsv(salesTable(...a));
export const packingRecordCsv = (...a: Parameters<typeof packingRecordTable>): string => tableCsv(packingRecordTable(...a));
export const freezerCsv = (...a: Parameters<typeof freezerTable>): string => tableCsv(freezerTable(...a));

// ---------------------------------------------------------------------------
// The order grid as a spreadsheet: customers down the side, products across
// the top in their order-form groups. With a week's orders filled in, or
// blank to print and write on.
// ---------------------------------------------------------------------------

type GridProduct = ProductLite & { alt_unit?: string | null };

/** "BLS Legs (pcs)", or "BLS Shoulder (pcs or lb)" when it can be taken either way. */
export function gridHeader(p: GridProduct): string {
  return `${p.name} (${unitWord(p.unit)}${p.alt_unit ? ` or ${unitWord(p.alt_unit)}` : ""})`;
}

export function orderGridTable(
  customers: Customer[],
  byId: Map<string, Customer>,
  /** The week's orders, or null for a blank grid. */
  orders: Map<string, Order> | null,
  /** Products in order-form order (by group). */
  products: GridProduct[],
): Table {
  const header = ["Customer", "Phone", ...products.map(gridHeader), "Notes"];
  const totals = products.map(() => 0);
  const rows: Cell[][] = customers.map((c) => {
    const o = orders?.get(c.id);
    const phone = mainContact(c.contacts)?.phone ?? c.contacts.find((k) => k.phone)?.phone ?? "";
    const cells = products.map((p, i): Cell => {
      const q = o?.lines[p.id] ?? 0;
      if (!(q > 0)) return "";
      totals[i] += toProductUnit(q, o?.units?.[p.id], p);
      const unit = lineUnit(p.id, p, o?.units);
      // Taken in the other unit: say so in the cell.
      return unit === p.unit ? q : `${q} ${unitWord(unit)}`;
    });
    return [displayName(c, byId), phone, ...cells, o?.notes ?? ""];
  });
  if (orders) rows.push(["Total", "", ...totals.map((t) => (t > 0 ? Math.round(t * 100) / 100 : "")), ""]);
  const rowKinds = rows.map((_, i) => (orders && i === rows.length - 1 ? ("total" as const) : undefined));
  return { ...table(header, rows), freezeFirstColumn: true, rowKinds };
}

// ---------------------------------------------------------------------------
// Box sizes: the Setup > Boxes grid on paper, for Kathy to check and correct
// by hand (Notes is left blank on purpose).
// ---------------------------------------------------------------------------

type BoxProduct = { id: string; name: string; unit: string; lb_per_unit?: number | null };

export function boxSizesTable(
  groups: { group: string; products: BoxProduct[] }[],
  types: BoxType[],
  limits: Map<string, BoxLimit[]>,
): Table {
  const order = [...types].sort((a, b) => a.size_rank - b.size_rank);
  const header = ["Product", "Unit", "Weight per piece", ...order.map((t) => t.name), "Notes"];
  const rows: Cell[][] = [];
  const rowKinds: Table["rowKinds"] = [];
  for (const g of groups) {
    rows.push([g.group, ...header.slice(1).map(() => "")]);
    rowKinds.push("section");
    for (const p of g.products) {
      const ls = limits.get(p.id) ?? [];
      rows.push([
        p.name,
        unitWord(p.unit),
        p.lb_per_unit && p.unit !== "lb" ? `${p.lb_per_unit} lb` : "",
        ...order.map((t) => boxCellText(ls.find((l) => l.box_type_id === t.id), p.unit)),
        "",
      ]);
      rowKinds.push(undefined);
    }
  }
  return { header, rows, freezeFirstColumn: true, rowKinds };
}

/** Invoice codes (SPEC 15): each location and its code, sorted by name, with a Notes column to write corrections on. */
export function invoiceCodesTable(rows: { name: string; code: string }[]): Table {
  return table(
    ["Location", "Invoice code", "Notes"],
    rows.map((r) => [r.name, r.code || "(none yet)", ""]),
  );
}

/** An invoice as the invoice downloads see it (finalized or sent; any week). */
export type IssuedInvoice = {
  number: string;
  /** The week's invoice number ("3001"; "" when the week has none). */
  weekInv?: string;
  customer: string;
  invoiceDate: string;
  dueDate: string;
  termsDays: number;
  memo: string;
  totalCents: bigint;
  paidCents: bigint;
  status: string;
  /** A Donation Receipt (12/14/26): its value at normal prices; totalCents is $0. */
  donatedCents?: bigint;
  lines: {
    kind: string;
    item: string;
    description: string;
    quantity: number | string | null;
    rate: string | null;
    grossCents: bigint | null;
    discountCents: bigint;
    discountText: string;
  }[];
};

/** Cents as a plain number for a spreadsheet: 1234.56, -10.01. */
export function centsPlain(cents: bigint): string {
  const neg = cents < BigInt(0);
  const a = neg ? -cents : cents;
  return `${neg ? "-" : ""}${a / BigInt(100)}.${(a % BigInt(100)).toString().padStart(2, "0")}`;
}

/** yyyy-mm-dd as MM/DD/YYYY, the way QuickBooks imports dates. */
export const usDate = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}/${d.slice(0, 4)}`;

const termsText = (days: number) => (days === 0 ? "Due on receipt" : `Net ${days}`);

export const OPEN_INVOICE_COLUMNS = ["INV#", "Location", "Invoice", "Invoice date", "Due date", "Status", "Total", "Paid", "Balance", "Days overdue"];

/** Invoices with money still owed, oldest number first, with a totals line. */
export function openInvoicesTable(list: IssuedInvoice[], daysOverdue: (due: string) => number): Table {
  const open = list.filter((i) => i.totalCents - i.paidCents !== BigInt(0));
  const sum = (f: (i: IssuedInvoice) => bigint) => open.reduce((s, i) => s + f(i), BigInt(0));
  const rows: Cell[][] = open.map((i) => [
    i.weekInv ?? "",
    i.customer,
    i.number,
    usDate(i.invoiceDate),
    usDate(i.dueDate),
    i.status,
    centsPlain(i.totalCents),
    centsPlain(i.paidCents),
    centsPlain(i.totalCents - i.paidCents),
    daysOverdue(i.dueDate) || "",
  ]);
  rows.push([
    "",
    `${open.length} open`,
    "",
    "",
    "",
    "",
    centsPlain(sum((i) => i.totalCents)),
    centsPlain(sum((i) => i.paidCents)),
    centsPlain(sum((i) => i.totalCents - i.paidCents)),
    "",
  ]);
  return { header: OPEN_INVOICE_COLUMNS, rows, rowKinds: [...open.map(() => undefined), "total" as const] };
}

/**
 * QuickBooks Online's invoice import: one row per line. Customer and item
 * names have to match QuickBooks. A discount is its own row (Item
 * "Discount", a negative amount); a line that didn't ship is a row at 0.
 */
export const QUICKBOOKS_COLUMNS = [
  "InvoiceNo",
  "Customer",
  "InvoiceDate",
  "DueDate",
  "Terms",
  "Memo",
  "Item(Product/Service)",
  "ItemDescription",
  "ItemQuantity",
  "ItemRate",
  "ItemAmount",
];

export function quickbooksLinesTable(list: IssuedInvoice[]): Table {
  const rows: Cell[][] = [];
  for (const i of list) {
    const head = [i.number, i.customer, usDate(i.invoiceDate), usDate(i.dueDate), termsText(i.termsDays), i.memo];
    for (const l of i.lines) {
      const shorted = l.kind === "shorted";
      rows.push([
        ...head,
        l.item,
        shorted ? `${l.description} (not shipped)` : l.description,
        shorted ? 0 : (l.quantity ?? ""),
        shorted ? "0" : (l.rate ?? ""),
        centsPlain(l.grossCents ?? BigInt(0)),
      ]);
      if (l.discountCents !== BigInt(0))
        rows.push([...head, "Discount", l.discountText, 1, centsPlain(-l.discountCents), centsPlain(-l.discountCents)]);
    }
    // A donation goes in at $0 (Lucas, 12/15/26): its lines at normal prices, then one line taking it to $0.
    if (i.donatedCents != null && i.donatedCents !== BigInt(0))
      rows.push([...head, DONATION_LINE, "Donated product, no charge", 1, centsPlain(-i.donatedCents), centsPlain(-i.donatedCents)]);
  }
  return { header: QUICKBOOKS_COLUMNS, rows };
}

export const CARCASS_BALANCE_COLUMNS = ["Week of", "Part", "Line", "Quantity", "Unit", "Pieces"];

/**
 * The Carcass balance as a spreadsheet (Lucas, 10/29/26): the summary lines,
 * then each part as a subtraction (From, minus each use, = Left over / Short
 * / Cut), then Le Trim. The page lays the same report out to read
 * (lib/calc/carcassReport.ts).
 */
export function carcassBalanceTable(week: string, r: CarcassReport): Table {
  const rows: Cell[][] = [];
  const kinds: Table["rowKinds"] = [];
  const push = (cells: Cell[], kind?: "section" | "total") => {
    rows.push([week, ...cells]);
    kinds.push(kind);
  };
  for (const line of [r.lambsLine, r.sourceLine, r.setLine, r.statusLine, r.tightLine, r.guessLine, r.notOrdered]) if (line) push(["Summary", line, "", "", ""]);
  for (const s of r.sections) {
    const q = (pieces: number) => {
      if (s.unit.kind === "packs") return [Math.round((pieces / s.unit.size) * 100) / 100, "packs", pieces];
      return [Math.round(pieces * 100) / 100, s.unit.kind === "lb" ? "lb" : "", ""];
    };
    push([s.part.name, s.from.label, ...q(s.from.pieces)]);
    for (const m of s.minus) push([s.part.name, `minus ${m.label}`, ...q(m.pieces)]);
    push([s.part.name, s.result.label, ...q(s.result.pieces)], "total");
    if (s.note) push([s.part.name, s.note, "", "", ""]);
  }
  const lt = r.leTrim;
  if (lt) {
    push(["Le Trim", `Ordered (${lt.units} units of ${lt.unitLb} lb)`, lt.orderedLb, "lb", ""]);
    push(["Le Trim", `Shoulders boned out (${lt.shoulders} x ${fmt(lt.shoulderLb)} lb)`, Math.round(lt.shoulders * lt.shoulderLb * 100) / 100, "lb", ""]);
    push(["Le Trim", `Half legs (${lt.halfLegs} x ${fmt(lt.halfLegLb)} lb)`, Math.round(lt.halfLegs * lt.halfLegLb * 100) / 100, "lb", ""]);
    push(["Le Trim", "Trim", lt.trimLb, "lb", ""]);
    push(["Le Trim", lt.diffLb >= 0 ? `Total (${fmt(lt.diffLb)} lb over)` : `Total (${fmt(-lt.diffLb)} lb short)`, lt.totalLb, "lb", ""], "total");
  }
  return { header: CARCASS_BALANCE_COLUMNS, rows, rowKinds: kinds };
}
