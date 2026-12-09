// Saved copies of a party's or location's shipping documents PDF (12/8/26
// prompt, Part 4; stage D). Saving the PDF counts as sending it: the server
// keeps the file in the private "shipping-docs" bucket and adds a row to
// document_packages. Rows and files are only ever added, never changed.
// Migration: supabase/migrations/20261210000100_document_packages.sql.

import type { SupabaseClient } from "@supabase/supabase-js";
import { nextVersion } from "@/lib/calc/shippingDocs";

export const DOCS_BUCKET = "shipping-docs";

/** shipping: a party's or location's shipping documents. invoices: the invoice PDF for a customer billed (migration 20261210000200). */
export type CopyKind = "shipping" | "invoices";
/** Who a copy is for: a company on a route, or a customer (a location, or a chain billed for its stores). */
export type CopyFor = { kind: "party" | "location"; id: string };

export type SavedCopy = {
  id: string;
  kind: CopyKind;
  week_id: string;
  party_id: string | null;
  customer_id: string | null;
  version: number;
  content_hash: string;
  file_name: string;
  storage_path: string;
  pages: number;
  bytes: number;
  summary: string;
  saved_by_name: string;
  saved_at: string;
};

const COLS = "id, kind, week_id, party_id, customer_id, version, content_hash, file_name, storage_path, pages, bytes, summary, saved_by_name, saved_at";

/** "party:<id>" or "location:<id>", the same key the page and the route use. */
export const copyKey = (c: Pick<SavedCopy, "party_id" | "customer_id">) => (c.party_id ? `party:${c.party_id}` : `location:${c.customer_id}`);

/** The week's saved copies, newest version first, grouped by recipient. */
export async function loadSavedCopies(db: SupabaseClient, week: string, kind: CopyKind = "shipping"): Promise<Map<string, SavedCopy[]>> {
  const { data, error } = await db.from("document_packages").select(COLS).eq("week_id", week).eq("kind", kind).order("version", { ascending: false });
  if (error) throw new Error(error.message);
  const out = new Map<string, SavedCopy[]>();
  for (const c of (data ?? []) as SavedCopy[]) {
    const k = copyKey(c);
    out.set(k, [...(out.get(k) ?? []), c]);
  }
  return out;
}

/** One saved copy, to download again. Row Level Security decides who may. */
export async function loadSavedFile(db: SupabaseClient, id: string): Promise<{ copy: SavedCopy; bytes: Uint8Array }> {
  const { data, error } = await db.from("document_packages").select(COLS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("That saved copy isn't there.");
  const copy = data as SavedCopy;
  const file = await db.storage.from(DOCS_BUCKET).download(copy.storage_path);
  if (file.error || !file.data) throw new Error(file.error?.message ?? "Couldn't read the saved copy.");
  return { copy, bytes: new Uint8Array(await file.data.arrayBuffer()) };
}

/** A fingerprint of every word on every page (not the file bytes, which carry a creation time). */
export async function pagesHash(pages: { doc: string; text: string[] }[]): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(pages)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Which version a save makes for this package, given what's kept. */
export async function versionFor(db: SupabaseClient, week: string, to: CopyFor, hash: string, kind: CopyKind = "shipping") {
  const col = to.kind === "party" ? "party_id" : "customer_id";
  const { data, error } = await db
    .from("document_packages")
    .select("version, content_hash")
    .eq("week_id", week)
    .eq("kind", kind)
    .eq(col, to.id)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return nextVersion(data as { version: number; content_hash: string } | null, hash);
}

/** Keep a new version: the file first, then its row. */
export async function keepCopy(
  db: SupabaseClient,
  a: { week: string; to: CopyFor; kind?: CopyKind; version: number; hash: string; fileName: string; bytes: Uint8Array; pages: number; summary: string; userId: string; userName: string },
): Promise<void> {
  const kind = a.kind ?? "shipping";
  const path = `${a.week}/${kind === "invoices" ? "invoices-" : ""}${a.to.kind}-${a.to.id}/v${a.version}-${a.hash.slice(0, 12)}.pdf`;
  const up = await db.storage.from(DOCS_BUCKET).upload(path, a.bytes, { contentType: "application/pdf", upsert: false });
  if (up.error) throw new Error(`Couldn't keep a copy: ${up.error.message}`);
  const { error } = await db.from("document_packages").insert({
    kind,
    week_id: a.week,
    party_id: a.to.kind === "party" ? a.to.id : null,
    customer_id: a.to.kind === "location" ? a.to.id : null,
    version: a.version,
    content_hash: a.hash,
    file_name: a.fileName,
    storage_path: path,
    pages: a.pages,
    bytes: a.bytes.length,
    summary: a.summary,
    saved_by: a.userId,
    saved_by_name: a.userName,
  });
  if (error) throw new Error(`Couldn't record the save: ${error.message}`);
}
