// A small layout helper over pdf-lib for the shipping document PDFs (12/8/26,
// stage B): US Letter pages, text measured from the top of the page, wrapping,
// tables that carry on to a new page with their headings, and "Page 1 of 2"
// on every page of a document. Standard Helvetica, so no font files.
//
// Every string drawn is also kept per page (`pages`), so tests can read what a
// PDF says (for example, that no page but an invoice shows a price).

import {
  PDFDocument,
  PDFOperator,
  PDFOperatorNames as Op,
  StandardFonts,
  concatTransformationMatrix,
  degrees,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setFillingColor,
  type PDFFont,
  type PDFPage,
  type PDFRef,
  type RGB,
} from "pdf-lib";
import { CLOVER_PATH, CLOVER_SIZE, CLOVER_TEAL } from "../brand/clover";

export const IN = 72;
export const LETTER = { w: 8.5 * IN, h: 11 * IN } as const;

export type Align = "left" | "right" | "center";
export type TextOpts = { size?: number; bold?: boolean; color?: RGB; align?: Align; width?: number };

export const BLACK = rgb(0, 0, 0);
export const GREY = rgb(0.4, 0.4, 0.4);
export const LIGHT = rgb(0.85, 0.85, 0.85);
export const WHITE = rgb(1, 1, 1);

/** "#3B5E27" as a pdf-lib color; dark green when it isn't a color. */
export function hex(color: string | null | undefined): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(color ?? "");
  if (!m) return rgb(0x3b / 255, 0x5e / 255, 0x27 / 255);
  const n = parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** Characters Helvetica can't draw, as near as it gets. */
const SWAP: Record<string, string> = { "→": ">", "←": "<", "✓": "x", "≥": ">=", "≤": "<=", " ": " ", "\t": " " };

export type PageText = { doc: string; text: string[] };

export type Column = { label: string; width: number; align?: Align };
/** A table cell: text (wrapped to the column), or lines of it. */
export type Cell = string | string[];
export type Row = { cells: Cell[]; bold?: boolean; size?: number; shade?: boolean; rule?: boolean };

export class PdfWriter {
  readonly doc: PDFDocument;
  private readonly reg: PDFFont;
  private readonly bld: PDFFont;
  page!: PDFPage;
  /** The page's size in points. */
  w: number = LETTER.w;
  h: number = LETTER.h;
  readonly margin = 0.5 * IN;
  /** The cursor, in points from the top of the page. */
  y = 0;
  readonly pages: PageText[] = [];
  private markRef: PDFRef | null = null;
  private docLabel = "";
  private docStart = 0;

  private constructor(doc: PDFDocument, reg: PDFFont, bld: PDFFont) {
    this.doc = doc;
    this.reg = reg;
    this.bld = bld;
  }

