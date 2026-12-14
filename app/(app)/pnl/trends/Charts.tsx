"use client";

// P&L Trends charts, drawn by hand in SVG (no chart library). Net profit in
// forest green, the normal range in wool grey, outliers in barn red. Hollow
// dots are weeks still drafts. Tap a period to see why it changed.

import { useEffect, useRef, useState } from "react";
import { dollars, money, type Bar, type Measure, type Waterfall } from "@/lib/calc/pnlTrends";
import { ticks, type Point } from "@/lib/calc/pnlTrendsView";

/** "$1,200", "$41.23" (per lamb, per lb). */
export function valueText(c: bigint, measure: Measure): string {
  return measure === "totals" ? dollars(c) : money(c);
}

function axisText(v: number, measure: Measure, step: number): string {
  const c = BigInt(Math.round(v * 100));
  if (measure === "totals" || step >= 1) return dollars(c);
  return money(c);
}

/** Drawn at the width it has on screen, so the words stay full size on a phone. */
export function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(720);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(300, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const H = 270;
const M = { l: 68, r: 14, t: 14, b: 40 };

/** The net profit line with its normal range. */
export function TrendChart({
  points,
  measure,
  lambs,
  selected,
  onSelect,
  notes,
  faint,
}: {
  points: Point[];
  measure: Measure;
  lambs: boolean;
  selected: string | null;
  onSelect: (key: string) => void;
  /** Periods with a note (a flag at the top), and with only adjustment or reopen reasons (a faint dot). */
  notes?: Set<string>;
  faint?: Set<string>;
}) {
  const [box, W] = useWidth();
  const vals = points.flatMap((p) => [p.value, p.low, p.high]).filter((v): v is number => v != null);
  if (!points.length || !vals.length)
    return (
      <div ref={box}>
        <p className="note mt-2">No weeks with a net profit yet.</p>
      </div>
    );
  const t = ticks(Math.min(0, ...vals), Math.max(0, ...vals));
  const lo = t[0];
  const hi = t[t.length - 1];
  const step = t.length > 1 ? t[1] - t[0] : 1;
  const iw = W - M.l - M.r;
  const ih = H - M.t - M.b;
  const n = points.length;
  const col = iw / n;
  const x = (i: number) => M.l + col * (i + 0.5);
  const y = (v: number) => M.t + ih - ((v - lo) / (hi - lo)) * ih;
  const maxLambs = Math.max(1, ...points.map((p) => p.period.lambs));

  // Runs of points that have a value (the line breaks at a gap), and of points with a range.
  const runs = (has: (p: Point) => boolean) => {
    const out: number[][] = [];
    let cur: number[] = [];
    points.forEach((p, i) => {
      if (has(p)) cur.push(i);
      else if (cur.length) {
        out.push(cur);
        cur = [];
      }
    });
    if (cur.length) out.push(cur);
    return out;
  };
  const line = runs((p) => p.value != null).map((r) => r.map((i, k) => `${k ? "L" : "M"}${x(i).toFixed(1)},${y(points[i].value!).toFixed(1)}`).join(" "));
  const bands = runs((p) => p.low != null && p.high != null).map((r) => {
    // A lone period gets a short bar so it still shows.
    const xs = r.length === 1 ? [x(r[0]) - col * 0.3, x(r[0]) + col * 0.3] : r.map(x);
    const idx = r.length === 1 ? [r[0], r[0]] : r;
    const top = idx.map((i, k) => `${xs[k].toFixed(1)},${y(points[i].high!).toFixed(1)}`);
    const bottom = idx.map((i, k) => `${xs[k].toFixed(1)},${y(points[i].low!).toFixed(1)}`).reverse();
    return [...top, ...bottom].join(" ");
  });
  const every = Math.ceil(n / Math.max(2, Math.floor(iw / 64)));

  return (
    <div ref={box}>
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="Net profit by period, with the normal range">
      {/* Lambs behind everything, on their own scale (the bottom third). */}
      {lambs &&
        points.map((p, i) =>
          p.period.lambs > 0 ? (
            <rect key={`l${p.period.key}`} x={x(i) - col * 0.3} width={col * 0.6} y={M.t + ih - (p.period.lambs / maxLambs) * ih * 0.33} height={(p.period.lambs / maxLambs) * ih * 0.33} fill="var(--wool)" opacity={0.55}>
              <title>{`${p.period.label}: ${p.period.lambs} lambs`}</title>
            </rect>
          ) : null,
        )}
      {selected && points.some((p) => p.period.key === selected) && (
        <rect x={x(points.findIndex((p) => p.period.key === selected)) - col / 2} y={M.t} width={col} height={ih} fill="var(--field)" opacity={0.6} />
      )}
      {t.map((v) => (
        <g key={v}>
          <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--wool-dark)" : "var(--wool)"} strokeWidth={v === 0 ? 1.5 : 1} />
          <text x={M.l - 8} y={y(v) + 4} textAnchor="end" fontSize={12} fill="var(--ink-soft)">
            {axisText(v, measure, step)}
          </text>
        </g>
      ))}
      {bands.map((b, i) => (
        <polygon key={i} points={b} fill="var(--wool)" opacity={0.8} />
      ))}
      {line.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="var(--forest)" strokeWidth={2.5} strokeLinejoin="round" />
      ))}
      {points.map((p, i) =>
        p.value == null ? null : (
          <circle
            key={p.period.key}
            cx={x(i)}
            cy={y(p.value)}
            r={p.outlier ? 6.5 : 5}
            fill={p.period.draft ? "var(--paper)" : p.outlier ? "var(--barn)" : "var(--forest)"}
            stroke={p.outlier ? "var(--barn)" : "var(--forest)"}
            strokeWidth={2.5}
          />
        ),
      )}
      {points.map((p, i) =>
        i % every === (n - 1) % every ? (
          <text key={`x${p.period.key}`} x={x(i)} y={H - M.b + 18} textAnchor="middle" fontSize={12} fill="var(--ink-soft)">
            {p.period.label}
          </text>
        ) : null,
      )}
      {points.map((p, i) =>
        notes?.has(p.period.key) ? (
          <path key={`n${p.period.key}`} d={`M${x(i) - 6},${M.t} L${x(i) + 6},${M.t} L${x(i)},${M.t + 9} Z`} fill="var(--ink)" />
        ) : faint?.has(p.period.key) ? (
          <circle key={`f${p.period.key}`} cx={x(i)} cy={M.t + 4} r={3.5} fill="var(--wool-dark)" opacity={0.7} />
        ) : null,
      )}
      {/* Tap targets: a whole column each. */}
      {points.map((p, i) => (
        <rect
          key={`t${p.period.key}`}
          x={x(i) - col / 2}
          y={M.t}
          width={col}
          height={ih + M.b}
          fill="transparent"
          className="cursor-pointer"
          role="button"
          tabIndex={0}
          aria-label={`${p.period.label}: ${p.cents == null ? (p.missing ?? "no figure") : valueText(p.cents, measure)}`}
          onClick={() => onSelect(p.period.key)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") onSelect(p.period.key);
          }}
        >
          <title>{`${p.period.label}: ${p.cents == null ? (p.missing ?? "no figure") : valueText(p.cents, measure)}${p.period.draft ? " (draft)" : ""}`}</title>
        </rect>
      ))}
    </svg>
    </div>
  );
}

