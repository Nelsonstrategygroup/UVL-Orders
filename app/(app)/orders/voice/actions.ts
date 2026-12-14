"use server";

// Orders > Voice orders: approve, reject, and notes done. Each runs as the
// signed-in person, so the database decides (approve and reject: admins only;
// see migration 20261216000100).

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/current-user";
import { createClient } from "@/lib/supabase/server";

export type VoiceActionResult = { ok: boolean; message: string };

function done(error: { message: string } | null, message: string): VoiceActionResult {
  if (error) return { ok: false, message: error.message };
  revalidatePath("/orders/voice");
  revalidatePath("/week");
  return { ok: true, message };
}

export async function approveDraft(id: string, edited: boolean): Promise<VoiceActionResult> {
  await requireUser();
  const db = await createClient();
  const { error } = await db.rpc("approve_voice_draft", { p_id: id, p_edited: edited });
  return done(error, edited ? "Approved. Make your changes on the order now." : "Approved. It's in the week's orders now.");
}

export async function rejectDraft(id: string, reason: string): Promise<VoiceActionResult> {
  await requireUser();
  const db = await createClient();
  const { error } = await db.rpc("reject_voice_draft", { p_id: id, p_reason: reason.trim() || null });
  return done(error, "Rejected. Nothing in the week changed.");
}

export async function setFlagDone(id: string, isDone: boolean): Promise<VoiceActionResult> {
  await requireUser();
  const db = await createClient();
  const { error } = await db.rpc("set_voice_flag_done", { p_id: id, p_done: isDone });
  return done(error, isDone ? "Marked done." : "Marked not done.");
}
