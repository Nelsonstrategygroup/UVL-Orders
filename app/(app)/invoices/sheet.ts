// One invoice ready to show: its lines priced on its date, the location's
// name, bill-to, terms and due date, and its boxes when it has box detail.

import { displayName } from "@/lib/calc/customers";
import { dueDate, freightLine, freightRateFor, invoiceTotals, lineBoxWeights, priceLines, termsFor } from "@/lib/calc/invoice";
import { invoiceLots } from "@/lib/calc/invoiceLots";
import { keptRequirements, resolveRequirements } from "@/lib/calc/invoiceRequirements";
import { groupLead } from "@/lib/calc/packTogether";
import type { Catalog, CustomersData } from "@/lib/db/types";
import type { InvoiceRow } from "@/lib/db/invoices";
import type { InvoiceSheetProps } from "./InvoiceSheet";
import type { InvoiceWeek } from "./useInvoiceWeek";

export function sheetFor(data: InvoiceWeek, inv: InvoiceRow, customers: CustomersData, catalog: Catalog | null): InvoiceSheetProps {
  const productName = (id: string) => catalog?.productById.get(id)?.name ?? id;
  // A box is billed under its product, or for Heart, Liver and Kidney the group's first.
  const lead = (id: string) => (catalog ? groupLead(id, catalog.products) : id);
  // Finalized (or void after it): everything as issued, never today's settings.
  const is = inv.issued;
  if (inv.status !== "draft" && is) {
    const terms = inv.terms_days ?? 0;
    const lines = priceLines(inv.invoice_lines, [], inv.customer_id, inv.invoice_date);
    // The settings and item codes as finalized; none kept (before 12/9/26): the default.
    const requirements = keptRequirements(inv.requirements);
    return {
      requirements,
      // The lots as finalized: its setting and the week's standard lot then (12/15/26).
      lots: invoiceLots(lines, inv.invoice_boxes, lead, requirements.lot_mode, requirements.standard_lot ?? ""),
      invoice: inv,
      lines,
      // The boxes as finalized (invoice_boxes), never today's box records.
      boxWeights: lineBoxWeights(lines, inv.invoice_boxes, lead),
      customerName: is.customer_name,
      billTo: is.bill_to,
      terms,
      due: inv.due_date ?? dueDate(inv.invoice_date, terms),
      settings: {
        business_name: is.business_name,
        business_address: is.business_address,
        business_phone: is.business_phone,
        business_email: is.business_email,
        remit_to: is.remit_to,
        invoice_note: is.invoice_note,
        default_terms_days: terms,
      },
      boxes: is.box_detail ? inv.invoice_boxes.map((b) => ({ ...b, id: b.box_id, customer_id: inv.customer_id })) : null,
      productName,
      donationNote: donationNoteOf(data, inv),
    };
  }
  const c = customers.byId.get(inv.customer_id);
  const b = data.billing.get(inv.customer_id);
  // The location's boxes this week. A stand-alone sale has none of them: they're its weekly invoice's.
  const mine = inv.sale_no == null ? data.boxes.filter((x) => x.customer_id === inv.customer_id) : [];
  const terms = termsFor(b?.terms_days, data.settings?.default_terms_days ?? 15);
  // A draft's Mohawk charge lines are worked out from today's charges; a finalized one has them stored.
  // A draft's Freight line too (finalizing stores it), when the location has freight set. Never on a sale.
  const freight =
    inv.status === "draft" && inv.sale_no == null
      ? freightLine(
          freightRateFor(data.freight, inv.customer_id, inv.invoice_date, c?.parent_customer_id ?? null),
          mine,
          inv.id,
        )
      : null;
  const lines = priceLines(
    freight ? [...inv.invoice_lines, freight] : inv.invoice_lines,
    data.prices,
    inv.customer_id,
    inv.invoice_date,
    c?.parent_customer_id ?? null,
    inv.status === "draft" ? data.charges : [],
  );
  // Today's settings and item codes while it's a draft (12/9/26), and the week's standard lot now (12/15/26).
  const requirements = resolveRequirements(data.requirementRows, data.itemCodes, inv.customer_id, c?.parent_customer_id ?? null);
  return {
    requirements,
    lots: invoiceLots(lines, mine, lead, requirements.lot_mode, data.standardLot.lot),
    invoice: inv,
    lines,
    boxWeights: lineBoxWeights(lines, mine, lead),
    customerName: c ? displayName(c, customers.byId) : "Unknown customer",
    billTo: b?.bill_to_address ?? "",
    terms,
    due: dueDate(inv.invoice_date, terms),
    settings: data.settings,
    boxes: b?.box_detail && inv.sale_no == null ? mine : null,
    productName,
    donationNote: donationNoteOf(data, inv),
  };
}

/** A donation's note from its order ("OSGA convention 2026"), for the receipt (12/14/26). */
function donationNoteOf(data: InvoiceWeek, inv: InvoiceRow): string {
  if (!inv.donation) return "";
  return data.packing.orders.find((o) => o.customer_id === inv.customer_id)?.donation_note ?? "";
}

/** Totals for the list, from the same priced lines. */
export const totalsOf = (s: InvoiceSheetProps) => invoiceTotals(s.lines);
