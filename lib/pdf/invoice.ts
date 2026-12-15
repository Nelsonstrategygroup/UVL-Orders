// One invoice as a PDF page (or pages), as it prints (InvoiceSheet.tsx):
// what shows on screen only (ordered amounts, lines not shipped, "Price
// needed") isn't drawn. A finalized invoice is drawn as issued. Used by the
// shipping documents (lib/pdf/shippingDocs.ts) and the invoice PDFs
// (lib/pdf/invoices.ts).

import type { InvoiceSheetProps } from "@/app/(app)/invoices/InvoiceSheet";
import { DONATION_LINE, donationDue, invoiceTotals, lbText, paidCents, quantityText } from "../calc/invoice";
import { boxIdOf, boxIdShown } from "../calc/manifest";
import { centsText, priceText, toFixedInt } from "../calc/prices";
import { niceDate, weekName } from "../dates";
import { lineItem, storeLine, termsLine } from "../calc/invoiceRequirements";
import { rgb } from "pdf-lib";
import { BLACK, IN, PdfWriter } from "./layout";

export const fullDate = (d: string) => `${niceDate(d)}, ${d.slice(0, 4)}`;
/** "12/10/26", as on the invoices customers know (12/9/26). */
const shortDate = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}/${d.slice(2, 4)}`;
const boxLb = (w: number) => w.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export class InvoiceDrawer {
  constructor(private pdf: PdfWriter) {}

  // -------------------------------------------------------------------------
  // Invoice: as it prints (InvoiceSheet.tsx), with the box detail page when on.
  // -------------------------------------------------------------------------
  invoice(s: InvoiceSheetProps) {
    const p = this.pdf;
    const i = s.invoice;
    const req = s.requirements;
    const draft = i.status === "draft";
    const mark = draft ? "DRAFT" : i.status === "void" ? "VOID" : null;
    const set = s.settings;
    const wm = () => (mark ? p.watermark(mark) : undefined);
    // A donation (12/14/26): a Donation Receipt, as InvoiceSheet.tsx.
    const gift = !!i.donation;
    p.startDoc(`${gift ? "Donation receipt" : "Invoice"} ${i.number ?? "draft"} · ${s.customerName}`);
    p.addPage();
    wm();

    // INVOICE across the top.
    const title = gift ? (draft ? "DRAFT DONATION RECEIPT" : "DONATION RECEIPT") : draft ? "DRAFT INVOICE" : "INVOICE";
    p.text(title, p.left, p.y, { size: 16, bold: true, align: "center", width: p.inner });
    let top = p.y + 28;
    if (gift) {
      const words = "DONATION · No charge · Not a sale";
      const w = p.width(words, 11, true) + 24;
      const bx = p.left + (p.inner - w) / 2;
      const h = s.donationNote ? 32 : 19;
      p.rect(bx, top - 6, w, h, { border: BLACK, thickness: 1.5 });
      p.text(words, bx, top - 2, { size: 11, bold: true, align: "center", width: w });
      if (s.donationNote) p.text(s.donationNote, bx, top + 11, { size: 10, align: "center", width: w });
      top += h + 6;
    }

    // Left: TO, FROM, STORE. Labels in a column, values beside them.
    const lx = p.left + 0.85 * IN;
    const lw = p.inner * 0.55 - 0.85 * IN;
    let y = top;
    const block = (label: string, first: string, rest: string[]) => {
      p.text(label, p.left, y, { size: 10, bold: true });
      y += p.para(first, lx, y, lw, { size: 10, bold: true });
      for (const l of rest) y += p.para(l, lx, y, lw, { size: 9.5 });
      y += 8;
    };
    block("TO:", req.bill_to_name || s.customerName, s.billTo ? s.billTo.split("\n") : []);
    const addr = (set?.business_address ?? "").split("\n").filter((x) => x.trim());
    block("FROM:", set?.business_name ?? "", [...addr, set?.business_phone ? `Phone: ${set.business_phone}` : "", set?.business_email ?? ""].filter(Boolean));
    const store = storeLine(req);
    if (store) {
      p.text("STORE:", p.left, y, { size: 10, bold: true });
      p.text(store.name, lx, y, { size: 10, bold: true });
      if (store.number) p.text(store.number, lx + Math.max(1.6 * IN, p.width(store.name, 10, true) + 0.4 * IN), y, { size: 10, bold: true });
      y += 20;
    }

    // Right: the origin line (boxed, highlighted if set), then the facts.
    const rx = p.left + p.inner * 0.58;
    const rw = p.inner * 0.42;
    let fy = top;
    if (req.origin_on && req.origin_text) {
      const w = p.width(req.origin_text, 10, true) + 20;
      p.rect(rx + rw - w, fy - 3, w, 17, { fill: req.origin_highlight ? rgb(1, 0.945, 0.46) : undefined, border: BLACK, thickness: 1 });
      p.text(req.origin_text, rx + rw - w, fy + 1, { size: 10, bold: true, align: "center", width: w });
      fy += 26;
    }
    const facts: [string, string][] = [
      [gift ? "RECEIPT NO.:" : "INVOICE NO.:", i.number ?? ""],
      ["DATE:", shortDate(i.invoice_date)],
      ["SUPPLIER:", req.supplier],
      ...(req.vendor_number ? ([["VENDOR NO.:", req.vendor_number]] as [string, string][]) : []),
      ...(s.lots.header ? ([["LOT NO.:", s.lots.header]] as [string, string][]) : []),
    ];
    for (const [k, v] of facts) {
      p.text(k, rx, fy, { size: 9.5, bold: true, align: "right", width: rw * 0.48 });
      p.text(v, rx + rw * 0.52, fy, { size: 9.5, align: "center", width: rw * 0.48 });
      p.rule(rx + rw * 0.52, fy + 12, rx + rw, 0.75);
      fy += 15;
    }
    p.y = Math.max(y, fy) + 12;

    // Lines.
    const codes = req.use_item_codes;
    const PER: Record<string, string> = { lb: " / lb", case: " / case", each: " / each" };
    const rows: { cells: (string | string[])[]; bold?: boolean; size?: number }[] = [];
    for (const l of s.lines) {
      // Lines not shipped show on screen only (Lucas, 12/1/26).
      if (l.kind === "shorted") continue;
      const it = lineItem(req, l);
      const plain = l.kind === "manual" || l.kind === "charge" || l.kind === "freight";
      const boxList = l.kind === "packed" && !l.countNeeded ? (s.boxWeights.get(l.id) ?? []) : [];
      const sumsUp = Math.abs(boxList.reduce((t, x) => t + x, 0) - Number(l.quantity ?? 0)) < 0.005;
      const weights = sumsUp && l.price_unit !== "case" ? boxList : [];
      const lots = s.lots.byLine.get(l.id) ?? [];
      const item = p.wrap(it.item, (codes ? 0.38 : 0.47) * p.inner - 6, 9.5);
      const under = [
        weights.length ? weights.map(boxLb).join(", ") : "",
        lots.length ? `Lot ${lots.join(", ")}` : "",
        l.detail ?? "",
        l.note && !l.discount ? l.note : "",
      ].filter(Boolean);
      const qty = l.countNeeded ? "" : plain ? String(Number(l.quantity)) : quantityText(l.quantity, l.price_unit);
      const cells: (string | string[])[] = [
        [...item, ...under.map((u) => `   ${u}`)],
        l.price != null ? `${priceText(l.price)}${l.price_unit ? PER[l.price_unit] : ""}` : "",
        qty,
        l.grossCents != null ? centsText(l.grossCents) : "",
        plain || (l.kind === "inventory" && !l.boxes) ? "" : String(l.boxes ?? ""),
      ];
      rows.push({ cells: codes ? [it.itemNo, ...cells] : cells });
      if (l.discount != null) {
        const what = l.discount_kind === "percent" ? `Discount ${Number(l.discount)}%` : `Discount ${priceText(l.discount ?? 0)}`;
        const d = [`${what}${l.note ? `: ${l.note}` : ""}`, "", "", l.grossCents != null ? `-${centsText(l.discountCents)}` : "", ""];
        rows.push({ cells: codes ? ["", ...d] : d, size: 9 });
      }
    }
    const cols = [
      ...(codes ? [{ label: "Item #", width: 0.09 }] : []),
      { label: "Item", width: codes ? 0.38 : 0.47 },
      { label: "Price", width: 0.15, align: "right" as const },
      { label: "Shipped", width: 0.15, align: "right" as const },
      { label: "Total", width: 0.14, align: "right" as const },
      { label: req.show_cases ? "Cases" : "Boxes", width: 0.09, align: "right" as const },
    ];
    p.table(cols, rows, { onNew: wm });

    // Totals.
    const t = invoiceTotals(s.lines);
    p.need(1.2 * IN, wm);
    p.y += 10;
    if (req.show_cases) {
      const boxed = (label: string, value: string, x: number) => {
        p.text(label, x, p.y + 3, { size: 14 });
        const bx = x + p.width(label, 14) + 10;
        p.rect(bx, p.y, 1.4 * IN, 21, { border: BLACK, thickness: 1.25 });
        p.text(value, bx, p.y + 4, { size: 13, bold: true, align: "center", width: 1.4 * IN });
      };
      boxed("Total Cases", String(t.boxes), p.left);
      boxed("Total LBS", lbText(t.lbThousandths), p.left + p.inner * 0.5);
      p.y += 34;
    } else {
      p.text(`${plural(t.boxes, "box", "boxes")}${t.lbThousandths > BigInt(0) ? ` · ${lbText(t.lbThousandths)} lb` : ""}`, p.left, p.y, { size: 11, bold: true });
      p.y += 20;
    }
    const dueX = p.left + p.inner * 0.45;
    const due = donationDue(t.totalCents, gift);
    if (gift) {
      for (const [k, v] of [
        [t.complete ? "Value at normal prices" : "Value so far at normal prices", centsText(due.valueCents)],
        [DONATION_LINE, `-${centsText(due.valueCents)}`],
      ]) {
        p.text(k, dueX, p.y, { size: 12 });
        p.text(v, dueX, p.y, { size: 12, align: "right", width: p.right - dueX });
        p.y += 17;
      }
    }
    p.text(gift ? "AMOUNT DUE" : t.complete ? "TOTAL DUE" : "TOTAL DUE SO FAR", dueX, p.y, { size: 14, bold: true });
    p.text(centsText(due.dueCents), dueX, p.y, { size: 14, bold: true, align: "right", width: p.right - dueX });
    p.y += 19;
    p.rule(dueX, p.y, p.right, 1);
    p.rule(dueX, p.y + 2.5, p.right, 1);
    p.y += 14;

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

    // NOTES, Received by, remit-to (when set), the footer note and the terms.
    p.need(1.6 * IN, wm);
    p.text("NOTES:", p.left, p.y, { size: 10, bold: true });
    const notesH = i.memo ? p.para(i.memo, p.left + 0.6 * IN, p.y, p.inner - 0.6 * IN, { size: 10 }) : 12;
    p.y += Math.max(notesH, 12) + 16;
    if (req.received_by) {
      p.text("Received by:", p.left, p.y, { size: 12, bold: true });
      const sx = p.left + p.width("Received by:", 12, true) + 12;
      p.rule(sx, p.y + 14, sx + 3.2 * IN, 1.25);
      p.y += 30;
    }
    const remit = set?.remit_to?.trim() ?? "";
    if (remit && !gift) {
      p.write("Please send payment to", { size: 10, bold: true });
      p.write(remit, { size: 10, gap: 8 });
    }
    if (set?.invoice_note) p.write(set.invoice_note, { size: 9.5, bold: true, align: "center", width: p.inner });
    p.write(gift ? "No payment is due. This product was donated." : termsLine(s.terms), { size: 9.5, align: "center", width: p.inner });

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
