"use client";

// The week's standard lot (12/15/26), on the Invoices page: the lot printed
// in every invoice header (lib/calc/invoiceLots.ts). Worked out by itself as
// the lot on the most boxes packed that week; an admin can type another one,
// or go back to the worked-out one. Every change is in the audit log (who,
// when, old and new). Finalized invoices keep the lot they were finalized
// with; drafts follow this.

import { useState } from "react";
import { useMe } from "@/components/CurrentUser";
import { getDb } from "@/components/data/StaffData";
import { useToast } from "@/components/Toast";
import { lotCounts } from "@/lib/calc/invoiceLots";
import { setWeekStandardLot } from "@/lib/db/invoices";

export default function StandardLot({
  week,
  standard,
  boxes,
  onSaved,
}: {
  week: string;
  standard: { lot: string; typed: boolean };
  boxes: { lot: string | null }[];
  onSaved?: () => void;
}) {
  const db = getDb();
  const toast = useToast();
  const isAdmin = useMe().role === "admin";
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const counts = lotCounts(boxes);
  const withLot = counts.reduce((s, c) => s + c.boxes, 0);
  const top = counts[0];

  const save = async (lot: string | null) => {
    setBusy(true);
    const err = await setWeekStandardLot(db, week, lot);
    setBusy(false);
    toast(err ? `Couldn't save: ${err}` : "Saved");
    if (!err) {
      setEditing(false);
      onSaved?.();
    }
  };

  const how = standard.typed
    ? "Typed by an admin."
    : top
      ? `The lot on the most boxes: ${top.boxes} of ${withLot} box${withLot === 1 ? "" : "es"} with a lot.`
      : "";
  const others = counts.filter((c) => c.lot !== standard.lot);

  return (
    <div className="mt-2">
      <p className="m-0">
        <b>Standard lot:</b> {standard.lot || <span className="muted">none yet</span>}
        {how && <span className="small muted"> · {how}</span>}
        {isAdmin && !editing && (
          <button
            type="button"
            className="btn ghost ml-2"
            onClick={() => {
              setValue(standard.lot);
              setEditing(true);
            }}
          >
            Edit
          </button>
        )}
      </p>
      {!standard.lot && (
        <p className="small muted m-0">No boxes have been scanned with a lot yet, so invoices print no lot in the header.</p>
      )}
      {others.length > 0 && (
        <p className="small muted m-0">
          Other lots this week: {others.map((c) => `${c.lot} (${c.boxes} box${c.boxes === 1 ? "" : "es"})`).join(", ")}. Invoice lines print a lot only
          when it isn&apos;t the one in the header.
        </p>
      )}
      {editing && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="grid gap-1">
            <span className="lbl m-0">Standard lot for this week</span>
            <input className="field w-40!" value={value} maxLength={30} onChange={(e) => setValue(e.target.value)} placeholder="For example 121126" />
          </label>
          <button type="button" className="btn" disabled={busy || !value.trim()} onClick={() => void save(value.trim())}>
            {busy ? "Saving..." : "Save"}
          </button>
          {standard.typed && (
            <button type="button" className="btn ghost" disabled={busy} onClick={() => void save(null)}>
              Use the lot on the most boxes
            </button>
          )}
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setEditing(false)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
