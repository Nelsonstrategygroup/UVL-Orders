"use client";

// From freezer on one order line (Lucas, 12/10-11/26). Opens under the line
// when "From freezer" (or the line's freezer tag) is tapped: what's in the
// freezer and free for that product, and how much of the line comes from it.
// Asking for more than is free warns and offers to cut the rest fresh; it can
// still be saved as asked.

import { useState } from "react";
import { checkFreezer, toLineUnit, type FreezerCheck } from "@/lib/calc/fromFreezer";
import { countText, countWord, type FreezerRow } from "@/lib/calc/freezerView";
import { fmt, num } from "@/lib/calc/num";
import { toProductUnit } from "@/lib/calc/units";
import type { CatalogProduct } from "@/lib/db/types";
import { qtyText } from "@/lib/orders";
import { cleanQtyInput } from "@/lib/orders";

const boxes = (n: number) => `${n} ${n === 1 ? "box" : "boxes"}`;

/** "3 boxes · 92.4 lb · 24 pcs": what's in the freezer for this product (or HLK). */
export function stockText(r: FreezerRow | undefined): string {
  if (!r || (!r.boxes.length && !r.notInBox)) return "Nothing in the freezer.";
  const bits: string[] = [];
  if (r.boxes.length) bits.push(boxes(r.boxes.length));
  if (r.totalLb > 0) bits.push(`${fmt(r.totalLb)} lb`);
  const c = countText(r);
  if (c) bits.push(c);
  if (r.notInBox) bits.push(`${fmt(r.notInBox)} ${countWord(r.unit, r.notInBox)} not in a box`);
  return bits.join(" · ");
}

export default function FreezerPanel(props: {
  product: CatalogProduct;
  /** The line's amount and unit. */
  qty: number;
  unit: string;
  /** Its freezer part now (0: all fresh). */
  current: number;
  /** The product's row on Freezer; missing: nothing in or the freezer couldn't load. */
  row: FreezerRow | undefined;
  /** What this line already holds (the product's unit): free for it includes that. */
  ownHold: number;
  /** How much of the freezer's stock one unit is: a 30 lb case is 6 packs. 1 for the rest. */
  stockPer?: number;
  onlyIfExtra: boolean;
  onSave: (amount: number | null) => void;
  onClose: () => void;
}) {
  const { product: p, qty, unit, current, row, ownHold, stockPer = 1, onlyIfExtra, onSave, onClose } = props;
  const [text, setText] = useState(fmt(current > 0 ? current : qty));
  const [check, setCheck] = useState<FreezerCheck | null>(null);
  const asked = Math.min(num(text), qty);
  const rowUnit = row?.unit ?? p.unit;
  // Free for this line, in the freezer's unit (lb for pound products): Freezer's Free plus what this line holds itself.
  const free = row ? (row.free == null ? null : row.free + ownHold) : 0;
  const heldOthers = row ? Math.max(0, row.held - ownHold) : 0;
  // Some boxes not counted (12/13/26): what the counted boxes leave free is the least there is.
  const uncounted = row?.count?.uncounted ?? 0;
  const atLeast = row?.count && free == null ? Math.max(0, row.count.known + row.notInBox - row.held + ownHold) : null;

  function trySave() {
    if (!(asked > 0)) return onSave(null);
    const c = checkFreezer(toProductUnit(asked, unit, p) * stockPer, free);
    // Asked for more than is free: say so first (Lucas, 12/11/26).
    if (c.kind === "short" && check?.kind !== "short") return setCheck(c);
    onSave(asked);
  }

  const short = check?.kind === "short" ? check : null;
  const keepLine = short ? Math.max(0, Math.min(asked, stockPer === 1 ? toLineUnit(short.free, unit, p) : Math.floor(short.free / stockPer))) : 0;
  const restLine = short ? Math.max(0, Math.round((asked - keepLine) * 1000) / 1000) : 0;
  // Only worth a word when the counted boxes don't cover it.
  const unknown = free == null && asked > 0 && toProductUnit(asked, unit, p) * stockPer > (atLeast ?? 0);

  return (
    <div className="fzpanel" role="group" aria-label={`${p.name} from the freezer`}>
      <p className="mt-0 mb-1">
        <b>From the freezer</b>
      </p>
      <p className="small mt-0 mb-1">In the freezer: {stockText(row)}</p>
      {heldOthers > 0 && (
        <p className="small muted mt-0 mb-1">
          Held for other orders: {fmt(heldOthers)} {countWord(rowUnit, heldOthers)}
          {row?.heldFor?.length ? ` (${row.heldFor.join(", ")})` : ""}
        </p>
      )}
      <p className="small mt-0 mb-2">
        Free:{" "}
        {free != null
          ? `${fmt(Math.max(0, free))} ${countWord(rowUnit, Math.max(0, free))}`
          : atLeast
            ? `at least ${fmt(atLeast)} ${countWord(rowUnit, atLeast)} (${boxes(uncounted)} not counted)`
            : `count not known (${boxes(uncounted || (row?.boxes.length ?? 0))} not counted)`}
      </p>
      <label className="small" htmlFor={`fz-${p.id}`}>
        How much of the {qtyText(qty, unit)} comes from the freezer?
      </label>
      <div className="flex items-center gap-2 mt-1">
        <input
          id={`fz-${p.id}`}
          className="fzinput"
          inputMode="decimal"
          value={text}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            setText(cleanQtyInput(e.target.value));
            setCheck(null);
          }}
        />
        <span>{countWord(unit, asked)}</span>
      </div>
      {num(text) > qty && <p className="small muted mt-1 mb-0">The whole line is {qtyText(qty, unit)}, so it&apos;s {qtyText(qty, unit)}.</p>}
      <p className="small muted mt-1 mb-0">
        {asked >= qty
          ? "The whole line comes from the freezer. It isn't cut, and doesn't count toward the lambs."
          : asked > 0
            ? `${qtyText(Math.round((qty - asked) * 1000) / 1000, unit)} cut fresh. The freezer part isn't cut, and doesn't count toward the lambs.`
            : "All fresh."}
        {onlyIfExtra && asked > 0 ? " The freezer part is a firm order; the rest is only if extra." : ""}
      </p>
      {unknown && (
        <p className="note warn small mt-2 mb-0">
          {atLeast ? `Only ${fmt(atLeast)} counted ${countWord(rowUnit, atLeast)} ${atLeast === 1 ? "is" : "are"} free, and ` : ""}
          {atLeast ? "the " : "The "}count in {boxes(uncounted || (row?.boxes.length ?? 0))} isn&apos;t known. Check the boxes before promising {qtyText(asked, unit)}.
        </p>
      )}
      {short && (
        <div className="note warn mt-2 mb-0" role="alert">
          <p className="mt-0 mb-2">
            Only {fmt(short.free)} {countWord(rowUnit, short.free)} of {p.name} {short.free === 1 ? "is" : "are"} free in the freezer.
          </p>
          <div className="btns">
            <button type="button" className="btn" onClick={() => onSave(keepLine > 0 ? keepLine : null)}>
              {keepLine > 0 ? `Cut the other ${qtyText(restLine, unit)} fresh` : "Cut it all fresh"}
            </button>
            <button type="button" className="btn ghost" onClick={() => onSave(asked)}>
              Keep {qtyText(asked, unit)} from the freezer
            </button>
          </div>
        </div>
      )}
      {!short && (
        <div className="btns">
          <button type="button" className="btn" onClick={trySave}>
            Save
          </button>
          {current > 0 && (
            <button type="button" className="btn ghost" onClick={() => onSave(null)}>
              All fresh
            </button>
          )}
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
