"use client";

// "Invoice line with no customer item code" (12/9/26), at the top of Print
// all, Invoice PDFs and Shipping documents, for a customer that uses its own
// item codes. It stays until the code is added (Setup > Invoicing > Invoice
// requirements) or someone who changes invoices prints anyway with a
// reason. The reason is kept with who and when. Preview still works: the
// line prints with our product name until then.

import Link from "next/link";
import { useState } from "react";
import { getDb } from "@/components/data/StaffData";
import { useToast } from "@/components/Toast";
import type { CodeWarning } from "@/lib/calc/invoiceRequirements";
import { addWarningOverrides, type WarningOverride } from "@/lib/db/invoiceRequirements";

export default function CodeWarnings({
  week,
  warnings,
  overrides,
  canChange,
  onSaved,
}: {
  week: string;
  warnings: CodeWarning[];
  overrides: WarningOverride[];
  canChange: boolean;
  onSaved?: () => void;
}) {
  const db = getDb();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const done = new Map(overrides.filter((o) => o.kind === "no_item_code").map((o) => [o.key, o]));
  const open = warnings.filter((w) => !done.has(w.key));
  const passed = warnings.filter((w) => done.has(w.key));
  if (!warnings.length) return null;

  const printAnyway = async () => {
    if (!reason.trim()) return toast("Type a reason first.");
    setBusy(true);
    const err = await addWarningOverrides(db, week, open, reason);
    setBusy(false);
    toast(err ? `Couldn't save: ${err}` : "Saved. These will print with our product name.");
    if (!err) setReason("");
    onSaved?.();
  };

  return (
    <>
      {open.length > 0 && (
        <div className="note warn mt-2" role="alert">
          <b>Check before you print:</b>
          <ul className="m-0 mt-1 pl-5">
            {open.map((w) => (
              <li key={w.key}>{w.message}</li>
            ))}
          </ul>
          <p className="small m-0 mt-1">
            Add the code in{" "}
            <Link href="/setup/invoicing" className="copy">
              Setup &gt; Invoicing
            </Link>
            . Until then the line prints with our product name.
          </p>
          {canChange && (
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="grid gap-1">
                <span className="lbl m-0">Print anyway: why?</span>
                <input className="field min-w-[18rem]" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: asking PCC for a code" />
              </label>
              <button type="button" className="btn ghost" disabled={busy || !reason.trim()} onClick={() => void printAnyway()}>
                {busy ? "Saving..." : "Print anyway"}
              </button>
            </div>
          )}
        </div>
      )}
      {passed.length > 0 && (
        <p className="small muted mt-1">
          Printed anyway:{" "}
          {passed
            .map((w) => {
              const o = done.get(w.key)!;
              return `${w.message.replace(/^Invoice line with no customer item code: /, "").replace(/\.$/, "")} (${o.created_by_name || "someone"}: ${o.reason})`;
            })
            .join("; ")}
        </p>
      )}
    </>
  );
}
