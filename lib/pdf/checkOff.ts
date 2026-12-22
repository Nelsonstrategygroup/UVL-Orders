// The check-off sheet (Lucas, 12/22/26; SPEC 31): one landscape page listing
// every case on a route's pallets by its net weight, whoever it's for: what
// the distributor receives. A column per store, grouped by pallet. Plymouth
// crosses off each case against the weight on its label. No product, box ID,
// lot or price. Every other row is shaded, with no tick box or row number, to
// keep it uncrowded.
//
// It has to read clearly in black and white: the pallets are split by heavy
// lines, not color, and nothing is smaller than 9 pt. A sheet that can't fit
// carries on to a second page under the same headings: more cases first, then
// more stores.

import { rgb } from "pdf-lib";
import { lbNumber, type CheckOffColumn, type CheckOffDoc, type CheckOffGroup } from "../calc/shippingDocs";
import { shortDate } from "../dates";
import type { ShipContext } from "../db/shippingDocs";
import { BLACK, hex, type PdfWriter, WHITE } from "./layout";

const TINT = rgb(0.925, 0.945, 0.895);
const EMPTY = rgb(0.89, 0.89, 0.89);
const TOTAL = rgb(0.88, 0.87, 0.81);
const LINE = rgb(0.5, 0.5, 0.5);
/** Left of the grid: only the names of the three rows under it. */
const LABEL_W = 40;
const NAMES_H = 48;
/** The narrowest column: "PALLET" over a pallet with one store. */
const MIN_COL = 34.5;
/** The widest: with few stores, columns no wider than they need. */
const MAX_COL = 90;
const FOOT_ROW = 18;
/** Under the grid: the total, notes, checked by. One Notes line less when it's tight. */
const SIGN_H = 86;
const NOTE_H = 18;
const ROW_MAX = 18;
const ROW_MIN = 12.5;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "Check-off sheet - Inv 3006". */
export const checkOffTitle = (inv: string | null) => `Check-off sheet - Inv ${inv ?? "____"}`;

/** "Umpqua Valley Lamb · Ship Tue 12/8/26 · Deliver Sat 12/12/26 · Heritage > Peterson > Plymouth Poultry". */
export const checkOffFacts = (doc: CheckOffDoc, company: string) =>
  [company, `Ship ${shortDate(doc.shipDate)}`, `Deliver ${doc.deliveryDates.map(shortDate).join(", ") || "________"}`, doc.stops.map((s) => s.name).join(" > ")].join("  ·  ");

export const CHECK_OFF_HELP = "Net weight (lb) of each case. Cross off each case as you find it.";

/** The band over a pallet's stores: its name and what's on it. */
export function groupWords(g: CheckOffGroup, doc: CheckOffDoc) {
  return {
    name: g.palletId ? `PALLET ${g.n} of ${g.of}` : `NOT ON A ${doc.routeName.toUpperCase()} PALLET`,
    facts: [plural(g.columns.length, "store"), plural(g.cases, "box", "boxes"), `${lbNumber(g.lb)} lb`],
  };
}

export const totalWords = (doc: CheckOffDoc) => `Total: ${plural(doc.cases, "case")} · ${lbNumber(doc.lb)} lb on ${plural(doc.pallets, "pallet")}`;

type Slice = { group: CheckOffGroup; columns: CheckOffColumn[] };

/** The width a store needs: its longest word at 9 pt, or a total. */
const need = (p: PdfWriter, c: CheckOffColumn) => Math.min(MAX_COL, Math.max(MIN_COL, ...c.store.split(" ").map((t) => p.width(t, 9) + 2), p.width(lbNumber(c.lb), 9, true) + 3));

