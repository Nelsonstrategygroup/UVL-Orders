"use server";

// Admin-only actions for the Users screen.
// Login accounts (email, password) need the service role key, so those calls
// use the admin client. Profile changes (name, role, on/off) go through the
// admin's own session so the audit log records who made them.

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth/current-user";
import { AREAS, isRole, maxLevel, type Area, type Level } from "@/lib/auth/roles";
import { blockedReason, type UserAction, type UserLite } from "@/lib/auth/userRules";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { cleanPhone, cleanPin, hashPin, pinMatches, pinProblem } from "@/lib/voice/pin";

export type ActionResult = { ok: boolean; message: string };

const MIN_PASSWORD = 8;

function fail(message: string): ActionResult {
  return { ok: false, message };
}

const EMAIL = /^\S+@\S+\.\S+$/;

/** Everyone, fresh from the database, for the safety rules in userRules. */
async function check(
  supabase: Awaited<ReturnType<typeof createClient>>,
  action: UserAction,
  actorId: string,
  userId: string,
  newRole?: string,
): Promise<string | null> {
  const { data, error } = await supabase.from("profiles").select("id, role, active, last_login_at");
  if (error) return `Could not check: ${error.message}`;
  const users: UserLite[] = (data ?? [])
    .filter((p) => isRole(p.role))
    .map((p) => ({ id: p.id, role: p.role, active: p.active, lastLoginAt: p.last_login_at }));
  const target = users.find((u) => u.id === userId);
  if (!target) return "That person isn't in the list any more.";
  return blockedReason(action, target, users, actorId, isRole(newRole) ? newRole : undefined);
}

/** Pass on the database's own "only admin" refusal as it is. */
function saveError(message: string): ActionResult {
  return fail(/only admin/i.test(message) ? message : `Could not save: ${message}`);
}

export async function addUser(_prev: ActionResult | null, formData: FormData): Promise<ActionResult> {
  await requireAdmin();
  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const role = formData.get("role");

  if (!name) return fail("Please enter their name.");
  if (!EMAIL.test(email)) return fail("Please enter a full email address.");
  if (password.length < MIN_PASSWORD) return fail(`The password needs at least ${MIN_PASSWORD} characters.`);
  if (!isRole(role)) return fail("Please choose what they do.");

  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: name },
  });
  if (error || !data.user) {
    const taken = error && /already|registered|exists/i.test(error.message);
    return fail(taken ? "Someone already has that email." : `Could not add them: ${error?.message ?? "unknown error"}`);
  }

  const supabase = await createClient();
  const { error: profileError } = await supabase
    .from("profiles")
    .insert({ id: data.user.id, display_name: name, role });
  if (profileError) {
    await admin.auth.admin.deleteUser(data.user.id);
    return fail(`Could not add them: ${profileError.message}`);
  }

  revalidatePath("/users");
  return { ok: true, message: `${name} can now log in with ${email}.` };
}

export async function renameUser(userId: string, name: string): Promise<ActionResult> {
  await requireAdmin();
  const clean = name.trim();
  if (!clean) return fail("Please enter a name.");
  const supabase = await createClient();
  const { error } = await supabase.from("profiles").update({ display_name: clean }).eq("id", userId);
  if (error) return fail(`Could not save: ${error.message}`);
  revalidatePath("/users");
  return { ok: true, message: "Name saved." };
}

export async function setUserRole(userId: string, role: string): Promise<ActionResult> {
  const me = await requireAdmin();
  if (!isRole(role)) return fail("Please choose a role.");
  const supabase = await createClient();
  const blocked = await check(supabase, "changeRole", me.id, userId, role);
  if (blocked) return fail(blocked);
  const { error } = await supabase.from("profiles").update({ role }).eq("id", userId);
  if (error) return saveError(error.message);
  revalidatePath("/users");
  return { ok: true, message: "Role saved." };
}

