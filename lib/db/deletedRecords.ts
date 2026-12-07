// Deleted records and restore (SPEC 19): Delete scan, Undo, and Setup >
// Deleted boxes. Everything goes through the database functions, which save
// the full copy before deleting and put it back exactly.

import type { SupabaseClient } from "@supabase/supabase-js";

export type DeletedRecord = {
  id: string;
  deleted_at: string;
  deleted_by_name: string;
  reason: string | null;
  entity_type: string;
  entity_key: string;
  summary: string;
  restored_at: string | null;
  restored_by_name: string | null;
};

/** Days the app lists; older ones stay in the table and restore from the back end. */
export const DELETED_LIST_DAYS = 30;

/** Delete one box with a full copy first. Returns the deleted record's id (null: the box was already gone). */
export async function deleteBox(
  db: SupabaseClient,
  boxId: string,
  reason: string | null,
): Promise<{ id: string | null; error: string | null }> {
  const { data, error } = await db.rpc("delete_box", { p_box: boxId, p_client_id: null, p_reason: reason });
  return { id: (data as string | null) ?? null, error: error ? error.message : null };
}

/** Put a delete back. Null when done, else the reason in plain words. */
export async function restoreDeleted(db: SupabaseClient, id: string): Promise<string | null> {
  const { error } = await db.rpc("restore_deleted_record", { p_id: id });
  return error ? plainRestoreError(error.message) : null;
}

/** "Can't restore packing_weights row <uuid> (box 2634110123): ..." reads as "Can't restore box 2634110123: ...". */
export function plainRestoreError(m: string): string {
  return m.replace(/packing_weights row [0-9a-f-]{36} \(box (\d+)\)/g, "box $1").replace(/packing_weights row [0-9a-f-]{36}/g, "this box");
}

/** The last 30 days of deleted boxes, newest first (admins only; others get none). */
export async function listDeletedBoxes(db: SupabaseClient, now = new Date()): Promise<DeletedRecord[]> {
  const since = new Date(now.getTime() - DELETED_LIST_DAYS * 86400000).toISOString();
  const { data, error } = await db
    .from("deleted_records")
    .select("id, deleted_at, deleted_by_name, reason, entity_type, entity_key, summary, restored_at, restored_by_name")
    .eq("entity_type", "box")
    .gte("deleted_at", since)
    .order("deleted_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as DeletedRecord[];
}

/** Stamp the week: its pallet paperwork went to print. Never stops printing. */
export async function markPaperworkPrinted(db: SupabaseClient, week: string): Promise<void> {
  try {
    await db.rpc("mark_paperwork_printed", { p_week: week });
  } catch {
    // Printing goes on without the stamp.
  }
}
