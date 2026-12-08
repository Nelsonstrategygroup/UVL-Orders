// The shipping documents as real PDF files (12/8/26 prompt, stage B): bill of
// lading, pallet labels, packing list and invoice, drawn with pdf-lib from
// what lib/calc/shippingDocs.ts works out. One PDF can hold any documents in
// order: a party's package, one document, or a whole week.
//
// Price rule (12/2/26): only the invoice draws a price. The other documents
// are drawn from data that holds none (counts, weights, lots, names).
// The invoice follows the printed invoice (InvoiceSheet.tsx) as it prints:
// what shows on screen only (ordered amounts, lines not shipped, "Price
// needed") isn't drawn. A finalized invoice is drawn as issued.

import type { InvoiceSheetProps } from "@/app/(app)/invoices/InvoiceSheet";
import { invoiceTotals, lbText, paidCents, quantityText } from "../calc/invoice";
import { boxIdOf, boxIdShown } from "../calc/manifest";
import { lbWords } from "../calc/paperwork";
import { centsText, priceText, toFixedInt } from "../calc/prices";
import { sortLegs, type Route } from "../calc/routes";
import { DOC_WORDS, type BolDoc, type PackingListDoc, type PalletLabelsDoc, type RouteStop, type SdContact, type ShipDoc } from "../calc/shippingDocs";
import { longDate, niceDate, weekName } from "../dates";
import type { ShippingWeek } from "../db/shippingDocs";
import { BLACK, GREY, hex, IN, WHITE, type PageText, PdfWriter } from "./layout";

export type InvoiceSheets = Map<string, InvoiceSheetProps>;

export type PdfResult = {
  bytes: Uint8Array;
  /** What each page says, for tests and checks. */
  pages: PageText[];
  /** Documents left out, and why (an invoice the person can't see). */
  skipped: string[];
};

/** Copies of each pallet label: two, one for each side of the pallet (as Reports > Shipping). */
export const LABEL_COPIES = 2;

const contactLine = (c: SdContact) => [c.name, c.phone, c.email].filter(Boolean).join(" · ");
const fullDate = (d: string) => `${niceDate(d)}, ${d.slice(0, 4)}`;
const inv = (n: string | null) => (n ? `Inv ${n}` : "Inv ____");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ROLE: Record<string, string> = { cross_dock: "Cross dock", carrier: "Carrier", distributor: "Distributor" };

/** One PDF holding `docs` in order. */
export async function shippingPdf(
  title: string,
  docs: ShipDoc[],
  w: ShippingWeek,
  sheets: InvoiceSheets,
  opts: { labelCopies?: number } = {},
): Promise<PdfResult> {
  const pdf = await PdfWriter.create(title);
  const skipped: string[] = [];
  const d = new Drawer(pdf, w);
  for (const doc of docs) {
    if (doc.kind === "bol") d.bol(doc);
    else if (doc.kind === "pallet_labels") d.labels(doc, opts.labelCopies ?? LABEL_COPIES);
    else if (doc.kind === "packing_list") d.packingList(doc);
    else {
      const sheet = sheets.get(doc.invoiceId);
      if (!sheet) {
        skipped.push(`${doc.customer}'s invoice`);
        continue;
      }
      d.invoice(sheet);
    }
  }
  if (!pdf.pages.length) {
    // Never an empty file: say why.
    pdf.startDoc(title);
    pdf.addPage();
    pdf.write(title, { size: 14, bold: true, gap: 8 });
    pdf.write(skipped.length ? `Nothing to show: ${skipped.join(", ")} can't be shown to you.` : "No documents yet: nothing is packed for this yet.");
  }
  return { bytes: await pdf.save(), pages: pdf.pages, skipped };
}

class Drawer {
  constructor(
    private pdf: PdfWriter,
    private w: ShippingWeek,
  ) {}

  private party(id: string | null) {
    return id ? this.w.input.parties.get(id) : undefined;
  }
  private route(id: string | null): Route | undefined {
    return id ? this.w.input.routes.find((r) => r.id === id) : undefined;
  }

  /** The colored band across the top: the document's name, and its number or the customer. */
  private band(color: string | null | undefined, left: string, right: string) {
    const p = this.pdf;
    const h = 0.55 * IN;
    p.rect(0, 0, p.w, h + p.margin * 0.4, { fill: hex(color) });
    p.text(left, p.left, p.margin * 0.4 + 0.12 * IN, { size: 20, bold: true, color: WHITE });
    if (right) p.text(right, p.left, p.margin * 0.4 + 0.15 * IN, { size: 16, bold: true, color: WHITE, align: "right", width: p.inner });
    p.y = h + p.margin * 0.4 + 0.2 * IN;
  }

