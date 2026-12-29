"use client";

// The ten-week trend (Lucas, 12/28/26; SPEC 23): where the business stands,
// in two parts: the graphs, then the numbers (one row per finished week). Read only. The figures are
// the Weekly P&L's own; lib/calc/tenWeeks.ts lays them out.

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { money } from "@/lib/calc/pnlTrends";
import { FREEZER_VALUE, HOW_IT_ADDS, killText, rowFlags, signed, subtitle, tenths, tenWeeks, type ExpenseLine, type FreezerFigures, type FuelNote, type KillDate } from "@/lib/calc/tenWeeks";
import { headlines, leftRoom, RIGHT_ROOM, tenGraphs, underGraphs, type Graph, type Shape, type Tone } from "@/lib/calc/tenWeeksChart";
import { currentWeek, niceDate } from "@/lib/dates";
import { fromSummaryRow, type SummaryRow } from "@/lib/pnl/trends";
import { useWidth } from "../Charts";

type Loaded = { rows: SummaryRow[]; failed: string[]; kills: KillDate[]; fuelNotes: FuelNote[]; freezer: FreezerFigures };

async function fetchFigures(saved: boolean): Promise<Loaded> {
  const res = await fetch(`/api/pnl-trends/ten-weeks${saved ? "?saved=1" : ""}`, { cache: "no-store" });
  const body = (await res.json().catch(() => ({}))) as Partial<Loaded> & { error?: string };
  if (!res.ok || !body.rows) throw new Error(body.error ?? `The server said ${res.status}.`);
  return body as Loaded;
}

const COLOR: Record<Tone, string> = { ink: "var(--ink)", soft: "var(--ink-soft)", grid: "var(--wool)", income: "var(--forest)", paper: "var(--paper)" };

function Drawing({ shapes, w, h, size, label, tips }: { shapes: Shape[]; w: number; h: number; size: number; label: string; tips: string[] }) {
  const left = leftRoom(size);
  const col = (w - left - RIGHT_ROOM) / Math.max(1, tips.length);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="block h-auto w-full" role="img" aria-label={label}>
      {shapes.map((s, i) =>
        s.t === "rect" ? (
          <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} fill={COLOR[s.fill]} stroke={s.stroke ? COLOR[s.stroke] : undefined} strokeWidth={s.stroke ? 1.2 : undefined} />
        ) : s.t === "line" ? (
          <polyline key={i} points={s.pts.map((p) => p.join(",")).join(" ")} fill="none" stroke={COLOR[s.stroke]} strokeWidth={s.width} strokeLinejoin="round" />
        ) : s.t === "dot" ? (
          <circle key={i} cx={s.x} cy={s.y} r={s.r + 0.6} fill={COLOR[s.fill]} stroke={COLOR[s.stroke]} strokeWidth={2} />
        ) : (
          <text key={i} x={s.x} y={s.y} fontSize={s.size} fontWeight={s.bold ? 700 : undefined} textAnchor={s.anchor} fill={COLOR[s.tone]}>
            {s.s}
          </text>
        ),
      )}
      {tips.map((t, i) => (
        <rect key={`t${i}`} x={left + col * i} y={0} width={col} height={h} fill="transparent">
          <title>{t}</title>
        </rect>
      ))}
    </svg>
  );
}

function GraphCard({ g }: { g: Graph }) {
  const [box, W] = useWidth();
  // On a phone the words stay readable and the graph scrolls sideways.
  const w = Math.max(W, 400);
  const size = w < 470 ? 9.5 : 12;
  const swatch = "mr-1 inline-block h-3 w-3 align-[-1px]";
  return (
    <section className="panel" aria-label={g.title} style={{ breakInside: "avoid" }}>
      <h3 className="m-0">{g.title}</h3>
      {g.key === "money" ? (
        <p className="small mt-0.5 mb-1 flex flex-wrap gap-x-4">
          <span>
            <span className={swatch} style={{ background: "var(--forest)", printColorAdjust: "exact" }} />
            Income
          </span>
          <span>
            <span className={`${swatch} border`} style={{ borderColor: "var(--ink)" }} />
            Expenses
          </span>
          <span>
            <span className="mr-1 inline-block w-5 border-t-2 align-[4px]" style={{ borderColor: "var(--ink)" }} />
            Net
          </span>
        </p>
      ) : (
        <p className="small muted mt-0.5 mb-1">{g.about}</p>
      )}
      <div ref={box} className="overflow-x-auto">
        <div style={{ minWidth: 400 }}>
          <Drawing shapes={g.shapes(w, 200, size)} w={w} h={200} size={size} label={`${g.title}. ${g.tips.join(". ")}`} tips={g.tips} />
        </div>
      </div>
    </section>
  );
}

