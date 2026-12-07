"use client";

// Delete scan (SPEC 19, Lucas 12/7/26): a box scanned by mistake goes as if
// it was never scanned. The database saves a full copy first, so "Box
// deleted · Undo" (about 10 seconds) and an admin's Setup > Deleted boxes can
// put it back exactly. Needs signal. Never for a box from the freezer.

import { useState } from "react";
import { getDb } from "@/components/data/StaffData";
import Sheet from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import { fmt } from "@/lib/calc/num";
import { boxName } from "@/lib/calc/packTogether";
import { deleteBox, restoreDeleted } from "@/lib/db/deletedRecords";
import type { PackingData, PackWeight } from "@/lib/db/packing";
import { isNetworkError } from "@/lib/offline/outbox";
import { formatWhen } from "@/lib/format";

/** How long "Box deleted · Undo" stays. */
const UNDO_DELETE_MS = 10000;

export const PRINTED_WARNING = "Shipping documents for this week were already printed. Reprint them.";

/** "Short Loin · 43.85 lb · 2634110123" */
export function boxWords(w: PackWeight, data: PackingData): string {
  return [boxName(w.product_id, data.products), `${fmt(w.weight)} lb`, w.serial ?? (w.label_no ? `Label ${w.label_no}` : null)]
    .filter(Boolean)
    .join(" · ");
}

/** Delete scan is offered for a box saved on the server that didn't come out of the freezer. */
export function canDeleteScan(w: PackWeight, data: PackingData, local: boolean): boolean {
  return !local && !data.fromFreezer?.has(w.id);
}

/** "Restored · Lucas Nelson, Dec 7 2:15 PM", for a box put back from Deleted boxes. */
export function RestoredNote({ w, data }: { w: PackWeight; data: PackingData }) {
  const r = data.restored?.get(w.id);
  if (!r) return null;
  return (
    <span className="small muted block">
      Restored · {r.by}, {formatWhen(r.at)}
    </span>
  );
}

export default function DeleteBoxSheet({
  w,
  customer,
  data,
  onClose,
  onChanged,
}: {
  w: PackWeight;
  customer: string;
  data: PackingData;
  onClose: () => void;
  /** Reload Packing after the delete or its Undo. */
  onChanged: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const printed = !!data.paperworkPrintedAt;

  const undo = async (id: string) => {
    const err = await restoreDeleted(getDb(), id);
    if (err) return toast(isNetworkError(err) ? "No signal, so it wasn't put back. An admin can restore it from Deleted boxes." : err);
    toast("Box put back");
    onChanged();
  };

  const remove = async () => {
    setBusy(true);
    const { id, error } = await deleteBox(getDb(), w.id, "Delete scan (Packing)");
    setBusy(false);
    if (error) return toast(isNetworkError(error) ? "No signal. Delete scan needs signal. Try again where there is some." : error);
    onClose();
    onChanged();
    if (!id) return toast("That box was already gone.");
    toast(printed ? `Box deleted. ${PRINTED_WARNING}` : "Box deleted", () => void undo(id), UNDO_DELETE_MS);
  };

  return (
    <Sheet title="Delete this box?" onClose={onClose}>
      <p className="mt-0 text-[1.1rem]">
        <b>{boxWords(w, data)}</b>
      </p>
      <p>
        It will be removed from {customer}
        {w.pallet_id ? " and the pallet" : ""}. An admin can restore it from Deleted boxes.
      </p>
      {printed && (
        <p className="note bad" role="alert">
          {PRINTED_WARNING}
          {data.paperworkPrintedAt ? <span className="small block">Printed {formatWhen(data.paperworkPrintedAt)}.</span> : null}
        </p>
      )}
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        <button type="button" className="btn ghost min-h-[48px]" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn danger min-h-[48px]" onClick={() => void remove()} disabled={busy}>
          {busy ? "Deleting..." : "Delete"}
        </button>
      </div>
    </Sheet>
  );
}
