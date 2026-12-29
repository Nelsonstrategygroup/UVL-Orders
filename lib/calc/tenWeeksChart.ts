// The ten-week trend's six graphs as plain shapes, so the page (SVG) and the
// PDF draw exactly the same picture. Made for black and white: solid and
// outlined bars, black lines with white dots, and the number written on each
// week. Amounts are short here ("$12.3k"); the numbers page has every cent.

import { dollars, money } from "./pnlTrends";
import { ticks } from "./pnlTrendsView";
import { signed, tenths, willChange, type TenRow, type TenWeeks } from "./tenWeeks";

/** Ink: words and lines. Soft: axis words. Grid: faint rules. Income: the solid bar. Paper: the background. */
export type Tone = "ink" | "soft" | "grid" | "income" | "paper";
export type Shape =
  | { t: "rect"; x: number; y: number; w: number; h: number; fill: Tone; stroke?: Tone }
  | { t: "line"; pts: [number, number][]; stroke: Tone; width: number }
  | { t: "dot"; x: number; y: number; r: number; fill: Tone; stroke: Tone }
  | { t: "text"; x: number; y: number; s: string; size: number; tone: Tone; anchor: "start" | "middle" | "end"; bold?: boolean };

export type Graph = {
  key: "money" | "perlamb" | "carcass" | "mohawk" | "change" | "value";
  title: string;
  /** A few plain words beside the title. */
  about: string;
  shapes: (W: number, H: number, size: number) => Shape[];
  /** One per column, for pointing at it. */
  tips: string[];
};

const ZERO = BigInt(0);
const num = (c: bigint) => Number(c) / 100;

/** "$640", "$12.3k", "$173k": short enough to sit on a bar. */
export function short(c: bigint): string {
  const a = Math.abs(num(c));
  if (a < 999.5) return dollars(c);
  const k = a / 1000;
  return `${c < ZERO ? "-" : ""}$${k < 99.95 ? k.toFixed(1).replace(/\.0$/, "") : Math.round(k)}k`;
}

/** Room at the left for the scale and the captions. */
export const leftRoom = (size: number) => size * 4.6;
export const RIGHT_ROOM = 4;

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

const columns = (n: number, W: number, size: number) => {
  const left = leftRoom(size);
  const col = (W - left - RIGHT_ROOM) / Math.max(1, n);
  return { left, col, x: (i: number) => left + col * (i + 0.5) };
};

/** Income and expenses as bars, net as a line, one dollar scale. */
function moneyChart(rows: TenRow[], W: number, H: number, size: number): Shape[] {
  const out: Shape[] = [];
  const top = size;
  const bottom = H - size * 3;
  const vals = rows.flatMap((r) => [num(r.income), r.expense == null ? 0 : num(r.expense), r.net == null ? 0 : num(r.net)]);
  const t = ticks(Math.min(0, ...vals), Math.max(1, ...vals));
  const lo = t[0];
  const hi = t[t.length - 1];
  const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  const { left, col, x } = columns(rows.length, W, size);
  for (const v of t) {
    out.push({ t: "line", pts: [[left, y(v)], [W - RIGHT_ROOM, y(v)]], stroke: v === 0 ? "ink" : "grid", width: v === 0 ? 1 : 0.6 });
    out.push({ t: "text", x: left - 4, y: y(v) + size * 0.35, s: short(BigInt(Math.round(v * 100))), size, tone: "soft", anchor: "end" });
  }
  const bw = Math.min(col * 0.36, 24);
  rows.forEach((r, i) => {
    const bar = (v: number, at: number, fill: Tone, stroke?: Tone) => out.push({ t: "rect", x: at, y: Math.min(y(v), y(0)), w: bw, h: Math.abs(y(v) - y(0)), fill, stroke });
    bar(num(r.income), x(i) - bw - 0.7, "income");
    if (r.expense != null) bar(num(r.expense), x(i) + 0.7, "paper", "ink");
    out.push({ t: "text", x: x(i), y: bottom + size * 1.35, s: name(r), size, tone: "ink", anchor: "middle" });
    out.push({ t: "text", x: x(i), y: bottom + size * 2.6, s: r.net == null ? "no net" : short(r.net), size, tone: "ink", anchor: "middle", bold: r.net != null && r.net < ZERO });
  });
  const pts = rows.map((r, i): [number, number] | null => (r.net == null ? null : [x(i), y(num(r.net))]));
  const lines = runs(pts);
  // A paper edge around the line, so it reads on top of the solid bars.
  for (const l of lines) out.push({ t: "line", pts: l, stroke: "paper", width: 4.5 });
  for (const l of lines) out.push({ t: "line", pts: l, stroke: "ink", width: 1.8 });
  for (const p of pts) if (p) out.push({ t: "dot", x: p[0], y: p[1], r: 2.8, fill: "paper", stroke: "ink" });
  out.push({ t: "text", x: left - 4, y: bottom + size * 2.6, s: "Net", size, tone: "soft", anchor: "end" });
  return out;
}

