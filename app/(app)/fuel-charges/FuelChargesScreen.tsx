"use client";

// Fuel charges (Lucas, 12/29/26; SPEC 33): the real charges on the credit
// cards, by the date on the statement. Several at once, with one photo of the
// statement for all of them. They never go on the Weekly P&L, which uses a
// weekly estimate; Truck fuel compares the two.

import Link from "next/link";
import { useCallback, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCan } from "@/components/CurrentUser";
import { getDb } from "@/components/data/StaffData";
import { useLive } from "@/components/data/useLive";
import { useToast } from "@/components/Toast";
import { chargeCents, likelyDuplicates, type FuelCharge, type FuelVehicle } from "@/lib/calc/fuel";
import { parseMoney } from "@/lib/calc/pnl";
import { money } from "@/lib/calc/pnlTrends";
import { isISODate, longDate, niceDate, todayISO } from "@/lib/dates";
import { addFuelCharges, deleteFuelCharge, loadFuelCharges, restoreFuelCharge, saveFuelCharge, type ChargeInput } from "@/lib/db/fuel";
import { shrinkPhoto } from "@/lib/shrinkPhoto";
import { FileButton, FilePick } from "../pnl/Adjustments";

type Draft = { key: number; date: string; amount: string; vehicle: FuelVehicle; station: string; gallons: string; card: string; note: string };
let nextKey = 1;
const blank = (from?: Draft): Draft => ({ key: nextKey++, date: "", amount: "", vehicle: "truck", station: from?.station ?? "", gallons: "", card: from?.card ?? "", note: "" });
const untouched = (d: Draft) => !d.date && !d.amount.trim() && !d.gallons.trim() && !d.note.trim();

/** The typed charge, or what's wrong with it in plain words. */
function read(d: Draft, n: number | null): ChargeInput | string {
  const at = n == null ? "" : `Charge ${n}: `;
  if (!isISODate(d.date)) return `${at}pick the charge date`;
  if (d.date > todayISO()) return `${at}the date is in the future`;
  const amount = parseMoney(d.amount);
  if (amount == null) return `${at}type the amount like 112.40`;
  const gallons = d.gallons.trim();
  if (gallons && !(/^\d{1,4}(\.\d{1,3})?$/.test(gallons) && Number(gallons) > 0)) return `${at}type the gallons like 42.5`;
  if (d.card.replace(/\D/g, "").length > 4) return `${at}type only the last 4 digits of the card`;
  return { date: d.date, amount, vehicle: d.vehicle, station: d.station, gallons: gallons || null, card: d.card, note: d.note };
}

function askDuplicates(next: ChargeInput[], existing: FuelCharge[]): boolean {
  const dup = likelyDuplicates(next, existing);
  if (!dup.length) return true;
  const list = dup.map((x) => `• ${niceDate(x.date)}, ${money(x.amount)}`).join("\n");
  return confirm(`${dup.length === 1 ? "This looks" : "These look"} like a charge that's already entered:\n\n${list}\n\nSame date and same amount. Save anyway?`);
}

