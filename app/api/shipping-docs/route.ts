// GET /api/shipping-docs: the week's shipping documents as real PDF files
// (12/8/26 prompt, stage B). Reads with the person's own session, so Row
// Level Security still applies; the service role key isn't used.
//
//   ?week=2026-12-07&to=party:<id>      one party's package (Save PDF)
//   ?week=2026-12-07&to=location:<id>   one location's package
//   ?week=2026-12-07&doc=<key>          one document (bol:..., co:..., ws:..., labels:..., pl:..., inv:...)
//   ?week=2026-12-07&doc=co:...&as=xlsx a check-off sheet as an Excel file
//   ?week=2026-12-07&all=1              Save all PDFs: a ZIP, one PDF per party and location
//   ?week=2026-12-07&all=1&as=pdf       Print all: every package one after another, in one PDF
//   &inline=1                           open in the browser (to print) instead of downloading
//   &copies=1..4                        pallet label copies (default 2)
//   ?saved=<id>                         a saved copy, as it was kept
//
// Saving counts as sending (Part 4, stage D): when someone who can change
// invoices saves a party's or location's PDF (Save PDF, or Save all PDFs), a
// copy is kept with who and when. Saving again after the pages changed makes
// a new version, named "Revised"; saving with nothing changed adds nothing.
// Print and Print all aren't saves.
//
// Invoices, the only pages with prices, are drawn only for people who can see
// invoices, and only where the rules in lib/calc/shippingDocs.ts put them.
// A finalized invoice is drawn as issued. Nothing here changes a closed week
// or a finalized invoice: drafts are only brought up to date with packing,
// as the Invoices page does, and only for those who can change invoices.

import JSZip from "jszip";
import { sheetFor } from "@/app/(app)/invoices/sheet";
import { getCurrentUser } from "@/lib/auth/current-user";
import { shippingDocsAccess } from "@/lib/auth/roles";
import { docFileName, packageFileName, packageSummary, priceProblems, shippingPackages, weekDocs, type ShipDoc, type ShipPackage } from "@/lib/calc/shippingDocs";
import { checkOffExcelName, checkOffXlsx } from "@/lib/checkOffXlsx";
import { XLSX_TYPE } from "@/lib/xlsx";
import { keepCopy, loadSavedFile, pagesHash, versionFor } from "@/lib/db/documentPackages";
import { loadInvoiceWeek } from "@/lib/db/invoiceWeek";
import { loadCatalog, loadCustomers } from "@/lib/db/load";
import { loadShippingWeek, type ShippingWeek } from "@/lib/db/shippingDocs";
import { docTitle, shippingPdf, type InvoiceSheets } from "@/lib/pdf/shippingDocs";
import { createClient } from "@/lib/supabase/server";

