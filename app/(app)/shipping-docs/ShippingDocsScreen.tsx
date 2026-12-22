"use client";

// Office > Shipping documents (12/8/26 prompt, stage C). For the week: each
// company on a route and each location, with the documents it gets (from
// Setup > Routes, "Shipping documents they get"), in order. Each has Print
// (opens the PDF to print) and Save PDF (a file to attach to an email), and
// each document its own PDF. At the top: Print all (every package, one after
// another, for the printed packet) and Save all PDFs (a ZIP, one PDF each).
// The PDFs are made on the server (app/api/shipping-docs), so what prints is
// what's saved. Warnings show here only, never on a page.
//
// Stage D: Save PDF and Save all PDFs, by someone who can change invoices,
// keep a copy on the server (saving counts as sending). Each package shows
// "PDF saved [name], [time]", "Revised" after a change, and older copies.

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useMe } from "@/components/CurrentUser";
import { useStaffData } from "@/components/data/StaffData";
import { useLive } from "@/components/data/useLive";
import { EarlierCopies, SavedLine, useSaver, type Saver } from "@/components/docs/SavedCopies";
import { useWeek, WeekBar } from "@/components/Week";
import CodeWarnings from "@/app/(app)/invoices/CodeWarnings";
import LotWarning, { needsLotWarning } from "@/app/(app)/invoices/LotWarning";
import { shippingDocsAccess } from "@/lib/auth/roles";
import { displayName } from "@/lib/calc/customers";
import { invoicesCodeWarnings } from "@/lib/calc/invoiceRequirements";
import { docLine, docsUrl, shippingPackages, shippingWarnings, type ShipPackage } from "@/lib/calc/shippingDocs";
import { isISODate, longDate, weekName } from "@/lib/dates";
import { loadSavedCopies, type SavedCopy } from "@/lib/db/documentPackages";
import { loadWeekCodeCheck } from "@/lib/db/invoiceRequirements";
import { loadShippingWeek } from "@/lib/db/shippingDocs";

