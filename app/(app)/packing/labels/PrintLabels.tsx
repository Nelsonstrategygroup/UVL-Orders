"use client";

// Printing box labels on Avery 5963 sheets from the Box Label Report (change
// request 10/23/26): Print all or Print selected, starting at any position
// on a partly used sheet, as a PDF drawn at exact sizes. Selecting is done
// on the report rows; this is the panel above them.
//
// Box label sheets by category (Kathy, 11/29/26): "Print all" can start each
// category (Legs, Shoulders...) on a new sheet, the rest of its last sheet
// left blank, with "Legs · page 1 of 2" in the top margin. Reprints (Print
// selected, Print one category) always print continuously from "Start at
// label" (Lucas, 11/30/26).
//
// Freezer pull (12/13/26): freezer labels never share a sheet with fresh ones.
// They start a new sheet after the fresh labels, by category ("Freezer pull ·
// Racks") when each category starts a new sheet, else all together.

import { useState } from "react";
import { getLabelOffset } from "@/components/labelOffset";
import { useToast } from "@/components/Toast";
import { alignmentPdf, labelsPdf, parseRange, PER_SHEET, placeSections, type PrintLabel, type SheetSection } from "@/lib/labels/avery5963";
import { FROM_FREEZER } from "@/lib/calc/fromFreezer";
import { categoryRuns, printSections } from "@/lib/labels/printSections";

export { categoryRuns, printSections };