/** "Into and out of freezer" → two lines under its bar. */
function twoLines(s: string): [string, string] {
  if (s.length <= 9) return [s, ""];
  const mid = s.length / 2;
  let best = -1;
  for (let i = 0; i < s.length; i++) if (s[i] === " " && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i;
  return best < 0 ? [s, ""] : [s.slice(0, best), s.slice(best + 1)];
}

/** Short names under the bars (each line about 9 letters, to fit). */
const SHORT: Record<Bar["key"], string> = {
  volume: "Number of lambs",
  sales: "Sales",
  freezer: "Freezer",
  other_income: "Other income",
  producer: "Producer pay",
  processing: "Mohawk",
  delivery: "Delivery",
  operating: "Operating",
  adjustments: "Adjust- ments",
};

/** Before, each bar's effect on profit, then now. Wide screens. */
export function WaterfallChart({ w, beforeLabel, nowLabel }: { w: Waterfall; beforeLabel: string; nowLabel: string }) {
  const [box, W] = useWidth();
  const bars = w.bars.filter((b) => b.cents !== BigInt(0));
  const steps: { name: string; from: number; to: number; kind: "total" | "up" | "down"; text: string }[] = [];
  const d = (c: bigint) => Number(c) / 100;
  steps.push({ name: beforeLabel, from: 0, to: d(w.priorNet), kind: "total", text: dollars(w.priorNet) });
  let run = d(w.priorNet);
  for (const b of bars) {
    const next = run + d(b.cents);
    steps.push({ name: SHORT[b.key], from: run, to: next, kind: b.cents > BigInt(0) ? "up" : "down", text: `${b.cents > BigInt(0) ? "+" : ""}${dollars(b.cents)}` });
    run = next;
  }
  steps.push({ name: nowLabel, from: 0, to: d(w.net), kind: "total", text: dollars(w.net) });

  const all = steps.flatMap((s) => [s.from, s.to]);
  const t = ticks(Math.min(0, ...all), Math.max(0, ...all));
  const lo = t[0];
  const hi = t[t.length - 1];
  const H2 = 300;
  const mb = 52;
  const iw = W - M.l - M.r;
  const ih = H2 - M.t - mb;
  const col = iw / steps.length;
  const y = (v: number) => M.t + ih - ((v - lo) / (hi - lo)) * ih;
  const fill = { total: "var(--wool-dark)", up: "var(--forest)", down: "var(--barn)" };

  return (
    <div ref={box}>
    <svg viewBox={`0 0 ${W} ${H2}`} className="block h-auto w-full" role="img" aria-label="What moved net profit">
      {t.map((v) => (
        <g key={v}>
          <line x1={M.l} x2={W - M.r} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--wool-dark)" : "var(--wool)"} strokeWidth={v === 0 ? 1.5 : 1} />
          <text x={M.l - 8} y={y(v) + 4} textAnchor="end" fontSize={12} fill="var(--ink-soft)">
            {dollars(BigInt(Math.round(v * 100)))}
          </text>
        </g>
      ))}
      {steps.map((s, i) => {
        const top = y(Math.max(s.from, s.to));
        const h = Math.max(2, Math.abs(y(s.from) - y(s.to)));
        const cx = M.l + col * (i + 0.5);
        const [a, b] = twoLines(s.name);
        return (
          <g key={i}>
            <rect x={cx - col * 0.34} width={col * 0.68} y={top} height={h} fill={fill[s.kind]} rx={2} />
            {i < steps.length - 1 && (
              <line x1={cx + col * 0.34} x2={cx + col * 0.66} y1={y(s.to)} y2={y(s.to)} stroke="var(--wool-dark)" strokeDasharray="3 3" />
            )}
            <text x={cx} y={top - 5} textAnchor="middle" fontSize={11.5} fontWeight={600} fill="var(--ink)">
              {s.text}
            </text>
            <text x={cx} y={H2 - mb + 18} textAnchor="middle" fontSize={11.5} fill="var(--ink-soft)">
              {a}
            </text>
            {b && (
              <text x={cx} y={H2 - mb + 33} textAnchor="middle" fontSize={11.5} fill="var(--ink-soft)">
                {b}
              </text>
            )}
          </g>
        );
      })}
    </svg>
    </div>
  );
}

