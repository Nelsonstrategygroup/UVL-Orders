// The check-off sheet (Lucas, 12/22/26; SPEC 31): one landscape page listing
// every case of one chain (PCC) on a route by its net weight. A column per
// store, grouped by pallet, a tick box beside each weight. Plymouth ticks each
// case against the weight on its label. No product, box ID, lot or price.
//
// It has to read clearly in black and white: the pallets are split by heavy
// lines, not color, and nothing is smaller than 9 pt. A sheet that can't fit
// carries on to a second page under the same headings: more cases first, then
// (over MAX_COLUMNS stores) more stores.

import { rgb } from "pdf-lib";
import { lbNumber, type CheckOffColumn, type CheckOffDoc, type CheckOffGroup } from "../calc/shippingDocs";
import { shortDate } from "../dates";
import type { ShipContext } from "../db/shippingDocs";
import { BLACK, hex, type PdfWriter, WHITE } from "./layout";

/** Stores across one page: more would push the text under 9 pt. */
export const MAX_COLUMNS = 18;

const TINT = rgb(0.925, 0.945, 0.895);
const EMPTY = rgb(0.89, 0.89, 0.89);
const TOTAL = rgb(0.88, 0.87, 0.81);
const LINE = rgb(0.5, 0.5, 0.5);
const NAMES_H = 38;
const FOOT_ROW = 18;
/** Under the grid: the PCC total, notes, checked by. One Notes line less when it's tight. */
const SIGN_H = 86;
const NOTE_H = 18;
const ROW_MAX = 18;
const ROW_MIN = 13;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "PCC check-off sheet - Inv 3006". */
export const checkOffTitle = (doc: CheckOffDoc, inv: string | null) => `${doc.chain} check-off sheet - Inv ${inv ?? "____"}`;

/** "Umpqua Valley Lamb · Ship Tue 12/8/26 · Deliver Sat 12/12/26 · Heritage > Peterson > Plymouth Poultry". */
export const checkOffFacts = (doc: CheckOffDoc, company: string) =>
  [company, `Ship ${shortDate(doc.shipDate)}`, `Deliver ${doc.deliveryDates.map(shortDate).join(", ") || "________"}`, doc.stops.map((s) => s.name).join(" > ")].join("  ·  ");

export const CHECK_OFF_HELP = "Net weight (lb) of each case. Tick each case as you find it.";

/** The band over a pallet's stores: its name, what's on it, and what isn't listed. */
export function groupWords(g: CheckOffGroup, doc: CheckOffDoc) {
  return {
    name: g.palletId ? `PALLET ${g.n} of ${g.of}` : `NOT ON A ${doc.routeName.toUpperCase()} PALLET`,
    facts: [plural(g.columns.length, "store"), plural(g.cases, "box", "boxes"), `${lbNumber(g.lb)} lb`],
    other: g.otherCases ? `(+ ${plural(g.otherCases, `non-${doc.chain} case`)} not listed)` : "",
  };
}

export const totalWords = (doc: CheckOffDoc) => `${doc.chain} total: ${plural(doc.cases, "case")} · ${lbNumber(doc.lb)} lb on ${plural(doc.pallets, "pallet")}`;

type Slice = { group: CheckOffGroup; columns: CheckOffColumn[] };

/** The groups cut into pages of at most MAX_COLUMNS stores. */
function columnPages(groups: CheckOffGroup[]): Slice[][] {
  const pages: Slice[][] = [[]];
  let room = MAX_COLUMNS;
  for (const g of groups)
    for (let i = 0; i < g.columns.length; ) {
      if (!room) {
        pages.push([]);
        room = MAX_COLUMNS;
      }
      const columns = g.columns.slice(i, i + room);
      pages[pages.length - 1].push({ group: g, columns });
      i += columns.length;
      room -= columns.length;
    }
  return pages;
}

export function drawCheckOff(p: PdfWriter, doc: CheckOffDoc, ctx: ShipContext) {
  const title = checkOffTitle(doc, ctx.inv);
  p.startDoc(title);
  const pages = columnPages(doc.groups);
  pages.forEach((slices, i) => new Grid(p, doc, ctx, title, slices).draw(i === pages.length - 1));
}

class Grid {
  private readonly cols: CheckOffColumn[];
  private readonly numW: number;
  private readonly colW: number;

  constructor(
    private p: PdfWriter,
    private doc: CheckOffDoc,
    private ctx: ShipContext,
    private title: string,
    private slices: Slice[],
  ) {
    this.cols = slices.flatMap((s) => s.columns);
    // Letter landscape, less the margins.
    const inner = 11 * 72 - 2 * p.margin;
    this.numW = this.cols.length > 16 ? 38 : 42;
    // Few stores: columns no wider than they need, so a weight stays by its box.
    this.colW = Math.min(90, (inner - this.numW) / this.cols.length);
  }

  /** The size, or 9 pt when it's too wide for the column at that size. */
  private fit(s: string, size: number, width: number, bold = false) {
    return this.p.width(s, size, bold) <= width ? size : 9;
  }

  private x(i: number) {
    return this.p.left + this.numW + i * this.colW;
  }

