// The week's invoices as PDF files (Lucas, 12/8/26). A chain that pays for
// its stores ("Bills for all locations" on the chain, as PCC) gets one file:
// every store's invoice, then a summary page listing each store and its
// total. Everyone else gets a file of their own. Void invoices are left out,
// as on Print all. Pure: the server draws the files (lib/pdf/invoices.ts).

import { compareCustomerIds, displayName, type CustomerLite } from "./customers";
import { invoiceTotals, type PricedLine } from "./invoice";
import { fileSafe, invWords } from "./shippingDocs";

type Cust = CustomerLite & { bills_for_locations: boolean };
type Inv = { id: string; customer_id: string; status: string; number: string | null; sale_no: number | null };

export type InvoiceFile<I extends Inv = Inv> = {
  /** The customer the file is for: the chain, or the location. */
  customerId: string;
  name: string;
  /** A chain billed for its stores: ends with a summary page. */
  chain: boolean;
  invoices: I[];
};

/** Who an invoice's file is for: the chain when the chain pays for its stores, otherwise the location. */
export function billedTo(customerId: string, byId: Map<string, Cust>): Cust | undefined {
  const c = byId.get(customerId);
  const parent = c?.parent_customer_id ? byId.get(c.parent_customer_id) : undefined;
  return parent?.bills_for_locations ? parent : c;
}

/** The week's files, in the usual customer order (chains first), each file's invoices in that order too. */
export function invoiceFiles<I extends Inv>(invoices: I[], byId: Map<string, Cust>): InvoiceFile<I>[] {
  const order = compareCustomerIds(byId);
  const sorted = invoices
    .filter((i) => i.status !== "void")
    .sort((a, b) => order(a.customer_id, b.customer_id) || (a.sale_no ?? 0) - (b.sale_no ?? 0));
  const files = new Map<string, InvoiceFile<I>>();
  for (const inv of sorted) {
    const to = billedTo(inv.customer_id, byId);
    const id = to?.id ?? inv.customer_id;
    const chain = !!to && to.id !== inv.customer_id;
    let f = files.get(id);
    if (!f) {
      f = { customerId: id, name: to ? displayName(to, byId) : "Unknown customer", chain, invoices: [] };
      files.set(id, f);
    }
    f.invoices.push(inv);
  }
  return [...files.values()];
}

export type SummaryRow = { store: string; number: string; totalCents: bigint; complete: boolean; draft: boolean };

/** The chain's summary page: each store, its invoice number and total; and the grand total. Totals only (Lucas 12/8/26). */
export function chainSummary(sheets: { invoice: Inv; customerName: string; lines: PricedLine[] }[], chainName: string) {
  const rows: SummaryRow[] = sheets.map((s) => {
    const t = invoiceTotals(s.lines);
    // "PCC: #10 Issaquah" reads as "#10 Issaquah" under a PCC heading.
    const prefix = `${chainName}: `;
    return {
      store: s.customerName.startsWith(prefix) ? s.customerName.slice(prefix.length) : s.customerName,
      number: s.invoice.number ?? "",
      totalCents: t.totalCents,
      complete: t.complete,
      draft: s.invoice.status === "draft",
    };
  });
  return {
    rows,
    totalCents: rows.reduce((t, r) => t + r.totalCents, BigInt(0)),
    complete: rows.every((r) => r.complete),
    draft: rows.some((r) => r.draft),
  };
}

/** "Inv 3006 - PCC - Invoices - 2026-12-07.pdf"; one location: "Inv 3006 - Newport Ave - Invoice - 2026-12-07.pdf". */
export function invoiceFileName(inv: string | null, f: Pick<InvoiceFile, "name" | "invoices" | "chain">, week: string, revised = false): string {
  const what = f.chain || f.invoices.length > 1 ? "Invoices" : "Invoice";
  return `${fileSafe(`${invWords(inv)} - ${f.name} - ${what} - ${week}${revised ? " - Revised" : ""}`)}.pdf`;
}

/** The server's invoice PDFs (app/api/invoice-pdfs): one customer's file, or all of them. */
export function invoicePdfsUrl(week: string, o: { to?: string; all?: boolean; asPdf?: boolean; inline?: boolean }): string {
  const q = new URLSearchParams({ week });
  if (o.to) q.set("to", o.to);
  if (o.all) q.set("all", "1");
  if (o.asPdf) q.set("as", "pdf");
  if (o.inline) q.set("inline", "1");
  return `/api/invoice-pdfs?${q}`;
}
