// The ten-week trend on one US Letter page, in black and white: the two
// charts, the table with each week's flags under it, and the notes. The table
// and notes are measured first; the charts take the room that's left.

import { moneyChart, carcassChart, type Shape, type Tone } from "../calc/tenWeeksChart";
import { HOW_IT_ADDS, killText, rowFlags, signed, subtitle, tenths, type TenWeeks } from "../calc/tenWeeks";
import { money } from "../calc/pnlTrends";
import { longDate } from "../dates";
import { BLACK, GREY, LIGHT, PdfWriter, WHITE } from "./layout";
import { rgb, type RGB } from "pdf-lib";

const TONE: Record<Tone, RGB> = { ink: BLACK, soft: GREY, grid: LIGHT, income: rgb(0.45, 0.45, 0.45), paper: WHITE };

function draw(p: PdfWriter, shapes: Shape[], x0: number, top: number) {
  const Y = (y: number) => p.h - top - y;
  for (const s of shapes) {
    if (s.t === "rect") p.rect(x0 + s.x, top + s.y, s.w, s.h, { fill: TONE[s.fill], border: s.stroke ? TONE[s.stroke] : undefined, thickness: 0.9 });
    else if (s.t === "line")
      s.pts.slice(1).forEach((b, i) => p.page.drawLine({ start: { x: x0 + s.pts[i][0], y: Y(s.pts[i][1]) }, end: { x: x0 + b[0], y: Y(b[1]) }, thickness: s.width, color: TONE[s.stroke] }));
    else if (s.t === "dot") p.page.drawCircle({ x: x0 + s.x, y: Y(s.y), size: s.r, color: TONE[s.fill], borderColor: TONE[s.stroke], borderWidth: 1.4 });
    else {
      const w = p.width(s.s, s.size, s.bold);
      p.text(s.s, x0 + s.x - (s.anchor === "end" ? w : s.anchor === "middle" ? w / 2 : 0), top + s.y - s.size * 0.8, { size: s.size, bold: s.bold, color: TONE[s.tone] });
    }
  }
}

const COLS = [
  { label: "INV#", w: 50, right: false },
  { label: "Kill date", w: 54, right: false },
  { label: "Lambs", w: 42, right: true },
  { label: "Avg carcass", w: 60, right: true },
  { label: "Income", w: 72, right: true },
  { label: "Expenses", w: 72, right: true },
  { label: "Freezer change", w: 72, right: true },
  { label: "Net", w: 68, right: true },
  { label: "Net per lamb", w: 50, right: true },
];

