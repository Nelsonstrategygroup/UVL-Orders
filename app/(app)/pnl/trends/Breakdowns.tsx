"use client";

// P&L Trends breakdowns (stage 4): sales stacked by customer (top 6 and
// Other; a chain such as PCC is one segment) or by product group (the 9
// groups). Tap a segment to see its stores or products. For a group: $ / lb /
// $ per lb, and how much of the change was price and how much volume.

import { Fragment, useState } from "react";
import { dollars, money, type TrendPeriod } from "@/lib/calc/pnlTrends";
import { OTHER_KEY, perLb, priceVolume, segments, stack, type By, type Part, type Segment } from "@/lib/calc/pnlTrendsBreakdown";
import { ticks } from "@/lib/calc/pnlTrendsView";
import { useWidth } from "./Charts";

/** Segment colors: the app's own, then earthy ones that read on paper and screen. */
const COLORS = ["#3b5e27", "#b08d3c", "#7a3327", "#4f7a8a", "#8c8672", "#9a6b8e", "#6d8f4e", "#c27b4a", "#5c5c8a", "#a8a49a"];

const lbText = (lb: bigint) => `${(Number(lb) / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })} lb`;
const signed = (c: bigint) => `${c > BigInt(0) ? "+" : ""}${dollars(c)}`;

