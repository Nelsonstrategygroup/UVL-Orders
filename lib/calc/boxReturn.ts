// Return to inventory (Lucas, 12/21/26, Part 6): a box that shipped and came
// back goes into freezer stock with its own serial, lot, pack date and weight.
// Pure, so the phone knows with no signal what the database will say
// (return_box_to_inventory).

import { pacificDate } from "../dates";

/** A shipped box, as the return card shows it. */
export type ReturnableBox = {
  weightId: string;
  productId: string;
  gtin: string;
  serial: string;
  weight: number;
  lot: string | null;
  packDate: string | null;
  customer: string;
  week: string;
  /** When it was packed for that customer. */
  at: string;
};

/** Boxes ship the day after packing at the earliest: one packed today hasn't gone yet (Remove scan is for that). */
export const hasShipped = (packedAt: string, today: string): boolean => pacificDate(packedAt) < today;

/** A box the server found, as the return card needs it; null when it has no store or hasn't shipped. */
export function foundReturnable(
  b: Omit<ReturnableBox, "weightId" | "customer" | "packDate"> & { id: string; labelProductId?: string | null; packDate?: string | null; customer: string | null },
  product: { case_of?: string | null } | undefined,
  today: string,
): ReturnableBox | null {
  if (!b.customer || !hasShipped(b.at, today)) return null;
  return {
    weightId: b.id,
    // A ground lamb case goes back as the case; any other box as its label says.
    productId: product?.case_of ? b.productId : (b.labelProductId ?? b.productId),
    gtin: b.gtin,
    serial: b.serial,
    weight: b.weight,
    lot: b.lot,
    packDate: b.packDate ?? null,
    customer: b.customer,
    week: b.week,
    at: b.at,
  };
}

type P = { unit: string; case_of?: string | null } | undefined;

/** Whether to ask how many are in it: not for pounds (the weight) or a case (one case). */
export const asksCount = (p: P): boolean => !!p && p.unit !== "lb" && !p.case_of;

/** What goes in the freezer, in the product's unit. Not counted: 1 box, as any freezer box. */
export const returnQty = (p: P, weight: number, count: number | null): number => (p?.unit === "lb" ? weight : (count ?? 1));
