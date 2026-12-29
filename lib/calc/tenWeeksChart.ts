// The ten-week trend's two charts as plain shapes, so the page (SVG) and the
// PDF draw exactly the same picture. Made for black and white: income is a
// solid bar, expenses an outlined one, net a black line with white dots, and
// each week's net is written under its bars.

import { dollars } from "./pnlTrends";
import { ticks } from "./pnlTrendsView";
import { tenths, type TenRow } from "./tenWeeks";

/** Ink: words and lines. Soft: axis words. Grid: faint rules. Income: the solid bar. Paper: the background. */
export type Tone = "ink" | "soft" | "grid" | "income" | "paper";
export type Shape =
  | { t: "rect"; x: number; y: number; w: number; h: number; fill: Tone; stroke?: Tone }
  | { t: "line"; pts: [number, number][]; stroke: Tone; width: number }
  | { t: "dot"; x: number; y: number; r: number; fill: Tone; stroke: Tone }
  | { t: "text"; x: number; y: number; s: string; size: number; tone: Tone; anchor: "start" | "middle" | "end"; bold?: boolean };

const num = (c: bigint) => Number(c) / 100;
const signedDollars = (c: bigint) => `${c > BigInt(0) ? "+" : ""}${dollars(c)}`;

/** Lines through runs of weeks that have a value (a week without one leaves a gap). */
function runs(pts: ([number, number] | null)[]): [number, number][][] {
  const out: [number, number][][] = [];
  let cur: [number, number][] = [];
  for (const p of [...pts, null]) {
    if (p) cur.push(p);
    else if (cur.length) {
      out.push(cur);
      cur = [];
    }
  }
  return out;
}

const LEFT = 54;
const RIGHT = 6;

/** Income and expenses as bars, net as a line, one dollar scale. `h` includes the words under it. */
export function moneyChart(rows: TenRow[], W: number, H: number, size: number): Shape[] {
  const out: Shape[] = [];
  const top = size;
  const bottom = H - size * 3.2;
  const vals = rows.flatMap((r) => [num(r.income), r.expense == null ? 0 : num(r.expense), r.net == null ? 0 : num(r.net)]);
  const t = ticks(Math.min(0, ...vals), Math.max(1, ...vals));
  const lo = t[0];
  const hi = t[t.length - 1];
  const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  const col = (W - LEFT - RIGHT) / Math.max(1, rows.length);
  const x = (i: number) => LEFT + col * (i + 0.5);
  for (const v of t) {
    out.push({ t: "line", pts: [[LEFT, y(v)], [W - RIGHT, y(v)]], stroke: v === 0 ? "ink" : "grid", width: v === 0 ? 1 : 0.6 });
    out.push({ t: "text", x: LEFT - 5, y: y(v) + size * 0.35, s: dollars(BigInt(Math.round(v * 100))), size, tone: "soft", anchor: "end" });
  }
  const bw = Math.min(col * 0.34, 24);
  rows.forEach((r, i) => {
    const bar = (v: number, left: number, fill: Tone, stroke?: Tone) => out.push({ t: "rect", x: left, y: Math.min(y(v), y(0)), w: bw, h: Math.abs(y(v) - y(0)), fill, stroke });
    bar(num(r.income), x(i) - bw - 1, "income");
    if (r.expense != null) bar(num(r.expense), x(i) + 1, "paper", "ink");
    out.push({ t: "text", x: x(i), y: bottom + size * 1.35, s: r.label, size, tone: "ink", anchor: "middle" });
    out.push({ t: "text", x: x(i), y: bottom + size * 2.65, s: r.net == null ? "no net yet" : signedDollars(r.net), size, tone: "ink", anchor: "middle", bold: r.net != null && r.net < BigInt(0) });
  });
  const pts = rows.map((r, i): [number, number] | null => (r.net == null ? null : [x(i), y(num(r.net))]));
  const lines = runs(pts);
  // A paper edge around the line, so it reads on top of the solid bars.
  for (const l of lines) out.push({ t: "line", pts: l, stroke: "paper", width: 5 });
  for (const l of lines) out.push({ t: "line", pts: l, stroke: "ink", width: 2 });
  for (const p of pts) if (p) out.push({ t: "dot", x: p[0], y: p[1], r: 3.4, fill: "paper", stroke: "ink" });
  out.push({ t: "text", x: LEFT - 5, y: bottom + size * 2.65, s: "Net", size, tone: "soft", anchor: "end" });
  return out;
}

/** Average carcass weight, with each week's number on it. The scale fits the weights and doesn't start at 0. */
export function carcassChart(rows: TenRow[], W: number, H: number, size: number): Shape[] {
  const out: Shape[] = [];
  const top = size * 2;
  const bottom = H - size * 1.9;
  const vals = rows.filter((r) => r.avgCarcass != null).map((r) => Number(r.avgCarcass) / 10);
  const lo = Math.min(...vals) - 1;
  const hi = Math.max(...vals) + 1;
  const col = (W - LEFT - RIGHT) / Math.max(1, rows.length);
  const x = (i: number) => LEFT + col * (i + 0.5);
  const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  out.push({ t: "line", pts: [[LEFT, bottom], [W - RIGHT, bottom]], stroke: "grid", width: 0.6 });
  const pts = rows.map((r, i): [number, number] | null => (r.avgCarcass == null ? null : [x(i), y(Number(r.avgCarcass) / 10)]));
  for (const l of runs(pts)) out.push({ t: "line", pts: l, stroke: "ink", width: 2 });
  rows.forEach((r, i) => {
    const p = pts[i];
    if (p) {
      out.push({ t: "dot", x: p[0], y: p[1], r: 3.4, fill: "paper", stroke: "ink" });
      out.push({ t: "text", x: p[0], y: p[1] - size * 0.75, s: tenths(r.avgCarcass!), size, tone: "ink", anchor: "middle" });
    } else out.push({ t: "text", x: x(i), y: (top + bottom) / 2, s: "missing", size, tone: "soft", anchor: "middle" });
    out.push({ t: "text", x: x(i), y: bottom + size * 1.35, s: r.label, size, tone: "ink", anchor: "middle" });
  });
  return out;
}
