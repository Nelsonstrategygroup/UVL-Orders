"use client";

// Changing a freezer box after it's in (Lucas, 11/30/26): how many are in it
// (admin and packing), and splitting a typed-in line into single boxes
// (admin). Both need signal; both are in the audit log.

import { useState } from "react";
import Sheet from "@/components/Sheet";
import { Stepper } from "@/components/freezer/FreezerBits";
import { countWord } from "@/lib/calc/freezerView";
import { fmt, num } from "@/lib/calc/num";
import { niceDate } from "@/lib/dates";

type Box = {
  id: string;
  weight_lb: number | null;
  count_in_box: number | null;
  lot: string | null;
  added_on: string;
  serial: string | null;
};

/** How many are in a box. Blank is fine: "Not recorded". */
export function CountSheet({
  box,
  name,
  unit,
  onClose,
  onSave,
}: {
  box: Box;
  name: string;
  unit: string;
  onClose: () => void;
  onSave: (count: number | null) => Promise<void>;
}) {
  const [count, setCount] = useState(box.count_in_box != null ? String(box.count_in_box) : "");
  const [busy, setBusy] = useState(false);
  const n = num(count);
  const save = async (v: number | null) => {
    setBusy(true);
    await onSave(v);
    setBusy(false);
  };
  return (
    <Sheet title={`How many in this box? ${name}`} onClose={onClose}>
      <p className="small muted mt-0">
        {box.weight_lb != null ? `${fmt(box.weight_lb)} lb · ` : ""}
        {box.serial ? `Serial ${box.serial} · ` : ""}In {niceDate(box.added_on)}
      </p>
      <label className="lbl" htmlFor="cs-count">
        How many {countWord(unit)}
      </label>
      <Stepper id="cs-count" value={count} onChange={setCount} />
      <p className="small muted mt-2">This doesn&apos;t change the freezer value. It&apos;s worked out from the weight.</p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" className="btn ghost mr-auto" disabled={busy} onClick={() => void save(null)}>
          Not counted
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn" disabled={busy || !(n > 0)} onClick={() => void save(n)}>
          Save
        </button>
      </div>
    </Sheet>
  );
}

type Piece = { weight: string; count: string };

/**
 * Admin: split a typed-in line into single boxes, each with a weight and maybe
 * a count. The total can differ (it may be a correction); then a reason is
 * needed. The value follows the new weights.
 */
export function SplitSheet({
  box,
  name,
  unit,
  onClose,
  onSave,
}: {
  box: Box;
  name: string;
  unit: string;
  onClose: () => void;
  onSave: (boxes: { weight_lb: number; count_in_box: number | null }[], reason: string) => Promise<string | null>;
}) {
  const byWeight = unit === "lb";
  const [pieces, setPieces] = useState<Piece[]>([
    { weight: "", count: "" },
    { weight: "", count: "" },
  ]);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (i: number, p: Partial<Piece>) => setPieces((ps) => ps.map((x, k) => (k === i ? { ...x, ...p } : x)));
  const filled = pieces.filter((p) => num(p.weight) > 0 || num(p.count) > 0);
  const lb = Math.round(filled.reduce((s, p) => s + num(p.weight), 0) * 1000) / 1000;
  const counted = filled.every((p) => num(p.count) > 0);
  const count = filled.reduce((s, p) => s + num(p.count), 0);
  const lbDiff = box.weight_lb == null ? null : Math.round((lb - box.weight_lb) * 1000) / 1000;
  const countDiff = byWeight || box.count_in_box == null ? null : counted ? count - box.count_in_box : null;
  const differs = (lbDiff ?? 0) !== 0 || (box.count_in_box != null && !byWeight && (!counted || countDiff !== 0));
  const ok = filled.length > 0 && filled.every((p) => num(p.weight) > 0) && (!differs || reason.trim() !== "");
  const word = countWord(unit);

  return (
    <Sheet title={`Split into boxes: ${name}`} onClose={onClose}>
      <p className="mt-0">
        This line: <b>{box.weight_lb != null ? `${fmt(box.weight_lb)} lb` : "no weight"}</b>
        {box.count_in_box != null && !byWeight ? (
          <>
            , <b>{fmt(box.count_in_box)} {word}</b>
          </>
        ) : null}
        {box.lot ? `, lot ${box.lot}` : ""}, in {niceDate(box.added_on)}.
      </p>
      <p className="small muted">Type each box: its weight, and how many are in it if you counted. Each box keeps the line&apos;s lot, dates and freezer income.</p>
      <div className="grid gap-2">
        {pieces.map((p, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <span className="w-14 pb-3 font-semibold">Box {i + 1}</span>
            <label className="grid flex-1 gap-1">
              <span className="small">Weight (lb)</span>
              <input className="field" inputMode="decimal" value={p.weight} onChange={(e) => set(i, { weight: e.target.value.replace(/[^0-9.]/g, "") })} />
            </label>
            {!byWeight && (
              <label className="grid flex-1 gap-1">
                <span className="small">How many {word} (if counted)</span>
                <input className="field" inputMode="decimal" value={p.count} onChange={(e) => set(i, { count: e.target.value.replace(/[^0-9.]/g, "") })} />
              </label>
            )}
            {pieces.length > 1 && (
              <button type="button" className="copy min-h-[44px]" aria-label={`Remove box ${i + 1}`} onClick={() => setPieces((ps) => ps.filter((_, k) => k !== i))}>
                Remove
              </button>
            )}
          </div>
        ))}
      </div>
      <button type="button" className="btn ghost mt-2" onClick={() => setPieces((ps) => [...ps, { weight: "", count: "" }])}>
        Add a box
      </button>
      <p className="mt-3 mb-1">
        {filled.length} {filled.length === 1 ? "box" : "boxes"}, {fmt(lb)} lb
        {!byWeight && counted && filled.length ? `, ${fmt(count)} ${word}` : ""}.
      </p>
      {differs && (
        <p className="note">
          That&apos;s different from the line
          {lbDiff ? ` by ${lbDiff > 0 ? "+" : ""}${fmt(lbDiff)} lb` : ""}
          {countDiff ? `${lbDiff ? " and" : " by"} ${countDiff > 0 ? "+" : ""}${fmt(countDiff)} ${word}` : ""}
          {box.count_in_box != null && !byWeight && !counted ? `${lbDiff ? ";" : ""} not every box is counted` : ""}. The freezer value follows the new weights. Say why.
        </p>
      )}
      <label className="lbl" htmlFor="sp-reason">
        Why{differs ? "" : " (optional)"}
      </label>
      <input id="sp-reason" className="field" value={reason} placeholder={differs ? "Counted in the freezer, only 40 lb there" : ""} onChange={(e) => setReason(e.target.value)} />
      {error && <p className="note bad mt-2">{error}</p>}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button type="button" className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn"
          disabled={!ok || busy}
          onClick={async () => {
            setBusy(true);
            const err = await onSave(
              filled.map((p) => ({ weight_lb: num(p.weight), count_in_box: !byWeight && num(p.count) > 0 ? num(p.count) : null })),
              reason.trim(),
            );
            setBusy(false);
            if (err) setError(err);
          }}
        >
          Split into {filled.length || ""} {filled.length === 1 ? "box" : "boxes"}
        </button>
      </div>
    </Sheet>
  );
}
