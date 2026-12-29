// The ten-week trend on two landscape Letter pages, in black and white: the
// six graphs, then the numbers with each week's flags and the notes. The
// graphs are the page's own shapes (lib/calc/tenWeeksChart.ts).

import { headlines, tenGraphs, underGraphs, type Shape, type Tone } from "../calc/tenWeeksChart";
import { FREEZER_VALUE, HOW_IT_ADDS, killText, rowFlags, signed, subtitle, tenths, type TenWeeks } from "../calc/tenWeeks";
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
    else if (s.t === "dot") p.page.drawCircle({ x: x0 + s.x, y: Y(s.y), size: s.r, color: TONE[s.fill], borderColor: TONE[s.stroke], borderWidth: 1.3 });
    else {
      const w = p.width(s.s, s.size, s.bold);
      p.text(s.s, x0 + s.x - (s.anchor === "end" ? w : s.anchor === "middle" ? w / 2 : 0), top + s.y - s.size * 0.8, { size: s.size, bold: s.bold, color: TONE[s.tone] });
    }
  }
}

const COLS = [
  { label: "INV#", w: 46, right: false },
  { label: "Kill date", w: 56, right: false },
  { label: "Lambs", w: 40, right: true },
  { label: "Avg carcass", w: 56, right: true },
  { label: "Income", w: 70, right: true },
  { label: "Expenses", w: 70, right: true },
  { label: "Freezer change", w: 70, right: true },
  { label: "Net", w: 70, right: true },
  { label: "Net per lamb", w: 58, right: true },
  { label: "Mohawk", w: 62, right: true },
  { label: "Mohawk/lamb", w: 58, right: true },
  { label: "Freezer value", w: 64, right: true },
];

