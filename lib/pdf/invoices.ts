// The week's invoices as PDF files (Lucas, 12/8/26): one file per customer
// billed, from lib/calc/invoiceFiles.ts. A chain that pays for its stores
// (PCC) gets every store's invoice and then a summary page: each store, its
// invoice number and total, and the grand total. Totals only: corporate sees
// these numbers for the first time here, so nothing about payments.

import type { InvoiceSheetProps } from "@/app/(app)/invoices/InvoiceSheet";
import { chainSummary, type InvoiceFile } from "../calc/invoiceFiles";
import { centsText } from "../calc/prices";
import { weekName } from "../dates";
import { InvoiceDrawer, plural } from "./invoice";
import { GREY, IN, PdfWriter } from "./layout";
import type { PdfResult } from "./shippingDocs";

/** One file: its invoices in order, then the summary page for a chain. */
export async function invoicesPdf(title: string, files: InvoiceFile[], sheets: Map<string, InvoiceSheetProps>, o: { week: string; inv: string | null }): Promise<PdfResult> {
  const pdf = await PdfWriter.create(title);
  const d = new InvoiceDrawer(pdf);
  const skipped: string[] = [];
  for (const f of files) {
    const mine: InvoiceSheetProps[] = [];
    for (const i of f.invoices) {
      const s = sheets.get(i.id);
      if (!s) {
        skipped.push(`invoice ${i.number ?? i.id}`);
        continue;
      }
      d.invoice(s);
      mine.push(s);
    }
    if (f.chain && mine.length) summaryPage(pdf, f.name, mine, o);
  }
  if (!pdf.pages.length) {
    pdf.startDoc(title);
    pdf.addPage();
    pdf.write(title, { size: 14, bold: true, gap: 8 });
    pdf.write("No invoices this week.");
  }
  return { bytes: await pdf.save(), pages: pdf.pages, skipped };
}

function summaryPage(p: PdfWriter, chain: string, sheets: InvoiceSheetProps[], o: { week: string; inv: string | null }) {
  const s = chainSummary(sheets, chain);
  const set = sheets[0].settings;
  const mark = s.draft ? "DRAFT" : null;
  p.startDoc(`Invoice summary · ${chain}`);
  const newPage = () => {
    p.addPage();
    if (mark) p.watermark(mark);
  };
  newPage();
  const top = p.y;
  p.text(set?.business_name ?? "", p.left, top, { size: 16, bold: true });
  p.text("INVOICE SUMMARY", p.left, top, { size: 18, bold: true, align: "right", width: p.inner });
  let y = top + 22;
  for (const l of [...(set?.business_address ?? "").split("\n"), set?.business_phone ?? "", set?.business_email ?? ""].filter((x) => x.trim()))
    y += p.para(l, p.left, y, p.inner / 2, { size: 9.5 });
  const facts = [o.inv ? `Inv ${o.inv}` : "", weekName(o.week), plural(s.rows.length, "invoice")].filter(Boolean);
  let fy = top + 26;
  for (const f of facts) {
    p.text(f, p.left, fy, { size: 10, align: "right", width: p.inner });
    fy += 14;
  }
  p.y = Math.max(y, fy) + 0.25 * IN;
  p.write(chain, { size: 14, bold: true, gap: 2 });
  p.write(`One invoice for each store is attached. This page lists each store and its invoice total.`, { size: 10, color: GREY, gap: 10 });
  p.table(
    [
      { label: "Store", width: 0.5 },
      { label: "Invoice", width: 0.25 },
      { label: "Total", width: 0.25, align: "right" },
    ],
    s.rows.map((r) => ({ cells: [r.store, r.number || "Draft", `${centsText(r.totalCents)}${r.complete ? "" : " so far"}`], size: 10.5 })),
    { size: 10.5, onNew: () => (mark ? p.watermark(mark) : undefined) },
  );
  p.need(0.6 * IN, () => (mark ? p.watermark(mark) : undefined));
  p.y += 6;
  p.rule(p.left, p.y, p.right, 1.25);
  p.y += 8;
  p.text(`${plural(s.rows.length, "store")}`, p.left, p.y, { size: 13, bold: true });
  p.text(`${s.complete ? "Total" : "Total so far"} ${centsText(s.totalCents)}`, p.left, p.y, { size: 13, bold: true, align: "right", width: p.inner });
  p.y += 20;
  if (!s.complete) p.write("Some lines still need a price, so this total isn't complete.", { size: 10, color: GREY });
}
