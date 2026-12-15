"use server";

// Incoming calls: mark a call called back, or undo it. Runs as the signed-in
// person, so the database decides (Call notes at Change; migration
// 20261220000100).

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/current-user";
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