/** The groups cut into pages whose stores fit across. */
function columnPages(p: PdfWriter, groups: CheckOffGroup[]): Slice[][] {
  const pages: Slice[][] = [[]];
  const across = 11 * 72 - 2 * p.margin - LABEL_W;
  let room = across;
  for (const group of groups)
    group.columns.forEach((c, i) => {
      const w = need(p, c);
      const full = w > room;
      if (full) {
        pages.push([]);
        room = across;
      }
      room -= w;
      const page = pages[pages.length - 1];
      if (full || i === 0) page.push({ group, columns: [c] });
      else page[page.length - 1].columns.push(c);
    });
  return pages;
}

export function drawCheckOff(p: PdfWriter, doc: CheckOffDoc, ctx: ShipContext) {
  const title = checkOffTitle(ctx.inv);
  p.startDoc(title);
  const pages = columnPages(p, doc.groups);
  pages.forEach((slices, i) => new Grid(p, doc, ctx, title, slices).draw(i === pages.length - 1));
}

class Grid {
  private readonly cols: CheckOffColumn[];
  /** Each store's width, and where each starts (one more: the right edge). */
  private readonly ws: number[];
  private readonly xs: number[];

  constructor(
    private p: PdfWriter,
    private doc: CheckOffDoc,
    private ctx: ShipContext,
    private title: string,
    private slices: Slice[],
  ) {
    this.cols = slices.flatMap((s) => s.columns);
    // Letter landscape, less the margins: each store gets what it needs, and an even share of what's left.
    const across = 11 * 72 - 2 * p.margin - LABEL_W;
    const needs = this.cols.map((c) => need(p, c));
    const spare = (across - needs.reduce((a, b) => a + b, 0)) / needs.length;
    const even = across / needs.length;
    // All the same width when every name allows it.
    this.ws = needs.every((n) => n <= even) ? needs.map(() => Math.min(MAX_COL, even)) : needs.map((n) => Math.min(MAX_COL, n + spare));
    this.xs = this.ws.reduce((xs, w) => [...xs, xs[xs.length - 1] + w], [p.left + LABEL_W]);
  }

  /** The size, or 9 pt when it's too wide for the column at that size. */
  private fit(s: string, size: number, width: number, bold = false) {
    return this.p.width(s, size, bold) <= width ? size : 9;
  }

  private x(i: number) {
    return this.xs[i];
  }

  /** The band's lines. A pallet with one or two stores is narrow: each fact gets its own line. */
  private band(s: Slice, w0: number) {
    const p = this.p;
    const width = w0 - 6;
    const w = groupWords(s.group, this.doc);
    const lines = (t: string, size: number, bold = false) => p.wrap(t, width, size, bold).map((text) => ({ text, size, bold }));
    const one = w.facts.join(" · ");
    return [
      ...lines(w.name, p.width(w.name, 12, true) <= width ? 12 : 9, true),
      ...(p.width(one, 9.5) <= width ? lines(one, 9.5) : w.facts.flatMap((f) => lines(f, 9))),
    ];
  }

