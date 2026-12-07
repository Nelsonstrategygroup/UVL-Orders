"use client";

// Setup > Deleted boxes (SPEC 19, Lucas 12/7/26). Admins only. Boxes deleted
// in the last 30 days, with who and when, and Restore. Older ones stay in the
// table and can be restored from the back end.

import { useCallback, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getDb } from "@/components/data/StaffData";
import { useLive } from "@/components/data/useLive";
import { useToast } from "@/components/Toast";
import { DELETED_LIST_DAYS, listDeletedBoxes, restoreDeleted } from "@/lib/db/deletedRecords";
import { formatWhen } from "@/lib/format";
import { isNetworkError } from "@/lib/offline/outbox";

export default function DeletedBoxes() {
  const toast = useToast();
  const load = useCallback((d: SupabaseClient) => listDeletedBoxes(d), []);
  const { data, error, refresh } = useLive("deleted-boxes", load, ["deleted_records"]);
  const [busy, setBusy] = useState<string | null>(null);
  // Why a restore was refused, shown under that box.
  const [refused, setRefused] = useState<Record<string, string>>({});

  const restore = async (id: string) => {
    setBusy(id);
    const err = await restoreDeleted(getDb(), id);
    setBusy(null);
    if (err) {
      const words = isNetworkError(err) ? "No signal. Try again when there is some." : err;
      setRefused((r) => ({ ...r, [id]: words }));
      return;
    }
    setRefused((r) => ({ ...r, [id]: "" }));
    toast("Box put back");
    refresh();
  };

  if (error) return <p className="note bad">Couldn&apos;t load deleted boxes. ({error})</p>;
  if (!data) return <div className="empty">Loading...</div>;

  return (
    <section className="panel">
      <p className="small muted mt-0">
        Boxes deleted in the last {DELETED_LIST_DAYS} days. Restore puts a box back exactly as it was: its store, pallet,
        weight and label. Older ones are kept and can still be put back by whoever looks after the database.
      </p>
      {!data.length ? (
        <div className="empty">No boxes deleted in the last {DELETED_LIST_DAYS} days.</div>
      ) : (
        <ul className="m-0 grid list-none gap-2 p-0">
          {data.map((d) => (
            <li key={d.id} className="border-b border-line pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">
                  <b>{d.summary}</b>
                  <span className="small muted block">
                    Deleted by {d.deleted_by_name || "Someone"}, {formatWhen(d.deleted_at)}
                    {d.reason ? ` · ${d.reason}` : ""}
                  </span>
                  {d.restored_at && (
                    <span className="small block">
                      ✓ Restored · {d.restored_by_name || "Someone"}, {formatWhen(d.restored_at)}
                    </span>
                  )}
                </span>
                {!d.restored_at && (
                  <button type="button" className="btn min-h-[48px]" disabled={busy === d.id} onClick={() => void restore(d.id)}>
                    {busy === d.id ? "Restoring..." : "Restore"}
                  </button>
                )}
              </div>
              {refused[d.id] && (
                <p className="note bad mb-0" role="alert">
                  {refused[d.id]}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