/** Open a PDF in a new tab to print. The tab is opened on the tap, so it isn't blocked. */
export async function openPdf(make: () => Promise<Uint8Array>, name: string) {
  const tab = window.open("", "_blank");
  const bytes = await make();
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  if (tab) tab.location.href = url;
  else {
    // Pop-ups blocked: download it instead.
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export type PrintRow = PrintLabel & { key: string; print: string; productId: string; customer: string; category: string; subCategory?: string };

export default function PrintLabels({
  rows,
  products,
  customerOrder,
  selected,
  setSelected,
  changedKeys,
  ready,
  onPrinted,
}: {
  /** Every box row with its label number, in report order. */
  rows: PrintRow[];
  /** The report's products, in order: [id, name]. */
  products: [string, string][];
  /** Customers in the week's packing order (the shared customer order), for the picker. */
  customerOrder: string[];
  selected: Set<string>;
  setSelected: (s: Set<string>) => void;
  /** Rows changed since they were printed. */
  changedKeys: string[];
  /** Label numbers loaded (they need signal). */
  ready: boolean;
  /** After a print: record which labels went out (and whether it was everything). */
  onPrinted: (printed: PrintRow[], all: boolean) => Promise<void>;
}) {
  const toast = useToast();
  const [start, setStart] = useState(1);
  const [range, setRange] = useState("");
  const [busy, setBusy] = useState(false);
  // Print all: each category on a new sheet (on by default), or continuously as before.
  const [bySheet, setBySheet] = useState(true);
  const [oneCat, setOneCat] = useState("");
  const onReport = new Set(rows.map((r) => r.customer));
  const customers = [...new Set(customerOrder)].filter((c) => onReport.has(c));
  const chosen = rows.filter((r) => selected.has(r.key));
  const runs = categoryRuns(rows);
  const hasCats = rows.some((r) => r.category);
  const sheetsOn = hasCats && bySheet;
  const allSections = printSections(rows, sheetsOn, start);
  const sheetPlan = placeSections(printSections(rows, true, 1) ?? []);
  const sheetBlanks = sheetPlan.blanks;
  const sheetCount = new Set(sheetPlan.places.map((p) => p.page)).size;
  const catRows = rows.filter((r) => r.category === oneCat);
  // Freezer pull on its own: its sheets as Print all lays them out; any other category continuous.
  const catSections = oneCat === FROM_FREEZER ? printSections(catRows, sheetsOn, start) : undefined;

  async function print(list: PrintRow[], all: boolean, sections?: SheetSection[]) {
    if (!list.length) return;
    setBusy(true);
    try {
      await openPdf(() => labelsPdf(list, { start, offset: getLabelOffset(), sections }), "box-labels.pdf");
      await onPrinted(list, all);
      // The next print starts where this one ended, for a partly used sheet (a new sheet after printing by category).
      setStart(sections ? 1 : ((start - 1 + list.length) % PER_SHEET) + 1);
    } catch {
      toast("Couldn't make the labels. Try again.");
    }
    setBusy(false);
  }

  const pick = (keys: string[]) => setSelected(new Set(keys));

  return (
    <section className="panel mt-3 lp">
      <h3 className="m-0">Print labels (Avery 5963)</h3>
      {!ready ? (
        <p className="note small mt-2 mb-0">Label numbers need signal. Connect, then come back to print labels.</p>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap items-start gap-4">
            <div>
              <span className="lbl m-0">Start at label</span>
              <div className="startgrid" role="group" aria-label="Start at label">
                {Array.from({ length: PER_SHEET }, (_, i) => i + 1).map((n) => (
                  <button key={n} type="button" aria-pressed={start === n} onClick={() => setStart(n)} aria-label={`Start at label ${n}`}>
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid flex-1 gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn"
                  disabled={busy || !rows.length}
                  onClick={() => void print(rows, true, allSections)}
                >
                  Print all ({rows.length})
                </button>
                <button type="button" className="btn ghost" disabled={busy || !chosen.length} onClick={() => void print(chosen, false, printSections(chosen, false, start))}>
                  Print selected ({chosen.length})
                </button>
              </div>
              {hasCats && (
                <fieldset className="grid gap-1">
                  <legend className="sr-only">How Print all lays out the sheets</legend>
                  <label className="flex items-center gap-2">
                    <input type="radio" name="sheets" className="h-5 w-5 accent-forest" checked={bySheet} onChange={() => setBySheet(true)} />
                    <span>Start each category on a new sheet</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="radio" name="sheets" className="h-5 w-5 accent-forest" checked={!bySheet} onChange={() => setBySheet(false)} />
                    <span>Print continuously</span>
                  </label>
                  {sheetsOn && (
                    <span className="small muted">
                      {sheetCount} sheet{sheetCount === 1 ? "" : "s"}, {runs.length} categor{runs.length === 1 ? "y" : "ies"}
                      {sheetBlanks ? `, ${sheetBlanks} label${sheetBlanks === 1 ? "" : "s"} left blank` : ""}. Print all starts at label 1. Reprints
                      print continuously.
                    </span>
                  )}
                  {!sheetsOn && rows.some((r) => r.fromFreezer) && (
                    <span className="small muted">Freezer labels still start on a new sheet of their own.</span>
                  )}
                </fieldset>
              )}
              <p className="small m-0">
                <b>Print at Actual size / 100%, not Fit to page.</b>
              </p>
              <p className="small muted m-0">
                A partly used sheet: tap the first empty label. Labels go left to right, top to bottom.{" "}
                <button type="button" className="copy" onClick={() => void openPdf(() => alignmentPdf(getLabelOffset()), "alignment-test.pdf")}>
                  Alignment test
                </button>{" "}
                (plain paper; set an offset in My account if it&apos;s off)
              </p>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-end gap-2">
            <button type="button" className="btn ghost" onClick={() => pick(rows.map((r) => r.key))}>
              Select all
            </button>
            <button type="button" className="btn ghost" disabled={!selected.size} onClick={() => pick([])}>
              Clear
            </button>
            {changedKeys.length > 0 && (
              <button type="button" className="btn ghost text-barn" onClick={() => pick(changedKeys)}>
                Select changed ({changedKeys.length})
              </button>
            )}
            {hasCats && (
              <label className="grid gap-1">
                <span className="lbl m-0">Print one category</span>
                <span className="flex gap-1">
                  <select className="field" value={oneCat} onChange={(e) => setOneCat(e.target.value)}>
                    <option value="">Pick...</option>
                    {runs.map((r) => (
                      <option key={r.name} value={r.name}>
                        {r.name} ({r.count})
                      </option>
                    ))}
                  </select>
                  <button type="button" className="btn ghost" disabled={busy || !catRows.length} onClick={() => void print(catRows, false, catSections)}>
                    Print
                  </button>
                </span>
              </label>
            )}
            <label className="grid gap-1">
              <span className="lbl m-0">Select product</span>
              <select className="field" value="" onChange={(e) => e.target.value && pick(rows.filter((r) => r.productId === e.target.value).map((r) => r.key))}>
                <option value="">Pick...</option>
                {products.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              <span className="lbl m-0">Select customer</span>
              <select className="field" value="" onChange={(e) => e.target.value && pick(rows.filter((r) => r.customer === e.target.value).map((r) => r.key))}>
                <option value="">Pick...</option>
                {customers.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label className="grid gap-1">
              <span className="lbl m-0">Labels (e.g. 14-20)</span>
              <span className="flex gap-1">
                <input className="field w-28!" value={range} onChange={(e) => setRange(e.target.value)} placeholder="14-20" />
                <button
                  type="button"
                  className="btn ghost"
                  disabled={!parseRange(range).size}
                  onClick={() => {
                    const want = parseRange(range);
                    pick(rows.filter((r) => want.has(r.number)).map((r) => r.key));
                  }}
                >
                  Select
                </button>
              </span>
            </label>
          </div>
        </>
      )}
    </section>
  );
}
