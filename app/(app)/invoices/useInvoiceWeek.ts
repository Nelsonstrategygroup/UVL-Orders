"use client";

// Everything the invoice screens need for one week, kept current: the
// invoices and their lines (drafts brought up to date with packing first, so
// a draft always bills what's packed now), prices, codes and
// terms, the business details, the week's invoice number, and the box
// records (for the box detail page and the warnings).

import { useCallback } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useLive } from "@/components/data/useLive";
import { loadInvoiceWeek } from "@/lib/db/invoiceWeek";

export type { InvoiceWeek } from "@/lib/db/invoiceWeek";

export function useInvoiceWeek(week: string) {
  const load = useCallback((db: SupabaseClient) => loadInvoiceWeek(db, week), [week]);
  // Only tables the database sends live changes for: one that isn't (products)
  // makes the whole subscription fail, and the page never updated (found 11/8/26).
  return useLive(`invoice-week-${week}`, load, [
    "invoices",
    "invoice_lines",
    "prices",
    "customer_price_checks",
    "carcass_charges",
    "freight_charges",
    "customer_billing",
    "invoice_settings",
    "weeks",
    "packing_weights",
    "packing_lines",
    "order_lines",
    "payments",
    "customer_invoice_requirements",
    "customer_item_codes",
    "print_warning_overrides",
  ]);
}
