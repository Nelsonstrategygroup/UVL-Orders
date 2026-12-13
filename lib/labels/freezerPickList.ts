// The Freezer pick list (Lucas, 12/13/26): a plain Letter page to clip to the
// freezer door. Grouped by product, oldest box first, with a box to tick for
// each one pulled: customer, serial, lb, lot, pack date and days in the
// freezer (days only here, never on a label). What isn't in the freezer is
// listed as Short. The week's INV# top right, like the other printouts.

import { byPullOrder, shortDate, shortText, type LinePull, type PullBox } from "@/lib/calc/freezerPull";
import { daysIn } from "@/lib/calc/freezerView";
import { fmt } from "@/lib/calc/num";
import { unitWord } from "@/lib/calc/units";
import { weekName } from "@/lib/dates";
import { invLabel } from "@/lib/weekInv";
import { BLACK, GREY, IN, LIGHT, PdfWriter } from "@/lib/pdf/layout";

export type PickLine = { customer: string; box: PullBox | null; covers: number; short?: string };
export type PickGroup = { productId: string; product: string; unit: string; lbPerUnit?: number | null; lines: PickLine[] };

/**
 * The pick list's groups, from the week's pulls (lib/db/packing.ts freezerPulls):
 * products in their order, boxes oldest first, then any shortfall.
 */
export function pickGroups(
  pulls: Map<string, LinePull>,
  customerOf: (orderId: string) => string,
  products: Map<string, { name: string; unit: string; sort: number; lb_per_unit?: number | null }>,
): PickGroup[] {
  const by = new Map<string, PickGroup>();
  for (const [key, lp] of pulls) {
    const [orderId, productId] = key.split("|");
    const p = products.get(productId);
    const g = by.get(productId) ?? { productId, product: p?.name ?? productId, unit: p?.unit ?? "each", lbPerUnit: p?.lb_per_unit ?? null, lines: [] };
    by.set(productId, g);
    const customer = customerOf(orderId);
    for (const pl of lp.pulls) g.lines.push({ customer, box: pl.box, covers: pl.covers });
    if (lp.short > 0) g.lines.push({ customer, box: null, covers: lp.short, short: shortText(lp.short, g.unit === "each" ? "" : unitWord(g.unit, lp.short)) });
  }
  for (const g of by.values())
    g.lines.sort((a, b) => (a.box && b.box ? byPullOrder(a.box, b.box) : a.box ? -1 : b.box ? 1 : a.customer.localeCompare(b.customer)));
  return [...by.values()]
    .filter((g) => g.lines.length)
    .sort((a, b) => (products.get(a.productId)?.sort ?? 0) - (products.get(b.productId)?.sort ?? 0) || a.product.localeCompare(b.product));
}

/** The pounds to show: the box's weight; for a record of several boxes with no barcode, what this line takes (when its pounds are known). */
function pounds(l: PickLine, unit: string, lbPerUnit?: number | null): string {
  if (!l.box) return "";
  if (!l.box.serial) return unit === "lb" ? fmt(l.covers) : lbPerUnit ? fmt(l.covers * lbPerUnit) : "";
  return l.box.weight_lb == null ? "" : fmt(l.box.weight_lb);
}

const COLS = [
  { label: "", w: 0.32 },
  { label: "Customer", w: 1.9 },
  { label: "Serial", w: 1.15 },
  { label: "Lb", w: 0.6 },
  { label: "Lot", w: 0.9 },
  { label: "Packed", w: 1.0 },
  { label: "Days in freezer", w: 1.63 },
];

export async function freezerPickListPdf(o: { week: string; inv: string | null; today: string; groups: PickGroup[] }): Promise<{ bytes: Uint8Array; pages: string[][] }> {
  const pdf = await PdfWriter.create("Freezer pick list");
  pdf.startDoc(`${invLabel(o.inv)} · Freezer pick list`);
  pdf.addPage();
  const xs = COLS.map((_, i) => pdf.left + COLS.slice(0, i).reduce((s, c) => s + c.w * IN, 0));
  const head = () => {
    pdf.text("Freezer pick list", pdf.left, pdf.y, { size: 18, bold: true });
    pdf.text(invLabel(o.inv), pdf.left, pdf.y + 2, { size: 14, bold: true, align: "right", width: pdf.inner });
    pdf.y += 24;
    pdf.text(`Packing ${weekName(o.week)} · printed ${shortDate(o.today)} · oldest box first. Tick each box as it's pulled.`, pdf.left, pdf.y, { size: 9.5, color: GREY });
    pdf.y += 18;
  };
  const colHead = () => {
    COLS.forEach((c, i) => pdf.text(c.label, xs[i] + 3, pdf.y, { size: 8.5, bold: true, color: GREY }));
    pdf.y += 13;
    pdf.rule(pdf.left, pdf.y, pdf.right, 0.75);
  };
  head();
  if (!o.groups.length) pdf.text("Nothing comes from the freezer this week.", pdf.left, pdf.y + 6, { size: 11 });
  const rowH = 20;
  for (const g of o.groups) {
    pdf.need(22 + 13 + rowH, head);
    pdf.y += 6;
    pdf.text(g.product, pdf.left, pdf.y, { size: 12.5, bold: true });
    pdf.y += 17;
    colHead();
    for (const l of g.lines) {
      pdf.need(rowH, () => {
        head();
        pdf.text(`${g.product} (continued)`, pdf.left, pdf.y, { size: 11, bold: true });
        pdf.y += 15;
        colHead();
      });
      const top = pdf.y + 5;
      pdf.rect(xs[0] + 3, pdf.y + 3.5, 11, 11, { border: BLACK, thickness: 0.9 });
      pdf.text(l.customer, xs[1] + 3, top, { size: 10, bold: true, width: COLS[1].w * IN - 6 });
      if (l.short) pdf.text(l.short, xs[2] + 3, top, { size: 10, bold: true });
      else if (l.box) {
        const cells = [l.box.serial ?? "", pounds(l, g.unit, g.lbPerUnit), l.box.lot ?? "", shortDate(l.box.pack_date) || "not recorded", String(daysIn(l.box.added_on, o.today))];
        cells.forEach((t, i) => pdf.text(t, xs[i + 2] + 3, top, { size: 10, color: t === "not recorded" ? GREY : BLACK }));
      }
      pdf.y += rowH;
      pdf.rule(pdf.left, pdf.y, pdf.right, 0.25, LIGHT);
    }
  }
  const bytes = await pdf.save();
  return { bytes, pages: pdf.pages.map((p) => p.text) };
}
