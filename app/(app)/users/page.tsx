import { requireAdmin } from "@/lib/auth/current-user";
import { AREAS, isRole, NO_ACCESS, type Area, type Level, type RoleDefaults } from "@/lib/auth/roles";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { numberLockedUntil, LOCK_MS, WINDOW_MS } from "@/lib/voice/lockout";
import UsersScreen, { type PinTry, type UserRow } from "./UsersScreen";

export const metadata = { title: "Users · Umpqua Valley Lamb" };

export default async function UsersPage() {
  const me = await requireAdmin();

  const supabase = await createClient();
  const now = new Date();
  const since = new Date(now.getTime() - 7 * 24 * 3600_000).toISOString();
  const [{ data: profiles, error }, { data: roleRows }, { data: userRows }, { data: voiceRows }, { data: tryRows }, { data: unlockRows }] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, display_name, role, active, last_login_at")
      .order("active", { ascending: false })
      .order("display_name"),
    supabase.from("role_permissions").select("role, area, level"),
    supabase.from("user_permissions").select("user_id, area, level"),
    supabase.rpc("staff_voice_status"),
    supabase
      .from("voice_pin_attempts")
      .select("id, at, caller_number, result, profile_id")
      .gte("at", since)
      .order("at", { ascending: false })
      .limit(200),
    supabase.from("voice_unlocks").select("caller_number, at").gte("at", since),
  ]);

  // Staff phone PINs: set or not (never the PIN), mobile, recent tries and locked numbers.
  const voice = new Map(
    ((voiceRows ?? []) as { profile_id: string; pin_set: boolean; pin_set_at: string | null; mobile: string | null }[]).map((v) => [v.profile_id, v]),
  );
  const names = new Map((profiles ?? []).map((p) => [p.id, p.display_name as string]));
  const tries = (tryRows ?? []) as { id: number; at: string; caller_number: string | null; result: PinTry["result"]; profile_id: string | null }[];
  const lastUnlock = new Map<string, string>();
  for (const u of (unlockRows ?? []) as { caller_number: string; at: string }[]) {
    if (!lastUnlock.has(u.caller_number) || u.at > lastUnlock.get(u.caller_number)!) lastUnlock.set(u.caller_number, u.at);
  }
  const recentFrom = now.getTime() - WINDOW_MS - LOCK_MS;
  const locked: { number: string; until: string }[] = [];
  for (const number of new Set(tries.map((t) => t.caller_number).filter((n): n is string => !!n))) {
    const fails = tries.filter((t) => t.caller_number === number && t.result === "wrong" && new Date(t.at).getTime() >= recentFrom).map((t) => t.at);
    const until = numberLockedUntil(fails, lastUnlock.get(number) ?? null, now);
    if (until) locked.push({ number, until: until.toISOString() });
  }
  const pinTries: PinTry[] = tries.slice(0, 30).map((t) => ({
    id: t.id,
    at: t.at,
    callerNumber: t.caller_number,
    result: t.result,
    who: t.profile_id ? (names.get(t.profile_id) ?? "") : "",
  }));

  // What each role can do by default, and each person's own settings.
  const defaults: RoleDefaults = { office: { ...NO_ACCESS }, packing: { ...NO_ACCESS }, viewer: { ...NO_ACCESS }, billing: { ...NO_ACCESS } };
  for (const r of (roleRows ?? []) as { role: keyof RoleDefaults; area: Area; level: Level }[]) {
    if (defaults[r.role] && (AREAS as readonly string[]).includes(r.area)) defaults[r.role][r.area] = r.level;
  }
  const overrides = new Map<string, Partial<Record<Area, Level>>>();
  for (const r of (userRows ?? []) as { user_id: string; area: Area; level: Level }[]) {
    overrides.set(r.user_id, { ...(overrides.get(r.user_id) ?? {}), [r.area]: r.level });
  }

  // Emails live in Supabase Auth, which only the service role can list.
  const emails = new Map<string, string>();
  const admin = createAdminClient();
  for (let page = 1; page < 50; page++) {
    const { data } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    for (const u of data?.users ?? []) emails.set(u.id, u.email ?? "");
    if (!data || data.users.length < 200) break;
  }

  const users: UserRow[] = (profiles ?? [])
    .filter((p) => isRole(p.role))
    .map((p) => ({
      id: p.id,
      name: p.display_name,
      email: emails.get(p.id) ?? "",
      role: p.role,
      active: p.active,
      lastLoginAt: p.last_login_at,
      overrides: overrides.get(p.id) ?? {},
      pinSetAt: voice.get(p.id)?.pin_set ? (voice.get(p.id)?.pin_set_at ?? null) : null,
      mobile: voice.get(p.id)?.mobile ?? null,
    }));

  return (
    <div className="mx-auto max-w-[720px]">
      <h2 className="mb-1">Users</h2>
      <p className="muted mb-4">Who can log in, and what they can do.</p>
      {error ? (
        <p className="note bad">Could not load users: {error.message}</p>
      ) : (
        <UsersScreen users={users} myId={me.id} defaults={defaults} pinTries={pinTries} locked={locked} />
      )}
    </div>
  );
}