export default function Breakdowns({
  shown,
  sel,
  prior,
  priorWords,
  chainName,
}: {
  /** The periods on the chart. */
  shown: TrendPeriod[];
  sel: TrendPeriod;
  prior: TrendPeriod | null;
  priorWords: string;
  chainName: (id: string) => string;
}) {
  const [by, setBy] = useState<By>("customer");
  const [open, setOpen] = useState<string | null>(null);
  const [gifts, setGifts] = useState(false);
  const anyGift = shown.some((p) => (p.donated ?? BigInt(0)) !== BigInt(0));
  const st = stack(shown, by, chainName);
  const color = (key: string) => COLORS[Math.max(0, st.keys.findIndex((k) => k.key === key)) % COLORS.length];

  const now = segments(sel.salesDetail, by, chainName);
  const before = prior ? segments(prior.salesDetail, by, chainName) : [];
  // The table rows: the chart's segments, with "Other customers" folding the rest in.
  const kept = new Set(st.keys.map((k) => k.key));
  const fold = (segs: Segment[]): Segment[] => {
    const out = segs.filter((s) => kept.has(s.key));
    const rest = segs.filter((s) => !kept.has(s.key));
    if (rest.length)
      out.push({
        key: OTHER_KEY,
        name: "Other customers",
        cents: rest.reduce((a, s) => a + s.cents, BigInt(0)),
        lb: rest.reduce((a, s) => a + s.lb, BigInt(0)),
        parts: rest.map(({ key, name, cents, lb }) => ({ key, name, cents, lb })),
      });
    return out;
  };
  const rowsNow = fold(now);
  const rowsBefore = fold(before);
  const keys = [...new Set([...rowsNow.map((s) => s.key), ...rowsBefore.map((s) => s.key)])];
  const find = (list: Part[], k: string) => list.find((s) => s.key === k);
  const empty = (k: string, name: string): Segment => ({ key: k, name, cents: BigInt(0), lb: BigInt(0), parts: [] });

  return (
    <section className="panel mt-3" aria-labelledby="trend-breakdown">
      <h3 id="trend-breakdown">Sales broken down</h3>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <div className="seg" role="group" aria-label="Break down by">
          <button type="button" aria-pressed={by === "customer"} onClick={() => (setBy("customer"), setOpen(null))}>
            By customer
          </button>
          <button type="button" aria-pressed={by === "group"} onClick={() => (setBy("group"), setOpen(null))}>
            By product group
          </button>
        </div>
      </div>
      <p className="small muted mt-2 mb-1">
        Sales on invoices{by === "customer" ? ", top 6 customers (a chain like PCC is one, its stores inside)" : ", by product group"}. Tap a name to see{" "}
        {by === "customer" ? "its stores" : "its products"}.
      </p>

      <StackChart st={st} color={color} selected={sel.key} />

      {anyGift && (
        <div className="mt-2">
          <label className="flex min-h-[44px] items-center gap-2">
            <input type="checkbox" checked={gifts} onChange={(e) => setGifts(e.target.checked)} />
            <span>Show donated product</span>
          </label>
          {gifts && (
            <div className="overflow-x-auto">
              <p className="small muted mt-1 mb-1">Not income: donations at normal prices, beside Sales. Total product moved is Sales + Donated product.</p>
              <table className="simple">
                <thead>
                  <tr>
                    <th>Period</th>
                    <th className="num">Sales</th>
                    <th className="num">Donated product</th>
                    <th className="num">Total product moved</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((p) => {
                    const moved = p.productMoved ?? BigInt(0);
                    const donated = p.donated ?? BigInt(0);
                    return (
                      <tr key={p.key} className={p.key === sel.key ? "font-bold" : undefined}>
                        <td>{p.label}</td>
                        <td className="num">{money(moved - donated)}</td>
                        <td className="num" style={{ color: "var(--ink-soft)" }}>{money(donated)}</td>
                        <td className="num" style={{ color: "var(--ink-soft)" }}>{money(moved)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      <ul className="small m-0 mt-1 flex list-none flex-wrap gap-x-4 gap-y-1 p-0">
        {st.keys.map((k) => (
          <li key={k.key}>
            <span className="mr-1 inline-block h-3 w-3 align-[-1px]" style={{ background: color(k.key) }} />
            {k.name}
          </li>
        ))}
      </ul>

      <div className="mt-3 overflow-x-auto">
        <table className="simple">
          <thead>
            <tr>
              <th>{by === "customer" ? "Customer" : "Group"}</th>
              <th className="text-right">{sel.label}</th>
              <th className="text-right">{prior ? prior.label : "Before"}</th>
              <th className="text-right">Change</th>
              {by === "group" && (
                <>
                  <th className="text-right">lb</th>
                  <th className="text-right">$ per lb</th>
                  <th className="text-right">Price</th>
                  <th className="text-right">Volume</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => {
              const n = rowsNow.find((s) => s.key === k) ?? empty(k, rowsBefore.find((s) => s.key === k)!.name);
              const b = rowsBefore.find((s) => s.key === k) ?? empty(k, n.name);
              const partKeys = [...new Set([...n.parts.map((p) => p.key), ...b.parts.map((p) => p.key)])];
              const canOpen = partKeys.length > 1 || (partKeys.length === 1 && n.parts[0]?.name !== n.name);
              return (
                <Fragment key={k}>
                  <Row
                    name={
                      canOpen ? (
                        <button
                          type="button"
                          className="cursor-pointer border-0 bg-transparent p-0 text-left text-inherit underline decoration-dotted underline-offset-4"
                          aria-expanded={open === k}
                          onClick={() => setOpen(open === k ? null : k)}
                        >
                          <span className="mr-1 inline-block h-3 w-3 align-[-1px]" style={{ background: color(k) }} />
                          {n.name}
                        </button>
                      ) : (
                        <>
                          <span className="mr-1 inline-block h-3 w-3 align-[-1px]" style={{ background: color(k) }} />
                          {n.name}
                        </>
                      )
                    }
                    now={n}
                    before={prior ? b : null}
                    group={by === "group"}
                    bold
                  />
                  {open === k &&
                    partKeys.map((pk) => {
                      const pn = find(n.parts, pk) ?? { ...empty(pk, find(b.parts, pk)!.name) };
                      const pb = find(b.parts, pk) ?? empty(pk, pn.name);
                      return <Row key={pk} name={<span className="pl-5">{pn.name}</span>} now={pn} before={prior ? pb : null} group={by === "group"} />;
                    })}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        <p className="small muted mt-1">
          Compared with {priorWords}.
          {by === "group" && " Volume: the change in lb at the old price per lb. Price: the rest (price, and the mix of products inside the group)."}
        </p>
      </div>
    </section>
  );
}

function Row({ name, now, before, group, bold }: { name: React.ReactNode; now: Part; before: Part | null; group: boolean; bold?: boolean }) {
  const change = before ? now.cents - before.cents : null;
  const pv = before ? priceVolume(now, before) : null;
  const per = perLb(now.cents, now.lb);
  const col = (c: bigint | null) => (c == null || c === BigInt(0) ? undefined : c > BigInt(0) ? "var(--forest)" : "var(--barn)");
  return (
    <tr className={bold ? "font-semibold" : undefined}>
      <td>{name}</td>
      <td className="num text-right">{dollars(now.cents)}</td>
      <td className="num text-right">{before ? dollars(before.cents) : ""}</td>
      <td className="num text-right" style={{ color: col(change) }}>
        {change == null ? "" : signed(change)}
      </td>
      {group && (
        <>
          <td className="num text-right">{now.lb > BigInt(0) ? lbText(now.lb) : ""}</td>
          <td className="num text-right">{per == null ? "" : money(per)}</td>
          <td className="num text-right" style={{ color: col(pv?.price ?? null) }}>
            {pv ? signed(pv.price) : ""}
          </td>
          <td className="num text-right" style={{ color: col(pv?.volume ?? null) }}>
            {pv ? signed(pv.volume) : ""}
          </td>
        </>
      )}
    </tr>
  );
}

/** Stacked columns, one per period. */
function StackChart({ st, color, selected }: { st: ReturnType<typeof stack>; color: (k: string) => string; selected: string }) {
  const [box, W] = useWidth();
  const H = 220;
  const M = { l: 68, r: 10, t: 10, b: 28 };
  const max = Math.max(1, ...st.rows.map((r) => Number(r.total) / 100));
  const t = ticks(0, max, 4);
  const hi = t[t.length - 1];
  const iw = W - M.l - M.r;
  const ih = H - M.t - M.b;
  const col = iw / Math.max(1, st.rows.length);
  const y = (v: number) => M.t + ih - (v / hi) * ih;
  const every = Math.ceil(st.rows.length / Math.max(2, Math.floor(iw / 64)));
  return (
    <div ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="Sales by period, stacked">
        {t.map((v) => (
          <g key={v}>
            <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} stroke="var(--wool)" />
            <text x={M.l - 8} y={y(v) + 4} textAnchor="end" fontSize={12} fill="var(--ink-soft)">
              {dollars(BigInt(Math.round(v * 100)))}
            </text>
          </g>
        ))}
        {st.rows.map((r, i) => {
          const cx = M.l + col * (i + 0.5);
          let run = 0;
          return (
            <g key={r.period.key} opacity={r.period.key === selected ? 1 : 0.75}>
              {st.keys.map((k) => {
                const v = Number(r.values.get(k.key) ?? BigInt(0)) / 100;
                if (v <= 0) return null;
                const top = y(run + v);
                const h = y(run) - top;
                run += v;
                return (
                  <rect key={k.key} x={cx - col * 0.32} width={col * 0.64} y={top} height={Math.max(0.5, h)} fill={color(k.key)}>
                    <title>{`${r.period.label}, ${k.name}: ${dollars(BigInt(Math.round(v * 100)))}`}</title>
                  </rect>
                );
              })}
              {r.period.key === selected && <rect x={cx - col * 0.36} width={col * 0.72} y={y(run) - 2} height={y(0) - y(run) + 4} fill="none" stroke="var(--ink)" strokeWidth={1.5} />}
              {i % every === (st.rows.length - 1) % every && (
                <text x={cx} y={H - 8} textAnchor="middle" fontSize={12} fill="var(--ink-soft)">
                  {r.period.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