  /** A small heading line on a page a document carries on to. */
  private more(what: string) {
    this.pdf.write(`${what} (continued)`, { size: 9, color: GREY, gap: 4 });
  }

  /** The route in one line, this stop in bold: "Umpqua Valley Lamb > Heritage > Peterson > Plymouth Poultry". */
  private stops(stops: RouteStop[], label = "Route") {
    const p = this.pdf;
    let x = p.left;
    const size = 9.5;
    const put = (s: string, bold = false) => {
      if (x + p.width(s, size, bold) > p.right) {
        p.y += size * 1.3;
        x = p.left;
      }
      p.text(s, x, p.y, { size, bold });
      x += p.width(s, size, bold);
    };
    put(`${label}: `, true);
    put(this.w.ctx.company);
    for (const s of stops) {
      // The spaces around ">" as gaps: a leading space isn't always drawn.
      x += 4;
      put(">");
      x += 4;
      put(s.name, s.here);
    }
    p.y += size * 1.3 + 4;
  }

  /** A block with a heading and lines (an address); a blank one gets lines to write on. */
  private block(x: number, top: number, width: number, head: string, lines: string[], blankLines = 2): number {
    const p = this.pdf;
    p.text(head, x, top, { size: 8.5, bold: true, color: GREY });
    let y = top + 12;
    const filled = lines.map((l) => l.trim()).filter(Boolean);
    for (const l of filled) y += p.para(l, x, y, width, { size: 10, bold: l === filled[0] });
    if (filled.length <= 1)
      for (let i = 0; i < blankLines; i++) {
        y += 16;
        p.rule(x, y, x + width, 0.5, GREY);
        y += 2;
      }
    return y - top;
  }

  private partyLines(id: string | null): string[] {
    if (!id) return [this.w.ctx.company, this.w.ctx.shipFrom, ...this.w.ctx.contacts.map(contactLine)];
    const pt = this.party(id);
    return [pt?.name ?? "Unknown company", pt?.address ?? "", ...(pt?.contacts ?? []).map(contactLine)];
  }

  /** Signature lines across the page. */
  private signatures(labels: string[]) {
    const p = this.pdf;
    p.need(1.1 * IN);
    const gap = 0.25 * IN;
    const w = (p.inner - gap * (labels.length - 1)) / labels.length;
    labels.forEach((l, i) => {
      const x = p.left + i * (w + gap);
      p.text(l, x, p.y, { size: 8.5, bold: true, color: GREY });
      p.rule(x, p.y + 0.45 * IN, x + w, 0.75);
      p.text("Signature", x, p.y + 0.48 * IN, { size: 7.5, color: GREY });
      p.rule(x, p.y + 0.85 * IN, x + w, 0.75);
      p.text("Date", x, p.y + 0.88 * IN, { size: 7.5, color: GREY });
    });
    p.y += 1.1 * IN;
  }

