"use client";

// P&L Setup: P&L Trends (stage 3, 12/13/26). Who can see it (all admins, or
// owners only): only an owner changes it. The normal range (how many periods
// back, and how wide): anyone who can see Trends. Both go through
// set_pl_trends_setting(), which checks again.

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getDb } from "@/components/data/StaffData";
import { useLive } from "@/components/data/useLive";
import { useToast } from "@/components/Toast";

type Settings = { access: "admins" | "owners"; outlier_window: number; outlier_band: string; updated_by_name: string | null; updated_at: string | null };

async function loadAll(db: SupabaseClient) {
  const [s, owner, view] = await Promise.all([
    db.from("pl_trends_settings").select("access, outlier_window, outlier_band, updated_by_name, updated_at").maybeSingle(),
    db.rpc("is_pnl_owner"),
    db.rpc("can_view_pl_trends"),
  ]);
  return { s: s.data as Settings | null, owner: owner.data === true, view: view.data === true };
}

export default function TrendsSetup() {
  const db = getDb();
  const toast = useToast();
  const router = useRouter();
  const load = useCallback((d: SupabaseClient) => loadAll(d), []);
  const { data, refresh } = useLive("pl-trends-settings", load, ["pl_trends_settings", "pnl_owners"]);
  const [win, setWin] = useState<string | null>(null);
  const [band, setBand] = useState<string | null>(null);
  if (!data?.s) return null;
  const s = data.s;

  const save = async (args: { p_access?: string; p_window?: number; p_band?: number }, ok: string) => {
    const { error } = await db.rpc("set_pl_trends_setting", args);
    toast(error ? `Couldn't save: ${error.message}` : ok);
    refresh();
    // The menu shows or hides P&L Trends.
    if (!error && args.p_access) router.refresh();
    return !error;
  };

  return (
    <section className="panel mt-3" aria-labelledby="pnl-trends-setup">
      <h3 id="pnl-trends-setup">P&amp;L Trends</h3>
      <p className="small muted mt-1">
        Who can see P&amp;L Trends (Office, next to Weekly P&amp;L), and Ask&apos;s answers about it. Only an owner can change this.
      </p>
      <fieldset className="m-0 border-0 p-0" disabled={!data.owner}>
        <legend className="lbl mt-2 block">Who can see P&amp;L Trends</legend>
        {(
          [
            ["admins", "All admins"],
            ["owners", "Owners only"],
          ] as const
        ).map(([v, label]) => (
          <label key={v} className="flex min-h-[44px] items-center gap-2">
            <input
              type="radio"
              name="pl-trends-access"
              className="h-5 w-5"
              checked={s.access === v}
              onChange={() => {
                if (v === "owners" && !confirm("Only owners will see P&L Trends. Admins who aren't owners lose it straight away. Go ahead?")) return;
                void save({ p_access: v }, v === "owners" ? "Only owners see P&L Trends now" : "All admins see P&L Trends now");
              }}
            />
            {label}
          </label>
        ))}
      </fieldset>

      {data.view && (
        <form
          className="mt-2 flex flex-wrap items-end gap-3 border-t border-line pt-2"
          onSubmit={(e) => {
            e.preventDefault();
            const w = Number(win ?? s.outlier_window);
            const b = Number(band ?? s.outlier_band);
            if (!Number.isInteger(w) || w < 2 || w > 52) return toast("Periods back: a whole number from 2 to 52");
            if (!(b > 0 && b <= 5)) return toast("Width: more than 0, up to 5");
            void save({ p_window: w, p_band: b }, "Saved").then((ok) => {
              if (ok) {
                setWin(null);
                setBand(null);
              }
            });
          }}
        >
          <p className="small muted m-0 basis-full">
            The normal range on the chart: the average of this many periods before, give or take this many standard deviations. A period outside it is marked red.
          </p>
          <label className="grid gap-1">
            <span className="lbl m-0">Periods back</span>
            <input className="field num w-24!" inputMode="numeric" value={win ?? String(s.outlier_window)} onChange={(e) => setWin(e.target.value)} />
          </label>
          <label className="grid gap-1">
            <span className="lbl m-0">Width</span>
            <input className="field num w-24!" inputMode="decimal" value={band ?? String(Number(s.outlier_band))} onChange={(e) => setBand(e.target.value)} />
          </label>
          <button type="submit" className="btn" disabled={win == null && band == null}>
            Save
          </button>
        </form>
      )}
      {s.updated_by_name && <p className="small muted mt-2 mb-0">Last changed by {s.updated_by_name}.</p>}
    </section>
  );
}