export default function FuelChargesScreen() {
  const load = useCallback((d: SupabaseClient) => loadFuelCharges(d), []);
  const { data, error, refresh } = useLive("fuel-charges", load, ["fuel_charges"]);
  const canEdit = useCan("trucks").change;
  const seesPnl = useCan("pnl").view;
  const [editing, setEditing] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ id: string; text: string } | null>(null);
  const toast = useToast();

  if (error) return <p className="note bad">Couldn&apos;t load the fuel charges: {error}</p>;
  if (!data) return <p className="small muted">Loading...</p>;

  const remove = async (c: FuelCharge) => {
    if (!confirm(`Delete the charge on ${longDate(c.charge_date)} for ${money(chargeCents(c.amount))}? A copy is kept.`)) return;
    const r = await deleteFuelCharge(getDb(), c.id);
    if (r.error) toast(`Couldn't delete it: ${r.error}`);
    else if (r.id) setUndo({ id: r.id, text: `${niceDate(c.charge_date)}, ${money(chargeCents(c.amount))}` });
    refresh();
  };
  const putBack = async () => {
    if (!undo) return;
    const err = await restoreFuelCharge(getDb(), undo.id);
    toast(err ? `Couldn't put it back: ${err}` : "Put back");
    if (!err) setUndo(null);
    refresh();
  };

  return (
    <div className="max-w-[900px]">
      <h2 className="mt-2 mb-0">Fuel charges</h2>
      <p className="small muted mt-1">
        Every fuel charge on the credit cards, by the date on the statement. These don&apos;t go on the Weekly P&amp;L, which uses a
        weekly estimate.
        {seesPnl && (
          <>
            {" "}
            <Link href="/pnl/fuel" className="underline">Compare with the estimate</Link>
          </>
        )}
      </p>
      {canEdit && <AddCharges existing={data} onSaved={refresh} />}
      {undo && (
        <p className="note mt-3" role="status">
          Deleted: {undo.text}.{" "}
          <button type="button" className="copy min-h-[44px] px-2" onClick={() => void putBack()}>
            Undo
          </button>
        </p>
      )}
      <h3 className="mt-4 mb-0">Entered ({data.length})</h3>
      {data.length === 0 && <p className="note">No fuel charges yet.</p>}
      <ul className="m-0 list-none p-0">
        {data.map((c) => (
          <li key={c.id} className="border-t border-line py-2">
            {editing === c.id ? (
              <EditCharge c={c} existing={data.filter((x) => x.id !== c.id)} onDone={() => (setEditing(null), refresh())} />
            ) : (
              <div className="flex flex-wrap items-baseline gap-x-3">
                <b className="min-w-[8rem]">{niceDate(c.charge_date)}</b>
                <span className="num min-w-[6rem] text-right font-semibold">{money(chargeCents(c.amount))}</span>
                <span className="min-w-[10rem] flex-1">
                  {c.station || <span className="muted">No station</span>}
                  {Number(c.amount) < 0 && <span className="tag ml-2">Refund</span>}
                  {c.vehicle === "other" && <span className="tag ml-2">Other, not compared</span>}
                  {c.date_approximate && <span className="tag callback ml-2">Approximate date</span>}
                  <span className="small muted block">
                    {[c.card && `Card ${c.card}`, c.gallons != null && `${Number(c.gallons)} gallons`, c.note, c.created_by_name && `Entered by ${c.created_by_name}`].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {c.receipt_path && <FileButton path={c.receipt_path} name="Receipt" bucket={c.receipt_bucket} />}
                {canEdit && (
                  <>
                    <button type="button" className="copy min-h-[44px] px-2" onClick={() => setEditing(c.id)}>
                      Change
                    </button>
                    <button type="button" className="copy min-h-[44px] px-2" onClick={() => void remove(c)}>
                      Delete
                    </button>
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Fields({ d, onChange }: { d: Draft; onChange: (d: Draft) => void }) {
  const set = (x: Partial<Draft>) => onChange({ ...d, ...x });
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1">
          <span className="lbl m-0">Charge date</span>
          <input type="date" className="field" max={todayISO()} value={d.date} onChange={(e) => set({ date: e.target.value })} />
        </label>
        <label className="grid gap-1">
          <span className="lbl m-0">Amount ($)</span>
          <input className="field num w-32!" inputMode="text" placeholder="112.40" value={d.amount} onChange={(e) => set({ amount: e.target.value })} />
        </label>
        <label className="grid gap-1">
          <span className="lbl m-0">For</span>
          <select className="field" value={d.vehicle} onChange={(e) => set({ vehicle: e.target.value as FuelVehicle })}>
            <option value="truck">UVL truck</option>
            <option value="other">Other</option>
          </select>
        </label>
      </div>
      <details>
        <summary className="small min-h-[44px] cursor-pointer content-center">Station, gallons, card, note (optional)</summary>
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid min-w-[10rem] flex-1 gap-1">
            <span className="lbl m-0">Station</span>
            <input className="field" maxLength={120} value={d.station} onChange={(e) => set({ station: e.target.value })} />
          </label>
          <label className="grid gap-1">
            <span className="lbl m-0">Gallons</span>
            <input className="field num w-24!" inputMode="decimal" value={d.gallons} onChange={(e) => set({ gallons: e.target.value })} />
          </label>
          <label className="grid gap-1">
            <span className="lbl m-0">Card (last 4)</span>
            <input className="field num w-24!" inputMode="numeric" maxLength={4} value={d.card} onChange={(e) => set({ card: e.target.value })} />
          </label>
          <label className="grid min-w-[10rem] flex-1 gap-1">
            <span className="lbl m-0">Note</span>
            <input className="field" maxLength={500} value={d.note} onChange={(e) => set({ note: e.target.value })} />
          </label>
        </div>
      </details>
    </div>
  );
}

function AddCharges({ existing, onSaved }: { existing: FuelCharge[]; onSaved: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<Draft[]>(() => [blank()]);
  const [file, setFile] = useState<File | null>(null);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    const typed = rows.filter((d) => !untouched(d));
    if (!typed.length) return toast("Type a charge first");
    const out: ChargeInput[] = [];
    for (const d of typed) {
      const c = read(d, rows.length > 1 ? rows.indexOf(d) + 1 : null);
      if (typeof c === "string") return toast(c.charAt(0).toUpperCase() + c.slice(1));
      out.push(c);
    }
    if (!askDuplicates(out, existing)) return;
    setBusy(true);
    const err = await addFuelCharges(getDb(), out, file ? { blob: await shrinkPhoto(file), name: file.name } : null);
    setBusy(false);
    toast(err ? `Couldn't save: ${err}` : out.length === 1 ? "Charge saved" : `${out.length} charges saved`);
    if (err) return;
    setRows([blank()]);
    setFile(null);
    setRound(round + 1);
    onSaved();
  };

  return (
    <form
      className="panel mt-3 grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h3 className="m-0">Add charges</h3>
      <p className="small m-0">Use the date on the charge. For a refund, type a minus, like -20.00.</p>
      {rows.map((d, i) => (
        <fieldset key={d.key} className="m-0 border-0 border-t border-line p-0 pt-2">
          {rows.length > 1 && (
            <legend className="small float-left w-full font-semibold">
              Charge {i + 1}{" "}
              <button type="button" className="copy min-h-[44px] px-2" onClick={() => setRows(rows.filter((x) => x.key !== d.key))}>
                Remove
              </button>
            </legend>
          )}
          <Fields d={d} onChange={(n) => setRows(rows.map((x) => (x.key === d.key ? n : x)))} />
        </fieldset>
      ))}
      <div>
        <button type="button" className="btn ghost" onClick={() => setRows([...rows, blank(rows[rows.length - 1])])}>
          Add another charge
        </button>
      </div>
      <div key={round}>
        <FilePick file={file} onFile={setFile} />
        <p className="small muted m-0">A photo of the statement goes with every charge above.</p>
      </div>
      <div>
        <button type="submit" className="btn" disabled={busy}>
          {busy ? "Saving..." : rows.length > 1 ? "Save all" : "Save"}
        </button>
      </div>
    </form>
  );
}

function EditCharge({ c, existing, onDone }: { c: FuelCharge; existing: FuelCharge[]; onDone: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<Draft>({
    key: 0,
    date: c.charge_date,
    amount: Number(c.amount).toFixed(2),
    vehicle: c.vehicle,
    station: c.station,
    gallons: c.gallons == null ? "" : String(Number(c.gallons)),
    card: c.card,
    note: c.note,
  });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const x = read(d, null);
    if (typeof x === "string") return toast(x.charAt(0).toUpperCase() + x.slice(1));
    const moved = x.date !== c.charge_date || chargeCents(x.amount) !== chargeCents(c.amount);
    if (moved && !askDuplicates([x], existing)) return;
    setBusy(true);
    const err = await saveFuelCharge(getDb(), c.id, x, file ? { blob: await shrinkPhoto(file), name: file.name } : null);
    setBusy(false);
    toast(err ? `Couldn't save: ${err}` : "Saved");
    if (!err) onDone();
  };
  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {c.date_approximate && <p className="small m-0">Only the week was known. Saving keeps this date as the real one.</p>}
      <Fields d={d} onChange={setD} />
      <FilePick file={file} onFile={setFile} />
      {c.receipt_path && <p className="small muted m-0">It has a receipt. A new one replaces it on this charge.</p>}
      <div className="flex gap-2">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? "Saving..." : "Save"}
        </button>
        <button type="button" className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