/** The same as a list of bars, for phones. */
export function WaterfallList({ w, beforeLabel, nowLabel }: { w: Waterfall; beforeLabel: string; nowLabel: string }) {
  const bars = w.bars.filter((b) => b.cents !== BigInt(0));
  const most = bars.reduce((m, b) => (b.cents < 0 ? -b.cents : b.cents) > m ? (b.cents < 0 ? -b.cents : b.cents) : m, BigInt(1));
  return (
    <ul className="m-0 list-none p-0">
      <li className="flex justify-between border-b border-line py-1.5">
        <span>{beforeLabel}</span>
        <b className="num">{dollars(w.priorNet)}</b>
      </li>
      {bars.map((b) => {
        const up = b.cents > BigInt(0);
        const width = Math.max(4, Math.round((Number(up ? b.cents : -b.cents) / Number(most)) * 100));
        return (
          <li key={b.key} className="border-b border-line py-1.5">
            <div className="flex justify-between gap-2">
              <span>{b.name}</span>
              <b className="num" style={{ color: up ? "var(--forest)" : "var(--barn)" }}>
                {up ? "+" : ""}
                {dollars(b.cents)}
              </b>
            </div>
            <div className="mt-1 h-2.5 rounded" style={{ width: `${width}%`, background: up ? "var(--forest)" : "var(--barn)" }} />
          </li>
        );
      })}
      <li className="flex justify-between py-1.5">
        <span>{nowLabel}</span>
        <b className="num">{dollars(w.net)}</b>
      </li>
    </ul>
  );
}
