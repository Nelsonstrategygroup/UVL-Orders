// Finalized invoices for the downloads (Open invoices, QuickBooks lines):
// the lines as finalized, with each line's total and discount in cents.

import { invoiceState, paidCents, priceLines, STATE_LABEL } from "./calc/invoice";
import { lineTotalCents, priceText } from "./calc/prices";
import type { InvoiceRow } from "./db/invoices";
import type { IssuedInvoice } from "./reports";

/**
 * groupName: for products packed together, the whole group ("Heart, Liver,
 * Kidney"), so QuickBooks always gets the same item whatever was ordered.
 */
export function toIssued(
  inv: InvoiceRow,
  productName: (id: string) => string,
  customerName: (id: string) => string,
  groupName: (id: string) => string | null = () => null,
  weekInv: (week: string) => string = () => "",
): IssuedInvoice {
  const lines = priceLines(inv.invoice_lines, [], inv.customer_id, inv.invoice_date);
  const linesTotal = lines.reduce((s, l) => s + (l.totalCents ?? BigInt(0)), BigInt(0));
  const total = inv.total != null ? lineTotalCents(1, inv.total) : linesTotal;
  // A donation (12/14/26) owes $0; its value is donated_value (or its lines, before it's finalized).
  const donatedCents = inv.donation ? (inv.donated_value != null ? lineTotalCents(1, inv.donated_value) : linesTotal) : undefined;
  const paid = paidCents(inv.payments ?? []);
  return {
    number: inv.number ?? "",
    weekInv: weekInv(inv.week_id),
    customer: inv.issued?.customer_name ?? customerName(inv.customer_id),
    invoiceDate: inv.invoice_date,
    dueDate: inv.due_date ?? inv.invoice_date,
    termsDays: inv.terms_days ?? 0,
    memo: inv.memo,
    totalCents: total,
    paidCents: paid,
    status: inv.donation ? `Donation, ${STATE_LABEL[invoiceState(inv.status, total, paid)].toLowerCase()}` : STATE_LABEL[invoiceState(inv.status, total, paid)],
    ...(donatedCents != null ? { donatedCents } : {}),
    lines: lines.map((l) => ({
      kind: l.kind,
      // The QuickBooks product: the line's name as printed ("Racks"; "Heart, Liver, Kidney" for the organ box).
      // A Mohawk charge line is its own item ("Mohawk charge, shrouded carcass"), not the product.
      item:
        l.kind === "charge" || l.kind === "freight"
          ? l.description
          : ((l.product_id ? groupName(l.product_id) : null) ?? (l.description || (l.product_id ? productName(l.product_id) : ""))),
      description: [l.description, l.detail].filter(Boolean).join(": "),
      quantity: l.quantity,
      rate: l.price,
      grossCents: l.grossCents,
      discountCents: l.discountCents,
      discountText: `${l.discount_kind === "percent" ? `${Number(l.discount)}%` : priceText(l.discount ?? 0)} off ${l.description}${l.note ? `: ${l.note}` : ""}`,
    })),
  };
}