export default function ShippingDocsScreen() {
  const { week, setWeek } = useWeek();
  const asked = useSearchParams().get("week");
  useEffect(() => {
    if (asked && isISODate(asked) && asked !== week) setWeek(asked);
    // Only when opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
  const me = useMe();
  const access = shippingDocsAccess(me.perms);
  const load = useCallback((d: SupabaseClient) => loadShippingWeek(d, week), [week]);
  // Only tables the database sends live changes for.
  const { data, error } = useLive(`shipping-docs:${week}`, load, ["packing_weights", "pallets", "pallet_shipments", "invoices", "party_documents", "weeks"]);
  const loadCopies = useCallback((d: SupabaseClient) => loadSavedCopies(d, week), [week]);
  const copies = useLive(`shipping-docs-saved:${week}`, loadCopies, ["document_packages"]);
  const saver = useSaver();
  // Invoice lines with no customer item code (12/9/26), for whoever gets the invoices.
  const { customers, catalog } = useStaffData();
  const loadCodes = useCallback((d: SupabaseClient) => (access.invoices ? loadWeekCodeCheck(d, week) : Promise.resolve(null)), [week, access.invoices]);
  const codeCheck = useLive(`shipping-docs-codes:${week}`, loadCodes, ["invoices", "invoice_lines", "customer_invoice_requirements", "customer_item_codes", "print_warning_overrides", "weeks", "packing_weights"]);

  const head = <WeekBar inv={data?.ctx.inv} />;
  if (error) return <>{head}<p className="note bad">Couldn&apos;t load the shipping documents: {error}</p></>;
  if (!data) return <>{head}<p className="small muted">Loading...</p></>;

  const packages = shippingPackages(data.input);
  const warnings = shippingWarnings(data.input);
  const codeWarnings =
    codeCheck.data && customers
      ? invoicesCodeWarnings(
          codeCheck.data.invoices,
          (id) => {
            const c = customers.byId.get(id);
            return c ? displayName(c, customers.byId) : "A customer";
          },
          (id) => catalog?.productById.get(id)?.name ?? id,
        )
      : [];
  const partyName = (id: string | null) => (id ? (data.input.parties.get(id)?.name ?? "Unknown company") : data.ctx.company);
  const companies = packages.filter((p) => p.recipient.kind === "party");
  const locations = packages.filter((p) => p.recipient.kind === "location");

  return (
    <div className="max-w-[900px]">
      {head}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <h2 className="m-0 mr-auto">Shipping documents · {weekName(week)}</h2>
        {packages.length > 0 && (
          <>
            <a className="btn" href={docsUrl(week, { all: true, asPdf: true, inline: true })} target="_blank" rel="noopener">
              Print all
            </a>
            <button className="btn ghost" disabled={saver.busy !== null} onClick={() => saver.save("all", docsUrl(week, { all: true }))}>
              {saver.busy === "all" ? "Saving..." : "Save all PDFs"}
            </button>
          </>
        )}
      </div>
      <p className="small muted mt-1">
        Each company and location gets its own documents. <b>Print</b> opens them to print. <b>Save PDF</b> makes a file you can
        attach to an email. Who gets what is set on each company in{" "}
        <Link href="/setup/routes" className="copy">
          Setup &gt; Routes
        </Link>
        . Print at Actual size (100%), not Fit to page. This needs signal.
      </p>
      {access.change && <p className="small muted">Saving a PDF counts as sending it: the app keeps a copy and notes who saved it and when.</p>}
      {!access.invoices && <p className="small muted">Invoices aren&apos;t shown: only people who can see invoices get them.</p>}
      {saver.problem && (
        <p className="note bad" role="alert">
          {saver.problem}
        </p>
      )}
      {copies.error && <p className="small muted">Couldn&apos;t load the saved copies: {copies.error}</p>}

      {codeCheck.data && <CodeWarnings week={week} warnings={codeWarnings} overrides={codeCheck.data.overrides} canChange={access.change} onSaved={codeCheck.refresh} />}
      {codeCheck.data && (
        <LotWarning
          show={needsLotWarning(
            codeCheck.data.standardLot,
            codeCheck.data.invoices.map((i) => ({ status: i.status, lotMode: i.requirements.lot_mode })),
          )}
        />
      )}
      {warnings.length > 0 && (
        <div className="note warn mt-2" role="alert">
          <b>Check before you send:</b>
          <ul className="m-0 mt-1 pl-5">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {!packages.length && <div className="empty mt-3">Nothing is packed for this week yet, so there are no shipping documents.</div>}

      {companies.length > 0 && (
        <>
          <h3 className="mt-4 mb-1">Companies on the routes</h3>
          <div className="grid gap-2">
            {companies.map((p) => (
              <PackageRow key={`${p.recipient.kind}:${p.recipient.id}`} week={week} pkg={p} partyName={partyName} showInvoices={access.invoices} saved={copies.data?.get(`${p.recipient.kind}:${p.recipient.id}`) ?? []} saver={saver} />
            ))}
          </div>
        </>
      )}
      {locations.length > 0 && (
        <>
          <h3 className="mt-4 mb-1">Locations</h3>
          <div className="grid gap-2">
            {locations.map((p) => (
              <PackageRow key={`${p.recipient.kind}:${p.recipient.id}`} week={week} pkg={p} partyName={partyName} showInvoices={access.invoices} saved={copies.data?.get(`${p.recipient.kind}:${p.recipient.id}`) ?? []} saver={saver} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function PackageRow({
  week,
  pkg,
  partyName,
  showInvoices,
  saved,
  saver,
}: {
  week: string;
  pkg: ShipPackage;
  partyName: (id: string | null) => string;
  showInvoices: boolean;
  saved: SavedCopy[];
  saver: Saver;
}) {
  const key = `${pkg.recipient.kind}:${pkg.recipient.id}`;
  const [latest, ...older] = saved;
  const docs = pkg.docs.filter((d) => showInvoices || d.kind !== "invoice");
  if (!docs.length) return null;
  return (
    <section className="panel">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto">
          <b className="text-[1.05rem]">{pkg.recipient.name}</b>
          <div className="small muted">Ships {longDate(pkg.shipDate)}</div>
          <SavedLine latest={latest} canOpen={showInvoices} />
        </div>
        {/* Together, so on a phone they wrap as a pair under the name. */}
        <span className="flex gap-2">
          <a className="btn ghost" href={docsUrl(week, { to: pkg.recipient, inline: true })} target="_blank" rel="noopener">
            Print
          </a>
          <button className="btn" disabled={saver.busy !== null} onClick={() => saver.save(key, docsUrl(week, { to: pkg.recipient }))}>
            {saver.busy === key ? "Saving..." : "Save PDF"}
          </button>
        </span>
      </div>
      <ol className="m-0 mt-2 grid list-decimal gap-1 pl-6">
        {docs.map((d) => (
          <li key={d.key} className="small">
            <span className="flex flex-wrap items-center gap-x-2">
              <span>{docLine(d, partyName)}</span>
              <a className="copy" href={docsUrl(week, { doc: d.key })} download>
                PDF
              </a>
              {d.kind === "check_off" && (
                <a className="copy" href={docsUrl(week, { doc: d.key, asExcel: true })} download>
                  Excel
                </a>
              )}
            </span>
          </li>
        ))}
      </ol>
      <EarlierCopies older={older} canOpen={showInvoices} />
    </section>
  );
}