  // -------------------------------------------------------------------------
  // Bill of lading: one route leg. Pallets, stores, cases, weight. No product, no prices.
  // -------------------------------------------------------------------------
  bol(doc: BolDoc) {
    const p = this.pdf;
    const r = this.route(doc.routeId);
    const color = r?.color;
    const head = () => this.band(color, "BILL OF LADING", doc.number);
    p.startDoc(`${inv(this.w.ctx.inv)} · Bill of lading ${doc.number}`);
    p.addPage();
    head();

    const half = (p.inner - 0.3 * IN) / 2;
    const top = p.y;
    const h1 = this.block(p.left, top, half, "SHIP FROM", this.partyLines(doc.fromPartyId));
    const h2 = this.block(p.left + half + 0.3 * IN, top, half, "SHIP TO", this.partyLines(doc.toPartyId));
    p.y = top + Math.max(h1, h2) + 10;

    const legs = r ? sortLegs(r.legs) : [];
    const facts = [
      `Ship date: ${longDate(doc.shipDate)}`,
      inv(this.w.ctx.inv),
      `Packed: week of ${fullDate(this.w.ctx.week)}`,
      `Leg ${doc.legNo}${legs.length ? ` of ${legs.length}` : ""}: ${ROLE[doc.role] ?? doc.role}`,
    ];
    p.write(facts.join("   ·   "), { size: 10, gap: 4 });
    this.stops(doc.stops);
    p.write(`Shipper: ${[this.w.ctx.company, ...this.w.ctx.contacts.map(contactLine)].join(" · ")}`, { size: 9, color: GREY, gap: 8 });

    p.table(
      [
        { label: "Pallet", width: 0.17 },
        { label: "No.", width: 0.08 },
        { label: "Stores", width: 0.45 },
        { label: "Cases", width: 0.1, align: "right" },
        { label: "Weight (lb)", width: 0.2, align: "right" },
      ],
      doc.pallets.map((x) => ({
        cells: [`${x.name} of ${x.of}`, x.tag, x.customers, String(x.cases), lbWords(x.lb).replace(" lb", "")],
      })),
      {
        onNew: () => {
          head();
          this.more(`Bill of lading ${doc.number}`);
        },
      },
    );
    p.y += 8;
    // The totals, notes and signatures stay together on one page.
    p.need(2.75 * IN, () => {
      head();
      this.more(`Bill of lading ${doc.number}`);
    });
    const totals = [`Pallets: ${doc.pallets.length}`, `Cases: ${doc.cases}`, `Weight: ${lbWords(doc.lb)}`];
    p.rect(p.left, p.y, p.inner, 0.4 * IN, { border: BLACK });
    totals.forEach((t, i) => p.text(t, p.left + (i * p.inner) / 3, p.y + 0.13 * IN, { size: 12, bold: true, align: "center", width: p.inner / 3 }));
    p.y += 0.4 * IN + 0.15 * IN;

    p.text("Notes", p.left, p.y, { size: 8.5, bold: true, color: GREY });
    p.rule(p.left, p.y + 0.3 * IN, p.right, 0.5, GREY);
    p.rule(p.left, p.y + 0.55 * IN, p.right, 0.5, GREY);
    p.y += 0.75 * IN;
    this.signatures([
      `Shipped by (${this.party(doc.fromPartyId)?.name ?? this.w.ctx.company})`,
      "Carrier",
      `Received by (${this.party(doc.toPartyId)?.name ?? ""})`,
    ]);
    p.write("Pallets received in good order unless noted above.", { size: 8.5, color: GREY });
  }

  // -------------------------------------------------------------------------
  // Pallet labels: Letter landscape, one per pallet side (as Reports > Shipping).
  // -------------------------------------------------------------------------
  labels(doc: PalletLabelsDoc, copies: number) {
    const p = this.pdf;
    const r = this.route(doc.routeId);
    const color = hex(r?.color);
    const legs = r ? sortLegs(r.legs) : [];
    const dest = this.party(doc.toPartyId)?.name ?? doc.routeName;
    const carriers = legs
      .filter((l) => l.role === "carrier" && l.to_party_id !== doc.toPartyId)
      .map((l) => this.party(l.to_party_id)?.name ?? "")
      .filter(Boolean);
    const contact = this.w.ctx.contacts[0];
    p.startDoc(`${inv(this.w.ctx.inv)} · ${doc.routeName} pallet labels`);
    for (const x of doc.pallets)
      for (let c = 0; c < Math.max(1, copies); c++) {
        p.addPage(true);
        p.rect(0, 0, p.w, 0.3 * IN, { fill: color });
        // Thin at the foot, so the page number stays clear of it.
        p.rect(0, p.h - 0.18 * IN, p.w, 0.18 * IN, { fill: color });
        p.text(this.w.ctx.company, p.left, 0.5 * IN, { size: 14, bold: true });
        p.text(`Ships ${longDate(doc.shipDate)} · ${inv(this.w.ctx.inv)}`, p.left, 0.5 * IN, { size: 14, align: "right", width: p.inner });
        let y = 1.25 * IN;
        if (carriers.length) {
          p.text(carriers.join(", "), p.left, y, { size: 30, bold: true, align: "center", width: p.inner });
          p.text("to", p.left, y + 0.55 * IN, { size: 18, color: GREY, align: "center", width: p.inner });
          y += 0.95 * IN;
        }
        p.text(dest, p.left, y, { size: 60, bold: true, align: "center", width: p.inner, color });
        y += 1.05 * IN;
        const custs = p.wrap(x.customers, p.inner - IN, 20);
        custs.slice(0, 3).forEach((l, i) => p.text(l, p.left, y + i * 26, { size: 20, align: "center", width: p.inner }));
        y = Math.max(y + custs.slice(0, 3).length * 26 + 0.25 * IN, 5.4 * IN);
        const bw = 3.2 * IN;
        const gap = 0.4 * IN;
        const bx = (p.w - 2 * bw - gap) / 2;
        [
          ["PALLET", `${x.n} of ${x.of}`],
          ["CASES", String(x.cases)],
        ].forEach(([k, v], i) => {
          const left = bx + i * (bw + gap);
          p.rect(left, y, bw, 1.35 * IN, { border: BLACK, thickness: 2 });
          p.text(k, left, y + 0.12 * IN, { size: 14, bold: true, color: GREY, align: "center", width: bw });
          p.text(v, left, y + 0.45 * IN, { size: 54, bold: true, align: "center", width: bw });
        });
        const foot = p.h - 0.75 * IN;
        p.text(`${x.tag} · ${lbWords(x.lb)}`, p.left, foot, { size: 13 });
        if (contact) p.text([contact.name, contact.phone].filter(Boolean).join(" · "), p.left, foot, { size: 13, align: "right", width: p.inner });
      }
    if (!doc.pallets.length) {
      p.addPage(true);
      p.write(`${doc.routeName}: no pallets with boxes yet.`, { size: 14 });
    }
  }

