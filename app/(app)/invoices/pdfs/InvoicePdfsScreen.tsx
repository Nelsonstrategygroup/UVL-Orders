"use client";

// Invoice PDFs (Lucas, 12/8/26). The week's invoices as PDF files, one per
// customer billed: a chain that pays for its stores ("Bills for all
// locations" on the chain, as PCC) gets every store's invoice in one file,
// with a summary page at the end listing each store and its total; everyone
// else gets their own file. Saving a file counts as sending it (Raven saves,
// then emails them): the app keeps a copy and shows who saved it and when.
// The PDFs are made on the server (app/api/invoice-pdfs).

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCan } from "@/components/CurrentUser";
import { useStaffData } from "@/components/data/StaffData";
import { useLive } from "@/components/data/useLive";
import { EarlierCopies, SavedLine, useSaver } from "@/components/docs/SavedCopies";
import { useWeek, WeekBar } from "@/components/Week";
import { invoiceTotals } from "@/lib/calc/invoice";
import { displayName } from "@/lib/calc/customers";
import { invoiceFiles, invoicePdfsUrl } from "@/lib/calc/invoiceFiles";
import { invoicesCodeWarnings } from "@/lib/calc/invoiceRequirements";
import { centsText } from "@/lib/calc/prices";
import { isISODate, weekName } from "@/lib/dates";
import { loadSavedCopies } from "@/lib/db/documentPackages";
import CodeWarnings from "../CodeWarnings";
import LotWarning, { needsLotWarning } from "../LotWarning";
import { sheetFor } from "../sheet";
import { useInvoiceWeek } from "../useInvoiceWeek";

export default function InvoicePdfsScreen() {
  const { week, setWeek } = useWeek();
  const asked = useSearchParams().get("week");
  useEffect(() => {
    if (asked && isISODate(asked) && asked !== week) setWeek(asked);
    // Only when opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
  const canChange = useCan("invoices").change;
  const { catalog, customers } = useStaffData();
  const { data, error } = useInvoiceWeek(week);
  const loadCopies = useCallback((d: SupabaseClient) => loadSavedCopies(d, week, "invoices"), [week]);
  const copies = useLive(`invoice-pdfs-saved:${week}`, loadCopies, ["document_packages"]);
  const saver = useSaver();

  const inv = data?.weekNumber == null ? null : String(data.weekNumber);
  const head = <WeekBar inv={inv} />;
  if (error) return <>{head}<p className="note bad">Couldn&apos;t load invoices: {error}</p></>;
  if (!data || !customers) return <>{head}<div className="empty">Loading...</div></>;

  const files = invoiceFiles(data.invoices, customers.byId).map((f) => {
    const sheets = f.invoices.map((i) => sheetFor(data, i, customers, catalog));
    const totals = sheets.map((s) => invoiceTotals(s.lines));
    return {
      ...f,
      sheets,
      totalCents: totals.reduce((t, x) => t + x.totalCents, BigInt(0)),
      complete: totals.every((x) => x.complete),
      draft: f.invoices.some((i) => i.status === "draft"),
    };
  });
  const unconfirmed = files.flatMap((f) => f.sheets).filter((s) => !data.pricesConfirmed.has(s.invoice.customer_id)).map((s) => s.customerName);
  // A line with no customer item code, for a customer that uses them (12/9/26).
  const codeWarnings = invoicesCodeWarnings(
    files.flatMap((f) => f.sheets).map((s) => ({ customer_id: s.invoice.customer_id, status: s.invoice.status, lines: s.lines, requirements: s.requirements })),
    (id) => {
      const c = customers.byId.get(id);
      return c ? displayName(c, customers.byId) : "A customer";
    },
    (id) => catalog?.productById.get(id)?.name ?? id,
  );
  const chains = files.filter((f) => f.chain);
  const others = files.filter((f) => !f.chain);

  const row = (f: (typeof files)[number]) => {
    const key = f.customerId;
    const [latest, ...older] = copies.data?.get(`location:${f.customerId}`) ?? [];
    return (
      <section key={key} className="panel">
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-auto">
            <b className="text-[1.05rem]">{f.name}</b>
            <div className="small muted">
              {f.chain
                ? `${f.invoices.length} store invoice${f.invoices.length === 1 ? "" : "s"}, then a summary page`
                : f.invoices.map((i) => `Invoice ${i.number ?? "(no number yet)"}`).join(", ")}
              {" · "}
              {f.complete ? "Total" : "Total so far"} {centsText(f.totalCents)}
              {f.draft ? " · Draft" : ""}
            </div>
            <SavedLine latest={latest} canOpen />
          </div>
          <span className="flex gap-2">
            <a className="btn ghost" href={invoicePdfsUrl(week, { to: f.customerId, inline: true })} target="_blank" rel="noopener">
              Print
            </a>
            <button className="btn" disabled={saver.busy !== null} onClick={() => saver.save(key, invoicePdfsUrl(week, { to: f.customerId }))}>
              {saver.busy === key ? "Saving..." : "Save PDF"}
            </button>
          </span>
        </div>
        <EarlierCopies older={older} canOpen />
      </section>
    );
  };

  return (
    <div className="max-w-[900px]">
      {head}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Link href="/invoices" className="btn ghost">
          &larr; Invoices
        </Link>
        <h2 className="m-0 mr-auto">Invoice PDFs · {weekName(week)}</h2>
        {files.length > 0 && (
          <>
            <a className="btn" href={invoicePdfsUrl(week, { all: true, asPdf: true, inline: true })} target="_blank" rel="noopener">
              Print all
            </a>
            <button className="btn ghost" disabled={saver.busy !== null} onClick={() => saver.save("all", invoicePdfsUrl(week, { all: true }))}>
              {saver.busy === "all" ? "Saving..." : "Save all PDFs"}
            </button>
          </>
        )}
      </div>
      <p className="small muted mt-1">
        Each customer gets one PDF to email. A chain that pays for its stores gets all its stores&apos; invoices in one PDF, with a
        summary page at the end. That&apos;s set on the chain in Customers: <b>Bills for all locations</b>. <b>Print</b> opens a PDF to
        print. <b>Save PDF</b> makes the file. This needs signal.
      </p>
      {canChange && <p className="small muted">Saving a PDF counts as sending it: the app keeps a copy and notes who saved it and when.</p>}
      {unconfirmed.length > 0 && (
        <p className="note warn mt-2" role="alert">
          Prices aren&apos;t confirmed yet for: {unconfirmed.join(", ")}. Check them before you send these invoices (Setup &gt; Prices).
        </p>
      )}
      <CodeWarnings week={week} warnings={codeWarnings} overrides={data.overrides} canChange={canChange} />
      <LotWarning
        show={needsLotWarning(
          data.standardLot.lot,
          files.flatMap((f) => f.sheets).map((s) => ({ status: s.invoice.status, lotMode: s.requirements.lot_mode })),
        )}
      />
      {saver.problem && (
        <p className="note bad" role="alert">
          {saver.problem}
        </p>
      )}
      {copies.error && <p className="small muted">Couldn&apos;t load the saved copies: {copies.error}</p>}
      {!files.length && <div className="empty mt-3">No invoices this week.</div>}
      {chains.length > 0 && (
        <>
          <h3 className="mt-4 mb-1">Chains, billed together</h3>
          <div className="grid gap-2">{chains.map(row)}</div>
        </>
      )}
      {others.length > 0 && (
        <>
          <h3 className="mt-4 mb-1">{chains.length ? "Everyone else" : "Customers"}</h3>
          <div className="grid gap-2">{others.map(row)}</div>
        </>
      )}
    </div>
  );
}
