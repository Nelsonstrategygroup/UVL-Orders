// An invoice's lines priced and totaled (SPEC 15, stage 2). Packed lines on a
// draft carry no price: it's looked up on the invoice date (the customer's
// own, else the default). Manual lines carry their own. Money is whole cents
// (BigInt), never floating point: line total = quantity x price rounded half
// up to the cent, less the discount (a dollar amount, or a percent of the
// line rounded half up to the cent). The invoice total is the sum.

import type { PriceUnit } from "../db/types";
import { addDays } from "../dates";
import { chargeFor, lineTotalCents, priceFor, toFixedInt, type ChargeRow, type PriceRow } from "./prices";

export type InvoiceStatus = "draft" | "finalized" | "sent" | "void";
/** charge: a per-carcass Mohawk charge under its product (Lucas, 11/15/26). */
/** freight: the location's freight charge, one line at the end (Lucas, 11/16/26). */
export type LineKind = "packed" | "shorted" | "manual" | "inventory" | "charge" | "freight";

export type FreightMethod = "none" | "per_pallet" | "per_delivery" | "per_box" | "per_lb";
export const FREIGHT_LABEL: Record<FreightMethod, string> = {
  none: "No freight",
  per_pallet: "Per pallet",
  per_delivery: "Per delivery",
  per_box: "Per box",
  per_lb: "Per lb",
};
/** Freight charged to a location, or a chain's stores, from a date on. */
export type FreightChargeRow = { id: string; customer_id: string; method: FreightMethod; amount: string | number; effective_from: string; note: string };

/** The location's own newest freight setting on or before the date, else its chain's (as freight_on()). */
export function freightRateFor(rows: FreightChargeRow[], customerId: string, date: string, chainId: string | null): FreightChargeRow | null {
  const newest = (id: string | null) =>
    id == null
      ? null
      : rows.filter((r) => r.customer_id === id && r.effective_from <= date).sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0] ?? null;
  return newest(customerId) ?? newest(chainId);
}

/**
 * A draft's Freight line, as finalize_invoice() will store it: pallets
 * carrying the location's boxes, its boxes, their weight, or one delivery,
 * × the rate. None when there's no freight set, it's 0, or nothing's packed.
 */
export function freightLine(
  rate: FreightChargeRow | null,
  boxes: { weight: number | string; pallet_id?: string | null }[],
  invoiceId: string,
): InvoiceLineRow | null {
  if (!rate || rate.method === "none" || !(Number(rate.amount) > 0)) return null;
  const qty =
    rate.method === "per_delivery"
      ? "1"
      : rate.method === "per_box"
        ? String(boxes.length)
        : rate.method === "per_pallet"
          ? String(new Set(boxes.map((b) => b.pallet_id).filter(Boolean)).size)
          : (Number(boxes.reduce((t, b) => t + toFixedInt(b.weight, 2), BigInt(0))) / 100).toFixed(2);
  if (!(Number(qty) > 0)) return null;
  return {
    id: `${invoiceId}:freight`,
    invoice_id: invoiceId,
    kind: "freight",
    product_id: null,
    description: "Freight",
    ordered_qty: null,
    ordered_unit: "",
    boxes: 0,
    quantity: qty,
    price_unit: rate.method === "per_lb" ? "lb" : "each",
    unit_price: String(rate.amount),
    discount_kind: null,
    discount: null,
    not_on_order: false,
    note: "",
    sort: 100000,
    detail: "",
  };
}
export type DiscountKind = "amount" | "percent";

/** An invoice line as stored. Numbers from the database may be numbers or decimal strings. */
export type InvoiceLineRow = {
  id: string;
  invoice_id: string;
  kind: LineKind;
  product_id: string | null;
  description: string;
  ordered_qty: number | string | null;
  ordered_unit: string;
  boxes: number;
  /** Blank: Count needed (per each, no count typed). */
  quantity: number | string | null;
  price_unit: PriceUnit | null;
  /** Manual lines, and every line once finalized. Blank on a draft's packed line. */
  unit_price: number | string | null;
  discount_kind: DiscountKind | null;
  discount: number | string | null;
  not_on_order: boolean;
  note: string;
  sort: number;
  /** Under the line: the packs counted for products packed together ("2 Heart, 5 Liver"). Missing on rows from before 10/29/26. */
  detail?: string;
};

