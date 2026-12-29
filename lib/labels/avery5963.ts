// Box labels on Avery 5963 sheets (change request 10/23/26): 4" x 2", ten
// per US Letter sheet, 2 columns x 5 rows. The PDF is drawn here, at exact
// sizes, so browser scaling can't shift it (print at Actual size / 100%).
// Positions are numbered 1 to 10, left to right, top to bottom.

import { cmyk, PDFDocument, rgb, StandardFonts, type Color, type PDFFont, type PDFPage } from "pdf-lib";
import { invLabel } from "@/lib/weekInv";
import { FROM_FREEZER } from "@/lib/calc/fromFreezer";

const IN = 72; // points per inch
export const PAGE = { w: 8.5 * IN, h: 11 * IN };
export const SHEET = {
  top: 0.5,
  left: 0.15625,
  labelW: 4,
  labelH: 2,
  gapX: 0.1875,
  cols: 2,
  rows: 5,
  /** Space inside each label, all round. */
  padding: 0.18,
} as const;
export const PER_SHEET = SHEET.cols * SHEET.rows;

/** Printer offset in inches (My account), added to every label. */
export type Offset = { x: number; y: number };

/**
 * Where a position (1 to 10) is on the page, in PDF points from the bottom
 * left corner, after the printer offset (+x right, +y down).
 */
export function slotBox(slot: number, offset: Offset = { x: 0, y: 0 }): { x: number; y: number; w: number; h: number } {
  const i = slot - 1;
  const col = i % SHEET.cols;
  const row = Math.floor(i / SHEET.cols);
  const left = (SHEET.left + col * (SHEET.labelW + SHEET.gapX) + offset.x) * IN;
  const top = (SHEET.top + row * SHEET.labelH + offset.y) * IN;
  return { x: left, y: PAGE.h - top - SHEET.labelH * IN, w: SHEET.labelW * IN, h: SHEET.labelH * IN };
}

/**
 * The sheet and position for each of `count` labels, starting at position
 * `start` (1 to 10) on the first sheet so a partly used sheet can be reused.
 */
export function placeLabels(count: number, start = 1): { page: number; slot: number }[] {
  const first = Math.min(Math.max(1, Math.floor(start)), PER_SHEET) - 1;
  return Array.from({ length: count }, (_, i) => {
    const n = first + i;
    return { page: Math.floor(n / PER_SHEET), slot: (n % PER_SHEET) + 1 };
  });
}

/**
 * A run of labels that starts on a sheet of its own: a category ("Legs") and how many labels it has.
 * `start`: the position its first label goes in (a partly used sheet; default 1). No name: no heading.
 */
export type SheetSection = { name: string; count: number; start?: number };

/** The small line in the top margin of a sheet: "Legs · page 1 of 3". */
export type SheetHeading = { page: number; name: string; pageNo: number; pageCount: number };

/**
 * Each section on sheets of its own (Kathy, 11/29/26): it starts at position
 * 1 of a new sheet, and the rest of its last sheet is left blank. Sections
 * with no labels are skipped. Returns where each label goes, in order, and
 * the heading for each sheet.
 */
export function placeSections(sections: SheetSection[]): { places: { page: number; slot: number }[]; headings: SheetHeading[]; blanks: number } {
  const places: { page: number; slot: number }[] = [];
  const headings: SheetHeading[] = [];
  let page = 0;
  let blanks = 0;
  for (const s of sections) {
    if (s.count <= 0) continue;
    const first = Math.min(Math.max(1, Math.floor(s.start ?? 1)), PER_SHEET) - 1;
    const pageCount = Math.ceil((first + s.count) / PER_SHEET);
    for (let i = 0; i < s.count; i++) places.push({ page: page + Math.floor((first + i) / PER_SHEET), slot: ((first + i) % PER_SHEET) + 1 });
    if (s.name) for (let n = 0; n < pageCount; n++) headings.push({ page: page + n, name: s.name, pageNo: n + 1, pageCount });
    blanks += pageCount * PER_SHEET - s.count - first;
    page += pageCount;
  }
  return { places, headings, blanks };
}

/** The heading's text and where it goes: in the top margin (0.5" on Avery 5963), above the first label, off every label. */
export function headingLine(h: SheetHeading, offset: Offset = { x: 0, y: 0 }): { text: string; x: number; y: number; size: number } {
  const size = 10;
  // Baseline 0.36" from the top edge: the text sits about 0.22" to 0.4" down, clear of the label below (0.5")
  // and of most printers' unprintable edge (about 0.17" to 0.25").
  return { text: `${h.name} · page ${h.pageNo} of ${h.pageCount}`, x: (SHEET.left + 0.1 + offset.x) * IN, y: PAGE.h - (0.36 + offset.y) * IN, size };
}

