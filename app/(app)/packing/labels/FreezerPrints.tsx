"use client";

// Freezer pull prints on the Box Label Report (Lucas and Chris, 12/13/26):
// the Freezer pick list (plain paper, for the freezer door) and "Previously
// Frozen" labels (Avery 5963), with a shortcut that fills in the count from
// this week's freezer boxes. The pick list saves the week's freezer pulls, so
// it and the labels name the same boxes.

import { useState } from "react";
import { getLabelOffset } from "@/components/labelOffset";
import { getDb } from "@/components/data/db";
import { useToast } from "@/components/Toast";
import { todayISO } from "@/lib/dates";
import { pullsToSave, type LinePull } from "@/lib/calc/freezerPull";
import { freezerPickListPdf, pickGroups } from "@/lib/labels/freezerPickList";
import { PER_SHEET, previouslyFrozenPdf } from "@/lib/labels/avery5963";
import { saveFreezerPulls, type PackingData } from "@/lib/db/packing";
import { openPdf } from "./PrintLabels";

export default function FreezerPrints({
  week,
  data,
  pulls,
  freezerLabels,
  onSaved,
}: {
  week: string;
  data: PackingData;
  pulls: Map<string, LinePull>;
  /** Freezer box labels this week (Short labels not counted). */
  freezerLabels: number;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [count, setCount] = useState("");
  const [start, setStart] = useState(1);
  const [busy, setBusy] = useState(false);
  const customerOf = new Map(data.orders.map((o) => [o.id, o.labelCustomer]));
  const changed = [...pulls.entries()].filter(([, lp]) => lp.changed);
  const shortLines = [...pulls.values()].filter((lp) => lp.short > 0).length;

  async function pickList() {
    setBusy(true);
    try {
      const err = await saveFreezerPulls(getDb(), week, pullsToSave(pulls));
      if (err) toast("Couldn't save which boxes to pull. Check the signal, then print again.");
      await openPdf(
        async () =>
          (await freezerPickListPdf({ week, inv: data.invNumber, today: todayISO(), groups: pickGroups(pulls, (id) => customerOf.get(id) ?? "", data.products) }))
            .bytes,
        "freezer-pick-list.pdf",
      );
      if (!err) onSaved();
    } catch {
      toast("Couldn't make the pick list. Try again.");
    }
    setBusy(false);
  }

  async function frozenLabels() {
    const n = Math.floor(Number(count));
    if (!(n > 0)) return toast("Type how many labels first.");
    setBusy(true);
    try {
      await openPdf(() => previouslyFrozenPdf(n, start, getLabelOffset()), "previously-frozen-labels.pdf");
      setStart(((start - 1 + n) % PER_SHEET) + 1);
    } catch {
      toast("Couldn't make the labels. Try again.");
    }
    setBusy(false);
  }

  return (
    <section className="panel mt-3 lp" aria-label="Freezer pull">
      <h3 className="m-0">Freezer pull</h3>
      {pulls.size > 0 && (
        <>
          <p className="small mt-1 mb-0">
            The freezer labels print after every fresh category, on their own sheets, oldest box first. Then print the pick list on plain paper
            for the freezer door.
            {shortLines > 0 && <b> Not everything is in the freezer: see the Short labels.</b>}
          </p>
          {changed.length > 0 && (
            <p className="small mt-1 mb-0 text-barn">
              A box the labels named has left the freezer, so the next oldest is on these labels now:{" "}
              {changed.map(([k]) => `${customerOf.get(k.split("|")[0]) ?? ""} ${data.products.get(k.split("|")[1])?.name ?? ""}`.trim()).join(", ")}. Reprint
              the changed labels and the pick list.
            </p>
          )}
          <div className="mt-2">
            <button type="button" className="btn ghost" disabled={busy} onClick={() => void pickList()}>
              Freezer pick list
            </button>
          </div>
        </>
      )}

      <div className="mt-3 flex flex-wrap items-start gap-4">
        <div className="grid gap-1">
          <span className="lbl m-0">Previously Frozen labels</span>
          <span className="small muted">Avery 5963 (4&quot; x 2&quot;, 10 a sheet), the same sheets as box labels.</span>
          <label className="flex items-center gap-2">
            <span>How many</span>
            <input className="field w-20!" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, ""))} />
          </label>
          {freezerLabels > 0 && (
            <button type="button" className="copy text-left" onClick={() => setCount(String(freezerLabels))}>
              Print Previously Frozen labels for freezer pulls ({freezerLabels})
            </button>
          )}
          <button type="button" className="btn ghost mt-1 w-fit" disabled={busy || !(Number(count) > 0)} onClick={() => void frozenLabels()}>
            Print Previously Frozen labels
          </button>
        </div>
        <div>
          <span className="lbl m-0">Start at (row and column)</span>
          <div className="startgrid" role="group" aria-label="Previously Frozen labels: start at">
            {Array.from({ length: PER_SHEET }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={start === n}
                onClick={() => setStart(n)}
                aria-label={`Start at row ${Math.ceil(n / 2)}, ${n % 2 ? "left" : "right"}`}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