export async function setUserActive(userId: string, active: boolean): Promise<ActionResult> {
  const me = await requireAdmin();
  const supabase = await createClient();
  if (!active) {
    const blocked = await check(supabase, "turnOff", me.id, userId);
    if (blocked) return fail(blocked);
  }
  const { error } = await supabase.from("profiles").update({ active }).eq("id", userId);
  if (error) return saveError(error.message);
  revalidatePath("/users");
  return { ok: true, message: active ? "Turned back on. They can log in again." : "Turned off. They are logged out now." };
}

export async function setUserPassword(userId: string, password: string): Promise<ActionResult> {
  await requireAdmin();
  if (password.length < MIN_PASSWORD) return fail(`The password needs at least ${MIN_PASSWORD} characters.`);
  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(userId, { password });
  if (error) return fail(`Could not set the password: ${error.message}`);
  return { ok: true, message: "New password saved. Tell them in person or by phone." };
}

/**
 * Fix the email of someone who has never logged in (a typo when adding them).
 * Their password stays the same.
 */
export async function setUserEmail(userId: string, email: string): Promise<ActionResult> {
  const me = await requireAdmin();
  const clean = email.trim().toLowerCase();
  if (!EMAIL.test(clean)) return fail("Please enter a full email address.");
  const supabase = await createClient();
  const blocked = await check(supabase, "changeEmail", me.id, userId);
  if (blocked) return fail(blocked);
  const admin = createAdminClient();
  const { error } = await admin.auth.admin.updateUserById(userId, { email: clean, email_confirm: true });
  if (error) {
    const taken = /already|registered|exists/i.test(error.message);
    return fail(taken ? "Someone already has that email." : `Could not save: ${error.message}`);
  }
  revalidatePath("/users");
  return { ok: true, message: `Email saved. They log in with ${clean}.` };
}

/**
 * Delete the login of someone who has never logged in: the app's record and
 * the Supabase login account. People who have logged in can only be turned off.
 */
export async function deleteUser(userId: string): Promise<ActionResult> {
  const me = await requireAdmin();
  const supabase = await createClient();
  const blocked = await check(supabase, "delete", me.id, userId);
  if (blocked) return fail(blocked);

  // The profile goes first, through the admin's session, so the audit log
  // records who deleted it. Then the login account.
  const { data: saved, error: readErr } = await supabase
    .from("profiles")
    .select("id, display_name, role, active")
    .eq("id", userId)
    .single();
  if (readErr || !saved) return fail(`Could not delete: ${readErr?.message ?? "not found"}`);
  const { error: delErr } = await supabase.from("profiles").delete().eq("id", userId);
  if (delErr) return saveError(delErr.message);

  const admin = createAdminClient();
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) {
    // Put the profile back so nothing is left half done.
    await supabase.from("profiles").insert(saved);
    return fail(`Could not delete the login: ${error.message}`);
  }
  revalidatePath("/users");
  return { ok: true, message: `Deleted ${saved.display_name || "this login"}.` };
}

const isArea = (v: unknown): v is Area => typeof v === "string" && (AREAS as readonly string[]).includes(v);
const isLevel = (v: unknown): v is Level => v === 0 || v === 1 || v === 2;

/**
 * Change one person's access to one area. null puts them back on their
 * role's default. Admins always have everything, so they have no settings.
 */
export async function setUserPermission(userId: string, area: string, level: number | null): Promise<ActionResult> {
  await requireAdmin();
  if (!isArea(area)) return fail("Unknown area.");
  if (level !== null && !isLevel(level)) return fail("Choose Off, View, or Change.");
  const supabase = await createClient();
  const { error } =
    level === null
      ? await supabase.from("user_permissions").delete().eq("user_id", userId).eq("area", area)
      : await supabase
          .from("user_permissions")
          .upsert({ user_id: userId, area, level: Math.min(level, maxLevel(area)) }, { onConflict: "user_id,area" });
  if (error) return fail(`Could not save: ${error.message}`);
  revalidatePath("/users");
  return { ok: true, message: "Saved. It takes effect the next time they open a screen." };
}

/** Put someone back on exactly their role's defaults. */
export async function resetUserPermissions(userId: string): Promise<ActionResult> {
  await requireAdmin();
  const supabase = await createClient();
  const { error } = await supabase.from("user_permissions").delete().eq("user_id", userId);
  if (error) return fail(`Could not save: ${error.message}`);
  revalidatePath("/users");
  return { ok: true, message: "Back to the role's defaults." };
}