  // -------------------------------------------------------------------------
  // Packing list: one location's boxes. No prices.
  // -------------------------------------------------------------------------
  packingList(doc: PackingListDoc) {
    const p = this.pdf;
    const color = this.route(doc.routeId)?.color;
    const head = () => this.band(color, "PACKING LIST", doc.customer);
    p.startDoc(`${inv(this.w.ctx.inv)} · Packing list · ${doc.customer}`);
    p.addPage();
    head();

    const half = (p.inner - 0.3 * IN) / 2;
    const top = p.y;
    const h1 = this.block(p.left, top, half, "SHIP TO", [doc.customer, doc.storeNumber ? `Store number: ${doc.storeNumber}` : ""], 0);
    const h2 = this.block(p.left + half + 0.3 * IN, top, half, "FROM", [this.w.ctx.company, this.w.ctx.shipFrom, ...this.w.ctx.contacts.map(contactLine)], 0);
    p.y = top + Math.max(h1, h2) + 10;

    const facts = [
      inv(this.w.ctx.inv),
      `Ships: ${longDate(doc.shipDate)}`,
      `Delivery: ${doc.deliveryDate ? longDate(doc.deliveryDate) : "____________"}`,
      `Packed: week of ${fullDate(this.w.ctx.week)}`,
    ];
    p.write(facts.join("   ·   "), { size: 10, gap: 4 });
    if (doc.routeId) this.stops(doc.stops.map((s, i, all) => ({ ...s, here: i === all.length - 1 })));
    else p.write("Route: Direct", { size: 9.5, gap: 4 });
    p.y += 4;

    p.table(
      [
        { label: "Product", width: 0.3 },
        { label: "Box ID", width: 0.19 },
        { label: "Lot", width: 0.12 },
        { label: "Pack date", width: 0.13 },
        { label: "Pallet", width: 0.1 },
        { label: "Net weight", width: 0.16, align: "right" },
      ],
      doc.rows.map((x) => ({
        cells: [x.product, x.boxId || "No ID", x.lot, x.packDate ? niceDate(x.packDate) + `, ${x.packDate.slice(0, 4)}` : "", x.pallet, x.lb == null ? "No weight" : lbWords(x.lb)],
      })),
      {
        onNew: () => {
          head();
          this.more(`Packing list for ${doc.customer}`);
        },
      },
    );
    p.y += 8;
    // The total, "Boxes received" and the signature stay together on one page.
    p.need(2.75 * IN, () => {
      head();
      this.more(`Packing list for ${doc.customer}`);
    });
    p.rect(p.left, p.y, p.inner, 0.36 * IN, { border: BLACK });
    p.text(plural(doc.boxes, "box", "boxes"), p.left + 8, p.y + 0.11 * IN, { size: 12, bold: true });
    p.text(`Net weight ${lbWords(doc.lb)}`, p.left, p.y + 0.11 * IN, { size: 12, bold: true, align: "right", width: p.inner - 8 });
    p.y += 0.36 * IN + 0.2 * IN;

    p.text("Boxes received", p.left, p.y, { size: 8.5, bold: true, color: GREY });
    p.rule(p.left, p.y + 0.35 * IN, p.left + 1.4 * IN, 0.75);
    p.y += 0.5 * IN;
    this.signatures(["Received by"]);
  }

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

/** The title inside a PDF, for one document. */
export function docTitle(doc: ShipDoc, invNo: string | null): string {
  const what =
    doc.kind === "bol"
      ? `${DOC_WORDS.bol} ${doc.number}`
      : doc.kind === "pallet_labels"
        ? `${doc.routeName} ${DOC_WORDS.pallet_labels.toLowerCase()}`
        : doc.kind === "packing_list"
          ? `${DOC_WORDS.packing_list}, ${doc.customer}`
          : `${DOC_WORDS.invoice} ${doc.number ?? "draft"}, ${doc.customer}`;
  return `${inv(invNo)} · ${what}`;
}