export type PricedLine = InvoiceLineRow & {
  /** The price used (a decimal), or null: Price needed. */
  price: string | null;
  /** Where it came from: on the line, the customer's own price, the default. */
  priceFrom: "line" | "customer" | "default" | null;
  /** Quantity x price, rounded; null when the price or count is missing. */
  grossCents: bigint | null;
  discountCents: bigint;
  /** The line's total; null when it can't be worked out yet. */
  totalCents: bigint | null;
  priceNeeded: boolean;
  countNeeded: boolean;
};

const ZERO = BigInt(0);

/** A discount in cents off a line of `grossCents`: a dollar amount, or a percent, each rounded half up to the cent. */
export function discountCents(grossCents: bigint, kind: DiscountKind | null, value: number | string | null): bigint {
  if (!kind || value == null) return ZERO;
  if (kind === "amount") return lineTotalCents(1, value);
  // percent (4 places) of cents: divide by 100 x 10^4, half up.
  const raw = grossCents * toFixedInt(value, 4);
  const unit = BigInt(1000000);
  const neg = raw < ZERO;
  const a = neg ? -raw : raw;
  const c = (a + unit / BigInt(2)) / unit;
  return neg ? -c : c;
}

/** Price every line for this customer (a location of chainId, if any) on this date. */
export function priceLines(
  lines: InvoiceLineRow[],
  prices: PriceRow[],
  customerId: string,
  date: string,
  chainId: string | null = null,
  /** A draft's per-carcass charges (Mohawk). A finalized invoice has its charge lines stored, so it passes none. */
  charges: ChargeRow[] = [],
): PricedLine[] {
  // A draft's charge lines, worked out here: under each packed line whose
  // product has a charge above 0 on the date, carcasses (as ordered, else the
  // boxes) x the charge. Finalizing stores the same lines (finalize_invoice()).
  const chargeLines: InvoiceLineRow[] = [];
  for (const l of lines) {
    if (l.kind !== "packed" || !l.product_id) continue;
    const c = chargeFor(charges, l.product_id, customerId, date, chainId);
    const count = l.ordered_qty != null ? Number(l.ordered_qty) : l.boxes;
    if (!c || toFixedInt(c.price, 4) <= ZERO || !(count > 0)) continue;
    chargeLines.push({
      id: `${l.id}:charge`,
      invoice_id: l.invoice_id,
      kind: "charge",
      product_id: l.product_id,
      description: c.name,
      ordered_qty: null,
      ordered_unit: "",
      boxes: 0,
      quantity: count,
      price_unit: "each",
      unit_price: String(c.price),
      discount_kind: null,
      discount: null,
      not_on_order: false,
      note: "",
      sort: l.sort,
      detail: "",
    });
  }
  return [...lines, ...chargeLines]
    // A charge line right under its product's line.
    .sort((a, b) => a.sort - b.sort || Number(a.kind === "charge") - Number(b.kind === "charge"))
    .map((l) => {
      const shorted = l.kind === "shorted";
      let price: string | null = null;
      let priceFrom: PricedLine["priceFrom"] = null;
      if (l.unit_price != null) {
        price = String(l.unit_price);
        priceFrom = "line";
      } else if (l.product_id && !shorted) {
        const p = priceFor(prices, l.product_id, customerId, date, chainId);
        if (p) {
          price = String(p.price);
          priceFrom = p.customer_id ? "customer" : "default";
        }
      }
      const countNeeded = !shorted && l.quantity == null;
      const priceNeeded = !shorted && price == null;
      const grossCents = shorted ? ZERO : price != null && l.quantity != null ? lineTotalCents(l.quantity, price) : null;
      const disc = grossCents == null ? ZERO : discountCents(grossCents, l.discount_kind, l.discount);
      return {
        ...l,
        price,
        priceFrom,
        grossCents,
        discountCents: disc,
        totalCents: grossCents == null ? null : grossCents - disc,
        priceNeeded,
        countNeeded,
      };
    });
}

