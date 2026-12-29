"use client";

// The lower part of the Freezer screen (11/20/26): the freezer value
// (admins), labels an admin still has to confirm, every box in the freezer
// with its value and freezer income (admins), and past counts. The Freezer
// screen loads the data (its table is built from the same boxes).

import Link from "next/link";
import { useState } from "react";
import { getDb, useStaffData } from "@/components/data/StaffData";
import Sheet from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { freezerBalance, NO_PRICE, REMOVE_CHOICES } from "@/lib/calc/freezer";
import GrindInto from "@/components/freezer/GrindInto";
import { byOldest, countWord, HOW_WORD } from "@/lib/calc/freezerView";
import { fmt } from "@/lib/calc/num";
import { centsText } from "@/lib/calc/prices";
import { cents } from "@/lib/calc/pnl";
import { niceDate, pacificDate, weekName } from "@/lib/dates";
import { confirmFreezerBox, setFreezerIncome, type FreezerScreenData } from "@/lib/db/freezer";

type Box = FreezerScreenData["boxes"][number];

export function FreezerExtras({
  data,
  refresh,
  isAdmin,
  nameOf,
  unitOf,
  onCount,
  onTake,
  onSplit,
}: {
  data: FreezerScreenData;
  refresh: () => void;
  isAdmin: boolean;
  nameOf: (id: string) => string;
  unitOf: (id: string) => string;
  onCount?: (b: Box) => void;
  onTake?: (b: Box) => void;
  onSplit?: (b: Box) => void;
}) {
  const db = getDb();
  const toast = useToast();
  const { catalog } = useStaffData();

  const inNow = data.boxes.filter((b) => b.qty_left > 0);
  const toConfirm = inNow.filter((b) => !b.product_confirmed);
  const balance = freezerBalance(inNow.map((b) => ({ ...b, price: b.price ?? null, price_unit: b.price_unit ?? null, percent: b.percent ?? null, value: b.value ?? null, note: b.value_note })));
  const percent = data.rates.length ? data.rates[data.rates.length - 1] : null;
  // Products in the freezer with no default price: left out of the value (Tongue, 11/30/26).
  const noPrice = [...new Set(inNow.filter((b) => b.value == null && b.value_note === NO_PRICE).map((b) => b.product_id))].map(nameOf).sort();
  // By product, then oldest first (Lucas, 11/30/26).
  const sortOf = (id: string) => catalog?.productById.get(id)?.sort ?? 0;
  const listed = [...inNow].sort(
    (a, b) => sortOf(a.product_id) - sortOf(b.product_id) || nameOf(a.product_id).localeCompare(nameOf(b.product_id)) || byOldest(a, b),
  );

  async function run(p: Promise<string | null>, ok: string) {
    const err = await p;
    refresh();
    toast(err ? `Couldn't save: ${err}` : ok);
  }

  return (
    <>
      {isAdmin && (
        <section className="panel mt-4">
          <h3>Freezer value</h3>
          <p className="mb-1">
            <b className="text-xl">{centsText(balance.cents)}</b> for {balance.boxes} {balance.boxes === 1 ? "box" : "boxes"} in the freezer now.
          </p>
          <p className="small muted mb-0">
            Each box counts at {percent ? `${percent.percent}%` : "a percent"} of its default sale price on the day it went in (P&amp;L Setup).
            {balance.noValue > 0 && ` ${balance.noValue} ${balance.noValue === 1 ? "box has" : "boxes have"} no freezer value: no default price or no weight.`}
            {" "}Only admins see this.
          </p>
          {noPrice.length > 0 && (
            <p className="small mt-2 mb-0">
              No default price, so left out of the value: <b>{noPrice.join(", ")}</b>. Prices are set in <Link href="/setup/lamb-cost">P&amp;L Setup</Link>.
            </p>
          )}
        </section>
      )}

      {isAdmin && toConfirm.length > 0 && (
        <section className="panel mt-4">
          <h3>Labels to confirm</h3>
          <p className="small muted">The app didn&apos;t know these labels. Someone chose the product. Check it; the app learns the label.</p>
          <table className="simple">
            <tbody>
              {toConfirm.map((b) => (
                <ConfirmRow key={b.id} b={b} nameOf={nameOf} onConfirm={(pid) => void run(confirmFreezerBox(db, b.id, pid), "Product confirmed")} />
              ))}
            </tbody>
          </table>
        </section>
      )}

      {isAdmin && (
        <section className="panel mt-4">
          <h3>Boxes in the freezer ({inNow.length})</h3>
          {inNow.length ? (
            <div className="overflow-x-auto">
              <table className="simple">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th className="num">Lb</th>
                    <th>Count</th>
                    <th>Lot</th>
                    <th>Added</th>
                    <th className="num">Value</th>
                    <th>Freezer income</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {listed.map((b) => {
                    const unit = unitOf(b.product_id);
                    return (
                      <tr key={b.id}>
                        <td>
                          {nameOf(b.product_id)}
                          {b.serial && <span className="small muted block">Serial {b.serial}</span>}
                        </td>
                        <td className="num">{b.weight_lb ?? ""}</td>
                        <td className="small">
                          {unit === "lb" ? "" : b.count_in_box != null ? `${fmt(b.count_in_box)} ${countWord(unit, b.count_in_box)}` : <span className="muted">Not recorded</span>}
                          {b.qty_left < b.qty && (
                            <span className="muted block">
                              {fmt(b.qty_left)} of {fmt(b.qty)} left
                            </span>
                          )}
                        </td>
                        <td>{b.lot ?? ""}</td>
                        <td className="small">
                          {niceDate(b.added_on)}
                          <span className="muted block">{HOW_WORD[b.reason] ?? b.reason}</span>
                        </td>
                        <td className="num">
                          {b.value != null ? centsText(cents(b.value)) : <span className="small muted">{b.value_note.replace("No freezer value: ", "")}</span>}
                          {/* A price changed for a box held in a closed week (11/30/26). */}
                          {b.value != null && b.value_note && <span className="small muted block">{b.value_note}</span>}
                        </td>
                        <td>
                          <label className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              className="h-5 w-5"
                              checked={b.counts_as_income}
                              disabled={b.reason === "returned"}
                              onChange={(e) => void run(setFreezerIncome(db, b.id, e.target.checked), e.target.checked ? "Counts as freezer income" : "Doesn't count as freezer income")}
                            />
                            <span className="small">Week of {niceDate(b.week_id)}</span>
                          </label>
                        </td>
                        <td className="whitespace-nowrap">
                          {onCount && unit !== "lb" && (
                            <button type="button" className="copy min-h-[44px]" onClick={() => onCount(b)}>
                              Count
                            </button>
                          )}
                          {onTake && (
                            <button type="button" className="copy min-h-[44px]" onClick={() => onTake(b)}>
                              Take out
                            </button>
                          )}
                          {onSplit && !b.serial && b.qty_left === b.qty && !data.takes.some((t) => t.box_id === b.id) && (
                            <button type="button" className="copy min-h-[44px]" onClick={() => onSplit(b)}>
                              Split
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty">No boxes recorded yet. Use Add to freezer or a freezer count.</div>
          )}
        </section>
      )}

      {data.returns.length > 0 && (
        <section className="panel mt-4">
          <h3>Returned to inventory</h3>
          <p className="small muted mt-0">Boxes that shipped and came back. The order and invoice they came from didn&apos;t change.</p>
          <div className="overflow-x-auto">
            <table className="simple">
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="num">Lb</th>
                  <th>Lot</th>
                  <th>Packed</th>
                  <th>From</th>
                  <th>Returned</th>
                  <th>Now</th>
                </tr>
              </thead>
              <tbody>
                {data.returns.map((r) => {
                  const box = data.boxes.find((b) => b.id === r.freezer_box_id);
                  const out = data.takes.filter((t) => t.box_id === r.freezer_box_id && !t.put_back_at).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
                  return (
                    <tr key={r.id}>
                      <td>
                        {nameOf(r.product_id)}
                        <span className="small muted block">Serial {r.serial}</span>
                      </td>
                      <td className="num">{r.weight_lb ?? ""}</td>
                      <td>{r.lot ?? ""}</td>
                      <td className="small">{r.pack_date ? niceDate(r.pack_date) : ""}</td>
                      <td>
                        {r.customer_name}
                        <span className="small muted block">
                          {r.freezer_take_id ? `Sold with no order, week of ${niceDate(r.week_id)}` : [r.invoice_number ? `INV ${r.invoice_number}` : "", `packing ${weekName(r.week_id)}`, r.pallet_tag ? `pallet ${r.pallet_tag}` : ""].filter(Boolean).join(" · ")}
                        </span>
                      </td>
                      <td className="small">
                        {niceDate(pacificDate(r.returned_at))}
                        <span className="muted block">{r.returned_by_name}</span>
                      </td>
                      <td className="small">
                        {box && box.qty_left > 0 ? "In the freezer" : out?.reason === "packed" ? `Shipped again ${niceDate(out.taken_on)}` : out ? `Taken out ${niceDate(out.taken_on)}` : ""}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="panel mt-4">
        <h3>Freezer counts</h3>
        {data.counts.length ? (
          <table className="simple">
            <tbody>
              {data.counts.map((c) => {
                const t = (c.results as { totals?: { app: number; counted: number; difference: number } } | null)?.totals;
                return (
                  <tr key={c.id}>
                    <td className="small whitespace-nowrap">{niceDate(c.count_date)}</td>
                    <td>
                      <Link href={`/freezer/count/${c.id}`}>{c.kind === "stock_in" ? "Stock-in count" : "Freezer count"}</Link>
                      {c.product_ids?.length ? <span className="small muted block">Only some products</span> : null}
                    </td>
                    <td className="small">{c.status === "applied" ? "Applied" : "Thrown away"}</td>
                    <td className="small muted">{t && c.kind === "reconcile" ? `Counted ${t.counted}, app ${t.app}, difference ${t.difference > 0 ? "+" : ""}${t.difference}` : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div className="empty">No counts yet.</div>
        )}
      </section>
    </>
  );
}

function ConfirmRow({ b, nameOf, onConfirm }: { b: Box; nameOf: (id: string) => string; onConfirm: (pid: string) => void }) {
  const [pid, setPid] = useState(b.product_id);
  return (
    <tr>
      <td>
        {nameOf(b.product_id)}
        <span className="small muted block">
          GTIN {b.gtin ?? "none"}
          {b.serial ? ` · Serial ${b.serial}` : ""}
          {b.weight_lb ? ` · ${b.weight_lb} lb` : ""}
        </span>
      </td>
      <td>
        <ConfirmSelect value={pid} onChange={setPid} />
      </td>
      <td>
        <button type="button" className="btn" onClick={() => onConfirm(pid)}>
          Confirm
        </button>
      </td>
    </tr>
  );
}

/** The product list, from the catalog the Freezer screen already has. */
function ConfirmSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { catalog } = useStaffData();
  return (
    <select className="field" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Product">
      {(catalog?.products ?? [])
        .filter((p) => (p.active && !p.case_of) || p.id === value)
        .map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
    </select>
  );
}

export function TakeOut({
  b,
  name,
  onClose,
  onTake,
  onGrind,
  onRemoveMistake,
}: {
  b: Box;
  name: string;
  onClose: () => void;
  onTake: (qty: number, reason: string, note: string) => Promise<void>;
  /** Grind or combine: the whole box. */
  onGrind: (into: string, note: string) => Promise<void>;
  onRemoveMistake: () => Promise<void>;
}) {
  const [grinding, setGrinding] = useState(false);
  const [qty, setQty] = useState(String(b.qty_left));
  const [reason, setReason] = useState("sold");
  const [note, setNote] = useState("");
  const q = Number(qty);
  const ok = q > 0 && q <= b.qty_left && (reason !== "other" || note.trim() !== "");
  // A box that wasn't counted is 1: the whole box comes out (11/30/26).
  const whole = b.qty === 1 && b.count_in_box == null;
  if (grinding)
    return (
      <Sheet title={`Grind or combine: ${name}`} onClose={onClose}>
        <GrindInto onBack={() => setGrinding(false)} onSave={(into, extra) => void onGrind(into, extra)} />
      </Sheet>
    );
  return (
    <Sheet title={`Take out: ${name}`} onClose={onClose}>
      <p className="small muted mt-0">
        {b.weight_lb != null ? `${b.weight_lb} lb` : "Not weighed"}
        {b.serial ? ` · Serial ${b.serial}` : ""}
        {b.lot ? ` · Lot ${b.lot}` : ""} · In {niceDate(b.added_on)}
      </p>
      <button type="button" className="btn ghost min-h-[48px] w-full" onClick={() => setGrinding(true)}>
        Grind or combine
      </button>
      {!whole && (
        <>
          <label className="lbl" htmlFor="to-qty">
            How many (of {b.qty_left} left)
          </label>
          <input id="to-qty" className="field" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^0-9.]/g, ""))} />
        </>
      )}
      <label className="lbl" htmlFor="to-reason">
        Why
      </label>
      <select id="to-reason" className="field" value={reason} onChange={(e) => setReason(e.target.value)}>
        {REMOVE_CHOICES.filter(([v]) => v !== "not_found").map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </select>
      <label className="lbl" htmlFor="to-note">
        Note{reason === "other" ? "" : " (optional)"}
      </label>
      <input id="to-note" className="field" value={note} onChange={(e) => setNote(e.target.value)} />
      <p className="small muted mt-2">This takes the box out of freezer inventory. It doesn&apos;t change any order or invoice.</p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          className="btn ghost mr-auto"
          onClick={() => {
            if (window.confirm(`Remove ${name} completely? Use this only if it was added by mistake.`)) void onRemoveMistake();
          }}
        >
          Added by mistake
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn" disabled={!ok} onClick={() => void onTake(q, reason, note.trim())}>
          {whole ? "Take the box out" : "Take out"}
        </button>
      </div>
    </Sheet>
  );
}