/** "14-20, 25" -> the label numbers 14 to 20 and 25. Ignores anything else. */
export function parseRange(text: string): Set<number> {
  const out = new Set<number>();
  for (const part of text.split(/[,\s]+/)) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    for (let n = Math.min(a, b); n <= Math.max(a, b) && n - Math.min(a, b) < 1000; n++) out.add(n);
  }
  return out;
}

/** What goes on one label. */
export type PrintLabel = {
  number: number;
  name: string;
  location: string;
  /** How many ("6", "10"), its unit ("packs", "lb", or "" for pieces), and the product's label name. */
  qty: string;
  unit: string;
  product: string;
  /** A piece product taken in pounds: "120 lb ordered", small under the product on box 1 (Lucas, 11/7/26). */
  ordered?: string;
  boxNo: number;
  boxCount: number;
  /** "MVM", "White", or "?" when the box size isn't worked out. */
  boxType: string;
  /** Packed together (Hearts, Livers, Kidneys): a blank for each, counts written in at Mohawk. */
  writeIn?: { name: string; ordered: string }[];
  /** The week's invoice number ("3001"), top right on every label; a blank to write in when the week has none. */
  inv?: string | null;
  /** The store's planned pallet (Pallets > Plan pallets), top left: "P3"; blank prints "P___" to write in. */
  pallet?: string | null;
  /**
   * Filled from the freezer (12/11/26): a blue product band. Since 12/13/26 also a light blue edge down
   * the left, a snowflake and PREVIOUSLY FROZEN on the bottom line, and which box to pull in the top middle.
   */
  fromFreezer?: boolean;
  /** "Pull 2629210156 · packed 10/19/26 · lot 111326": only what's known (12/13/26). */
  pull?: string;
  /** Not enough in the freezer: "Short: 4 racks not in freezer", in place of the pull line; the bottom line says NOT IN FREEZER. */
  short?: string;
};

// The standard PDF fonts only have Western characters: swap the common
// others, drop anything they can't draw.
function plain(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "");
}

// ---------------------------------------------------------------------------
// The label layout (change request 10/24/26). Worked out on its own, in points
// from the label's top left corner (y down), so tests can check where
// everything lands; drawLabel then paints it.
// ---------------------------------------------------------------------------

/** Text widths, from the fonts the PDF uses. */
export type Measure = { bold: (t: string, size: number) => number; regular: (t: string, size: number) => number };

export type Rect = { x: number; y: number; w: number; h: number };
export type TextLine = { text: string; x: number; y: number; size: number };

export type LabelLayout = {
  /** Customer and location, bold, one or two lines, sitting just above the rule. */
  dest: TextLine[];
  ruleY: number;
  /** Black box with the quantity (and its unit underneath, smaller); none on a write-in label. */
  qtyBox: Rect | null;
  qtyLines: TextLine[];
  /** Green band with the product name, one or two lines; none on a write-in label. */
  band: Rect | null;
  productLines: TextLine[];
  /** Write-in label: on the green band, a line for each organ: its name in white, what was ordered, then "Sent:" and a white box to write the count in. Also "(120 lb ordered)" under the product on a pounds order. */
  writeBoxes: Rect[];
  writeText: TextLine[];
  orderedText: TextLine[];
  /** Lines to write on: "Box ___ of ___" on a write-in label. */
  blanks: { x: number; y: number; w: number }[];
  /** "BOX 2 OF 3" in a red tag when there's more than one box; plain "Box 1 of 1" otherwise; "Box ___ of ___" on a write-in label. */
  boxTag: Rect | null;
  boxText: TextLine;
  boxMore: TextLine[];
  /** "label 14", small and gray, in the middle; on a freezer label after the snowflake mark, or left off when there's no room. */
  labelNo: (TextLine & { w: number }) | null;
  /** Freezer label (12/13/26): the snowflake (a circle, center and radius) and PREVIOUSLY FROZEN beside it, on the bottom line. */
  freezerMark?: { cx: number; cy: number; r: number; text: TextLine };
  /** Freezer label: which box to pull (or Short), small, in the top middle between the pallet and INV#. */
  pullLine?: TextLine & { bold: boolean };
  /** The rest of it ("packed 10/19/26 · lot 111326") on a second line, when it doesn't fit on one. */
  pullMore?: TextLine;
  /** Freezer label: the light blue edge down the left. */
  edge?: Rect;
  /** "INV# 3001" (or "INV# ______" to write in), bold, on its own in the top right corner (Lucas, 10/31/26). */
  inv: TextLine & { w: number };
  /** The store's planned pallet ("P3", or "P___" to write in), bold, top left (Lucas, 11/6/26), large since 12/22/26. */
  pallet: TextLine & { w: number };
  /** The box type in an outlined tag on the right; left off when the box type isn't known ("?"). */
  typeTag: Rect | null;
  typeText: TextLine | null;
};

