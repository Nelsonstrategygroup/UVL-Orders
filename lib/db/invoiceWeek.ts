// Everything the invoice screens need for one week: the invoices and their
// lines (drafts brought up to date with packing first, so a draft always
// bills what's packed now), prices, codes and terms, the business details,
// the week's invoice number, and the box records (for the box detail page and
// the warnings). Used by the Invoices page (kept current there) and by the
// shipping document PDFs on the server (12/8/26).

import type { SupabaseClient } from "@supabase/supabase-js";
import { loadCharges, loadCustomerBilling, loadFreight, loadInvoiceSettings, loadBillingPrices, loadPriceChecks } from "./invoicing";
import { loadFingerprints, loadWeekBoxes, loadWeekInvoices, loadWeekPacking, syncDrafts } from "./invoices";
import { weekStandardLot } from "../calc/invoiceLots";
import { loadItemCodes, loadRequirementRows, loadWarningOverrides } from "./invoiceRequirements";

/** opts.sync false: read only (no bringing drafts up to date first). */
export async function loadInvoiceWeek(db: SupabaseClient, week: string, opts: { sync?: boolean } = {}) {
  // Live drafts: every packed location gets one, each following packing.
  if (opts.sync !== false) await syncDrafts(db, week);
  const [invoices, fingerprints, prices, charges, priceChecks, billing, settings, weekRow, boxes, packing, freight, requirementRows, itemCodes, overrides] = await Promise.all([
    loadWeekInvoices(db, week),
    loadFingerprints(db, week),
    loadBillingPrices(db),
    loadCharges(db),
    loadPriceChecks(db),
    loadCustomerBilling(db),
    loadInvoiceSettings(db),
    db.from("weeks").select("invoice_number, standard_lot").eq("id", week).maybeSingle(),
    loadWeekBoxes(db, week),
    loadWeekPacking(db, week),
    loadFreight(db),
    loadRequirementRows(db),
    loadItemCodes(db),
    loadWarningOverrides(db, week),
  ]);
  if (weekRow.error) throw new Error(weekRow.error.message);
  return {
    invoices,
    /** Finalized or sent ids whose box records changed since: a void and reissue may be needed. */
    changedSince: new Set(
      invoices.filter((i) => (i.status === "finalized" || i.status === "sent") && fingerprints.get(i.id) !== i.fingerprint).map((i) => i.id),
    ),
    prices,
    /** Per-carcass charges (Mohawk), for drafts. */
    charges,
    /** Freight per location or chain, for drafts. */
    freight,
    /** Locations whose prices are confirmed (Setup > Prices); an invoice for any other warns before it's printed or sent. */
    pricesConfirmed: new Set([...priceChecks.values()].filter((c) => c.confirmed).map((c) => c.customer_id)),
    billing,
    settings,
    weekNumber: (weekRow.data as { invoice_number: number | null } | null)?.invoice_number ?? null,
    boxes,
    /** The week's standard lot (12/15/26): typed by an admin, else the lot on the most boxes. Blank: no boxes with a lot yet. */
    standardLot: weekStandardLot((weekRow.data as { standard_lot?: string | null } | null)?.standard_lot, boxes),
    packing,
    /** Invoice requirements on each customer, and the customer item codes (12/9/26), for drafts. */
    requirementRows,
    itemCodes,
    /** Print-page warnings someone printed past this week, with their reasons. */
    overrides,
  };
}

export type InvoiceWeek = Awaited<ReturnType<typeof loadInvoiceWeek>>;