export async function tenWeeksPdf(t: TenWeeks, today: string): Promise<{ bytes: Uint8Array; pages: { doc: string; text: string[] }[]; end: number; limit: number }> {
  const p = await PdfWriter.create("Ten-week trend");
  p.startDoc("Ten-week trend");
  const newPage = (title: string) => {
    p.addPage(true);
    p.text(title, p.left, p.y, { size: 17, bold: true });
    p.text(`Printed ${longDate(today)}, ${today.slice(0, 4)}`, p.left, p.y + 6, { size: 8.5, color: GREY, align: "right", width: p.inner });
    p.y += 23;
    p.write(subtitle(t), { size: 9.5, gap: 5 });
  };

  // Page 1: the headline numbers, then the graphs, two across and three down.
  newPage("Ten-week trend");
  if (!t.rows.length) return { bytes: await p.save(), pages: p.pages, end: p.y, limit: p.bottom };
  const heads = headlines(t);
  const hw = p.inner / heads.length;
  p.rule(p.left, p.y, p.right, 0.5, GREY);
  heads.forEach((h, i) => {
    const x = p.left + hw * i;
    p.text(h.label, x, p.y + 5, { size: 8, color: GREY });
    p.text(h.value, x, p.y + 15, { size: 14, bold: true });
    p.text(h.note, x + p.width(h.value, 14, true) + 5, p.y + 20, { size: 8, color: GREY });
  });
  p.y += 34;
  p.rule(p.left, p.y, p.right, 0.5, GREY);
  p.y += 7;
  const under = underGraphs(t).flatMap((n) => p.wrap(n, p.inner, 7.5));
  const star = under.length ? under.length * 9.5 + 3 : 0;
  const GAP = 22;
  const gw = (p.inner - GAP) / 2;
  const rowH = (p.bottom - star - p.y) / 3;
  const top = p.y;
  tenGraphs(t).forEach((g, i) => {
    const x = p.left + (i % 2) * (gw + GAP);
    const y = top + Math.floor(i / 2) * rowH;
    p.text(g.title, x, y, { size: 9.5, bold: true });
    let lx = x + p.width(g.title, 9.5, true) + 8;
    const word = (s: string) => {
      p.text(s, lx, y + 1.5, { size: 7.5, color: GREY });
      lx += p.width(s, 7.5) + 9;
    };
    if (g.key === "money") {
      p.rect(lx, y + 1, 7, 7, { fill: TONE.income });
      lx += 10;
      word("Income");
      p.rect(lx, y + 1, 7, 7, { fill: WHITE, border: BLACK });
      lx += 10;
      word("Expenses");
      p.rule(lx, y + 5, lx + 13, 1.8);
      lx += 16;
      word("Net");
    } else word(g.about);
    draw(p, g.shapes(gw, rowH - 24, 7), x, y + 12);
  });
  p.y = p.bottom - star;
  under.forEach((l, i) => p.text(l, p.left, p.y + 2 + i * 9.5, { size: 7.5 }));

  // Page 2: the numbers. The words get smaller only if ten busy weeks need it.
  newPage("Ten-week trend: the numbers");
  const R = 8.5;
  const lineH = 13;
  const fit = [8, 7.5, 7, 6.5, 6, 5.5, 5].map((s) => {
    const flags = t.rows.map((r) => (rowFlags(r).length ? p.wrap(`Check: ${rowFlags(r).join("; ")}`, p.inner - 12, s) : []));
    const notes = [HOW_IT_ADDS, FREEZER_VALUE, ...t.notes].map((n) => p.wrap(n, p.inner, s));
    return { s, flags, notes, h: 12 + t.rows.length * (lineH + 2) + (flags.flat().length + notes.flat().length) * s * 1.2 + 3 * (lineH + 1) + 6 };
  });
  const f = fit.find((x) => p.y + x.h <= p.bottom) ?? fit[fit.length - 1];

  const xs = COLS.map((_, i) => p.left + COLS.slice(0, i).reduce((s, c) => s + c.w, 0));
  const cells = (vals: string[], bold: (i: number) => boolean, size = R) =>
    vals.forEach((v, i) => p.text(v, xs[i] + 2, p.y + 2, { size, bold: bold(i), align: COLS[i].right ? "right" : "left", width: COLS[i].w - 4 }));
  cells(COLS.map((c) => c.label), () => true, 7.5);
  p.y += 12;
  p.rule(p.left, p.y, p.right, 1);
  const dash = (v: bigint | null, f2: (v: bigint) => string) => (v == null ? "Missing" : f2(v));
  t.rows.forEach((r, i) => {
    const minus = r.net != null && r.net < BigInt(0);
    if (minus) p.rect(xs[7], p.y + 0.5, COLS[7].w + COLS[8].w, lineH - 1, { fill: rgb(0.87, 0.87, 0.87) });
    cells(
      [
        r.label, killText(r.killDates), String(r.lambs), dash(r.avgCarcass, tenths), money(r.income), dash(r.expense, money), signed(r.freezer),
        r.net == null ? "Not yet" : signed(r.net), r.netPerLamb == null ? "" : signed(r.netPerLamb), dash(r.mohawk, money), r.mohawkPerLamb == null ? "" : money(r.mohawkPerLamb), money(r.freezerValue),
      ],
      (c) => c === 0 || (minus && (c === 7 || c === 8)),
    );
    p.y += lineH;
    for (const l of f.flags[i]) {
      p.text(l, p.left + 10, p.y, { size: f.s });
      p.y += f.s * 1.2;
    }
    p.y += 2;
    p.rule(p.left, p.y, p.right, 0.25, GREY);
  });
  p.rule(p.left, p.y, p.right, 1);
  const a = t.average;
  const word = t.incomplete ? "incomplete" : "";
  if (a) {
    cells(["Total", word, String(t.total.lambs), "", money(t.total.income), money(t.total.expense), signed(t.total.freezer), signed(t.total.net), "", money(t.mohawk.total), "", ""], () => true);
    p.y += lineH + 1;
    cells(["Average", word, tenths(a.lambs), dash(a.avgCarcass, tenths), money(a.income), money(a.expense), signed(a.freezer), signed(a.net), a.netPerLamb == null ? "" : signed(a.netPerLamb), "", t.mohawk.perLamb == null ? "" : money(t.mohawk.perLamb), ""], () => true);
    p.y += lineH + 1;
  }
  p.text("In the freezer now", xs[8], p.y + 2, { size: R, bold: true });
  p.text(money(t.freezerNow), xs[11] + 2, p.y + 2, { size: R, bold: true, align: "right", width: COLS[11].w - 4 });
  p.y += lineH + 1;
  p.rule(p.left, p.y, p.right, 1);
  p.y += 5;
  for (const n of f.notes)
    for (const l of n) {
      p.text(l, p.left, p.y, { size: f.s });
      p.y += f.s * 1.2;
    }
  return { bytes: await p.save(), pages: p.pages, end: p.y, limit: p.bottom };
}