  /** The page heading, pallet bands and store names. Leaves the cursor at the first row. */
  private head(more: boolean): number {
    const p = this.p;
    p.addPage(true);
    p.text(this.title, p.left, 26, { size: 18, bold: true });
    if (more) p.text("Continued", p.left, 30, { size: 12, bold: true, align: "right", width: p.inner });
    const facts = checkOffFacts(this.doc, this.ctx.company);
    p.text(facts, p.left, 49, { size: this.fit(facts, 9.5, p.inner) });
    p.text(CHECK_OFF_HELP, p.left, 62, { size: 9.5, bold: true });
    const top = 78;
    let at = 0;
    const spans = this.slices.map((s) => {
      const x = this.x(at);
      at += s.columns.length;
      return { x, w: this.x(at) - x };
    });
    const bands = this.slices.map((s, k) => this.band(s, spans[k].w));
    const height = (b: { size: number }[]) => b.reduce((t, l) => t + l.size * 1.18, 0);
    const bandH = Math.max(...bands.map(height)) + 9;
    spans.forEach(({ x, w }, k) => {
      p.rect(x, top, w, bandH, { fill: hex(null) });
      let y = top + 5;
      for (const l of bands[k]) {
        p.text(l.text, x, y, { size: l.size, bold: l.bold, color: WHITE, align: "center", width: w });
        y += l.size * 1.18;
      }
    });
    const names = top + bandH;
    this.cols.forEach((c, j) => {
      const x = this.x(j);
      const w = this.ws[j];
      const longest = (size: number, bold: boolean) => Math.max(...c.store.split(" ").map((t) => p.width(t, size, bold)));
      if (!c.storeNumber) {
        // A store with no number: its name, as large as it fits.
        const size = [12, 11, 10, 9].find((s) => longest(s, true) <= w - 2) ?? 9;
        const bold = longest(size, true) <= w - 2;
        const lines = p.wrap(c.store, Math.max(w - 3, longest(size, bold)), size, bold).slice(0, 4);
        const y = names + (NAMES_H - lines.length * size * 1.1) / 2;
        lines.forEach((l, n) => p.text(l, x, y + n * size * 1.1, { size, bold, align: "center", width: w }));
        return;
      }
      p.text(c.chain, x, names + 3, { size: 9, align: "center", width: w });
      p.text(c.storeNumber, x, names + 13, { size: 14, bold: true, align: "center", width: w });
      // A little room at the sides, unless one word needs it all.
      p.wrap(c.store, Math.max(w - 4, longest(9, false)), 9)
        .slice(0, 2)
        .forEach((l, n) => p.text(l, x, names + 28 + n * 9.5, { size: 9, align: "center", width: w }));
    });
    p.y = names + NAMES_H;
    return top;
  }

  private row(r: number, h: number, first: boolean) {
    const p = this.p;
    const y = p.y;
    this.cols.forEach((c, j) => {
      const x = this.x(j);
      const w = this.ws[j];
      if (r >= c.weights.length) return p.rect(x, y, w, h, { fill: EMPTY });
      // Every other row is shaded, to read across and keep the weights apart.
      if (r % 2) p.rect(x, y, w, h, { fill: TINT });
      const lb = c.weights[r];
      if (lb == null) return p.rule(x + w / 2 - 14, y + h - 4, x + w / 2 + 14, 0.8);
      const s = lbNumber(lb);
      const size = this.fit(s, 10.5, w - 4);
      // In the middle of the column, with the decimal points in line: 9.95 under 39.95.
      const right = Math.min(w - 2, (w + Math.max(p.width("00.00", size), p.width(s, size))) / 2);
      p.text(s, x, y + (h - size) / 2 + size * 0.1, { size, align: "right", width: right });
    });
    if (!first) p.rule(this.x(0), y, this.right, 0.4, LINE);
    p.y += h;
  }

  private get right() {
    return this.x(this.cols.length);
  }

  /** Boxes, lb, All here. */
  private totals() {
    const p = this.p;
    const y = p.y;
    p.rect(p.left, y, this.right - p.left, 2 * FOOT_ROW, { fill: TOTAL });
    ["Boxes", "lb", "All here"].forEach((t, i) => p.text(t, p.left, y + i * FOOT_ROW + 5, { size: 9, bold: true, align: "center", width: LABEL_W }));
    this.cols.forEach((c, j) => {
      const x = this.x(j);
      const w = this.ws[j];
      const lb = lbNumber(c.lb);
      p.text(String(c.weights.length), x, y + 4.5, { size: 11, bold: true, align: "center", width: w });
      p.text(lb, x, y + FOOT_ROW + 4.5, { size: this.fit(lb, 10, w - 3, true), bold: true, align: "center", width: w });
      p.rect(x + w / 2 - 5.5, y + 2 * FOOT_ROW + 3.5, 11, 11, { fill: WHITE, border: BLACK, thickness: 1.3 });
    });
    p.rule(p.left, y, this.right, 1.8);
    p.rule(p.left, y + FOOT_ROW, this.right, 0.5, LINE);
    p.rule(p.left, y + 2 * FOOT_ROW, this.right, 0.8);
    p.y = y + 3 * FOOT_ROW;
  }

