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
import { BLACK, GREY, IN, LIGHT, PdfWriter } from "./layout";

/** The brand green, its cream, and the light row shading (12/15/26; as the app's --forest). */
const FOREST = rgb(0x3b / 255, 0x5e / 255, 0x27 / 255);
const CREAM = rgb(0xf7 / 255, 0xf5 / 255, 0xea / 255);
const SHADE = rgb(0.953, 0.953, 0.933);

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

    // The top (12/15/26, as InvoiceSheet.tsx): the UVL mark and our name on the
    // left, the title and the origin line on the right, a green rule under them.
    const title = gift ? (draft ? "DRAFT DONATION RECEIPT" : "DONATION RECEIPT") : draft ? "DRAFT INVOICE" : "INVOICE";
    const top = p.y;
    const r = 18;
    p.page.drawCircle({ x: p.left + r, y: p.h - top - r, size: r, color: FOREST });
    p.text("UVL", p.left, top + r - 5, { size: 11, bold: true, color: CREAM, align: "center", width: 2 * r });
    const bx = p.left + 2 * r + 9;
    p.text(set?.business_name ?? "", bx, top + 5, { size: 15, bold: true });
    const addr = (set?.business_address ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
    const contact = [addr.join(", "), set?.business_phone ?? "", set?.business_email ?? ""].filter(Boolean).join(" · ");
    p.text(contact, bx, top + 23, { size: 8.5, color: GREY });
    const long = gift || draft;
    const tsize = long ? 16 : 22;
    p.text(title, p.left, top + (long ? 2 : 0), { size: tsize, bold: true, color: FOREST, align: "right", width: p.inner });
    let ry = top + tsize + 6;
    if (req.origin_on && req.origin_text) {
      const w = p.width(req.origin_text, 9.5, true) + 20;
      p.rect(p.right - w, ry, w, 15, { fill: req.origin_highlight ? rgb(1, 0.945, 0.46) : undefined, border: BLACK, thickness: 1 });
      p.text(req.origin_text, p.right - w, ry + 3, { size: 9.5, bold: true, align: "center", width: w });
      ry += 15;
    }
    p.y = Math.max(top + 2 * r, ry) + 8;
    p.rule(p.left, p.y, p.right, 2, FOREST);
    p.y += 10;

    if (gift) {
      const words = "DONATION · No charge · Not a sale";
      const w = p.width(words, 11, true) + 24;
      const dx = p.left + (p.inner - w) / 2;
      const h = s.donationNote ? 32 : 19;
      p.rect(dx, p.y, w, h, { border: BLACK, thickness: 1.5 });
      p.text(words, dx, p.y + 4, { size: 11, bold: true, align: "center", width: w });
      if (s.donationNote) p.text(s.donationNote, dx, p.y + 17, { size: 10, align: "center", width: w });
      p.y += h + 10;
    }

    // Bill to and the store on the left, the facts on the right.
    const label = (t: string, x: number, y: number, o: { align?: "right"; width?: number } = {}) =>
      p.text(t.toUpperCase(), x, y, { size: 7, bold: true, color: GREY, ...o });
    const mtop = p.y;
    const lw = p.inner * 0.55;
    let y = mtop;
    label("Bill to", p.left, y);
    y += 10;
    y += p.para(req.bill_to_name || s.customerName, p.left, y, lw, { size: 11, bold: true });
    for (const l of s.billTo ? s.billTo.split("\n") : []) y += p.para(l, p.left, y, lw, { size: 9.5 });
    const store = storeLine(req);
    if (store) {
      y += 4;
      label("Store", p.left, y + 3);
      const sx = p.left + p.width("STORE", 7, true) + 8;
      p.text(store.name, sx, y, { size: 11, bold: true });
      if (store.number) p.text(store.number, sx + p.width(store.name, 11, true) + 14, y, { size: 11, bold: true });
      y += 14;
    }
    const facts: [string, string][] = [
      [gift ? "Receipt no." : "Invoice no.", i.number ?? ""],
      ["Date", shortDate(i.invoice_date)],
      ["Supplier", req.supplier],
      ...(req.vendor_number ? ([["Vendor no.", req.vendor_number]] as [string, string][]) : []),
      ...(s.lots.header ? ([["Lot no.", s.lots.header]] as [string, string][]) : []),
    ];
    const fw = 2.6 * IN;
    const fx = p.right - fw;
    let fy = mtop;
    facts.forEach(([k, v], n) => {
      if (n) p.rule(fx, fy - 2, p.right, 0.5, LIGHT);
      label(k, fx, fy + 2, { align: "right", width: fw * 0.55 });
      p.text(v, fx, fy, { size: 9.5, bold: true, align: "right", width: fw });
      fy += 14;
    });
    p.y = Math.max(y, fy) + 12;

    // Lines: the item name bold, box weights small and grey under it, a lot that
    // differs from the header's in small bold, every other line lightly shaded.
    const codes = req.use_item_codes;
    const PER: Record<string, string> = { lb: " / lb", case: " / case", each: " / each" };
    const cols = [
      ...(codes ? [{ label: "Item #", width: 0.09, align: "left" as const }] : []),
      { label: "Item", width: codes ? 0.38 : 0.47, align: "left" as const },
      { label: "Price", width: 0.15, align: "right" as const },
      { label: "Shipped", width: 0.15, align: "right" as const },
      { label: "Total", width: 0.14, align: "right" as const },
      { label: req.show_cases ? "Cases" : "Boxes", width: 0.09, align: "right" as const },
    ];
    const widths = cols.map((c) => c.width * p.inner);
    const xs = widths.map((_, n) => p.left + widths.slice(0, n).reduce((a, b) => a + b, 0));
    const pad = 4;
    const itemCol = codes ? 1 : 0;
    const head = () => {
      cols.forEach((c, n) => p.text(c.label.toUpperCase(), xs[n] + pad, p.y + 3, { size: 7, bold: true, color: GREY, align: c.align, width: widths[n] - pad * 2 }));
      p.y += 14;
      p.rule(p.left, p.y, p.right, 1.25);
    };
    type Sub = { text: string; bold?: boolean };
    const row = (cells: string[], name: string[], subs: Sub[], shade: boolean, size = 9.5) => {
      const h = name.length * size * 1.2 + subs.length * 9 + pad * 2;
      if (p.y + h > p.bottom) {
        p.addPage();
        wm();
        head();
      }
      if (shade) p.rect(p.left, p.y, p.inner, h, { fill: SHADE });
      cells.forEach((c, n) => {
        if (n === itemCol) {
          name.forEach((l, j) => p.text(l, xs[n] + pad, p.y + pad + j * size * 1.2, { size, bold: true }));
          subs.forEach((u, j) =>
            p.text(u.text, xs[n] + pad, p.y + pad + name.length * size * 1.2 + j * 9, { size: 7.5, bold: u.bold, color: u.bold ? BLACK : GREY }),
          );
        } else p.text(c, xs[n] + pad, p.y + pad, { size, align: cols[n].align, width: widths[n] - pad * 2, color: n === 0 && codes ? GREY : BLACK });
      });
      p.y += h;
      p.rule(p.left, p.y, p.right, 0.5, LIGHT);
    };
    head();
    let alt = false;
    for (const l of s.lines) {
      // Lines not shipped show on screen only (Lucas, 12/1/26).
      if (l.kind === "shorted") continue;
      alt = !alt;
      const it = lineItem(req, l);
      const plain = l.kind === "manual" || l.kind === "charge" || l.kind === "freight";
      const boxList = l.kind === "packed" && !l.countNeeded ? (s.boxWeights.get(l.id) ?? []) : [];
      const sumsUp = Math.abs(boxList.reduce((t, x) => t + x, 0) - Number(l.quantity ?? 0)) < 0.005;
      const weights = sumsUp && l.price_unit !== "case" ? boxList : [];
      const lots = s.lots.byLine.get(l.id) ?? [];
      const iw = widths[itemCol] - pad * 2;
      const subs: Sub[] = [
        ...(weights.length ? p.wrap(weights.map(boxLb).join(", "), iw, 7.5).map((text) => ({ text })) : []),
        ...(lots.length ? p.wrap(`Lot ${lots.join(", ")}`, iw, 7.5, true).map((text) => ({ text, bold: true })) : []),
        ...(l.detail ? p.wrap(l.detail, iw, 7.5).map((text) => ({ text })) : []),
        ...(l.note && !l.discount ? p.wrap(l.note, iw, 7.5).map((text) => ({ text })) : []),
      ];
      const qty = l.countNeeded ? "" : plain ? String(Number(l.quantity)) : quantityText(l.quantity, l.price_unit);
      const cells = [
        ...(codes ? [it.itemNo] : []),
        "",
        l.price != null ? `${priceText(l.price)}${l.price_unit ? PER[l.price_unit] : ""}` : "",
        qty,
        l.grossCents != null ? centsText(l.grossCents) : "",
        plain || (l.kind === "inventory" && !l.boxes) ? "" : String(l.boxes ?? ""),
      ];
      row(cells, p.wrap(it.item, iw, 9.5, true), subs, !alt);
      if (l.discount != null) {
        const what = l.discount_kind === "percent" ? `Discount ${Number(l.discount)}%` : `Discount ${priceText(l.discount ?? 0)}`;
        const d = [...(codes ? [""] : []), "", "", "", l.grossCents != null ? `-${centsText(l.discountCents)}` : "", ""];
        row(d, p.wrap(`${what}${l.note ? `: ${l.note}` : ""}`, iw, 9), [], !alt, 9);
      }
    }

    // Totals together: cases (or boxes) and pounds on the left, the amount due on the right.
    const t = invoiceTotals(s.lines);
    const due = donationDue(t.totalCents, gift);
    p.need((gift ? 1.4 : 1) * IN, wm);
    p.y += 10;
    const stop = p.y;
    const count = (k: string, v: string, x: number) => {
      p.text(k.toUpperCase(), x, stop, { size: 7.5, bold: true, color: GREY });
      p.text(v, x, stop + 11, { size: 13, bold: true });
    };
    count(req.show_cases ? "Total cases" : "Total boxes", String(t.boxes), p.left);
    if (req.show_cases || t.lbThousandths > BigInt(0)) count("Total lbs", lbText(t.lbThousandths), p.left + 1 * IN);
    const dueX = p.right - 3.1 * IN;
    let dy = stop;
    if (gift) {
      for (const [k, v] of [
        [t.complete ? "Value at normal prices" : "Value so far at normal prices", centsText(due.valueCents)],
        [DONATION_LINE, `-${centsText(due.valueCents)}`],
      ]) {
        p.text(k, dueX, dy, { size: 10.5 });
        p.text(v, dueX, dy, { size: 10.5, align: "right", width: p.right - dueX });
        dy += 15;
      }
    }
    p.rule(dueX, dy, p.right, 2);
    p.text(gift ? "AMOUNT DUE" : t.complete ? "TOTAL DUE" : "TOTAL DUE SO FAR", dueX, dy + 8, { size: 11.5, bold: true });
    p.text(centsText(due.dueCents), dueX, dy + 5, { size: 17, bold: true, align: "right", width: p.right - dueX });
    dy += 27;
    p.rule(dueX, dy, p.right, 1);
    p.rule(dueX, dy + 2.5, p.right, 1);
    p.y = Math.max(stop + 28, dy + 2.5) + 12;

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

    // Notes and Received by side by side, then remit-to (when set), the footer note and the terms.
    const gap = 12;
    const boxW = req.received_by ? (p.inner - gap) / 2 : p.inner;
    const memo = i.memo ? p.wrap(i.memo, boxW - 12, 9.5) : [];
    const boxH = Math.max(0.55 * IN, 16 + memo.length * 12 + 6);
    p.need(boxH + 0.7 * IN, wm);
    p.y += 4;
    p.rect(p.left, p.y, boxW, boxH, { border: LIGHT, thickness: 0.75 });
    label("Notes", p.left + 6, p.y + 5);
    memo.forEach((l, n) => p.text(l, p.left + 6, p.y + 16 + n * 12, { size: 9.5 }));
    if (req.received_by) {
      const rx = p.left + boxW + gap;
      p.rect(rx, p.y, boxW, boxH, { border: LIGHT, thickness: 0.75 });
      label("Received by", rx + 6, p.y + 5);
      p.rule(rx + 6, p.y + boxH - 8, rx + boxW - 6, 1);
    }
    p.y += boxH + 10;
    const remit = set?.remit_to?.trim() ?? "";
    if (remit && !gift) {
      p.write("Please send payment to", { size: 10, bold: true });
      p.write(remit, { size: 10, gap: 8 });
    }
    if (set?.invoice_note) p.write(set.invoice_note, { size: 8.5, bold: true, align: "center", width: p.inner });
    p.write(gift ? "No payment is due. This product was donated." : termsLine(s.terms), { size: 8.5, align: "center", width: p.inner });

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
