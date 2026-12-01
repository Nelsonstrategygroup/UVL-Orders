"use client";

// The freezer sheet (Lucas, 11/30/26): every box in the freezer on paper,
// grouped by product, oldest first, with a blank column to check each one
// off. For counting in the freezer, where there's no signal. Same idea as the
// Box weight sheet on Packing; the week's INV# at the top like every printout.
// No dollar values.

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import PrintHeader from "@/components/PrintHeader";
import { getDb, useStaffData } from "@/components/data/StaffData";
import { useLive } from "@/components/data/useLive";
import { boxCount, boxLb, countWord, freezerRows, freezerTotals } from "@/lib/calc/freezerView";
import { fmt } from "@/lib/calc/num";
import { currentWeek, longDate, niceDate, todayISO } from "@/lib/dates";
import { loadFreezerScreen, loadWeekInv } from "@/lib/db/freezer";

/** Blank lines under each product, for boxes found that aren't on the sheet. */
const SPARE = 2;

export default function FreezerSheetScreen() {
  const { catalog, error: loadError } = useStaffData();
  const load = useCallback((d: SupabaseClient) => loadFreezerScreen(d, false), []);
  const { data, error } = useLive("freezer-sheet", load, ["freezer_boxes", "freezer_takes"]);
  const [inv, setInv] = useState<string | null>(null);
  const week = currentWeek();
  useEffect(() => {
    let live = true;
    void loadWeekInv(getDb(), week).then((n) => live && setInv(n));
    return () => {
      live = false;
    };
  }, [week]);

  const rows = useMemo(() => {
    if (!catalog || !data) return null;
    return freezerRows({ products: catalog.products, boxes: data.boxes.filter((b) => b.qty_left > 0), need: {}, onHand: {}, showAll: false }).filter((r) => r.boxes.length);
  }, [catalog, data]);

  if (loadError || error) return <p className="note bad">Couldn&apos;t load the freezer: {loadError || error}</p>;
  if (!catalog || !rows) return <div className="empty">Loading...</div>;
  const totals = freezerTotals(rows);
  const nameOf = (id: string) => catalog.productById.get(id)?.name ?? id;

  return (
    <>
      <div className="screen-only mb-3 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto">Freezer sheet</h2>
        <button type="button" className="btn" onClick={() => window.print()}>
          Print
        </button>
        <Link className="btn ghost" href="/freezer">
          Back to Freezer
        </Link>
      </div>
      <p className="screen-only small muted">
        Print it before you go into the freezer. Check off each box you find; write in any box that isn&apos;t listed. Then do a Freezer count
        in the app, or type the changes in.
      </p>
      <style>{`@media print { @page { size: letter portrait; margin: 0.5in; } }`}</style>
      <div className="fzsheet">
        <PrintHeader inv={inv} title="Freezer sheet" when={`Printed ${longDate(todayISO())} · ${totals.boxes} boxes, ${fmt(totals.lb)} lb`} />
        {rows.length === 0 && <p>Nothing in the freezer.</p>}
        {rows.map((r) => (
          <section key={r.key}>
            <h2>
              {r.name} <span className="small">({r.boxes.length} {r.boxes.length === 1 ? "box" : "boxes"}, {fmt(r.totalLb)} lb)</span>
            </h2>
            <table>
              <thead>
                <tr>
                  <th className="ck">Found</th>
                  <th>Serial</th>
                  <th className="num">Lb</th>
                  {r.unit !== "lb" && <th className="num">Count</th>}
                  <th>Lot</th>
                  <th>Date in</th>
                  {r.productIds.length > 1 && <th>Labeled</th>}
                </tr>
              </thead>
              <tbody>
                {r.boxes.map((b) => {
                  const lb = boxLb(b, r.unit);
                  const c = boxCount(b);
                  return (
                    <tr key={b.id}>
                      <td className="ck" />
                      <td>{b.serial ?? "No label scanned"}</td>
                      <td className="num">{lb != null ? fmt(lb) : ""}</td>
                      {r.unit !== "lb" && <td className="num">{c != null ? `${fmt(c)} ${countWord(r.unit, c)}` : ""}</td>}
                      <td>{b.lot ?? ""}</td>
                      <td>{niceDate(b.added_on)}</td>
                      {r.productIds.length > 1 && <td>{nameOf(b.product_id)}</td>}
                    </tr>
                  );
                })}
                {Array.from({ length: SPARE }, (_, i) => (
                  <tr key={`spare-${i}`}>
                    <td className="ck">&nbsp;</td>
                    <td />
                    <td />
                    {r.unit !== "lb" && <td />}
                    <td />
                    <td />
                    {r.productIds.length > 1 && <td />}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </>
  );
}
