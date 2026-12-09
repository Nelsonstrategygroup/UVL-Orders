// One invoice as a PDF page (or pages), as it prints (InvoiceSheet.tsx):
// what shows on screen only (ordered amounts, lines not shipped, "Price
// needed") isn't drawn. A finalized invoice is drawn as issued. Used by the
// shipping documents (lib/pdf/shippingDocs.ts) and the invoice PDFs
// (lib/pdf/invoices.ts).

import type { InvoiceSheetProps } from "@/app/(app)/invoices/InvoiceSheet";
import { invoiceTotals, lbText, paidCents, quantityText } from "../calc/invoice";
import { boxIdOf, boxIdShown } from "../calc/manifest";
import { centsText, priceText, toFixedInt } from "../calc/prices";
import { niceDate, weekName } from "../dates";
import { GREY, IN, PdfWriter } from "./layout";

export const fullDate = (d: string) => `${niceDate(d)}, ${d.slice(0, 4)}`;
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export class InvoiceDrawer {
  constructor(private pdf: PdfWriter) {}

  // -------------------------------------------------------------------------
  // Invoice: as it prints (InvoiceSheet.tsx), with the box detail page when on.
  // -------------------------------------------------------------------------
  invoice(s: InvoiceSheetProps) {
    const p = this.pdf;
    const i = s.invoice;
    const draft = i.status === "draft";
    const mark = draft ? "DRAFT" : i.status === "void" ? "VOID" : null;
    const set = s.settings;
    p.startDoc(`Invoice ${i.number ?? "draft"} · ${s.customerName}`);
    const newPage = () => {
      p.addPage();
      if (mark) p.watermark(mark);
    };
    newPage();

    // Head: the business on the left, INVOICE and its facts on the right.
    const top = p.y;
    let y = top;
    p.text(set?.business_name ?? "", p.left, y, { size: 16, bold: true });
    y += 22;
    for (const l of [...(set?.business_address ?? "").split("\n"), set?.business_phone ?? "", set?.business_email ?? ""].filter((x) => x.trim()))
      y += p.para(l, p.left, y, p.inner / 2, { size: 9.5 });
    const rx = p.left + p.inner * 0.55;
    const rw = p.inner * 0.45;
    p.text(draft ? "DRAFT INVOICE" : "INVOICE", rx, top, { size: 20, bold: true, align: "right", width: rw });
    let fy = top + 30;
    for (const [k, v] of [
      ["Invoice", i.number ?? ""],
      ["Date", fullDate(i.invoice_date)],
      ["Terms", s.terms === 0 ? "Due on receipt" : `Net ${s.terms}`],
      ["Due", fullDate(s.due)],
    ]) {
      p.text(k, rx, fy, { size: 9.5, bold: true, align: "right", width: rw * 0.4 });
      p.text(v, rx + rw * 0.45, fy, { size: 9.5, width: rw * 0.55, align: "right" });
      fy += 13;
    }
    p.y = Math.max(y, fy) + 14;

    // Bill to, and the week packed.
    const at = p.y;
    p.text("Bill to", p.left, at, { size: 9, bold: true, color: GREY });
    let by = at + 12;
    by += p.para(s.customerName, p.left, by, p.inner / 2, { size: 11, bold: true });
    if (s.billTo) by += p.para(s.billTo, p.left, by, p.inner / 2, { size: 9.5 });
    p.text("Packed", rx, at, { size: 9, bold: true, color: GREY, align: "right", width: rw });
    p.text(`Week of ${fullDate(i.week_id)}`, rx, at + 12, { size: 10, align: "right", width: rw });
    p.y = Math.max(by, at + 26) + 12;

    const PER: Record<string, string> = { lb: " / lb", case: " / case", each: " / each" };
    const boxLb = (w: number) => `${w.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} lb`;
    const rows: { cells: (string | string[])[]; bold?: boolean; size?: number }[] = [];
    for (const l of s.lines) {
      // Lines not shipped show on screen only (Lucas, 12/1/26).
      if (l.kind === "shorted") continue;
      const plain = l.kind === "manual" || l.kind === "charge" || l.kind === "freight";
      const desc = [l.description, l.detail ?? "", l.note && !l.discount ? l.note : ""].filter(Boolean);
      const boxList = l.kind === "packed" && !l.countNeeded ? (s.boxWeights.get(l.id) ?? []) : [];
      const sumsUp = Math.abs(boxList.reduce((t, x) => t + x, 0) - Number(l.quantity ?? 0)) < 0.005;
      const list = sumsUp && boxList.length > 1 ? boxList : [];
      const qty = l.countNeeded ? "" : plain ? String(Number(l.quantity)) : quantityText(l.quantity, l.price_unit);
      rows.push({
        cells: [
          desc,
          plain || (l.kind === "inventory" && !l.boxes) ? "" : String(l.boxes ?? ""),
          list.length ? [...list.map(boxLb), `Total ${qty}`] : qty,
          l.price != null ? `${priceText(l.price)}${l.price_unit ? PER[l.price_unit] : ""}` : "",
          l.grossCents != null ? centsText(l.grossCents) : "",
        ],
      });
      if (l.discount != null) {
        const what = l.discount_kind === "percent" ? `Discount ${Number(l.discount)}%` : `Discount ${priceText(l.discount ?? 0)}`;
        rows.push({ cells: [`${what}${l.note ? `: ${l.note}` : ""}`, "", "", "", l.grossCents != null ? `-${centsText(l.discountCents)}` : ""], size: 9 });
      }
    }
    p.table(
      [
        { label: "Product", width: 0.4 },
        { label: "Boxes", width: 0.09, align: "right" },
        { label: "Net weight", width: 0.18, align: "right" },
        { label: "Price", width: 0.16, align: "right" },
        { label: "Amount", width: 0.17, align: "right" },
      ],
      rows,
      { onNew: () => (mark ? p.watermark(mark) : undefined) },
    );

    const t = invoiceTotals(s.lines);
    p.need(0.5 * IN, () => (mark ? p.watermark(mark) : undefined));
    p.y += 4;
    p.rule(p.left, p.y, p.right, 1.25);
    p.y += 6;
    p.text(`${plural(t.boxes, "box", "boxes")}${t.lbThousandths > BigInt(0) ? ` · ${lbText(t.lbThousandths)} lb` : ""}`, p.left, p.y, { size: 11 });
    p.text(`${t.complete ? "Total" : "Total so far"} ${centsText(t.totalCents)}`, p.left, p.y, { size: 13, bold: true, align: "right", width: p.inner });
    p.y += 24;

    const paid = paidCents(i.payments ?? []);
    if (paid > BigInt(0)) {
      for (const pay of i.payments ?? [])
        p.write(`Paid ${fullDate(pay.paid_on)}${pay.reference ? ` (${pay.method === "check" ? "check " : ""}${pay.reference})` : ""}: -${centsText(paidCents([pay]))}`, {
          size: 10,
          align: "right",
          width: p.inner,
        });
      p.write(`Balance due ${centsText(t.totalCents - paid)}`, { size: 11, bold: true, align: "right", width: p.inner, gap: 6 });
    }
    if (i.status === "void") p.write(`Void${i.void_reason ? `: ${i.void_reason}` : ""}. Not to be paid.`, { size: 11, bold: true, gap: 6 });
    if (i.memo) p.write(i.memo, { size: 10, gap: 8 });

    const remit = set?.remit_to?.trim() || [set?.business_name, set?.business_address].filter(Boolean).join("\n");
    p.need(1.1 * IN, () => (mark ? p.watermark(mark) : undefined));
    p.y += 6;
    p.write("Please send payment to", { size: 10, bold: true });
    p.write(remit, { size: 10 });
    p.write("Please write the invoice number on your payment.", { size: 10, gap: 8 });
    if (set?.invoice_note) p.write(set.invoice_note, { size: 9, color: GREY });

    if (s.boxes) this.boxDetail(s);
  }

  private boxDetail(s: InvoiceSheetProps) {
    const p = this.pdf;
    const i = s.invoice;
    const wm = i.status !== "finalized" && i.status !== "sent" ? (i.status === "void" ? "VOID" : "DRAFT") : null;
    p.addPage();
    if (wm) p.watermark(wm);
    p.write(`Box detail${i.number ? ` · ${i.number}` : ""}`, { size: 16, bold: true, gap: 2 });
    p.write(`${s.customerName} · ${weekName(i.week_id)}`, { size: 10, gap: 8 });
    const boxes = s.boxes ?? [];
    const by = new Map<string, typeof boxes>();
    for (const b of boxes) by.set(b.product_id, [...(by.get(b.product_id) ?? []), b]);
    const groups = [...by.entries()].sort(([a], [b]) => s.productName(a).localeCompare(s.productName(b)));
    const lb = (list: typeof boxes) => list.reduce((t, b) => t + toFixedInt(b.weight, 3), BigInt(0));
    const rows: { cells: string[]; bold?: boolean; shade?: boolean }[] = [];
    for (const [pid, list] of groups) {
      rows.push({ cells: [s.productName(pid), "", "", ""], bold: true, shade: true });
      for (const b of [...list].sort((a, c) => boxIdOf(a).localeCompare(boxIdOf(c), undefined, { numeric: true })))
        rows.push({ cells: [boxIdShown(b), b.lot ?? "", b.pack_date ? fullDate(b.pack_date) : "", `${lbText(toFixedInt(b.weight, 3))} lb`] });
      rows.push({ cells: [plural(list.length, "box", "boxes"), "", "", `${lbText(lb(list))} lb`], bold: true });
    }
    p.table(
      [
        { label: "Box", width: 0.35 },
        { label: "Lot", width: 0.2 },
        { label: "Pack date", width: 0.22 },
        { label: "Net weight", width: 0.23, align: "right" },
      ],
      rows,
      { onNew: () => (wm ? p.watermark(wm) : undefined) },
    );
    p.y += 6;
    p.rule(p.left, p.y, p.right, 1.25);
    p.y += 6;
    p.text(plural(boxes.length, "box", "boxes"), p.left, p.y, { size: 11, bold: true });
    p.text(`${lbText(lb(boxes))} lb`, p.left, p.y, { size: 11, bold: true, align: "right", width: p.inner });
    p.y += 16;
  }
}