export type InvoiceTotals = {
  /** Sum of the lines that can be worked out. */
  totalCents: bigint;
  /** Lines with no price. */
  priceNeeded: number;
  /** Per each lines with no count. */
  countNeeded: number;
  /** Every line has a price and a count: the total is complete. */
  complete: boolean;
  boxes: number;
  /** Net weight of the per-lb lines, in thousandths of a pound (exact). */
  lbThousandths: bigint;
};

export function invoiceTotals(lines: PricedLine[]): InvoiceTotals {
  let totalCents = ZERO;
  let lb = ZERO;
  let boxes = 0;
  for (const l of lines) {
    if (l.totalCents != null) totalCents += l.totalCents;
    boxes += l.boxes;
    if ((l.kind === "packed" || l.kind === "inventory") && l.price_unit === "lb" && l.quantity != null) lb += toFixedInt(l.quantity, 3);
  }
  const priceNeeded = lines.filter((l) => l.priceNeeded).length;
  const countNeeded = lines.filter((l) => l.countNeeded).length;
  return { totalCents, priceNeeded, countNeeded, complete: priceNeeded === 0 && countNeeded === 0, boxes, lbThousandths: lb };
}

/** Thousandths of a pound as "1,234.56" (two places, as the manifests show; exact to 3 if a third is there). */
export function lbText(thousandths: bigint): string {
  const neg = thousandths < ZERO;
  const a = neg ? -thousandths : thousandths;
  const whole = (a / BigInt(1000)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  let frac = (a % BigInt(1000)).toString().padStart(3, "0");
  if (frac.endsWith("0")) frac = frac.slice(0, 2);
  return `${neg ? "-" : ""}${whole}.${frac}`;
}

/** A line's billed quantity as printed: "59.65 lb", "2 cases", "3 each". */
export function quantityText(quantity: number | string | null, unit: PriceUnit | null): string {
  if (quantity == null) return "";
  const t = toFixedInt(quantity, 3);
  if (unit === "lb") return `${lbText(t)} lb`;
  const n = lbText(t).replace(/\.0+$/, "");
  if (unit === "case") return `${n} ${n === "1" ? "case" : "cases"}`;
  return `${n} each`;
}

/** The terms in days: the customer's own, else the default. */
export const termsFor = (own: number | null | undefined, fallback: number) => own ?? fallback;

/** Due date: the invoice date plus the terms. */
export const dueDate = (invoiceDate: string, termsDays: number) => addDays(invoiceDate, termsDays);

/** The invoice date an invoice starts with: the Tuesday after packing. */
export const firstInvoiceDate = (week: string) => addDays(week, 1);

/** A typed discount: dollars ("5", "$5.25") or a percent ("10%"). Null if it isn't one. */
export function parseDiscount(text: string): { kind: DiscountKind; value: string } | null {
  const t = text.trim();
  const pct = /%$/.test(t);
  const num = t.replace(/%$/, "").replace(/^\$/, "").replace(/,/g, "").trim();
  if (!/^\d+(\.\d{0,4})?$|^\.\d{1,4}$/.test(num)) return null;
  const v = Number(num);
  if (!(v > 0) || (pct && v > 100)) return null;
  return { kind: pct ? "percent" : "amount", value: num.startsWith(".") ? `0${num}` : num };
}

/** What a list shows: the status, with Paid and Partly paid worked out from the payments. */
export type InvoiceState = "draft" | "finalized" | "sent" | "partly" | "paid" | "void";

export const STATE_LABEL: Record<InvoiceState, string> = {
  draft: "Draft",
  finalized: "Finalized",
  sent: "Sent",
  partly: "Partly paid",
  paid: "Paid",
  void: "Void",
};

/** Payments added up, in cents. */
export function paidCents(payments: { amount: number | string }[]): bigint {
  return payments.reduce((s, p) => s + lineTotalCents(1, p.amount), ZERO);
}

export function invoiceState(status: InvoiceStatus, totalCents: bigint, paid: bigint): InvoiceState {
  if (status === "draft" || status === "void") return status;
  if (paid > ZERO && paid >= totalCents) return "paid";
  if (paid > ZERO) return "partly";
  return status;
}

// --- Donations (Lucas, 12/14/26) --------------------------------------------

/** The receipt line that takes a donation's whole value off. */
export const DONATION_LINE = "Donated, no charge";

/**
 * A donation's receipt: every line at the normal price (valueCents), then
 * "Donated, no charge" for all of it, so nothing is due. Anything else: the
 * total is due, as always.
 */
export function donationDue(totalCents: bigint, donation: boolean): { valueCents: bigint; noChargeCents: bigint; dueCents: bigint } {
  return donation ? { valueCents: totalCents, noChargeCents: -totalCents, dueCents: ZERO } : { valueCents: totalCents, noChargeCents: ZERO, dueCents: totalCents };
}

/** Whole days past the due date (0 when not due yet). */
export function daysOverdue(due: string | null, today: string): number {
  if (!due) return 0;
  const d = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${due}T00:00:00Z`)) / 86400000;
  return d > 0 ? Math.round(d) : 0;
}

// --- Box weights under each line (Lucas, 11/2/26) ---------------------------

/** A box as an invoice line needs it: its product, net weight, and what orders it (Mohawk's serial, else its label number). */
export type LineBox = { product_id: string; weight: number | string; serial: string | null; label_no: number | null };

/**
 * Each line's box weights, in the order packed (Mohawk's serials run in
 * packing order; boxes typed in by label number after them), by line id.
 * Only shipped lines sold by the pound: a per-case line (pepper sticks) shows
 * its box count only, "Not shipped" and added lines show nothing. `lead`
 * gives the product a box is billed under (Heart, Liver and Kidney under the
 * group's first). Weights as recorded, never rounded or priced per box.
 */
export function lineBoxWeights(
  lines: Pick<PricedLine, "id" | "kind" | "product_id" | "price_unit">[],
  boxes: LineBox[],
  lead: (productId: string) => string,
): Map<string, number[]> {
  const out = new Map<string, number[]>();
  const order = (b: LineBox) => [b.serial ? 0 : 1, b.serial ?? "", b.label_no ?? 0] as const;
  for (const l of lines) {
    if (l.kind !== "packed" || !l.product_id || l.price_unit === "case") continue;
    const mine = boxes
      .filter((b) => lead(b.product_id) === l.product_id)
      .sort((a, b) => {
        const x = order(a);
        const y = order(b);
        return x[0] - y[0] || x[1].localeCompare(y[1], undefined, { numeric: true }) || x[2] - y[2];
      })
      .map((b) => Number(b.weight))
      .filter((w) => Number.isFinite(w) && w > 0);
    if (mine.length) out.set(l.id, mine);
  }
  return out;
}

/**
 * The amount typed on a sale's product line (Lucas, 11/20/26), in the
 * product's price unit: pounds up to 3 decimals, cases and pieces whole.
 * Above 0. A decimal string for the database, or null when it isn't one.
 */
export function parseSaleAmount(text: string, unit: PriceUnit): string | null {
  const t = text.trim().replace(/,/g, "").replace(/\s*(lb|lbs|cases?|ea|each|pieces?|pcs?)\.?$/i, "");
  const ok = unit === "lb" ? /^(\d+(\.\d{0,3})?|\.\d{1,3})$/ : /^\d+$/;
  if (!ok.test(t)) return null;
  const v = t.startsWith(".") ? `0${t}` : t.replace(/\.$/, "");
  return Number(v) > 0 ? v.replace(/^0+(?=\d)/, "") : null;
}

/** What a sale's amount is called for a price unit: "Pounds", "Cases", "Pieces". */
export const SALE_AMOUNT_LABEL: Record<PriceUnit, string> = { lb: "Pounds", case: "Cases", each: "Pieces" };