/** Change what a role can do by default. Affects everyone with that role (except their own settings). */
export async function setRoleDefault(role: string, area: string, level: number): Promise<ActionResult> {
  await requireAdmin();
  if (role !== "office" && role !== "packing" && role !== "viewer" && role !== "billing") return fail("Admins always have everything.");
  if (!isArea(area)) return fail("Unknown area.");
  if (!isLevel(level)) return fail("Choose Off, View, or Change.");
  const supabase = await createClient();
  const { error } = await supabase
    .from("role_permissions")
    .upsert({ role, area, level: Math.min(level, maxLevel(area)) }, { onConflict: "role,area" });
  if (error) return fail(`Could not save: ${error.message}`);
  revalidatePath("/users");
  return { ok: true, message: "Saved." };
}

// ---------------------------------------------------------------------------
// Staff phone PINs (voice line). The PIN is checked and hashed here and only
// its hash is stored (voice_set_pin, service role); it is never logged or sent
// back. PINs must differ between active people, because the phone line finds
// the person by PIN alone.
// ---------------------------------------------------------------------------

export async function setUserPin(userId: string, rawPin: string): Promise<ActionResult> {
  const me = await requireAdmin();
  const pin = cleanPin(rawPin);
  const problem = pinProblem(pin);
  if (problem) return fail(problem);

  const admin = createAdminClient();
  const { data: target } = await admin.from("profiles").select("role").eq("id", userId).maybeSingle();
  if (!target) return fail("That person isn't in the list any more.");
  if (target.role === "packing") return fail("Packing logins can't have a phone PIN.");

  const { data: others, error } = await admin.rpc("voice_pin_hashes");
  if (error) return fail(`Could not check the PIN: ${error.message}`);
  for (const o of (others ?? []) as { profile_id: string; pin_hash: string }[]) {
    if (o.profile_id !== userId && (await pinMatches(pin, o.pin_hash))) {
      return fail("Someone else already has that PIN. Choose another.");
    }
  }
  const { error: saveErr } = await admin.rpc("voice_set_pin", { p_user: userId, p_hash: await hashPin(pin), p_by: me.id });
  if (saveErr) return fail(`Could not save: ${saveErr.message}`);
  revalidatePath("/users");
  return { ok: true, message: "Phone PIN saved. Tell them the PIN yourself; it isn't shown again." };
}

export async function removeUserPin(userId: string): Promise<ActionResult> {
  const me = await requireAdmin();
  const { error } = await createAdminClient().rpc("voice_set_pin", { p_user: userId, p_hash: null, p_by: me.id });
  if (error) return fail(`Could not save: ${error.message}`);
  revalidatePath("/users");
  return { ok: true, message: "Phone PIN removed. They can't use the staff phone line until a new one is set." };
}

export async function setUserMobile(userId: string, raw: string): Promise<ActionResult> {
  const me = await requireAdmin();
  const mobile = raw.trim() ? cleanPhone(raw) : "";
  if (raw.trim() && !mobile) return fail("Please enter a 10-digit phone number.");
  const { error } = await createAdminClient().rpc("voice_set_mobile", { p_user: userId, p_mobile: mobile || null, p_by: me.id });
  if (error) return fail(`Could not save: ${error.message}`);
  revalidatePath("/users");
  return {
    ok: true,
    message: mobile ? "Mobile number saved. Their PIN now works only from that phone." : "Mobile number removed.",
  };
}

export async function unlockCallerNumber(raw: string): Promise<ActionResult> {
  await requireAdmin();
  const number = cleanPhone(raw);
  if (!number) return fail("That isn't a 10-digit phone number.");
  const supabase = await createClient();
  const { error } = await supabase.from("voice_unlocks").insert({ caller_number: number });
  if (error) return fail(`Could not unlock: ${error.message}`);
  revalidatePath("/users");
  return { ok: true, message: "Unlocked. That phone can try a PIN again." };
}
