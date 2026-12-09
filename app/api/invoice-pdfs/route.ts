// GET /api/invoice-pdfs: the week's invoices as real PDF files (Lucas,
// 12/8/26). One file per customer billed: a chain that pays for its stores
// ("Bills for all locations", as PCC) gets every store's invoice and then a
// summary page; everyone else gets their own. Reads with the person's own
// session, so Row Level Security still applies.
//
//   ?week=2026-12-07&to=<customer id>   one file (Save PDF)
//   ?week=2026-12-07&all=1              Save all PDFs: a ZIP, one PDF per file
//   ?week=2026-12-07&all=1&as=pdf       Print all: every file one after another
//   &inline=1                           open in the browser (to print) instead of downloading
//
// Saving counts as sending (Raven saves, then emails them): when someone who
// can change invoices saves a file (not Print), a copy is kept with who and
// when, as for the shipping documents. Saving again after an invoice changed
// makes a "Revised" version; saving with nothing changed adds nothing.
// A saved copy opens through /api/shipping-docs?saved=<id>.
//
// Nothing here finalizes or changes an invoice: drafts are only brought up to
// date with packing, as the Invoices page does, for those who can change them.

import JSZip from "jszip";
import { sheetFor } from "@/app/(app)/invoices/sheet";
import { getCurrentUser } from "@/lib/auth/current-user";
import { shippingDocsAccess } from "@/lib/auth/roles";
import { invoiceFileName, invoiceFiles } from "@/lib/calc/invoiceFiles";
import { keepCopy, pagesHash, versionFor } from "@/lib/db/documentPackages";
import { loadInvoiceWeek } from "@/lib/db/invoiceWeek";
import { loadCatalog, loadCustomers } from "@/lib/db/load";
import { invoicesPdf } from "@/lib/pdf/invoices";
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
  if (!access.invoices) return text("Only people who can see invoices can open them.", 403);

  const week = url.searchParams.get("week") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) return text("Pick a week.", 400);
  const to = url.searchParams.get("to");
  const all = url.searchParams.get("all") === "1";
  const onePdf = all && url.searchParams.get("as") === "pdf";
  const inline = url.searchParams.get("inline") === "1";
  if (!all && !to) return text("Say which invoices: to or all.", 400);

  const db = await createClient();
  let data, customers, catalog;
  try {
    [data, customers, catalog] = await Promise.all([loadInvoiceWeek(db, week, { sync: access.change }), loadCustomers(db), loadCatalog(db)]);
  } catch (e) {
    return text(e instanceof Error ? `Couldn't load the invoices: ${e.message}` : "Couldn't load the invoices.", 500);
  }
  const inv = data.weekNumber == null ? null : String(data.weekNumber);
  const sheets = new Map(data.invoices.map((i) => [i.id, sheetFor(data, i, customers, catalog)]));
  const files = invoiceFiles(data.invoices, customers.byId);
  const wanted = all ? files : files.filter((f) => f.customerId === to);
  if (!wanted.length) return text(all ? "No invoices this week." : "No invoices for them this week.", 404);

  const headers = (type: string, name: string) => ({
    "Content-Type": type,
    "Content-Disposition": disposition(name, inline && type === "application/pdf"),
    "Cache-Control": "no-store",
  });
  const draw = (name: string, list: typeof wanted) => invoicesPdf(name.replace(/\.pdf$/, ""), list, sheets, { week, inv });

  if (onePdf) {
    const name = `${inv ? `Inv ${inv}` : "Inv"} - Invoices - All - ${week}.pdf`;
    const out = await draw(name, wanted);
    return new Response(out.bytes as unknown as BodyInit, { headers: headers("application/pdf", name) });
  }

  // A save, by someone who can change invoices: keep a copy.
  const keep = access.change && !inline;
  const out: { name: string; bytes: Uint8Array }[] = [];
  for (const f of wanted) {
    let name = invoiceFileName(inv, f, week);
    let pdf = await draw(name, [f]);
    if (keep) {
      try {
        // Fingerprint the first-save drawing, so the word "Revised" in the title isn't itself a change.
        const hash = await pagesHash(pdf.pages);
        const to = { kind: "location" as const, id: f.customerId };
        const v = await versionFor(db, week, to, hash, "invoices");
        if (v.revised) {
          name = invoiceFileName(inv, f, week, true);
          pdf = await draw(name, [f]);
        }
        if (v.isNew) {
          const summary = f.chain ? `${f.invoices.length} invoices and a summary page` : f.invoices.map((i) => `Invoice ${i.number ?? "draft"}`).join(", ");
          await keepCopy(db, { week, to, kind: "invoices", version: v.version, hash, fileName: name, bytes: pdf.bytes, pages: pdf.pages.length, summary, userId: user.id, userName: user.displayName });
        }
      } catch (e) {
        return text(`${f.name}: ${e instanceof Error ? e.message : "Couldn't keep a copy."} Try again.`, 500);
      }
    }
    out.push({ name, bytes: pdf.bytes });
  }
  if (!all) return new Response(out[0].bytes as unknown as BodyInit, { headers: headers("application/pdf", out[0].name) });

  const zip = new JSZip();
  const used = new Set<string>();
  for (const f of out) {
    let name = f.name;
    for (let n = 2; used.has(name); n++) name = f.name.replace(/\.pdf$/, ` (${n}).pdf`);
    used.add(name);
    zip.file(name, f.bytes);
  }
  const body = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  const zipName = `${inv ? `Inv ${inv}` : "Inv"} - Invoices - ${week}.zip`;
  return new Response(body as unknown as BodyInit, { headers: headers("application/zip", zipName) });
}