  /** The lines down the page: thin between stores, heavy between pallets, and the frame. */
  private lines(top: number, names: number, gridEnd: number) {
    const p = this.p;
    const down = (x: number, from: number, w: number, color = BLACK) => p.page.drawLine({ start: { x, y: p.h - from }, end: { x, y: p.h - p.y }, thickness: w, color });
    for (let j = 1; j < this.cols.length; j++) down(this.x(j), names, 0.4, LINE);
    let i = 0;
    for (const s of this.slices) {
      down(this.x(i), top, 2.2);
      i += s.columns.length;
    }
    p.rule(this.x(0), names + NAMES_H, this.right, 1.3);
    p.rect(this.x(0), top, this.right - this.x(0), p.y - top, { border: BLACK, thickness: 1.8 });
    // The row names under the grid have their own frame.
    if (p.y > gridEnd) p.rect(p.left, gridEnd, LABEL_W, p.y - gridEnd, { border: BLACK, thickness: 1.8 });
  }

  /** The total and the blanks to fill in. */
  private sign(noteLines: number) {
    const p = this.p;
    const blank = (label: string, x: number, to: number, y: number) => {
      p.text(label, x, y, { size: 9.5 });
      p.rule(x + p.width(label, 9.5) + 5, y + 10, to, 0.8);
    };
    let y = p.y + 9;
    p.text(totalWords(this.doc), p.left, y, { size: 13, bold: true });
    blank("Cases counted", p.left + 395, p.left + 520, y + 3);
    blank("Missing / extra", p.left + 530, p.right, y + 3);
    y += 25;
    blank("Notes", p.left, p.right, y);
    for (let i = 1; i < noteLines; i++) p.rule(p.left, y + 10 + i * NOTE_H, p.right, 0.8);
    y += 22 + (noteLines - 1) * NOTE_H;
    blank("Checked by", p.left, p.left + 250, y);
    blank("Date / time", p.left + 265, p.left + 470, y);
    const c = this.ctx.contacts.find((x) => x.phone);
    if (c) p.text(`UVL contact: ${[c.name, c.phone].filter(Boolean).join(" ")}`, p.left + 485, y, { size: 9.5 });
    else blank("UVL contact", p.left + 485, p.right, y);
    p.y = y + 12;
  }

  draw(last: boolean) {
    const p = this.p;
    const rows = Math.max(...this.cols.map((c) => c.weights.length));
    const foot = 3 * FOOT_ROW + (last ? SIGN_H : 0);
    let done = 0;
    let top = this.head(false);
    for (;;) {
      const names = p.y - NAMES_H;
      const left = rows - done;
      const room = p.bottom - p.y;
      // All that's left, with the totals: rows as tall as fit, giving up a Notes line first.
      const noteLines = last && (room - foot) / left < ROW_MIN + 1 ? 1 : 2;
      const h = Math.min(ROW_MAX, (room - foot + (2 - noteLines) * (last ? NOTE_H : 0)) / left);
      const fits = h >= ROW_MIN;
      // Else fill this page, keeping a few cases to go with the totals on the next.
      const n = fits ? left : Math.max(1, Math.min(Math.floor((room - 16) / 16), left - 3));
      for (let i = 0; i < n; i++) this.row(done + i, fits ? h : 16, i === 0);
      done += n;
      const gridEnd = p.y;
      if (fits) this.totals();
      this.lines(top, names, gridEnd);
      if (fits) {
        if (last) this.sign(noteLines);
        return;
      }
      p.text("More cases on the next page", p.left, p.y + 4, { size: 9.5, bold: true, align: "right", width: p.inner });
      top = this.head(true);
    }
  }
}