  /** The band's lines. A pallet with one or two stores is narrow: each fact gets its own line. */
  private band(s: Slice) {
    const p = this.p;
    const width = s.columns.length * this.colW - 6;
    const w = groupWords(s.group, this.doc);
    const lines = (t: string, size: number, bold = false) => p.wrap(t, width, size, bold).map((text) => ({ text, size, bold }));
    const one = w.facts.join(" · ");
    return [
      ...lines(w.name, p.width(w.name, 12, true) <= width ? 12 : 9, true),
      ...(p.width(one, 9.5) <= width ? lines(one, 9.5) : w.facts.flatMap((f) => lines(f, 9))),
      ...(w.other ? lines(w.other, 9) : []),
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
    const bands = this.slices.map((s) => this.band(s));
    const height = (b: { size: number }[]) => b.reduce((t, l) => t + l.size * 1.18, 0);
    const bandH = Math.max(...bands.map(height)) + 9;
    let i = 0;
    this.slices.forEach((s, k) => {
      const w = s.columns.length * this.colW;
      p.rect(this.x(i), top, w, bandH, { fill: hex(null) });
      let y = top + 5;
      for (const l of bands[k]) {
        p.text(l.text, this.x(i), y, { size: l.size, bold: l.bold, color: WHITE, align: "center", width: w });
        y += l.size * 1.18;
      }
      i += s.columns.length;
    });
    const names = top + bandH;
    this.cols.forEach((c, j) => {
      this.shade(j, names, NAMES_H);
      p.text(c.storeNumber, this.x(j), names + 3, { size: 14, bold: true, align: "center", width: this.colW });
      // A little room at the sides, unless one word needs it all.
      p.wrap(c.store, Math.max(this.colW - 4, ...c.store.split(" ").map((t) => p.width(t, 9))), 9)
        .slice(0, 2)
        .forEach((l, n) => p.text(l, this.x(j), names + 18 + n * 9.5, { size: 9, align: "center", width: this.colW }));
    });
    p.text("Case", p.left, names + NAMES_H - 14, { size: 9, bold: true, align: "center", width: this.numW });
    p.y = names + NAMES_H;
    return top;
  }

  /** Every other store has a light background, to read down. */
  private shade(j: number, top: number, h: number) {
    if (j % 2 === 0) this.p.rect(this.x(j), top, this.colW, h, { fill: TINT });
  }

  private row(r: number, h: number, first: boolean) {
    const p = this.p;
    const y = p.y;
    const mid = (size: number) => y + (h - size) / 2 + size * 0.1;
    p.text(String(r + 1), p.left, mid(9), { size: 9, bold: (r + 1) % 5 === 0, align: "center", width: this.numW });
    this.cols.forEach((c, j) => {
      const x = this.x(j);
      if (r >= c.weights.length) return p.rect(x, y, this.colW, h, { fill: EMPTY });
      this.shade(j, y, h);
      // The box and the weight together, in the middle of a wide column.
      const pad = Math.max(2.5, (this.colW - 42) / 2);
      p.rect(x + pad, y + (h - 8.6) / 2, 8.6, 8.6, { fill: WHITE, border: BLACK, thickness: 1.1 });
      const lb = c.weights[r];
      if (lb == null) return p.rule(x + pad + 12, y + h - 4, x + this.colW - pad, 0.8);
      const s = lbNumber(lb);
      p.text(s, x, mid(9.5), { size: this.fit(s, 9.5, this.colW - 2 * pad - 10), align: "right", width: this.colW - pad });
    });
    // A darker line after every 5 cases, for counting.
    if (!first) p.rule(p.left, y, this.right, r % 5 === 0 ? 1.3 : 0.4, r % 5 === 0 ? BLACK : LINE);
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
    ["Boxes", "lb", "All here"].forEach((t, i) => p.text(t, p.left, y + i * FOOT_ROW + 5, { size: 9, bold: true, align: "center", width: this.numW }));
    this.cols.forEach((c, j) => {
      const x = this.x(j);
      const lb = lbNumber(c.lb);
      p.text(String(c.weights.length), x, y + 4.5, { size: 11, bold: true, align: "center", width: this.colW });
      p.text(lb, x, y + FOOT_ROW + 4.5, { size: this.fit(lb, 10, this.colW - 3, true), bold: true, align: "center", width: this.colW });
      p.rect(x + this.colW / 2 - 5.5, y + 2 * FOOT_ROW + 3.5, 11, 11, { fill: WHITE, border: BLACK, thickness: 1.3 });
    });
    p.rule(p.left, y, this.right, 1.8);
    p.rule(p.left, y + FOOT_ROW, this.right, 0.5, LINE);
    p.rule(p.left, y + 2 * FOOT_ROW, this.right, 0.8);
    p.y = y + 3 * FOOT_ROW;
  }

  /** The lines down the page: thin between stores, heavy between pallets, and the frame. */
  private lines(top: number, names: number) {
    const p = this.p;
    const down = (x: number, from: number, w: number, color = BLACK) => p.page.drawLine({ start: { x, y: p.h - from }, end: { x, y: p.h - p.y }, thickness: w, color });
    for (let j = 1; j < this.cols.length; j++) down(this.x(j), names, 0.4, LINE);
    let i = 0;
    for (const s of this.slices) {
      down(this.x(i), top, 2.2);
      i += s.columns.length;
    }
    p.rule(p.left, names + NAMES_H, this.right, 1.3);
    p.rect(p.left, top, this.right - p.left, p.y - top, { border: BLACK, thickness: 1.8 });
  }

  /** The chain's total and the blanks to fill in. */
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
      if (fits) this.totals();
      this.lines(top, names);
      if (fits) {
        if (last) this.sign(noteLines);
        return;
      }
      p.text("More cases on the next page", p.left, p.y + 4, { size: 9.5, bold: true, align: "right", width: p.inner });
      top = this.head(true);
    }
  }
}