const W = SHEET.labelW * IN; // 288
const H = SHEET.labelH * IN; // 144
const PAD = SHEET.padding * IN; // 12.96
const ASCENT = 0.718; // Helvetica cap height and descent, as a share of the size
const DESCENT = 0.207;
export const LAYOUT = {
  destMax: 22,
  destMin: 14,
  qtyW: 0.85 * IN,
  itemH: 0.66 * IN,
  bandGap: 0.07 * IN,
  productMax: 19,
  productMin: 11,
  tagH: 0.21 * IN,
  radius: 5,
  tagRadius: 4,
  /** The INV# in the top right corner: bold, readable at arm's length. */
  invSize: 12,
  /** The pallet number in the top left corner: as big as fits above a full size customer name. The blank is a little smaller, so its line clears the name. */
  palletSize: 28,
  palletBlankSize: 24,
  /** A customer name that can't sit under the pallet number on one line at this size goes beside it. */
  destUnderMin: 16,
  /** Write-in label: a taller green band, a line for each product: names up to 14 pt, "Sent:" and a white write-in box 0.95 in wide. */
  writeH: 0.86 * IN,
  writeMax: 14,
  writeMin: 9,
  writeBoxMaxW: 0.95 * IN,
  boxBlankW: 0.3 * IN,
} as const;

