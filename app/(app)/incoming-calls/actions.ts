"use server";

// Incoming calls: mark a call called back, or undo it. Runs as the signed-in
// person, so the database decides (Call notes at Change; migration
// 20261220000100).

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/current-user";
import { phoneDigits } from "@/lib/calls/incoming";
import { createClient } from "@/lib/supabase/server";

export type MarkResult = { ok: boolean; message: string };

export async function setCalledBack(id: string, calledBack: boolean): Promise<MarkResult> {
  const me = await requireUser();
  const db = await createClient();
  const { error } = calledBack
    ? await db.from("incoming_call_marks").insert({ id, called_back_by_name: me.displayName })
    : await db.from("incoming_call_marks").delete().eq("id", id);
  if (error && !/duplicate key/i.test(error.message)) {
    return { ok: false, message: /row-level security|permission/i.test(error.message) ? "Your login can look at calls but not mark them." : error.message };
  }
  revalidatePath("/incoming-calls");
  return { ok: true, message: calledBack ? "Marked called back." : "Marked not called back." };
}

const noRights = (m: string) => /row-level security|permission/i.test(m);

export async function setHidden(id: string, hide: boolean): Promise<MarkResult> {
  const me = await requireUser();
  const db = await createClient();
  const { error } = hide
    ? await db.from("incoming_call_hidden").insert({ id, hidden_by_name: me.displayName })
    : await db.from("incoming_call_hidden").delete().eq("id", id);
  if (error && !/duplicate key/i.test(error.message)) {
    return { ok: false, message: noRights(error.message) ? "Your login can look at calls but not hide them." : error.message };
  }
  revalidatePath("/incoming-calls");
  return { ok: true, message: hide ? "Hidden." : "Showing again." };
}

/** Admins: add or remove a number whose calls are always hidden. */
export async function setSkipNumber(number: string, note: string, add: boolean): Promise<MarkResult> {
  await requireUser();
  const digits = phoneDigits(number);
  if (!digits) return { ok: false, message: "Type a 10-digit phone number, like 541-555-0100." };
  const db = await createClient();
  const { error } = add
    ? await db.from("incoming_call_skip_numbers").upsert({ id: digits, note: note.trim().slice(0, 80) })
    : await db.from("incoming_call_skip_numbers").delete().eq("id", digits);
  if (error) return { ok: false, message: noRights(error.message) ? "Only an admin can change this list." : error.message };
  revalidatePath("/incoming-calls");
  return { ok: true, message: add ? "Added. Calls from that number are hidden." : "Removed. Calls from that number show again." };
}
