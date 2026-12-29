"use client";

// Truck fuel (Lucas, 12/29/26; SPEC 33): how the P&L's weekly estimate is
// holding up against the real card charges. Running totals only: one fill-up
// can cover parts of two weeks, so no single week is called over or under.

import Link from "next/link";
import { useCallback, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCan, useMe } from "@/components/CurrentUser";
import { getDb } from "@/components/data/StaffData";
import { useLive } from "@/components/data/useLive";
import { useToast } from "@/components/Toast";
import { chargesLate, fuelCategory, fuelComparison, fuelSentence, monthDay, type FuelRange, type FuelWeek } from "@/lib/calc/fuel";
import { dollars, money } from "@/lib/calc/pnlTrends";
import { ticks } from "@/lib/calc/pnlTrendsView";
import { longDate, niceDate, todayISO } from "@/lib/dates";
import { loadFuelData, saveFuelStart } from "@/lib/db/fuel";
import { useWidth } from "../trends/Charts";

const TABLES = ["fuel_charges", "fuel_settings", "expense_categories", "expense_category_rates", "weeks", "pnl_closed_weeks"];

export default function FuelScreen() {
  const load = useCallback((d: SupabaseClient) => loadFuelData(d), []);
  const { data, error, refresh } = useLive("fuel-comparison", load, TABLES);
  const canAdd = useCan("trucks").change;
  const isAdmin = useMe().role === "admin";

  if (error) return <p className="note bad">Couldn&apos;t load truck fuel: {error}</p>;
  if (!data) return <p className="small muted">Loading...</p>;
  const c = fuelComparison({ category: fuelCategory(data.setup.categories), rates: data.setup.rates, ...data });
  const late = chargesLate(data.charges, todayISO());

  return (
    <div className="max-w-[900px]">
      <p className="small noprint mt-2 mb-0">
        <Link href="/pnl" className="underline">Weekly P&amp;L</Link>
      </p>
      <h2 className="mt-1 mb-0">Truck fuel: estimate and actual</h2>
      {c ? (
        <p className="note mt-3 text-lg">
          <b>{fuelSentence(c)}</b>
        </p>
      ) : (
        <p className="note mt-3">Nothing to compare yet. It starts once a fuel charge for the UVL truck is entered.</p>
      )}
      {late && (
        <p className="note warn mt-2" role="status">
          No fuel charge {c ? `dated after ${niceDate(c.through)}` : "is entered yet"}. That&apos;s 3 weeks or more, so some may be waiting to be entered.{" "}
          {canAdd && <Link href="/fuel-charges" className="underline">Add charges</Link>}
        </p>
      )}
      <p className="small muted mt-2">
        The Weekly P&amp;L uses the estimate. Real charges never change it. {c && `Compared through the week of the latest charge, ${longDate(c.through)}.`}{" "}
        <Link href="/fuel-charges" className="underline">See the charges</Link>
      </p>

      {c && (
        <>
          <Ranges ranges={c.ranges} />
          <section className="panel mt-3" aria-labelledby="fuel-chart">
            <h3 id="fuel-chart" className="m-0">
              Running total
            </h3>
            <RunningChart weeks={c.weeks} />
          </section>
          <details className="mt-3">
            <summary className="min-h-[44px] cursor-pointer content-center">Week by week</summary>
            <p className="small muted m-0">One fill-up can cover parts of two weeks, so look at the running totals, not one week.</p>
            <div className="overflow-x-auto">
              <table className="simple mt-1">
                <thead>
                  <tr>
                    <th>Week of</th>
                    <th className="text-right">Estimate</th>
                    <th className="text-right">Charges</th>
                    <th className="text-right">Estimate so far</th>
                    <th className="text-right">Charges so far</th>
                  </tr>
                </thead>
                <tbody>
                  {c.weeks.map((w) => (
                    <tr key={w.week}>
                      <td>
                        {niceDate(w.week)}
                        {w.noProcessing && <span className="small muted block">No processing</span>}
                      </td>
                      <td className="num text-right">{money(w.estimated)}</td>
                      <td className="num text-right">{money(w.actual)}</td>
                      <td className="num text-right">{money(w.runEstimated)}</td>
                      <td className="num text-right">{money(w.runActual)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
      {isAdmin && <Start key={data.start ?? "auto"} start={data.start} from={c?.from ?? null} onSaved={refresh} />}
    </div>
  );
}

const signed = (v: bigint) => (v > BigInt(0) ? `+${money(v)}` : money(v));

function Ranges({ ranges }: { ranges: FuelRange[] }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="simple">
        <thead>
          <tr>
            <th></th>
            <th className="text-right">Estimated</th>
            <th className="text-right">Actual</th>
            <th className="text-right">Difference</th>
            <th className="text-right">Actual a week</th>
          </tr>
        </thead>
        <tbody>
          {ranges.map((r) => (
            <tr key={r.key}>
              <td>
                {r.label}
                <span className="small muted block">
                  {r.weeks} working {r.weeks === 1 ? "week" : "weeks"}
                </span>
              </td>
              <td className="num text-right">{money(r.estimated)}</td>
              <td className="num text-right">{money(r.actual)}</td>
              <td className="num text-right">
                {signed(r.diff)}
                {r.percent != null && (
                  <span className="small muted block">
                    {r.percent > 0 ? "+" : ""}
                    {r.percent}%
                  </span>
                )}
              </td>
              <td className="num text-right">{r.average == null ? "" : money(r.average)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Two running totals on one dollar scale: the estimate dashed, the charges solid, each named at its end. */
function RunningChart({ weeks }: { weeks: FuelWeek[] }) {
  const [box, W] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const H = 260;
  const m = { l: 60, r: 78, t: 14, b: 30 };
  const est = weeks.map((w) => Number(w.runEstimated) / 100);
  const act = weeks.map((w) => Number(w.runActual) / 100);
  const t = ticks(Math.min(0, ...act), Math.max(1, ...est, ...act));
  const [lo, hi] = [t[0], t[t.length - 1]];
  const col = (W - m.l - m.r) / weeks.length;
  const x = (i: number) => m.l + col * (i + 0.5);
  const y = (v: number) => m.t + (H - m.t - m.b) * (1 - (v - lo) / (hi - lo));
  const pts = (vs: number[]) => vs.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const end = weeks.length - 1;
  // The two names at the ends never sit on top of each other.
  let [ye, ya] = [y(est[end]), y(act[end])];
  if (Math.abs(ye - ya) < 16) {
    const mid = (ye + ya) / 2;
    [ye, ya] = ye > ya ? [mid + 8, mid - 8] : [mid - 8, mid + 8];
  }
  const every = Math.ceil(weeks.length / Math.max(2, Math.floor((W - m.l - m.r) / 52)));
  const w = at == null ? null : weeks[at];
  return (
    <div ref={box}>
      <p className="small m-0 mt-1 min-h-[1.5em]" aria-live="polite">
        {w ? (
          <>
            Through the week of {niceDate(w.week)}: estimate <b className="num">{money(w.runEstimated)}</b>, actual <b className="num">{money(w.runActual)}</b>
          </>
        ) : (
          <span className="muted">Solid: actual charges. Dashed: the estimate.</span>
        )}
      </p>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="Running total of the fuel estimate and of the actual charges. The numbers are under Week by week.">
        {t.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={W - m.r} y1={y(v)} y2={y(v)} stroke="var(--wool)" strokeWidth={1} />
            <text x={m.l - 6} y={y(v) + 4} fontSize={12} textAnchor="end" fill="var(--ink-soft)">
              {dollars(BigInt(Math.round(v * 100)))}
            </text>
          </g>
        ))}
        {weeks.map((q, i) =>
          i % every === 0 ? (
            <text key={q.week} x={x(i)} y={H - 10} fontSize={12} textAnchor="middle" fill="var(--ink-soft)">
              {monthDay(q.week)}
            </text>
          ) : null,
        )}
        {at != null && <line x1={x(at)} x2={x(at)} y1={m.t} y2={H - m.b} stroke="var(--wool-dark)" strokeWidth={1} />}
        <polyline points={pts(est)} fill="none" stroke="var(--ink-soft)" strokeWidth={2} strokeDasharray="6 4" strokeLinejoin="round" />
        <polyline points={pts(act)} fill="none" stroke="var(--forest)" strokeWidth={2.5} strokeLinejoin="round" />
        {[at ?? end].map((i) => (
          <g key={i}>
            <circle cx={x(i)} cy={y(est[i])} r={4} fill="var(--ink-soft)" stroke="var(--paper)" strokeWidth={2} />
            <circle cx={x(i)} cy={y(act[i])} r={4.5} fill="var(--forest)" stroke="var(--paper)" strokeWidth={2} />
          </g>
        ))}
        <text x={x(end) + 9} y={ye + 4} fontSize={13} fill="var(--ink)">
          Estimate
        </text>
        <text x={x(end) + 9} y={ya + 4} fontSize={13} fontWeight={700} fill="var(--ink)">
          Actual
        </text>
        {weeks.map((q, i) => (
          <rect key={q.week} x={x(i) - col / 2} y={0} width={col} height={H} fill="transparent" onPointerEnter={() => setAt(i)} onPointerLeave={() => setAt(null)} onClick={() => setAt(i)} />
        ))}
      </svg>
    </div>
  );
}

/** Admins: the date the comparison starts. */
function Start({ start, from, onSaved }: { start: string | null; from: string | null; onSaved: () => void }) {
  const toast = useToast();
  const [date, setDate] = useState(start ?? from ?? "");
  const save = async (d: string | null) => {
    const err = await saveFuelStart(getDb(), d);
    toast(err ? `Couldn't save: ${err}` : "Saved");
    onSaved();
  };
  return (
    <details className="noprint mt-3">
      <summary className="min-h-[44px] cursor-pointer content-center">Change where the comparison starts</summary>
      <p className="small m-0">
        {start ? `Set to start ${longDate(start)}.` : "It starts with the first week that has both an estimate and a charge."} The whole week (Thursday to Wednesday) counts.
      </p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="grid gap-1">
          <span className="lbl m-0">Start date</span>
          <input type="date" className="field" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <button type="button" className="btn ghost" disabled={!date} onClick={() => void save(date)}>
          Save
        </button>
        {start && (
          <button type="button" className="btn ghost" onClick={() => void save(null)}>
            Work it out for me
          </button>
        )}
      </div>
    </details>
  );
}
