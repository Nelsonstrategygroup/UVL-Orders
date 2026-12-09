// The summary page after a chain's invoices (Lucas, 12/8/26): a chain that
// pays for its stores (PCC) gets each store's invoice and then this page,
// listing each store, its invoice number and its total, and the grand total.
// Totals only: corporate sees these numbers for the first time here. The PDF
// version is in lib/pdf/invoices.ts.

import { chainSummary } from "@/lib/calc/invoiceFiles";
import { centsText } from "@/lib/calc/prices";
import { weekName } from "@/lib/dates";
import type { InvoiceSheetProps } from "./InvoiceSheet";

export default function ChainSummarySheet({ chain, sheets, week, inv }: { chain: string; sheets: InvoiceSheetProps[]; week: string; inv: string | null }) {
  if (!sheets.length) return null;
  const s = chainSummary(sheets, chain);
  const set = sheets[0].settings;
  return (
    <div className="invsheet">
      <section className={`inv-page${s.draft ? " inv-draft" : ""}`}>
        {s.draft && (
          <div className="inv-watermark" aria-hidden="true">
            DRAFT
          </div>
        )}
        <div className="inv-head">
          <div>
            <div className="inv-co">{set?.business_name}</div>
            <div className="whitespace-pre-line">{set?.business_address}</div>
            {set?.business_phone && <div>{set.business_phone}</div>}
            {set?.business_email && <div>{set.business_email}</div>}
          </div>
          <div className="inv-title">
            <div className="inv-word">INVOICE SUMMARY</div>
            <div>{[inv ? `Inv ${inv}` : "", weekName(week), `${s.rows.length} invoice${s.rows.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</div>
          </div>
        </div>
        <div className="inv-addr">
          <div>
            <div className="inv-to">{chain}</div>
            <div>One invoice for each store is attached. This page lists each store and its invoice total.</div>
          </div>
        </div>
        <table className="inv-table">
          <thead>
            <tr>
              <th>Store</th>
              <th>Invoice</th>
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {s.rows.map((r) => (
              <tr key={`${r.number}:${r.store}`}>
                <td>{r.store}</td>
                <td>{r.number || "Draft"}</td>
                <td className="num">
                  {centsText(r.totalCents)}
                  {r.complete ? "" : " so far"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="inv-total">
          <span>
            {s.rows.length} store{s.rows.length === 1 ? "" : "s"}
          </span>
          <span>
            {s.complete ? "Total" : "Total so far"} {centsText(s.totalCents)}
          </span>
        </div>
        {!s.complete && <p className="inv-warn">Some lines still need a price, so this total isn&apos;t complete.</p>}
      </section>
    </div>
  );
}