/** Greedy word wrap; null if a single word is wider than the line. */
function wrap(text: string, size: number, width: number, measure: (t: string, s: number) => number): string[] | null {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next, size) <= width) line = next;
    else {
      if (!line || measure(word, size) > width) return null;
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * The biggest size from `max` down that fits in at most `maxLines` lines,
 * wrapping before shrinking. Below `min` it keeps shrinking rather than cut
 * anything off.
 */
function fitLines(text: string, max: number, min: number, width: number, height: number, maxLines: number, measure: (t: string, s: number) => number) {
  const tall = (n: number, s: number) => (n - 1) * s * 1.05 + s * (ASCENT + DESCENT);
  for (let s = max; s >= 4; s -= 0.5) {
    const lines = wrap(text, s, width, measure);
    if (lines && lines.length <= maxLines && tall(lines.length, s) <= height) return { size: s, lines };
  }
  return { size: 4, lines: [text] };
}

export function layoutLabel(l: PrintLabel, m: Measure): LabelLayout {
  const inner = W - 2 * PAD;

  // Bottom line: tags sit on the bottom padding.
  const tagTop = H - PAD - LAYOUT.tagH;
  const midTag = (size: number) => tagTop + (LAYOUT.tagH + ASCENT * size) / 2;

  // Item: the quantity box and the product band, above the bottom line (taller on a write-in label).
  const itemTop = tagTop - 4 - (l.writeIn?.length ? LAYOUT.writeH : LAYOUT.itemH);
  const ruleY = itemTop - 4;

  // Top right: the week's invoice number, on its own line, inside the padding.
  const invText = plain(invLabel(l.inv));
  const invSize = LAYOUT.invSize;
  const invW = m.bold(invText, invSize);
  const inv = { text: invText, x: W - PAD - invW, y: PAD + invSize * ASCENT, size: invSize, w: invW };
  const invBottom = inv.y + DESCENT * invSize;
  // Top left: the store's planned pallet ("P3"), or "P___" to write in (Lucas, 11/6/26), large (12/22/26).
  const planned = plain(l.pallet?.trim() ?? "");
  const palletText = planned || "P___";
  const palletSize = planned ? LAYOUT.palletSize : LAYOUT.palletBlankSize;
  const pallet = { text: palletText, x: PAD, y: PAD + palletSize * ASCENT, size: palletSize, w: m.bold(palletText, palletSize) };

  // Destination: "PCC #10 Issaquah", sitting just above the rule: on one line under the pallet number.
  // A long name, or a write-in label's shorter top, has no room there: it goes beside the pallet number, under INV#.
  const destText = plain([l.name, l.location].filter((x) => x.trim()).join(" "));
  const destBottom = ruleY - 3;
  let destX: number = PAD;
  let d = fitLines(destText, LAYOUT.destMax, LAYOUT.destMin, inner, destBottom - (pallet.y + 3), 1, m.bold);
  const beside = d.size < LAYOUT.destUnderMin;
  if (beside) {
    destX = PAD + pallet.w + 10;
    d = fitLines(destText, LAYOUT.destMax, LAYOUT.destMin, W - PAD - destX, destBottom - (invBottom + 2), 2, m.bold);
  }
  const destBase = destBottom - DESCENT * d.size;
  const dest = d.lines.map((text, i) => ({ text, x: destX, y: destBase - (d.lines.length - 1 - i) * d.size * 1.05, size: d.size }));

  // The label number, small in the middle of the bottom line (a freezer label places it after its snowflake mark, below).
  const no = `label ${l.number}`;
  const noSize = 6.5;
  const noW = m.regular(no, noSize);
  const labelNo = { text: no, x: (W - noW) / 2, y: midTag(noSize), size: noSize, w: noW };

  if (l.writeIn?.length) return { dest, ruleY, labelNo, inv, pallet, ...writeInLayout(l.writeIn, itemTop, midTag, inner, m) };

  // Quantity: a big white number, its unit smaller underneath.
  const qtyBox = { x: PAD, y: itemTop, w: LAYOUT.qtyW, h: LAYOUT.itemH };
  const qtyText = plain(l.qty);
  const unitText = plain(l.unit);
  const unitSize = 10;
  const numRoom = qtyBox.h - 8 - (unitText ? unitSize * ASCENT + 5 : 0);
  let numSize = Math.min(36, numRoom / ASCENT);
  const numW = (s: number) => m.bold(qtyText, s);
  if (numW(numSize) > qtyBox.w - 8) numSize = (numSize * (qtyBox.w - 8)) / numW(numSize);
  const blockH = numSize * ASCENT + (unitText ? 5 + unitSize * ASCENT : 0);
  const numBase = qtyBox.y + (qtyBox.h - blockH) / 2 + numSize * ASCENT;
  const qtyLines: TextLine[] = [{ text: qtyText, x: qtyBox.x + (qtyBox.w - numW(numSize)) / 2, y: numBase, size: numSize }];
  if (unitText) {
    const us = Math.min(unitSize, (unitSize * (qtyBox.w - 8)) / m.bold(unitText, unitSize));
    qtyLines.push({ text: unitText, x: qtyBox.x + (qtyBox.w - m.bold(unitText, us)) / 2, y: numBase + 5 + us * ASCENT, size: us });
  }

  // Product: the green band to the right edge, up to two lines, centered.
  const bandX = qtyBox.x + qtyBox.w + LAYOUT.bandGap;
  const band = { x: bandX, y: itemTop, w: W - PAD - bandX, h: LAYOUT.itemH };
  // Taken in pounds: "(120 lb ordered)" smaller under the product (Lucas, 11/7/26).
  const note = l.ordered ? plain(`(${l.ordered})`) : "";
  const noteSize = 8;
  const noteH = note ? 3 + noteSize * ASCENT : 0;
  const p = fitLines(plain(l.product), LAYOUT.productMax, LAYOUT.productMin, band.w - 12, band.h - 8 - noteH, 2, m.bold);
  const pBlock = (p.lines.length - 1) * p.size * 1.05 + p.size * ASCENT + noteH;
  const pFirst = band.y + (band.h - pBlock) / 2 + p.size * ASCENT;
  const productLines = p.lines.map((text, i) => ({ text, x: band.x + 6, y: pFirst + i * p.size * 1.05, size: p.size }));
  const lastBase = pFirst + (p.lines.length - 1) * p.size * 1.05;
  const orderedText: TextLine[] = note ? [{ text: note, x: band.x + 6, y: lastBase + 3 + noteSize * ASCENT, size: noteSize }] : [];

  // Bottom left: the box count, in a red tag only when the order takes more than one box.
  let boxTag: Rect | null = null;
  let boxText: TextLine;
  if (l.boxCount > 1) {
    const t = `BOX ${l.boxNo} OF ${l.boxCount}`;
    boxTag = { x: PAD, y: tagTop, w: m.bold(t, 10) + 14, h: LAYOUT.tagH };
    boxText = { text: t, x: PAD + 7, y: midTag(10), size: 10 };
  } else boxText = { text: `Box ${l.boxNo} of ${l.boxCount}`, x: PAD, y: midTag(9), size: 9 };

  // Bottom right: the box type in an outlined tag.
  const type = plain(l.boxType).toUpperCase();
  const typeW = m.bold(type, 9) + 12;
  // A label never shows a question mark: with no box size worked out, the tag is left off (Lucas, 10/24/26).
  const known = type !== "" && type !== "?";
  const typeTag = known ? { x: W - PAD - typeW, y: tagTop, w: typeW, h: LAYOUT.tagH } : null;
  const typeText = typeTag ? { text: type, x: typeTag.x + 6, y: midTag(9), size: 9 } : null;

  const base = { dest, ruleY, qtyBox, qtyLines, band, productLines, writeBoxes: [], writeText: [], orderedText, blanks: [], boxTag, boxText, boxMore: [], inv, pallet, typeTag, typeText };
  if (!l.fromFreezer) return { ...base, labelNo };

  // Freezer label (12/13/26, Option A): nothing above moves or shrinks.
  // Bottom line, between the box count and the box type: the snowflake and PREVIOUSLY FROZEN, then the label number if it fits.
  const left = (boxTag ? boxTag.x + boxTag.w : boxText.x + m.regular(boxText.text, boxText.size)) + 6;
  const right = (typeTag ? typeTag.x : W - PAD) - 4;
  const word = l.short ? "NOT IN FREEZER" : "PREVIOUSLY FROZEN";
  const r = 7;
  const noText = `label ${l.number}`;
  const markNoW = m.regular(noText, 6.5);
  let size = 10;
  let withNo = true;
  const groupW = (s: number) => 2 * r + 4 + m.bold(word, s);
  while (size > 7.5 && groupW(size) + 6 + markNoW > right - left) size -= 0.5;
  if (groupW(size) + 6 + markNoW > right - left) withNo = false;
  const total = groupW(size) + (withNo ? 6 + markNoW : 0);
  const gx = left + Math.max(0, (right - left - total) / 2);
  const cy = tagTop + LAYOUT.tagH / 2;
  const freezerMark = { cx: gx + r, cy, r, text: { text: word, x: gx + 2 * r + 4, y: midTag(size), size } };
  const freezerNo = withNo ? { text: noText, x: gx + groupW(size) + 6, y: midTag(6.5), size: 6.5, w: markNoW } : null;

  // Top middle, between the pallet and INV#: which box to pull, or Short. Only what's known.
  const pullRaw = plain(l.short ?? l.pull ?? "");
  let pullLine: (TextLine & { bold: boolean }) | undefined;
  let pullMore: TextLine | undefined;
  if (pullRaw) {
    const bold = !!l.short;
    const width = (t: string, s: number) => (bold ? m.bold(t, s) : m.regular(t, s));
    const from = pallet.x + pallet.w + 8;
    const to = inv.x - 8;
    const mid = (t: string, s: number) => from + Math.max(0, (to - from - width(t, s)) / 2);
    // Two lines rather than small print, when the customer is below the pallet number and leaves room.
    const cut = pullRaw.indexOf(" \u00b7 ");
    const two = !beside && cut > 0 && width(pullRaw, 7.5) > to - from;
    const lines = two ? [pullRaw.slice(0, cut), pullRaw.slice(cut + 3)] : [pullRaw];
    let s = 7.5;
    while (s > 5.5 && lines.some((t) => width(t, s) > to - from)) s -= 0.25;
    pullLine = { text: lines[0], x: mid(lines[0], s), y: inv.y, size: s, bold };
    if (two) pullMore = { text: lines[1], x: mid(lines[1], s), y: inv.y + s * 1.2, size: s };
  }
  return { ...base, labelNo: freezerNo, freezerMark, ...(pullLine ? { pullLine } : {}), ...(pullMore ? { pullMore } : {}), edge: { x: 2.5, y: 4, w: 4.5, h: H - 8 } };
}

/**
 * The write-in label (Heart, Liver, Kidney). In place of the quantity and
 * product, a taller green band with a line for each one: its name in white,
 * what was ordered ("ordered 4 pk"), then "Sent:" and a white box to write
 * the count in. Kathy writes what she sends once she knows how many came off
 * the lambs, and it's often not what was ordered (Kathy, 11/11/26; before
 * that, a column for each one ordered with the box under its name). Every
 * one of them is on the label, ordered or not. "Box ___ of ___" at the
 * bottom; no box type.
 */
function writeInLayout(
  items: { name: string; ordered: string }[],
  itemTop: number,
  midTag: (size: number) => number,
  inner: number,
  m: Measure,
) {
  const band = { x: PAD, y: itemTop, w: inner, h: LAYOUT.writeH };
  const padX = 7;
  const padY = 3;
  const n = Math.max(1, items.length);
  const rowH = (band.h - 2 * padY) / n;
  const names = items.map((i) => plain(i.name));
  const ordered = items.map((i) => plain(`ordered ${i.ordered}`));
  const sent = "Sent:";
  const boxW = LAYOUT.writeBoxMaxW;
  const boxH = rowH - 3;
  // One size for every line: the biggest that fits the row's height, and the widest name and amount beside "Sent:" and its box.
  let size: number = Math.min(LAYOUT.writeMax, rowH * 0.68);
  const oSize = (s: number) => Math.max(7, s * 0.68);
  const wide = (s: number) =>
    padX + Math.max(...names.map((t) => m.bold(t, s))) + 8 + Math.max(...ordered.map((t) => m.regular(t, oSize(s)))) + 8 + m.bold(sent, s) + 4 + boxW + padX;
  while (size > LAYOUT.writeMin && wide(size) > band.w) size -= 0.5;
  const nameW = Math.max(...names.map((t) => m.bold(t, size)));
  const boxX = band.x + band.w - padX - boxW;
  const sentX = boxX - 4 - m.bold(sent, size);
  const writeBoxes: Rect[] = [];
  const writeText: TextLine[] = [];
  const orderedText: TextLine[] = [];
  names.forEach((t, i) => {
    const top = band.y + padY + i * rowH;
    const base = top + (rowH + size * ASCENT) / 2;
    writeText.push({ text: t, x: band.x + padX, y: base, size });
    orderedText.push({ text: ordered[i], x: band.x + padX + nameW + 8, y: base, size: oSize(size) });
    writeText.push({ text: sent, x: sentX, y: base, size });
    writeBoxes.push({ x: boxX, y: top + (rowH - boxH) / 2, w: boxW, h: boxH });
  });
  // "Box ___ of ___" on the bottom line.
  const s = 9;
  const y = midTag(s);
  const boxText = { text: "Box", x: PAD, y, size: s };
  let bx = PAD + m.regular("Box ", s);
  const blanks = [{ x: bx, y: y + 1, w: LAYOUT.boxBlankW }];
  bx += LAYOUT.boxBlankW;
  const of = { text: "of", x: bx + m.regular(" ", s), y, size: s };
  bx += m.regular(" of ", s);
  blanks.push({ x: bx, y: y + 1, w: LAYOUT.boxBlankW });
  return {
    qtyBox: null,
    qtyLines: [],
    band,
    productLines: [],
    writeBoxes,
    writeText,
    orderedText,
    blanks,
    boxTag: null,
    boxText,
    boxMore: [of],
    typeTag: null,
    typeText: null,
  };
}

/** A rounded rectangle as an SVG path from its top left corner (pdf-lib draws SVG paths y-down). */
function roundRect(w: number, h: number, r: number): string {
  const k = 0.5523 * r;
  return [
    `M ${r} 0 H ${w - r}`,
    `C ${w - r + k} 0 ${w} ${r - k} ${w} ${r}`,
    `V ${h - r}`,
    `C ${w} ${h - r + k} ${w - r + k} ${h} ${w - r} ${h}`,
    `H ${r}`,
    `C ${r - k} ${h} 0 ${h - r + k} 0 ${h - r}`,
    `V ${r}`,
    `C 0 ${r - k} ${r - k} 0 ${r} 0 Z`,
  ].join(" ");
}

// The green band and its pale text in CMYK, so four-toner printers use these
// toner amounts (#3b5e27, #e4eedc) instead of converting RGB themselves (11/8/26).
const FOREST = cmyk(0.37, 0, 0.59, 0.63);
const PALE = cmyk(0.04, 0, 0.08, 0.07);
const BARN = rgb(0x7a / 255, 0x33 / 255, 0x27 / 255);
/** From freezer boxes (12/11/26): a dark blue, so they stand apart from the green fresh labels. */
const FREEZER_BLUE = rgb(0x1d / 255, 0x4a / 255, 0x72 / 255);
/** The light, icy blue down a freezer label's left edge (12/13/26). */
const ICE = rgb(0x4a / 255, 0x90 / 255, 0xc8 / 255);

/**
 * The snowflake (12/13/26): a dark blue circle with a black rim and six white arms with a V near each tip.
 * Drawn, not a character, so it looks the same on every printer; in black and white it's a dark disc with a white flake.
 * (cx, cy): the center in page points (y up).
 */
export function drawSnowflake(page: PDFPage, cx: number, cy: number, r: number) {
  page.drawCircle({ x: cx, y: cy, size: r, color: FREEZER_BLUE, borderColor: rgb(0, 0, 0), borderWidth: Math.max(0.5, r * 0.08) });
  const white = rgb(1, 1, 1);
  const t = Math.max(0.6, r * 0.13);
  const arm = r * 0.78;
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i + Math.PI / 2;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    page.drawLine({ start: { x: cx, y: cy }, end: { x: cx + dx * arm, y: cy + dy * arm }, thickness: t, color: white });
    // The V: two short strokes out from a point most of the way along, opening toward the tip.
    const bx = cx + dx * arm * 0.55;
    const by = cy + dy * arm * 0.55;
    for (const s of [-1, 1]) {
      const b = a + s * 0.75;
      page.drawLine({ start: { x: bx, y: by }, end: { x: bx + Math.cos(b) * r * 0.32, y: by + Math.sin(b) * r * 0.32 }, thickness: t * 0.85, color: white });
    }
  }
}