/** A week whose numbers will change gets a star. */
const name = (r: TenRow) => `${r.label}${willChange(r) ? "*" : ""}`;

/** Average carcass weight as a line. The scale fits the weights and doesn't start at 0. */
function carcassChart(rows: TenRow[], W: number, H: number, size: number): Shape[] {
  const out: Shape[] = [];
  const top = size * 2.2;
  const bottom = H - size * 3;
  const vals = rows.filter((r) => r.avgCarcass != null).map((r) => Number(r.avgCarcass) / 10);
  // Room under the lowest point for a number below it.
  const lo = Math.min(...vals) - 1 - (Math.max(...vals) - Math.min(...vals)) * 0.2;
  const hi = Math.max(...vals) + 0.5;
  const { left, x } = columns(rows.length, W, size);
  const y = (v: number) => bottom - ((v - lo) / (hi - lo)) * (bottom - top);
  out.push({ t: "line", pts: [[left, bottom], [W - RIGHT_ROOM, bottom]], stroke: "grid", width: 0.6 });
  const pts = rows.map((r, i): [number, number] | null => (r.avgCarcass == null ? null : [x(i), y(Number(r.avgCarcass) / 10)]));
  for (const l of runs(pts)) out.push({ t: "line", pts: l, stroke: "ink", width: 1.8 });
  rows.forEach((r, i) => {
    const p = pts[i];
    if (p) {
      // Under the point where the line climbs away from it, so the line never crosses the number.
      const near = [pts[i - 1], pts[i + 1]].filter((q) => q != null);
      const under = near.reduce((s, q) => s + (p[1] - q[1]), 0) > size;
      out.push({ t: "dot", x: p[0], y: p[1], r: 2.8, fill: "paper", stroke: "ink" });
      out.push({ t: "text", x: p[0], y: under ? p[1] + size * 1.6 : p[1] - size * 0.8, s: tenths(r.avgCarcass!), size, tone: "ink", anchor: "middle" });
    } else out.push({ t: "text", x: x(i), y: (top + bottom) / 2, s: "missing", size, tone: "soft", anchor: "middle" });
    out.push({ t: "text", x: x(i), y: bottom + size * 1.35, s: r.label, size, tone: "ink", anchor: "middle" });
    out.push({ t: "text", x: x(i), y: bottom + size * 2.6, s: String(r.lambs), size, tone: "ink", anchor: "middle" });
  });
  out.push({ t: "text", x: left - 4, y: bottom + size * 2.6, s: "Lambs", size, tone: "soft", anchor: "end" });
  return out;
}

type Bar = { label: string; value: bigint | null; under?: string; open?: boolean };

/** One bar a week from a zero line, the amount on each. `caption` names the second row of words. */
function barChart(bars: Bar[], W: number, H: number, size: number, caption?: string): Shape[] {
  const out: Shape[] = [];
  const vals = bars.map((b) => (b.value == null ? 0 : num(b.value)));
  const hi = Math.max(0, ...vals);
  const lo = Math.min(0, ...vals);
  const top = size * 1.8;
  const words = H - size * (caption ? 3 : 1.8);
  // Room under a minus bar for its amount.
  const bottom = words - (lo < 0 ? size * 1.5 : 0);
  const y = (v: number) => bottom - ((v - lo) / (hi - lo || 1)) * (bottom - top);
  const { left, col, x } = columns(bars.length, W, size);
  const bw = Math.min(col * 0.62, 38);
  bars.forEach((b, i) => {
    const v = vals[i];
    if (b.value == null) out.push({ t: "text", x: x(i), y: y(0) - size * 0.5, s: "missing", size, tone: "soft", anchor: "middle" });
    else {
      if (v !== 0) out.push({ t: "rect", x: x(i) - bw / 2, y: Math.min(y(v), y(0)), w: bw, h: Math.abs(y(v) - y(0)), fill: b.open || v < 0 ? "paper" : "income", stroke: b.open || v < 0 ? "ink" : undefined });
      out.push({ t: "text", x: x(i), y: v < 0 ? y(v) + size * 1.15 : y(v) - size * 0.45, s: short(b.value), size, tone: "ink", anchor: "middle", bold: v < 0 });
    }
    out.push({ t: "text", x: x(i), y: words + size * 1.35, s: b.label, size, tone: "ink", anchor: "middle" });
    if (caption && b.under) out.push({ t: "text", x: x(i), y: words + size * 2.6, s: b.under, size, tone: "ink", anchor: "middle" });
  });
  out.push({ t: "line", pts: [[left, y(0)], [W - RIGHT_ROOM, y(0)]], stroke: "ink", width: 1 });
  if (caption) out.push({ t: "text", x: left - 4, y: words + size * 2.6, s: caption, size, tone: "soft", anchor: "end" });
  return out;
}