export async function tenWeeksPdf(t: TenWeeks, today: string): Promise<{ bytes: Uint8Array; pages: { doc: string; text: string[] }[]; end: number; limit: number }> {
  const p = await PdfWriter.create("Ten-week trend");
  p.startDoc("Ten-week trend");
  p.addPage();
  p.text("Ten-week trend", p.left, p.y, { size: 17, bold: true });
  p.text(`Printed ${longDate(today)}, ${today.slice(0, 4)}`, p.left, p.y + 6, { size: 8.5, color: GREY, align: "right", width: p.inner });
  p.y += 23;
  p.write(subtitle(t), { size: 9.5, gap: 5 });
  if (!t.rows.length) return { bytes: await p.save(), pages: p.pages, end: p.y, limit: p.bottom };

  // Measure the words under the charts, smaller only if ten busy weeks need it.
  const R = 8.5;
  const rowH = 13;
  const fit = [7.5, 7, 6.5, 6, 5.5].map((s) => {
    const flags = t.rows.map((r) => (rowFlags(r).length ? p.wrap(`Check: ${rowFlags(r).join("; ")}`, p.inner - 12, s) : []));
    const notes = [HOW_IT_ADDS, ...t.notes].map((n) => p.wrap(n, p.inner, s));
    const h = 24 + t.rows.length * (rowH + 2) + (flags.flat().length + notes.flat().length) * s * 1.2 + 34 + 16;
    return { s, flags, notes, h };
  });
  const room = p.bottom - p.y;
  const f = fit.find((x) => room - x.h >= 255) ?? fit[fit.length - 1];
  const charts = Math.min(330, Math.max(180, room - f.h));
  const smallH = Math.round((charts - 34) * 0.29);
  const bigH = charts - 34 - smallH;

  // Legend, then the charts.
  let lx = p.left;
  const word = (s: string, bold = false) => {
    p.text(s, lx, p.y, { size: 8.5, bold });
    lx += p.width(s, 8.5, bold) + 12;
  };
  word("Income, expenses and net", true);
  p.rect(lx, p.y, 8, 8, { fill: TONE.income });
  lx += 11;
  word("Income");
  p.rect(lx, p.y, 8, 8, { fill: WHITE, border: BLACK });
  lx += 11;
  word("Expenses");
  p.rule(lx, p.y + 4, lx + 14, 2);
  lx += 17;
  word("Net");
  p.y += 12;
  draw(p, moneyChart(t.rows, p.inner, bigH, 8), p.left, p.y);
  p.y += bigH + 6;
  p.text("Average carcass weight (lb). The scale doesn't start at 0.", p.left, p.y, { size: 8.5, bold: true });
  p.y += 10;
  draw(p, carcassChart(t.rows, p.inner, smallH, 8), p.left, p.y);
  p.y += smallH + 6;

  const xs = COLS.map((_, i) => p.left + COLS.slice(0, i).reduce((s, c) => s + c.w, 0));
  const cells = (vals: string[], bold: (i: number) => boolean, size = R) =>
    vals.forEach((v, i) => p.text(v, xs[i] + 2, p.y + 2, { size, bold: bold(i), align: COLS[i].right ? "right" : "left", width: COLS[i].w - 4 }));
  cells(COLS.map((c) => c.label), () => true, 7.5);
  p.y += 12;
  p.rule(p.left, p.y, p.right, 1);
  const dash = (v: bigint | null, f2: (v: bigint) => string) => (v == null ? "Missing" : f2(v));
  t.rows.forEach((r, i) => {
    const minus = r.net != null && r.net < BigInt(0);
    if (minus) p.rect(xs[7], p.y + 0.5, COLS[7].w + COLS[8].w, rowH - 1, { fill: rgb(0.87, 0.87, 0.87) });
    cells(
      [r.label, killText(r.killDates), String(r.lambs), dash(r.avgCarcass, tenths), money(r.income), dash(r.expense, money), signed(r.freezer), r.net == null ? "Not yet" : signed(r.net), r.netPerLamb == null ? "" : signed(r.netPerLamb)],
      (c) => c === 0 || (minus && c >= 7),
    );
    p.y += rowH;
    for (const l of f.flags[i]) {
      p.text(l, p.left + 10, p.y, { size: f.s });
      p.y += f.s * 1.2;
    }
    p.y += 2;
    p.rule(p.left, p.y, p.right, 0.25, GREY);
  });
  if (t.average) {
    p.rule(p.left, p.y, p.right, 1);
    cells(["Total", t.incomplete ? "incomplete" : "", String(t.total.lambs), "", money(t.total.income), money(t.total.expense), signed(t.total.freezer), signed(t.total.net), ""], () => true);
    p.y += rowH + 1;
    const a = t.average;
    cells(["Average", t.incomplete ? "incomplete" : "", tenths(a.lambs), dash(a.avgCarcass, tenths), money(a.income), money(a.expense), signed(a.freezer), signed(a.net), a.netPerLamb == null ? "" : signed(a.netPerLamb)], () => true);
    p.y += rowH + 1;
    p.rule(p.left, p.y, p.right, 1);
  }
  p.y += 5;
  for (const n of f.notes)
    for (const l of n) {
      p.text(l, p.left, p.y, { size: f.s });
      p.y += f.s * 1.2;
    }
  return { bytes: await p.save(), pages: p.pages, end: p.y, limit: p.bottom };
}
