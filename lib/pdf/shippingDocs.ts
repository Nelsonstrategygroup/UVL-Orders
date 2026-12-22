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

import { lbWords } from "../calc/paperwork";
import { sortLegs, type Route } from "../calc/routes";
import { DOC_WORDS, lbNumber, type BolDoc, type PackingListDoc, type PalletLabelsDoc, type RouteStop, type SdContact, type ShipDoc, type WeightSummaryDoc } from "../calc/shippingDocs";
import { longDate, niceDate } from "../dates";
import type { ShippingWeek } from "../db/shippingDocs";
import { BLACK, GREY, hex, IN, WHITE, type PageText, PdfWriter } from "./layout";
import { drawCheckOff } from "./checkOff";
import { InvoiceDrawer } from "./invoice";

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
    else if (doc.kind === "check_off") drawCheckOff(pdf, doc, w.ctx);
    else if (doc.kind === "weight_summary") d.weightSummary(doc);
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

  /**
   * Who a bill of lading is for (Lucas, 12/22/26): the company it goes to, as
   * big as fits across the page, so it can be told from the others across a
   * dock. Under it, its address and contacts beside who it ships from. With no
   * address, lines to write one on.
   */
  private shipTo(toId: string, fromId: string | null) {
    const p = this.pdf;
    const clean = (id: string | null) => this.partyLines(id).map((l) => l.trim()).filter(Boolean);
    const [to = "", ...toRest] = clean(toId);
    const [from = "", ...fromRest] = clean(fromId);
    const fit = (s: string, width: number, most: number, least: number) => {
      let size = most;
      while (size > least && p.width(s, size, true) > width) size--;
      return size;
    };
    p.write("SHIP TO", { size: 13, bold: true, gap: 1 });
    p.write(to, { size: fit(to, p.inner, 48, 30), bold: true, gap: 4 });
    const gap = 0.3 * IN;
    const half = (p.inner - gap) / 2;
    const top = p.y;
    const details = (x: number, y: number, lines: string[]) => {
      for (const l of lines) y += p.para(l, x, y, half, { size: 11 }) + 1;
      if (!lines.length)
        for (let i = 0; i < 2; i++) {
          y += 20;
          p.rule(x, y, x + half, 0.5, GREY);
        }
      return y;
    };
    const left = details(p.left, top, toRest);
    const x = p.left + half + gap;
    p.text("SHIP FROM", x, top, { size: 11, bold: true });
    const y = top + 14 + p.para(from, x, top + 14, half, { size: fit(from, half, 24, 18), bold: true }) + 2;
    p.y = Math.max(left, details(x, y, fromRest)) + 14;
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

    this.shipTo(doc.toPartyId, doc.fromPartyId);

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
  // Weight summary (12/21/26): one chain's cases and weight by pallet and by
  // delivery, on one page. No product, no prices.
  // -------------------------------------------------------------------------
  weightSummary(doc: WeightSummaryDoc) {
    const p = this.pdf;
    const color = this.route(doc.routeId)?.color;
    const title = `${doc.chain} weight summary - ${inv(this.w.ctx.inv)} - ${doc.shipDate}`;
    const head = () => this.band(color, title, "");
    const onNew = () => {
      head();
      this.more(title);
    };
    p.startDoc(title);
    p.addPage();
    head();
    p.write(`Route: ${doc.stops.map((s) => s.name).join(" > ")}`, { size: 10, gap: 8 });
    if (doc.mismatch) p.write(doc.mismatch, { size: 13, bold: true, color: hex("#B00020"), gap: 6 });
    if (doc.missing) p.write(`${plural(doc.missing, "box has", "boxes have")} no weight and ${doc.missing === 1 ? "isn't" : "aren't"} in the pounds.`, { size: 10, bold: true, gap: 6 });

    p.write("By pallet", { size: 12, bold: true, gap: 3 });
    p.table(
      [
        { label: "Pallet", width: 0.24 },
        { label: "No.", width: 0.08 },
        { label: `${doc.chain} stores`, width: 0.4 },
        { label: "Cases", width: 0.1, align: "right" },
        { label: "Weight (lb)", width: 0.18, align: "right" },
      ],
      [
        ...doc.pallets.map((x) => ({
          cells: [
            `${x.name} of ${x.of}`,
            x.tag,
            x.otherCases ? `${x.stores}\nNon-${doc.chain} boxes on this pallet: ${plural(x.otherCases, "case")}, ${lbNumber(x.otherLb)} lb (not included)` : x.stores,
            String(x.cases),
            lbNumber(x.lb),
          ],
        })),
        { cells: ["Total", "", plural(doc.pallets.length, "pallet"), String(doc.palletCases), lbNumber(doc.palletLb)], bold: true, shade: true },
      ],
      { onNew },
    );
    p.y += 14;

    p.write("By delivery", { size: 12, bold: true, gap: 3 });
    const dates = [...new Set(doc.stores.map((s) => s.deliveryDate ?? ""))].sort();
    const row = (s: WeightSummaryDoc["stores"][number]) => ({
      cells: [s.customer, s.storeNumber, s.deliveryDate ? longDate(s.deliveryDate) : "", s.pallets, String(s.cases), lbNumber(s.lb)],
    });
    // Subtotals only when the stores have different delivery dates.
    const rows =
      dates.length < 2
        ? doc.stores.map(row)
        : dates.flatMap((d) => {
            const on = doc.stores.filter((s) => (s.deliveryDate ?? "") === d);
            const lb = on.reduce((t, s) => t + s.lb, 0);
            return [...on.map(row), { cells: [d ? longDate(d) : "No delivery date", "", "", "", String(on.reduce((t, s) => t + s.cases, 0)), lbNumber(lb)], bold: true }];
          });
    p.table(
      [
        { label: "Location", width: 0.31 },
        { label: "Store no.", width: 0.1 },
        { label: "Delivery", width: 0.2 },
        { label: "Pallet", width: 0.13 },
        { label: "Cases", width: 0.09, align: "right" },
        { label: "Weight (lb)", width: 0.17, align: "right" },
      ],
      [...rows, { cells: ["Total", "", plural(doc.stores.length, "store"), "", String(doc.storeCases), lbNumber(doc.storeLb)], bold: true, shade: true }],
      { onNew },
    );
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

  // Invoice: as it prints, with the box detail page when on (lib/pdf/invoice.ts).
  invoice(s: InvoiceSheetProps) {
    new InvoiceDrawer(this.pdf).invoice(s);
  }
}

/** The title inside a PDF, for one document. */
export function docTitle(doc: ShipDoc, invNo: string | null): string {
  const what =
    doc.kind === "bol"
      ? `${DOC_WORDS.bol} ${doc.number}`
      : doc.kind === "check_off"
        ? `${doc.chain} check-off sheet, ${doc.shipDate}`
      : doc.kind === "weight_summary"
        ? `${doc.chain} weight summary, ${doc.shipDate}`
      : doc.kind === "pallet_labels"
        ? `${doc.routeName} ${DOC_WORDS.pallet_labels.toLowerCase()}`
        : doc.kind === "packing_list"
          ? `${DOC_WORDS.packing_list}, ${doc.customer}`
          : `${DOC_WORDS.invoice} ${doc.number ?? "draft"}, ${doc.customer}`;
  return `${inv(invNo)} · ${what}`;
}