function drawLabel(page: PDFPage, box: ReturnType<typeof slotBox>, l: PrintLabel, f: { regular: PDFFont; bold: PDFFont }) {
  const m: Measure = { bold: (t, s) => f.bold.widthOfTextAtSize(t, s), regular: (t, s) => f.regular.widthOfTextAtSize(t, s) };
  const L = layoutLabel(l, m);
  // Layout is y-down from the label's top left; the page is y-up from the bottom left.
  const X = (x: number) => box.x + x;
  const Y = (y: number) => box.y + box.h - y;
  const black = rgb(0, 0, 0);
  const white = rgb(1, 1, 1);
  const text = (t: TextLine, font: PDFFont, color: Color = black) => page.drawText(t.text, { x: X(t.x), y: Y(t.y), size: t.size, font, color });
  const rounded = (r: Rect, radius: number, opts: { color?: Color; borderColor?: Color; borderWidth?: number }) =>
    page.drawSvgPath(roundRect(r.w, r.h, radius), { x: X(r.x), y: Y(r.y), ...opts });

  for (const t of L.dest) text(t, f.bold);
  page.drawLine({ start: { x: X(PAD), y: Y(L.ruleY) }, end: { x: X(W - PAD), y: Y(L.ruleY) }, thickness: 0.6, color: black });

  if (L.qtyBox) rounded(L.qtyBox, LAYOUT.radius, { color: black });
  for (const t of L.qtyLines) text(t, f.bold, white);
  if (L.band) rounded(L.band, LAYOUT.radius, { color: l.fromFreezer ? FREEZER_BLUE : FOREST });
  for (const t of L.productLines) text(t, f.bold, white);
  // Write-in label: white boxes to write in on the green band, the names in white, what was ordered in pale green.
  for (const r of L.writeBoxes) rounded(r, LAYOUT.tagRadius, { color: white });
  for (const t of L.writeText) text(t, f.bold, white);
  for (const t of L.orderedText) text(t, f.regular, PALE);
  for (const b of L.blanks) page.drawLine({ start: { x: X(b.x), y: Y(b.y) }, end: { x: X(b.x + b.w), y: Y(b.y) }, thickness: 1, color: black });
  for (const t of L.boxMore) text(t, f.regular);

  if (L.boxTag) {
    rounded(L.boxTag, LAYOUT.tagRadius, { color: BARN });
    text(L.boxText, f.bold, white);
  } else text(L.boxText, f.regular);
  if (L.labelNo) text(L.labelNo, f.regular, rgb(0.45, 0.45, 0.45));
  if (L.edge) page.drawRectangle({ x: X(L.edge.x), y: Y(L.edge.y + L.edge.h), width: L.edge.w, height: L.edge.h, color: ICE });
  if (L.freezerMark) {
    drawSnowflake(page, X(L.freezerMark.cx), Y(L.freezerMark.cy), L.freezerMark.r);
    text(L.freezerMark.text, f.bold);
  }
  if (L.pullLine) text(L.pullLine, L.pullLine.bold ? f.bold : f.regular);
  if (L.pullMore) text(L.pullMore, L.pullLine?.bold ? f.bold : f.regular);
  text(L.inv, f.bold);
  text(L.pallet, f.bold);
  if (L.typeTag && L.typeText) {
    rounded(L.typeTag, LAYOUT.tagRadius, { borderColor: black, borderWidth: 0.75 });
    text(L.typeText, f.bold);
  }
}

