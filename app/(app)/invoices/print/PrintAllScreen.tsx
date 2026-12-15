"use client";

// Every invoice of a week, one after another, to print together (Print all
// on Invoices). ?week= keeps the week it was opened for. A chain that pays
// for its stores (PCC) gets a summary page after its stores (Lucas, 12/8/26).

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Fragment, useEffect } from "react";
import { useCan } from "@/components/CurrentUser";
import { useStaffData } from "@/components/data/StaffData";
import { useToast } from "@/components/Toast";
import { useWeek, WeekBar } from "@/components/Week";
import { displayName } from "@/lib/calc/customers";
import { invoiceFiles } from "@/lib/calc/invoiceFiles";
import { invoicesCodeWarnings } from "@/lib/calc/invoiceRequirements";
import { isISODate } from "@/lib/dates";
import ChainSummarySheet from "../ChainSummarySheet";
import CodeWarnings from "../CodeWarnings";
import LotWarning, { needsLotWarning } from "../LotWarning";
import InvoiceSheet from "../InvoiceSheet";
import { sheetFor } from "../sheet";
import { useInvoiceWeek } from "../useInvoiceWeek";

export default function PrintAllScreen() {
  const params = useSearchParams();
  const { week, setWeek } = useWeek();
  const toast = useToast();
  const asked = params.get("week");
  useEffect(() => {
    if (asked && isISODate(asked) && asked !== week) setWeek(asked);
    // Only when opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
  const canChange = useCan("invoices").change;
  const { catalog, customers } = useStaffData();
  const { data, error } = useInvoiceWeek(week);

  if (error) return <p className="note bad">Couldn&apos;t load invoices: {error}</p>;
  if (!data || !customers)
    return (
      <>
        <WeekBar />
        <div className="empty">Loading...</div>
      </>
    );
  // In the usual order (chains first), each chain billed for its stores as one group.
  const files = invoiceFiles(data.invoices, customers.byId).map((f) => ({ ...f, sheets: f.invoices.map((inv) => sheetFor(data, inv, customers, catalog)) }));
  const sheets = files.flatMap((f) => f.sheets);
  const inv = data.weekNumber == null ? null : String(data.weekNumber);
  // A line with no customer item code, for a customer that uses them (12/9/26).
  const codeWarnings = invoicesCodeWarnings(
    sheets.map((s) => ({ customer_id: s.invoice.customer_id, status: s.invoice.status, lines: s.lines, requirements: s.requirements })),
    (id) => {
      const c = customers.byId.get(id);
      return c ? displayName(c, customers.byId) : "A customer";
    },
    (id) => catalog?.productById.get(id)?.name ?? id,
  );
  // Prices not confirmed (Setup > Prices; Lucas, 11/14/26): warn before printing.
  const unconfirmed = sheets.filter((s) => !data.pricesConfirmed.has(s.invoice.customer_id)).map((s) => s.customerName);
  const okUnconfirmed = (doing: string) =>
    !unconfirmed.length ||
    confirm(`Prices aren't confirmed yet for: ${unconfirmed.join(", ")} (Setup > Prices). Check them before these go to the customers. ${doing} anyway?`);

  return (
    <>
      <div className="screen-only">
        <WeekBar inv={data.weekNumber == null ? null : String(data.weekNumber)} />
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/invoices" className="btn ghost">
            &larr; Invoices
          </Link>
          <h2 className="mr-auto">All invoices ({sheets.length})</h2>
          <button type="button" className="btn" disabled={!sheets.length} onClick={() => okUnconfirmed("Print") && window.print()}>
            Print
          </button>
          <button
            type="button"
            className="btn ghost"
            disabled={!sheets.length}
            onClick={() => {
              if (!okUnconfirmed("Save as PDF")) return;
              toast('In the print window, choose "Save as PDF" as the printer.');
              setTimeout(() => window.print(), 600);
            }}
          >
            Save as PDF
          </button>
        </div>
        {unconfirmed.length > 0 && (
          <p className="note warn mt-2" role="alert">
            Prices aren&apos;t confirmed yet for: {unconfirmed.join(", ")}. Check them before you print or send these invoices
            (Setup &gt; Prices).
          </p>
        )}
        <CodeWarnings week={week} warnings={codeWarnings} overrides={data.overrides} canChange={canChange} />
        <LotWarning show={needsLotWarning(data.standardLot.lot, sheets.map((s) => ({ status: s.invoice.status, lotMode: s.requirements.lot_mode })))} />
        {!sheets.length && <div className="empty">No invoices this week.</div>}
      </div>
      {files.map((f) => (
        <Fragment key={f.customerId}>
          {f.sheets.map((s) => (
            <InvoiceSheet key={s.invoice.id} {...s} />
          ))}
          {f.chain && <ChainSummarySheet chain={f.name} sheets={f.sheets} week={week} inv={inv} />}
        </Fragment>
      ))}
    </>
  );
}
