"use client";

// P&L Trends (stage 3, 12/13/26; plan section H). First: net profit per lamb
// over the last 13 weeks, its normal range, three sentences on why the latest
// week moved, and how many weeks are still drafts. "More detail" opens the
// period, measure and freezer choices, the outliers, and the driver view
// (what moved profit, and every line sorted by its change).
//
// The figures come from /api/pnl-trends/refresh: each week's saved figures,
// with open weeks worked out again first by the Weekly P&L's own code.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useLive } from "@/components/data/useLive";
import { toCsv } from "@/lib/export";
import { trendsRows } from "@/lib/calc/pnlTrendsBreakdown";
import { todayISO } from "@/lib/dates";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMe } from "@/components/CurrentUser";
import { getDb } from "@/components/data/StaffData";
import { useToast } from "@/components/Toast";
import { divRound, drivers, lineChanges, money, pct, rollup, waterfall, type Measure, type PeriodKind, type TrendPeriod, type TrendWeek } from "@/lib/calc/pnlTrends";
import {
  comparison,
  hasLastYear,
  KIND_WORD,
  lastWithValue,
  measureTitle,
  onScreen,
  periodTitle,
  series,
  type TrendPrefs,
} from "@/lib/calc/pnlTrendsView";
import { fromSummaryRow, type SummaryRow } from "@/lib/pnl/trends";
import { setTrendsPreview } from "./actions";
import { TrendChart, valueText, WaterfallChart, WaterfallList } from "./Charts";
import Breakdowns from "./Breakdowns";
import { NotesPanel, useNotes, useReasons, type Note, type Reason } from "./Notes";

type Loaded = { weeks: TrendWeek[]; updated: number; failed: string[]; at: Date };

