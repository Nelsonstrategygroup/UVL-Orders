// Donated product (Lucas, 12/14-15/26). A donation goes out like any order,
// but it isn't income: the Weekly P&L shows it under Sales as "Donated
// product" (at normal prices) and "Total product moved" (Sales + Donated),
// never in Total income.
//
// The P&L detail lists each donation's boxes (serial, product, lb, price,
// value) and its cost basis, for the CPA's write-off. Cost basis is the
// freezer value (Lucas, 12/15/26): what the product is worth at the
// freezer percent (90%) of its default price.
//   - A box that came out of the freezer: the value it went in at (the same
//     figure as its Out of freezer line), never today's price.
//   - A fresh box: its weight (or count, for a case or each price) × the
//     default price on the receipt date × the freezer percent on that date,
//     rounded half up to the cent, as Into freezer would value it.
//
// Pure: the Weekly P&L (lib/pnl/weekResult.ts) loads the pieces.

import { valueOf } from "./freezer";
import { priceFor, toFixedInt, type PriceRow } from "./prices";
import { roundToCents } from "./lambCost";

const ZERO = BigInt(0);

/** A freezer value percent from a date on (P&L Setup). */
export type FreezerRate = { effective_from: string; percent: number | string };

/** The freezer percent on a date: the newest on or before it, or null. */
export function freezerPercentOn(rates: FreezerRate[], date: string): string | null {
  const r = rates.filter((x) => x.effective_from <= date).sort((a, b) => b.effective_from.localeCompare(a.effective_from))[0];
  return r ? String(r.percent) : null;
}

/** A box on a donation, as the detail needs it. */
export type DonatedBoxIn = {
  id: string;
  product_id: string;
  weight: number | string;
  serial: string | null;
  lot: string | null;
  pack_date: string | null;
};

export type BoxCost = {
  /** Null when it can't be worked out (no default price, no percent). */
  cents: bigint | null;
  from: "freezer" | "fresh";
  /** The formula with its numbers, in words. */
  how: string;
};

export type DonatedBox = DonatedBoxIn & {
  /** The product it's billed under (Heart, Liver and Kidney: Heart). */
  lead: string;
  /** The donation line's price per unit, or null (Price needed). */
  price: string | null;
  priceUnit: string | null;
  /** weight × price for a pound-priced line, rounded to the cent; null otherwise. */
  valueCents: bigint | null;
  cost: BoxCost;
};

const money = (c: bigint) => {
  const neg = c < ZERO;
  const a = neg ? -c : c;
  return `${neg ? "-" : ""}$${(a / BigInt(100)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${(a % BigInt(100)).toString().padStart(2, "0")}`;
};
const lb = (w: number | string) => `${Number(w).toFixed(2)} lb`;
const price = (p: string) => `$${Number(p).toFixed(2)}`;

/**
 * One box's cost basis. freezerCents: the value its freezer take-out came
 * out at (positive), when it came out of the freezer; undefined for a fresh
 * box.
 */
export function boxCost(input: {
  weight: number | string;
  priceUnit: string | null;
  defaultPrice: string | null;
  percent: string | null;
  freezerCents?: bigint | null;
}): BoxCost {
  if (input.freezerCents !== undefined) {
    return input.freezerCents == null
      ? { cents: null, from: "freezer", how: "Out of the freezer, but its freezer value isn't worked out (no default price when it went in)." }
      : { cents: input.freezerCents, from: "freezer", how: `Out of the freezer: the value it went in at, ${money(input.freezerCents)}.` };
  }
  // Fresh: valued as Into freezer would value it.
  const v = valueOf({ price: input.defaultPrice, priceUnit: input.priceUnit, percent: input.percent, qty: 1, weightLb: input.weight });
  if (v.cents == null) return { cents: null, from: "fresh", how: v.note.replace(/^No freezer value/, "No cost basis") };
  return {
    cents: v.cents,
    from: "fresh",
    how:
      input.priceUnit === "lb"
        ? `Fresh: ${lb(input.weight)} × ${price(input.defaultPrice!)} default price × ${Number(input.percent)}% = ${money(v.cents)}`
        : `Fresh: 1 × ${price(input.defaultPrice!)} default price × ${Number(input.percent)}% = ${money(v.cents)}`,
  };
}

/**
 * A donation's boxes with their value at the donation's price and their cost
 * basis. lines: the donation's priced lines (by lead product); freezerOut: the
 * week's freezer take-outs by packed box id, at the value they came out at.
 */
export function donatedBoxes(input: {
  boxes: DonatedBoxIn[];
  /** The donation's price per lead product and its unit. */
  lines: { product_id: string | null; price: string | null; price_unit: string | null }[];
  lead: (productId: string) => string;
  /** Receipt date: the default price and the percent on it. */
  date: string;
  prices: PriceRow[];
  rates: FreezerRate[];
  freezerOut: Map<string, bigint | null>;
}): { boxes: DonatedBox[]; costCents: bigint; missing: number } {
  const percent = freezerPercentOn(input.rates, input.date);
  const out: DonatedBox[] = [];
  let costCents = ZERO;
  let missing = 0;
  for (const b of input.boxes) {
    const lead = input.lead(b.product_id);
    const line = input.lines.find((l) => l.product_id === lead);
    const unit = line?.price_unit ?? null;
    const p = line?.price ?? null;
    // weight (3 decimals) × price (4) = 7 decimals, to the cent.
    const valueCents = p != null && unit === "lb" ? roundToCents(toFixedInt(Number(b.weight).toFixed(3), 3) * toFixedInt(p, 4), 7) : null;
    const def = priceFor(input.prices, lead, null, input.date);
    const cost = boxCost({
      weight: b.weight,
      priceUnit: unit,
      defaultPrice: def ? String(def.price) : null,
      percent,
      ...(input.freezerOut.has(b.id) ? { freezerCents: input.freezerOut.get(b.id) ?? null } : {}),
    });
    if (cost.cents == null) missing++;
    else costCents += cost.cents;
    out.push({ ...b, lead, price: p, priceUnit: unit, valueCents, cost });
  }
  out.sort((a, b) => a.lead.localeCompare(b.lead) || (a.serial ?? "").localeCompare(b.serial ?? "", undefined, { numeric: true }));
  return { boxes: out, costCents, missing };
}