const text = (msg: string, status: number) => new Response(msg, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** A file name in the header: plain ASCII, plus the full name for browsers that read it. */
function disposition(name: string, inline: boolean) {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'");
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const user = await getCurrentUser();
  if (!user) return text("Please log in again.", 401);
  const access = shippingDocsAccess(user.perms);
  if (!access.view) return text("You don't have access to the shipping documents.", 403);

  const savedId = url.searchParams.get("saved");
  if (savedId) {
    // A kept copy can hold invoices (prices): only for those who can see invoices.
    if (!access.invoices) return text("Only people who can see invoices can open a saved copy.", 403);
    try {
      const { copy, bytes } = await loadSavedFile(await createClient(), savedId);
      return new Response(bytes as unknown as BodyInit, {
        headers: { "Content-Type": "application/pdf", "Content-Disposition": disposition(copy.file_name, url.searchParams.get("inline") === "1"), "Cache-Control": "no-store" },
      });
    } catch (e) {
      return text(e instanceof Error ? e.message : "Couldn't open the saved copy.", 404);
    }
  }

  const week = url.searchParams.get("week") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) return text("Pick a week.", 400);

  const to = url.searchParams.get("to");
  const docKey = url.searchParams.get("doc");
  const all = url.searchParams.get("all") === "1";
  const onePdf = all && url.searchParams.get("as") === "pdf";
  const inline = url.searchParams.get("inline") === "1";
  const copies = Math.min(4, Math.max(1, Number(url.searchParams.get("copies")) || 2));

  const db = await createClient();
  let w: ShippingWeek;
  try {
    w = await loadShippingWeek(db, week);
  } catch (e) {
    return text(e instanceof Error ? e.message : "Couldn't load the week.", 500);
  }
  const packages = shippingPackages(w.input);

  // What to make: packages (each its own PDF), or one document.
  let wanted: ShipPackage[] = [];
  let single: ShipDoc | null = null;
  if (all) wanted = packages;
  else if (to) {
    const [kind, id] = to.split(":");
    const pkg = packages.find((p) => p.recipient.kind === kind && p.recipient.id === id);
    if (!pkg) return text("No shipping documents for them this week.", 404);
    wanted = [pkg];
  } else if (docKey) {
    const d = weekDocs(w.input);
    single = [...d.bols, ...d.checkOffs, ...d.summaries, ...d.labels, ...d.lists, ...d.invoices].find((x) => x.key === docKey) ?? null;
    if (!single) return text("That document isn't in this week.", 404);
    if (single.kind === "invoice" && !access.invoices) return text("Only people who can see invoices can open an invoice.", 403);
  } else return text("Say which documents: to, doc or all.", 400);

  // The price rule, checked again on what's about to be drawn.
  const problems = wanted.flatMap(priceProblems);
  if (problems.length) return text(problems.join("\n"), 409);

  // Invoice pages, only when one is needed and the person can see invoices.
  const needInvoices = access.invoices && (single?.kind === "invoice" || wanted.some((p) => p.docs.some((x) => x.kind === "invoice")));
  const sheets: InvoiceSheets = new Map();
  if (needInvoices) {
    try {
      const [data, customers, catalog] = await Promise.all([loadInvoiceWeek(db, week, { sync: access.change }), loadCustomers(db), loadCatalog(db)]);
      for (const inv of data.invoices) sheets.set(inv.id, sheetFor(data, inv, customers, catalog));
    } catch (e) {
      return text(e instanceof Error ? `Couldn't load the invoices: ${e.message}` : "Couldn't load the invoices.", 500);
    }
  }

  const headers = (type: string, name: string) => ({
    "Content-Type": type,
    "Content-Disposition": disposition(name, inline && type === "application/pdf"),
    "Cache-Control": "no-store",
  });

  if (single && url.searchParams.get("as") === "xlsx") {
    if (single.kind !== "check_off") return text("Only the check-off sheet comes as an Excel file.", 400);
    return new Response((await checkOffXlsx(single, w.ctx)) as unknown as BodyInit, { headers: headers(XLSX_TYPE, checkOffExcelName(w.ctx.inv, single)) });
  }
  if (single) {
    const out = await shippingPdf(docTitle(single, w.ctx.inv), [single], w, sheets, { labelCopies: copies });
    return new Response(out.bytes as unknown as BodyInit, { headers: headers("application/pdf", docFileName(w.ctx.inv, single)) });
  }

  if (onePdf) {
    // Print all: each package as it goes out, in order (a store's packing list is in its distributor's and its own).
    const name = `${w.ctx.inv ? `Inv ${w.ctx.inv}` : "Inv"} - Shipping documents - All - ${week}.pdf`;
    const out = await shippingPdf(name.replace(/.pdf$/, ""), wanted.flatMap((p) => p.docs), w, sheets, { labelCopies: copies });
    return new Response(out.bytes as unknown as BodyInit, { headers: headers("application/pdf", name) });
  }

  // A save, by someone who can change invoices: keep a copy (Part 4).
  const keep = access.change && !inline;
  const files: { name: string; bytes: Uint8Array }[] = [];
  for (const p of wanted) {
    let name = packageFileName(w.ctx.inv, p.recipient.name, p.shipDate);
    let out = await shippingPdf(name.replace(/\.pdf$/, ""), p.docs, w, sheets, { labelCopies: copies });
    // A package of nothing but invoices the person can't see: leave it out of the ZIP.
    if (all && out.skipped.length === p.docs.length) continue;
    if (keep) {
      try {
        // Fingerprint the first-save drawing, so the word "Revised" in the title isn't itself a change.
        const hash = await pagesHash(out.pages);
        const v = await versionFor(db, week, p.recipient, hash);
        if (v.revised) {
          name = packageFileName(w.ctx.inv, p.recipient.name, p.shipDate, true);
          out = await shippingPdf(name.replace(/\.pdf$/, ""), p.docs, w, sheets, { labelCopies: copies });
        }
        if (v.isNew) {
          await keepCopy(db, { week, to: p.recipient, version: v.version, hash, fileName: name, bytes: out.bytes, pages: out.pages.length, summary: packageSummary(p.docs), userId: user.id, userName: user.displayName });
        }
      } catch (e) {
        return text(`${p.recipient.name}: ${e instanceof Error ? e.message : "Couldn't keep a copy."} Try again.`, 500);
      }
    }
    files.push({ name, bytes: out.bytes });
  }
  if (!all) return new Response(files[0].bytes as unknown as BodyInit, { headers: headers("application/pdf", files[0].name) });

  const zip = new JSZip();
  const used = new Set<string>();
  for (const f of files) {
    // Two with the same name (two locations called the same): number the second.
    let name = f.name;
    for (let n = 2; used.has(name); n++) name = f.name.replace(/\.pdf$/, ` (${n}).pdf`);
    used.add(name);
    zip.file(name, f.bytes);
  }
  const body = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  const zipName = `${w.ctx.inv ? `Inv ${w.ctx.inv}` : "Inv"} - Shipping documents - ${week}.zip`;
  return new Response(body as unknown as BodyInit, { headers: headers("application/zip", zipName) });
}