/** The words under the graphs. */
export const underGraphs = (t: TenWeeks) => [...(t.incomplete ? [STAR] : []), ...(t.stockNote ? [t.stockNote] : [])];
const STAR = "* Something is missing in that week, so its net will change. See the numbers for what.";

/** The six graphs, in the order they're shown. */
export function tenGraphs(t: TenWeeks): Graph[] {
  const { rows } = t;
  const tip = (f: (r: TenRow) => string) => rows.map((r) => `INV# ${r.label}: ${f(r)}`);
  return [
    {
      key: "money",
      title: "Income, expenses and net",
      about: "",
      shapes: (W, H, s) => moneyChart(rows, W, H, s),
      tips: tip((r) => `income ${money(r.income)}, expenses ${r.expense == null ? "missing" : money(r.expense)}, net ${r.net == null ? "not yet" : signed(r.net)}`),
    },
    {
      key: "perlamb",
      title: "Net per lamb",
      about: "Profit or loss on each lamb",
      shapes: (W, H, s) => barChart(rows.map((r) => ({ label: name(r), value: r.netPerLamb })), W, H, s),
      tips: tip((r) => (r.netPerLamb == null ? "no net yet" : `${signed(r.netPerLamb)} a lamb`)),
    },
    {
      key: "carcass",
      title: "Average carcass weight (lb)",
      about: "The scale doesn't start at 0",
      shapes: (W, H, s) => carcassChart(rows, W, H, s),
      tips: tip((r) => (r.avgCarcass == null ? "carcass weights missing" : `${tenths(r.avgCarcass)} lb average, ${r.lambs} lambs`)),
    },
    {
      key: "mohawk",
      title: "Mohawk charges",
      about: "The week's charge, and what it is per lamb",
      shapes: (W, H, s) => barChart(rows.map((r) => ({ label: r.label, value: r.mohawk, under: r.mohawkPerLamb == null ? "" : money(r.mohawkPerLamb) })), W, H, s, "Per lamb"),
      tips: tip((r) => (r.mohawk == null ? "Mohawk cost not entered" : `${money(r.mohawk)}${r.mohawkPerLamb == null ? "" : `, ${money(r.mohawkPerLamb)} a lamb`}`)),
    },
    {
      key: "change",
      title: "Freezer change",
      about: "Put in less taken out",
      shapes: (W, H, s) => barChart(rows.map((r) => ({ label: r.label, value: r.freezer })), W, H, s),
      tips: tip((r) => signed(r.freezer)),
    },
    {
      key: "value",
      title: "Freezer value",
      about: "At the end of each week, and now",
      shapes: (W, H, s) => barChart([...rows.map((r) => ({ label: r.label, value: r.freezerValue })), { label: "Now", value: t.freezerNow, open: true }], W, H, s),
      tips: [...tip((r) => `${money(r.freezerValue)} in the freezer`), `In the freezer now: ${money(t.freezerNow)}`],
    },
  ];
}

/** The four headline numbers over the graphs. */
export function headlines(t: TenWeeks): { label: string; value: string; note: string }[] {
  const n = t.rows.length;
  return [
    { label: "In the freezer now", value: money(t.freezerNow), note: "at 90% of the sale price" },
    { label: `Net, ${n === 1 ? "1 week" : `${n} weeks`}`, value: signed(t.total.net), note: t.incomplete ? "incomplete" : "" },
    { label: "Average carcass", value: t.average?.avgCarcass == null ? "None yet" : `${tenths(t.average.avgCarcass)} lb`, note: "" },
    { label: "Mohawk per lamb", value: t.mohawk.perLamb == null ? "None yet" : money(t.mohawk.perLamb), note: t.mohawk.weeks < n ? `from ${t.mohawk.weeks} of ${n} weeks` : "" },
  ];
}