/**
 * The labels as a PDF: US Letter, exact sizes. Continuous from a position on
 * the first sheet (`start`), or, with `sections`, each section on sheets of
 * its own with a heading in the top margin (`start` is then ignored). The
 * sections' counts add up to the labels, in order.
 */
export async function labelsPdf(labels: PrintLabel[], opts: { start?: number; offset?: Offset; sections?: SheetSection[] } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("Box labels (Avery 5963)");
  const fonts = { regular: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
  const pages: PDFPage[] = [];
  const bySection = opts.sections ? placeSections(opts.sections) : null;
  if (bySection && bySection.places.length !== labels.length) throw new Error("Sections don't add up to the labels.");
  const places = bySection ? bySection.places : placeLabels(labels.length, opts.start);
  const pageAt = (n: number) => {
    while (pages.length <= n) pages.push(doc.addPage([PAGE.w, PAGE.h]));
    return pages[n];
  };
  places.forEach(({ page, slot }, i) => drawLabel(pageAt(page), slotBox(slot, opts.offset), labels[i], fonts));
  for (const h of bySection?.headings ?? []) {
    const t = headingLine(h, opts.offset);
    // Freezer pull sheets (12/13/26): the snowflake before the heading.
    const frozen = h.name.startsWith(FROM_FREEZER);
    if (frozen) drawSnowflake(pageAt(h.page), t.x + 5, t.y + 3.4, 5.5);
    pageAt(h.page).drawText(plain(t.text), { x: t.x + (frozen ? 14 : 0), y: t.y, size: t.size, font: fonts.bold, color: rgb(0.3, 0.3, 0.3) });
  }
  if (!pages.length) doc.addPage([PAGE.w, PAGE.h]);
  return doc.save();
}

/** The alignment test: dashed outlines of all ten positions, numbered, to print on plain paper. */
export async function alignmentPdf(offset: Offset = { x: 0, y: 0 }): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("Avery 5963 alignment test");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([PAGE.w, PAGE.h]);
  for (let slot = 1; slot <= PER_SHEET; slot++) {
    const b = slotBox(slot, offset);
    page.drawRectangle({ x: b.x, y: b.y, width: b.w, height: b.h, borderColor: rgb(0, 0, 0), borderWidth: 0.75, borderDashArray: [5, 4] });
    const t = String(slot);
    page.drawText(t, { x: b.x + b.w / 2 - font.widthOfTextAtSize(t, 28) / 2, y: b.y + b.h / 2 - 10, size: 28, font, color: rgb(0.6, 0.6, 0.6) });
  }
  const note = "Hold this over a label sheet against the light: each dashed box should sit on a label. Adjust the offset in My account.";
  page.drawText(note, { x: 0.3 * IN, y: 0.2 * IN, size: 8, font, color: rgb(0.3, 0.3, 0.3) });
  return doc.save();
}