  static async create(title: string): Promise<PdfWriter> {
    const doc = await PDFDocument.create();
    doc.setTitle(title);
    doc.setCreator("Umpqua Valley Lamb");
    doc.setProducer("Umpqua Valley Lamb orders app");
    return new PdfWriter(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold));
  }

  /** Start a document: its pages get "<label> · Page 1 of n" at the foot. */
  startDoc(label: string) {
    this.endDoc();
    this.docLabel = label;
    this.docStart = this.pages.length;
  }

  /** Number the pages of the document just drawn. */
  endDoc() {
    if (!this.docLabel) return;
    const all = this.doc.getPages();
    const mine = all.slice(this.docStart);
    mine.forEach((p, i) => {
      const { width } = p.getSize();
      const t = this.safe(`${this.docLabel} · Page ${i + 1} of ${mine.length}`, this.reg);
      p.drawText(t, { x: width - this.margin - this.reg.widthOfTextAtSize(t, 8), y: 0.3 * IN, size: 8, font: this.reg, color: GREY });
      this.pages[this.docStart + i].text.push(t);
    });
    this.docLabel = "";
  }

  addPage(landscape = false) {
    const size: [number, number] = landscape ? [LETTER.h, LETTER.w] : [LETTER.w, LETTER.h];
    this.page = this.doc.addPage(size);
    this.w = size[0];
    this.h = size[1];
    this.y = this.margin;
    this.pages.push({ doc: this.docLabel, text: [] });
  }

  /** The bottom the content may reach (room left for the page number). */
  get bottom() {
    return this.h - 0.55 * IN;
  }
  get left() {
    return this.margin;
  }
  get right() {
    return this.w - this.margin;
  }
  get inner() {
    return this.w - 2 * this.margin;
  }

  font(bold?: boolean) {
    return bold ? this.bld : this.reg;
  }

  /** The text, with anything the font can't draw swapped or dropped. */
  safe(s: string, font: PDFFont): string {
    let out = "";
    for (const ch of s.replace(/\r/g, "")) {
      const c = SWAP[ch] ?? ch;
      try {
        font.encodeText(c);
        out += c;
      } catch {
        out += "?";
      }
    }
    return out;
  }

  width(s: string, size: number, bold?: boolean) {
    const f = this.font(bold);
    return f.widthOfTextAtSize(this.safe(s, f), size);
  }

  /** Split text into lines no wider than `width` (newlines kept). */
  wrap(s: string, width: number, size: number, bold?: boolean): string[] {
    const out: string[] = [];
    for (const para of s.split("\n")) {
      const words = para.split(/ +/);
      let line = "";
      for (const word of words) {
        const next = line ? `${line} ${word}` : word;
        if (!line || this.width(next, size, bold) <= width) {
          line = next;
          continue;
        }
        out.push(line);
        line = word;
      }
      // A word wider than the line: cut it.
      while (this.width(line, size, bold) > width && line.length > 1) {
        let n = line.length - 1;
        while (n > 1 && this.width(line.slice(0, n), size, bold) > width) n--;
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
      out.push(line);
    }
    return out;
  }

  /** Draw one line of text with its top at `top` (points from the top). */
  text(s: string, x: number, top: number, o: TextOpts = {}) {
    const size = o.size ?? 10;
    const f = this.font(o.bold);
    const t = this.safe(s, f);
    if (!t) return;
    const w = f.widthOfTextAtSize(t, size);
    const box = o.width ?? 0;
    const at = o.align === "right" ? x + box - w : o.align === "center" ? x + (box - w) / 2 : x;
    this.page.drawText(t, { x: at, y: this.h - top - size * 0.8, size, font: f, color: o.color ?? BLACK });
    this.pages[this.pages.length - 1].text.push(t);
  }

  /** Wrapped text from `top`; returns the height used. */
  para(s: string, x: number, top: number, width: number, o: TextOpts = {}): number {
    const size = o.size ?? 10;
    const lines = this.wrap(s, width, size, o.bold);
    lines.forEach((l, i) => this.text(l, x, top + i * size * 1.25, { ...o, width }));
    return lines.length * size * 1.25;
  }

  /** Lines of text at the cursor, moving it down. */
  write(s: string, o: TextOpts & { x?: number; gap?: number } = {}) {
    const x = o.x ?? this.left;
    this.y += this.para(s, x, this.y, o.width ?? this.right - x, o) + (o.gap ?? 0);
  }

  rule(x1: number, top: number, x2: number, thickness = 0.75, color: RGB = BLACK) {
    this.page.drawLine({ start: { x: x1, y: this.h - top }, end: { x: x2, y: this.h - top }, thickness, color });
  }

  rect(x: number, top: number, w: number, h: number, o: { fill?: RGB; border?: RGB; thickness?: number } = {}) {
    this.page.drawRectangle({
      x,
      y: this.h - top - h,
      width: w,
      height: h,
      color: o.fill,
      borderColor: o.border,
      borderWidth: o.border ? (o.thickness ?? 0.75) : 0,
    });
  }

  /** The clover mark, `size` points across. Its shape is stored once in the file, however many pages show it. */
  mark(x: number, top: number, size: number) {
    if (!this.markRef) {
      const ops = [setFillingColor(hex(CLOVER_TEAL))];
      const names = { M: Op.MoveTo, L: Op.LineTo, C: Op.AppendBezierCurve, Z: Op.ClosePath } as const;
      for (const [, c, nums] of CLOVER_PATH.matchAll(/([MLCZ])([^MLCZ]*)/g))
        ops.push(PDFOperator.of(names[c as keyof typeof names], nums.match(/-?\d+/g) ?? []));
      // Even-odd fill, so the white parts stay open.
      ops.push(PDFOperator.of(Op.FillEvenOdd));
      this.markRef = this.doc.context.register(this.doc.context.formXObject(ops, { BBox: [0, 0, CLOVER_SIZE, CLOVER_SIZE] }));
    }
    const name = this.page.node.newXObject("Clover", this.markRef);
    const k = size / CLOVER_SIZE;
    this.page.pushOperators(
      pushGraphicsState(),
      // The shape is measured from the top left; a PDF page from the bottom left.
      concatTransformationMatrix(k, 0, 0, -k, x, this.h - top),
      drawObject(name),
      popGraphicsState(),
    );
  }

  /** A word across the page, light (DRAFT, VOID). */
  watermark(word: string) {
    const f = this.bld;
    const size = 110;
    const w = f.widthOfTextAtSize(word, size);
    const a = Math.PI / 6;
    this.page.drawText(word, {
      x: this.w / 2 - (w / 2) * Math.cos(a) + (size / 3) * Math.sin(a),
      y: this.h / 2 - (w / 2) * Math.sin(a) - (size / 3) * Math.cos(a),
      size,
      font: f,
      color: rgb(0.88, 0.88, 0.88),
      rotate: degrees(30),
    });
    this.pages[this.pages.length - 1].text.push(word);
  }

  /** Room for `h` more points on this page, or a new page (then `onNew` draws its heading). */
  need(h: number, onNew?: () => void) {
    if (this.y + h <= this.bottom) return;
    this.addPage(this.w > this.h);
    onNew?.();
  }

  /**
   * A table at the cursor. Column widths are fractions of the line, or points
   * when over 1. Rows wrap within their cells; a row never splits. On a new
   * page, `onNew` draws the page heading, then the column headings again.
   */
  table(cols: Column[], rows: Row[], o: { size?: number; onNew?: () => void; head?: boolean } = {}) {
    const size = o.size ?? 9.5;
    const pad = 3;
    const total = cols.reduce((s, c) => s + c.width, 0);
    const widths = cols.map((c) => (total <= 1.0001 ? c.width * this.inner : c.width));
    const xs = widths.map((_, i) => this.left + widths.slice(0, i).reduce((s, w) => s + w, 0));
    const head = () => {
      if (o.head === false) return;
      const h = size * 1.25 + pad * 2;
      cols.forEach((c, i) => this.text(c.label, xs[i] + pad, this.y + pad, { size: size - 0.5, bold: true, align: c.align, width: widths[i] - pad * 2 }));
      this.y += h;
      this.rule(this.left, this.y, this.right, 1);
    };
    head();
    for (const r of rows) {
      const rs = r.size ?? size;
      const lines = r.cells.map((c, i) => (Array.isArray(c) ? c : this.wrap(c, widths[i] - pad * 2, rs, r.bold)));
      const h = Math.max(1, ...lines.map((l) => l.length)) * rs * 1.25 + pad * 2;
      if (this.y + h > this.bottom) {
        this.addPage(this.w > this.h);
        o.onNew?.();
        head();
      }
      if (r.shade) this.rect(this.left, this.y, this.inner, h, { fill: rgb(0.94, 0.94, 0.94) });
      lines.forEach((ls, i) =>
        ls.forEach((l, j) => this.text(l, xs[i] + pad, this.y + pad + j * rs * 1.25, { size: rs, bold: r.bold, align: cols[i].align, width: widths[i] - pad * 2 })),
      );
      this.y += h;
      if (r.rule !== false) this.rule(this.left, this.y, this.right, 0.25, LIGHT);
    }
  }

  async save(): Promise<Uint8Array> {
    this.endDoc();
    return this.doc.save();
  }
}