function Breakdown({ lines, week }: { lines: ExpenseLine[]; week?: string }) {
  return (
    <div className="max-w-[420px]">
      {lines.map((l) => (
        <div key={l.key} className="flex justify-between gap-4 py-0.5">
          <span>{l.name}</span>
          <span className="num">{money(l.cents)}</span>
        </div>
      ))}
      {week && (
        <Link href={`/pnl/detail?week=${week}`} className="underline">
          Open this week&apos;s P&amp;L detail
        </Link>
      )}
    </div>
  );
}

export default function TenWeeksScreen() {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [show, setShow] = useState<"graphs" | "numbers">("graphs");

  // The saved figures first (quick), then the open weeks brought up to date.
  useEffect(() => {
    void fetchFigures(true)
      .then((d) => setData((x) => x ?? (d.rows.length ? d : null)))
      .catch(() => {});
    void fetchFigures(false)
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  }, []);

  const current = currentWeek();
  const t = useMemo(() => (data ? tenWeeks({ weeks: data.rows.map(fromSummaryRow), kills: data.kills, fuelNotes: data.fuelNotes, freezer: data.freezer, current }) : null), [data, current]);
  const now = data?.rows.find((r) => r.week_id === current);
  const toggle = (k: string) =>
    setOpened((s) => {
      const n = new Set(s);
      if (!n.delete(k)) n.add(k);
      return n;
    });

  const head = (
    <div className="mb-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0">Ten-week trend</h2>
        <span className="noprint flex flex-wrap items-center gap-2">
          {busy && <span className="small muted">Working out the latest numbers...</span>}
          <Link className="btn ghost" href="/pnl/trends/whats-missing">
            What&apos;s missing
          </Link>
          <a className="btn ghost" href="/api/pnl-trends/ten-weeks?as=pdf&show=1" target="_blank" rel="noreferrer">
            Print
          </a>
          <a className="btn ghost" href="/api/pnl-trends/ten-weeks?as=pdf" download>
            PDF
          </a>
          <a className="btn ghost" href="/api/pnl-trends/ten-weeks?as=csv" download>
            Spreadsheet
          </a>
        </span>
      </div>
      {t && <p className="mt-1 mb-0">{subtitle(t)}</p>}
      {now?.invoice_number && <p className="small muted noprint mt-1 mb-0">INV# {now.invoice_number} is this week. It joins the report when the week is over.</p>}
      <Link href="/pnl/trends" className="small noprint underline">
        Back to P&amp;L Trends
      </Link>
    </div>
  );

  if (!t)
    return (
      <div className="max-w-[1240px]">
        {head}
        {error ? <p className="note bad">Couldn&apos;t load the report: {error}</p> : <p className="small muted">Loading... This can take a minute.</p>}
      </div>
    );
  if (!t.rows.length)
    return (
      <div className="max-w-[1240px]">
        {head}
        <p className="note">No finished weeks yet.</p>
      </div>
    );

  const expenseButton = (key: string, v: string) => (
    <button type="button" className="num -my-[11px] min-h-[44px] cursor-pointer align-top border-0 bg-transparent p-0 text-inherit underline decoration-dotted underline-offset-4" aria-expanded={opened.has(key)} title="Show each expense" onClick={() => toggle(key)}>
      {v}
    </button>
  );
  const a = t.average;

  return (
    <div className="max-w-[1240px]">
      {head}
      {error && <p className="note warn">Couldn&apos;t bring the numbers up to date ({error}). The last saved numbers are shown.</p>}
      {!!data?.failed.length && <p className="note warn">Couldn&apos;t bring some weeks up to date ({data.failed.map(niceDate).join(", ")}). Their last saved numbers are shown.</p>}

      <div className="seg noprint mt-1 mb-3" role="group" aria-label="Show">
        <button type="button" aria-pressed={show === "graphs"} onClick={() => setShow("graphs")}>
          Graphs
        </button>
        <button type="button" aria-pressed={show === "numbers"} onClick={() => setShow("numbers")}>
          Numbers
        </button>
      </div>

      {show === "graphs" && (
        <>
          <dl className="mt-0 mb-3 grid grid-cols-2 gap-3 md:grid-cols-4">
            {headlines(t).map((h) => (
              <div key={h.label} className="panel">
                <dt className="small muted">{h.label}</dt>
                <dd className="num m-0 text-[1.35rem] font-bold">{h.value}</dd>
                {h.note && <dd className="small muted m-0">{h.note}</dd>}
              </div>
            ))}
          </dl>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {tenGraphs(t).map((g) => (
              <GraphCard key={g.key} g={g} />
            ))}
          </div>
          {underGraphs(t).map((n) => (
            <p key={n} className="small mt-2 mb-0">
              {n}
            </p>
          ))}
        </>
      )}

      {show === "numbers" && (
      <section className="panel" aria-labelledby="ten-table">
        <h3 id="ten-table">Week by week</h3>
        <p className="small muted mt-1 mb-1">
          {HOW_IT_ADDS} {FREEZER_VALUE} <span className="noprint">Tap a week&apos;s expenses to see each one.</span>
        </p>
        <div className="overflow-x-auto">
          <table className="simple">
            <thead>
              <tr>
                <th>INV#</th>
                <th>Kill date</th>
                {["Lambs", "Avg carcass (lb)", "Income", "Expenses", "Freezer change", "Net", "Net per lamb", "Mohawk", "Mohawk per lamb", "Freezer value"].map((h) => (
                  <th key={h} style={{ textAlign: "right" }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            {/* A body per week keeps its flags and breakdown with it. */}
            {t.rows.map((r) => {
              const minus = r.net != null && r.net < BigInt(0);
              const flags = rowFlags(r);
              const netStyle = minus ? { color: "var(--barn)", fontWeight: 700 } : undefined;
              const under = flags.length || opened.has(r.week) ? { borderBottom: 0 } : undefined;
              return (
                <tbody key={r.week} style={{ breakInside: "avoid" }}>
                  <tr>
                    <td style={under}>
                      <b>{r.label}</b>
                    </td>
                    <td style={under}>{killText(r.killDates)}</td>
                    <td className="num text-right" style={under}>
                      {r.lambs}
                    </td>
                    <td className="num text-right" style={under}>
                      {r.avgCarcass == null ? "Missing" : tenths(r.avgCarcass)}
                    </td>
                    <td className="num text-right" style={under}>
                      {money(r.income)}
                    </td>
                    <td className="num text-right" style={under}>
                      {expenseButton(r.week, r.expense == null ? "Missing" : money(r.expense))}
                    </td>
                    <td className="num text-right" style={under}>
                      {signed(r.freezer)}
                    </td>
                    <td className="num text-right" style={{ ...under, ...netStyle }}>
                      {r.net == null ? "Not yet" : signed(r.net)}
                      {minus && <span className="block text-[0.75rem]">Loss</span>}
                    </td>
                    <td className="num text-right" style={{ ...under, ...netStyle }}>
                      {r.netPerLamb == null ? "" : signed(r.netPerLamb)}
                    </td>
                    {[r.mohawk == null ? "Missing" : money(r.mohawk), r.mohawkPerLamb == null ? "" : money(r.mohawkPerLamb), money(r.freezerValue)].map((v, i) => (
                      <td key={i} className="num text-right" style={under}>
                        {v}
                      </td>
                    ))}
                  </tr>
                  {(flags.length > 0 || opened.has(r.week)) && (
                    <tr>
                      <td colSpan={12} className="small" style={{ background: "transparent", paddingTop: 0 }}>
                        {flags.length > 0 && (
                          <span>
                            <b>Check:</b> {flags.join("; ")}
                          </span>
                        )}
                        {opened.has(r.week) && <Breakdown lines={r.lines} week={r.week} />}
                      </td>
                    </tr>
                  )}
                </tbody>
              );
            })}
            {a && (
              <tbody style={{ breakInside: "avoid", fontWeight: 700 }}>
                <tr>
                  <td colSpan={2} style={{ borderTop: "2px solid var(--ink)" }}>
                    Total{t.incomplete && " (incomplete)"}
                  </td>
                  {[String(t.total.lambs), "", money(t.total.income), null, signed(t.total.freezer), signed(t.total.net), "", money(t.mohawk.total), "", ""].map((v, i) => (
                    <td key={i} className="num text-right" style={{ borderTop: "2px solid var(--ink)" }}>
                      {v ?? expenseButton("total", money(t.total.expense))}
                    </td>
                  ))}
                </tr>
                {opened.has("total") && (
                  <tr>
                    <td colSpan={12} className="small" style={{ fontWeight: 400 }}>
                      <Breakdown lines={t.total.lines} />
                    </td>
                  </tr>
                )}

                  <tr>
                    <td colSpan={2}>Average{t.incomplete && " (incomplete)"}</td>
                    {[tenths(a.lambs), a.avgCarcass == null ? "" : tenths(a.avgCarcass), money(a.income), money(a.expense), signed(a.freezer), signed(a.net), a.netPerLamb == null ? "" : signed(a.netPerLamb), "", t.mohawk.perLamb == null ? "" : money(t.mohawk.perLamb), ""].map((v, i) => (
                      <td key={i} className="num text-right">
                        {v}
                      </td>
                    ))}
                  </tr>
              </tbody>
            )}
            <tbody style={{ fontWeight: 700 }}>
              <tr>
                <td colSpan={11}>In the freezer now</td>
                <td className="num text-right">{money(t.freezerNow)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="small muted mt-1">Average carcass weight and net per lamb are across all the lambs. Mohawk per lamb is across the weeks that have a charge.</p>
        {t.notes.length > 0 && (
          <>
            <h4 className="mt-3 mb-0">Missing or estimated</h4>
            <ul className="small mt-1 mb-0 list-disc pl-6">
              {t.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </>
        )}
      </section>
      )}
    </div>
  );
}