/** null: the saved figures only (quick); otherwise bring open weeks up to date first. */
async function fetchWeeks(force: boolean | null): Promise<Loaded> {
  const res =
    force == null
      ? await fetch("/api/pnl-trends/refresh", { cache: "no-store" })
      : await fetch("/api/pnl-trends/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ force }) });
  const body = (await res.json().catch(() => ({}))) as { rows?: SummaryRow[]; updated?: number; failed?: string[]; error?: string };
  if (!res.ok || !body.rows) throw new Error(body.error ?? `The server said ${res.status}.`);
  return { weeks: body.rows.map(fromSummaryRow), updated: body.updated ?? 0, failed: body.failed ?? [], at: new Date() };
}

const KINDS: { key: PeriodKind; label: string }[] = [
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
  { key: "quarter", label: "Quarter" },
  { key: "year", label: "Year" },
];
const MEASURES: { key: Measure; label: string }[] = [
  { key: "totals", label: "Totals" },
  { key: "per_lamb", label: "Per lamb" },
  { key: "per_lb", label: "Per carcass lb" },
];

const niceWeek = (w: string) => new Date(`${w}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export default function TrendsScreen({ initialPrefs, window, band, owner }: { initialPrefs: TrendPrefs; window: number; band: number; owner: boolean }) {
  const me = useMe();
  const toast = useToast();
  const router = useRouter();
  const [prefs, setPrefs] = useState(initialPrefs);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [picked, setPicked] = useState<string | null>(null);

  const load = (force: boolean) => {
    setBusy(true);
    run(force);
  };
  const run = (force: boolean) =>
    fetchWeeks(force)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  // First the saved figures (quick), then the open weeks brought up to date (busy starts true).
  useEffect(() => {
    void fetchWeeks(null)
      .then((d) => setData((x) => x ?? (d.weeks.length ? d : null)))
      .catch(() => {});
    void run(false);
  }, []);

  // Each person's last choices, saved a moment after they change.
  const saved = useRef(JSON.stringify(initialPrefs));
  useEffect(() => {
    const now = JSON.stringify(prefs);
    if (now === saved.current) return;
    const t = setTimeout(() => {
      saved.current = now;
      void getDb()
        .from("pl_trends_prefs")
        .upsert({ user_id: me.id, prefs }, { onConflict: "user_id" })
        .then(({ error }) => {
          if (error) toast(`Couldn't save your choices: ${error.message}`);
        });
    }, 800);
    return () => clearTimeout(t);
  }, [prefs, me.id, toast]);
  const set = (p: Partial<TrendPrefs>) => setPrefs((x) => ({ ...x, ...p }));

  const periods = useMemo(() => (data ? rollup(data.weeks, prefs.kind) : []), [data, prefs.kind]);
  const all = useMemo(() => series(periods, prefs.measure, prefs.freezer, window, band), [periods, prefs.measure, prefs.freezer, window, band]);
  const shown = onScreen(all, prefs.kind, prefs.all);
  const lastIdx = lastWithValue(all);
  const selKey = picked && periods.some((p) => p.key === picked) ? picked : lastIdx >= 0 ? all[lastIdx].period.key : null;
  const selIdx = periods.findIndex((p) => p.key === selKey);

  const { notes, refresh: refreshNotes } = useNotes();
  const reasons = useReasons(prefs.reasons);
  const loadNames = useCallback(async (d: SupabaseClient) => {
    const { data: rows } = await d.from("customers").select("id, name");
    return new Map(((rows ?? []) as { id: string; name: string }[]).map((c) => [c.id, c.name]));
  }, []);
  const { data: names } = useLive("trend-customer-names", loadNames, ["customers"]);
  const chainName = (id: string) => names?.get(id) ?? "A chain";
  const marks = (list: { week_id: string }[]) => new Set(periods.filter((p) => list.some((n) => p.weeks.includes(n.week_id))).map((p) => p.key));

  const download = () => {
    const csv = toCsv(trendsRows(periods, prefs.freezer));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `pl-trends-by-${prefs.kind}-${todayISO()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const head = (
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="m-0">P&amp;L Trends</h2>
      <Link href="/pnl/trends/ten-weeks" className="btn ghost noprint">
        Ten-week trend
      </Link>
      <span className="small muted">
        {busy ? "Working out the latest weeks..." : data ? `Up to date as of ${data.at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : ""}
        {!busy && (
          <button type="button" className="copy noprint ml-2 min-h-[44px] px-2" onClick={() => load(true)}>
            Refresh
          </button>
        )}
        {data && (
          <>
            <button type="button" className="copy noprint ml-2 min-h-[44px] px-2" onClick={() => globalThis.print()}>
              Print
            </button>
            <button type="button" className="copy noprint ml-2 min-h-[44px] px-2" onClick={download} title="One row per period, every line a column">
              Download spreadsheet
            </button>
          </>
        )}
      </span>
    </div>
  );

  if (error && !data)
    return (
      <div className="max-w-[1000px]">
        {head}
        <p className="note bad">Couldn&apos;t load the trends: {error}</p>
      </div>
    );
  if (!data)
    return (
      <div className="max-w-[1000px]">
        {head}
        <p className="small muted">Loading... The first time can take a minute while each week is worked out.</p>
      </div>
    );

  const sel = selIdx >= 0 ? periods[selIdx] : null;
  const selPoint = selIdx >= 0 ? all[selIdx] : null;
  const cmp = sel ? comparison(periods, selIdx, prefs.compare) : null;
  const wf = sel && cmp?.prior ? waterfall(sel, cmp.prior, prefs.freezer) : null;
  const sentences = wf?.ok ? drivers(wf.waterfall, cmp!.words) : [];
  const word = KIND_WORD[prefs.kind];

  // Drafts among the weeks on screen.
  const shownWeeks = shown.flatMap((p) => p.period.weeks);
  const draftWeeks = shown.flatMap((p) => p.period.draftWeeks);
  const notCounted = shown.flatMap((p) => p.period.notCounted);
  const outliers = shown.filter((p) => p.outlier);

  return (
    <div className="max-w-[1000px]">
      {head}
      {data.failed.length > 0 && (
        <p className="note warn">
          Couldn&apos;t work out {data.failed.length === 1 ? "one week" : `${data.failed.length} weeks`} ({data.failed.map(niceWeek).join(", ")}). Their last saved figures are shown.
        </p>
      )}

      <section className="panel" aria-labelledby="trend-title">
        <h3 id="trend-title">
          {measureTitle(prefs.measure)}, {prefs.all || prefs.kind === "year" ? `every ${word.one}` : `last ${shown.length} ${word.many}`}
        </h3>
        {selPoint && sel && (
          <p className="mt-1 mb-2">
            <b>{periodTitle(sel)}:</b>{" "}
            {selPoint.cents == null ? <span className="muted">{selPoint.missing}</span> : <b className="num">{valueText(selPoint.cents, prefs.measure)}</b>}
            {prefs.measure === "per_lamb" && selPoint.cents != null && " per lamb"}
            {prefs.measure === "per_lb" && selPoint.cents != null && " per carcass lb"}
            {sel.lambs > 0 && <span className="muted"> · {sel.lambs} lambs</span>}
            {sel.draft && <span className="muted"> · draft</span>}
          </p>
        )}
        <TrendChart points={shown} measure={prefs.measure} lambs={prefs.lambs} selected={selKey} onSelect={setPicked} notes={marks(notes)} faint={prefs.reasons ? marks(reasons) : undefined} />
        <Legend lambs={prefs.lambs} notes={notes.length > 0} reasons={prefs.reasons} />

        {sel && cmp && (
          <div className="mt-3 border-t border-line pt-2">
            <h4 className="m-0">
              Why it changed from {cmp.words}
              {cmp.prior && <span className="small muted"> ({periodTitle(cmp.prior)})</span>}
            </h4>
            {!cmp.prior ? (
              <p className="small muted mt-1">There&apos;s no {word.one} before this one to compare with.</p>
            ) : !wf?.ok ? (
              <p className="small muted mt-1">{wf?.why}</p>
            ) : sentences.length === 0 ? (
              <p className="mt-1">Net profit was the same as {cmp.words}.</p>
            ) : (
              <ul className="mt-1 mb-0 list-disc pl-6">
                {sentences.map((s) => (
                  <li key={s} className="py-0.5">
                    {s}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <p className="small mt-3">
          {draftWeeks.length === 0 ? (
            <>All {shownWeeks.length} weeks shown are finished.</>
          ) : (
            <>
              <b>
                {draftWeeks.length} of {shownWeeks.length} weeks
              </b>{" "}
              {draftWeeks.length === 1 ? "is" : "are"} still drafts, so {draftWeeks.length === 1 ? "its" : "their"} figures can still change.{" "}
              <Link href="/pnl" className="underline">
                Open the Weekly P&amp;L
              </Link>
            </>
          )}
        </p>
        {notCounted.length > 0 && (
          <p className="small muted mt-1 mb-0">
              {notCounted.length === 1 ? "One week has" : `${notCounted.length} weeks have`} no net profit yet and {notCounted.length === 1 ? "isn't" : "aren't"} counted:{" "}
            {notCounted.map(niceWeek).join(", ")}.
          </p>
        )}
      </section>

      <button type="button" className="btn ghost noprint mt-3" aria-expanded={prefs.detail} onClick={() => set({ detail: !prefs.detail })}>
        {prefs.detail ? "Less detail" : "More detail"}
      </button>

      {prefs.detail && (
        <>
          <section className="panel noprint mt-3" aria-label="Choices">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
              <Seg label="Show by" items={KINDS} value={prefs.kind} onChange={(k) => (set({ kind: k }), setPicked(null))} />
              <Seg label="Measure" items={MEASURES} value={prefs.measure} onChange={(m) => set({ measure: m })} />
            </div>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
              <Check label="Show lambs as bars" on={prefs.lambs} set={(v) => set({ lambs: v })} />
              <Check label="Include the freezer" on={prefs.freezer} set={(v) => set({ freezer: v })} />
              {prefs.kind !== "year" && <Check label={`Show every ${word.one}`} on={prefs.all} set={(v) => set({ all: v })} />}
              <Check label="Show adjustment and reopen reasons" on={prefs.reasons} set={(v) => set({ reasons: v })} />
            </div>
            <p className="small muted mt-2 mb-0">
              {prefs.freezer
                ? "Profit includes boxes put into and taken out of the freezer, as the Weekly P&L does."
                : "Freezer off: profit leaves out boxes put into and taken out of the freezer."}{" "}
              The grey band is the normal range: the average of the {window} {word.many} before, give or take {band} standard deviations.
            </p>
          </section>

          <section className="panel mt-3" aria-labelledby="trend-outliers">
            <h3 id="trend-outliers">Outside the normal range</h3>
            {outliers.length === 0 ? (
              <p className="small muted mt-1 mb-0">No {word.many} shown are outside the normal range.</p>
            ) : (
              <ul className="mt-1 mb-0 list-none p-0">
                {outliers.map((p) => (
                  <li key={p.period.key} className="border-t border-line py-1.5">
                    <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-left text-inherit underline decoration-dotted underline-offset-4" onClick={() => setPicked(p.period.key)}>
                      {periodTitle(p.period)}
                    </button>
                    : <b className="num">{valueText(p.cents!, prefs.measure)}</b>,{" "}
                    <span style={{ color: "var(--barn)" }}>{p.outlier === "above" ? "above" : "below"}</span> the normal range ({valueText(BigInt(Math.round(p.low! * 100)), prefs.measure)} to{" "}
                    {valueText(BigInt(Math.round(p.high! * 100)), prefs.measure)}).
                  </li>
                ))}
              </ul>
            )}
          </section>

          {sel && (
            <Breakdowns
              shown={shown.map((p) => p.period)}
              sel={sel}
              prior={comparison(periods, selIdx, prefs.compare).prior}
              priorWords={comparison(periods, selIdx, prefs.compare).words}
              chainName={chainName}
            />
          )}

          {sel && <Drivers sel={sel} periods={periods} selIdx={selIdx} prefs={prefs} set={set} notes={notes} reasons={prefs.reasons ? reasons : []} owner={owner} refreshNotes={refreshNotes} />}

          {owner && (
            <section className="panel noprint mt-3" aria-labelledby="trend-preview">
              <h3 id="trend-preview">Preview</h3>
              <p className="small muted mt-1">See the app as an admin who isn&apos;t an owner would under &quot;Owners only&quot;: no P&amp;L Trends. Only in this browser.</p>
              <button
                type="button"
                className="btn ghost"
                onClick={() =>
                  void setTrendsPreview(true).then((r) => {
                    if (r.error) toast(r.error);
                    else router.refresh();
                  })
                }
              >
                Preview as a non-owner admin
              </button>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Legend({ lambs, notes, reasons }: { lambs: boolean; notes: boolean; reasons: boolean }) {
  const dot = (fill: string, stroke: string) => (
    <svg width="14" height="14" aria-hidden="true" className="mr-1 inline-block align-[-2px]">
      <circle cx="7" cy="7" r="5" fill={fill} stroke={stroke} strokeWidth="2.5" />
    </svg>
  );
  return (
    <p className="small muted mt-1 mb-0 flex flex-wrap gap-x-4 gap-y-1">
      <span>{dot("var(--forest)", "var(--forest)")}Net profit</span>
      <span>{dot("var(--paper)", "var(--forest)")}Still a draft</span>
      <span>{dot("var(--barn)", "var(--barn)")}Outside the normal range</span>
      <span>
        <span className="mr-1 inline-block h-3 w-5 align-[-1px]" style={{ background: "var(--wool)" }} />
        Normal range
      </span>
      {lambs && (
        <span>
          <span className="mr-1 inline-block h-3 w-3 align-[-1px] opacity-60" style={{ background: "var(--wool)" }} />
          Lambs
        </span>
      )}
      {notes && (
        <span>
          <svg width="12" height="10" aria-hidden="true" className="mr-1 inline-block">
            <path d="M0,0 L12,0 L6,9 Z" fill="var(--ink)" />
          </svg>
          A note
        </span>
      )}
      {reasons && (
        <span>
          <svg width="10" height="10" aria-hidden="true" className="mr-1 inline-block">
            <circle cx="5" cy="5" r="3.5" fill="var(--wool-dark)" />
          </svg>
          An adjustment or reopen reason
        </span>
      )}
      <span className="noprint">Tap a point to see why it changed.</span>
    </p>
  );
}

function Seg<T extends string>({ label, items, value, onChange }: { label: string; items: { key: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="small muted">{label}</span>
      <div className="seg" role="group" aria-label={label}>
        {items.map((it) => (
          <button key={it.key} type="button" aria-pressed={value === it.key} onClick={() => onChange(it.key)}>
            {it.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Check({ label, on, set }: { label: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <label className="flex min-h-[44px] items-center gap-2">
      <input type="checkbox" className="h-5 w-5" checked={on} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  );
}

/** The driver view: what moved profit, and every line by its change. */
function Drivers({
  sel,
  periods,
  selIdx,
  prefs,
  set,
  notes,
  reasons,
  owner,
  refreshNotes,
}: {
  sel: TrendPeriod;
  periods: TrendPeriod[];
  selIdx: number;
  prefs: TrendPrefs;
  set: (p: Partial<TrendPrefs>) => void;
  notes: Note[];
  reasons: Reason[];
  owner: boolean;
  refreshNotes: () => void;
}) {
  const cmp = comparison(periods, selIdx, prefs.compare);
  const canLastYear = hasLastYear(periods, selIdx);
  const word = KIND_WORD[sel.kind];
  const wf = cmp.prior ? waterfall(sel, cmp.prior, prefs.freezer) : null;
  const lines = cmp.prior ? lineChanges(sel, cmp.prior, prefs.freezer).filter((l) => l.now !== BigInt(0) || l.prior !== BigInt(0)) : [];
  const perLamb = prefs.measure === "per_lamb";
  const beforeLabel = cmp.lastYear ? "Last year" : `${word.one[0].toUpperCase()}${word.one.slice(1)} before`;
  const nowLabel = `This ${word.one}`;

  return (
    <section className="panel mt-3" aria-labelledby="trend-drivers">
      <h3 id="trend-drivers">What moved profit: {periodTitle(sel)}</h3>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="small muted">Compare with</span>
        <div className="seg" role="group" aria-label="Compare with">
          <button type="button" aria-pressed={prefs.compare === "prior"} onClick={() => set({ compare: "prior" })}>
            The {word.one} before
          </button>
          <button type="button" aria-pressed={prefs.compare === "last_year"} disabled={!canLastYear} className="disabled:cursor-not-allowed disabled:opacity-40" title={canLastYear ? undefined : "Not in the records yet"} onClick={() => set({ compare: "last_year" })}>
            The same {word.one} last year
          </button>
        </div>
        {prefs.compare === "last_year" && !canLastYear && <span className="small muted">Not in the records yet, so this is against the {word.one} before.</span>}
      </div>

      {!cmp.prior ? (
        <p className="small muted mt-2">There&apos;s no {word.one} before this one to compare with.</p>
      ) : !wf?.ok ? (
        <p className="small muted mt-2">{wf?.why}</p>
      ) : (
        <>
          <p className="small muted mt-2 mb-1">
            Net profit, in dollars: {periodTitle(cmp.prior)} to {periodTitle(sel)}. Each bar is how much it raised (green) or lowered (red) profit. &quot;Number of lambs&quot; is the profit the
            change in lambs alone would explain.
          </p>
          <div className="hidden md:block">
            <WaterfallChart w={wf.waterfall} beforeLabel={beforeLabel} nowLabel={nowLabel} />
          </div>
          <div className="md:hidden">
            <WaterfallList w={wf.waterfall} beforeLabel={beforeLabel} nowLabel={nowLabel} />
          </div>
        </>
      )}

      {lines.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="simple">
            <thead>
              <tr>
                <th>Line</th>
                <th className="text-right">{nowLabel}</th>
                <th className="text-right">{beforeLabel}</th>
                <th className="text-right">Change</th>
                <th className="text-right">%</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const n = perLamb ? l.nowPerLamb : l.now;
                const p = perLamb ? l.priorPerLamb : l.prior;
                const c = n != null && p != null ? n - p : null;
                const good = c != null && (l.side === "income" ? c > BigInt(0) : c < BigInt(0));
                // The percent of the figures shown (per lamb, or totals).
                const tenths = perLamb ? (c == null || p == null || p === BigInt(0) ? null : divRound(c * BigInt(1000), p < BigInt(0) ? -p : p)) : l.pctTenths;
                return (
                  <tr key={l.key}>
                    <td>
                      {sel.kind === "week" ? <Link href={`/pnl/detail?week=${sel.key}`}>{l.name}</Link> : l.name}
                      <span className="small muted"> · {l.side === "income" ? "income" : "expense"}</span>
                    </td>
                    <td className="num text-right">{n == null ? "" : money(n)}</td>
                    <td className="num text-right">{p == null ? "" : money(p)}</td>
                    <td className="num text-right" style={{ color: c == null || c === BigInt(0) ? undefined : good ? "var(--forest)" : "var(--barn)" }}>
                      {c == null ? "" : `${c > BigInt(0) ? "+" : ""}${money(c)}`}
                    </td>
                    <td className="num text-right">{tenths == null ? "" : pct(tenths)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="small muted mt-1">
            {perLamb ? "Per lamb. " : ""}Sorted by the largest change. Green helped profit, red hurt it.{sel.kind === "week" ? " Tap a line for the week's P&L detail." : ""}
          </p>
        </div>
      )}
      <NotesPanel key={sel.key} period={sel} notes={notes} reasons={reasons} owner={owner} refresh={refreshNotes} />
    </section>
  );
}