/**
 * "Previously Frozen" labels (Chris, 12/13/26): only those words, large, bold
 * and centered, to stick on freezer boxes or packs. `count` labels from
 * position `start` (1 to 10) on the first sheet, so a part-used sheet can be finished.
 */
/** The Previously Frozen frame: centered 1/8" in from the label's edge, 5 pt wide, rounded. */
export const PF_FRAME = { inset: 9, width: 5, radius: 10 } as const;
/** Width a Previously Frozen label's snowflake and words may take: inside the frame, with padding. */
export const PF_ROOM = 288 - 2 * (9 + 5 / 2 + 10);

export async function previouslyFrozenPdf(count: number, start = 1, offset: Offset = { x: 0, y: 0 }): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("Previously Frozen labels (Avery 5963)");
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages: PDFPage[] = [];
  const lines = ["Previously", "Frozen"];
  // Like the freezer box labels (Lucas, 12/13/26): the snowflake beside the words in black (clear on a
  // black and white printer), centered as a group, in a light blue rounded frame. The frame sits 1/8"
  // in from the die cut, so a sheet that feeds a little off doesn't show it lopsided or clipped.
  const r = 24;
  const gap = 12;
  const room = PF_ROOM - 2 * r - gap;
  const size = Math.min(32, ...lines.map((t) => (32 * room) / bold.widthOfTextAtSize(t, 32)));
  const lead = size * 1.1;
  const textW = Math.max(...lines.map((t) => bold.widthOfTextAtSize(t, size)));
  for (const { page, slot } of placeLabels(Math.max(0, Math.floor(count)), start)) {
    while (pages.length <= page) pages.push(doc.addPage([PAGE.w, PAGE.h]));
    const pg = pages[page];
    const b = slotBox(slot, offset);
    const fx = b.x + PF_FRAME.inset, fy = b.y + PF_FRAME.inset, fw = b.w - 2 * PF_FRAME.inset, fh = b.h - 2 * PF_FRAME.inset, k = PF_FRAME.radius;
    pg.drawSvgPath(`M ${k} 0 H ${fw - k} Q ${fw} 0 ${fw} ${k} V ${fh - k} Q ${fw} ${fh} ${fw - k} ${fh} H ${k} Q 0 ${fh} 0 ${fh - k} V ${k} Q 0 0 ${k} 0 Z`, {
      x: fx,
      y: fy + fh,
      borderColor: ICE,
      borderWidth: PF_FRAME.width,
    });
    const x0 = b.x + (b.w - 2 * r - gap - textW) / 2;
    const cy = b.y + b.h / 2;
    drawSnowflake(pg, x0 + r, cy, r);
    // Two lines: the block's middle at the label's middle.
    const blockTop = cy + (lead + size * ASCENT) / 2;
    const tx = x0 + 2 * r + gap;
    lines.forEach((t, i) => pg.drawText(t, { x: tx + (textW - bold.widthOfTextAtSize(t, size)) / 2, y: blockTop - size * ASCENT - i * lead, size, font: bold, color: rgb(0, 0, 0) }));
  }
  if (!pages.length) doc.addPage([PAGE.w, PAGE.h]);
  return doc.save();
}
