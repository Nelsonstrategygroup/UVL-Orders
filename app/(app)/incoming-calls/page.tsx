import { requireArea } from "@/lib/auth/current-user";
import { recentCalls } from "@/lib/calls/elevenlabs";
import { createClient } from "@/lib/supabase/server";
import IncomingCallsScreen, { type Mark } from "./IncomingCallsScreen";

export const metadata = { title: "Incoming calls · Umpqua Valley Lamb" };
export const dynamic = "force-dynamic";

export default async function IncomingCallsPage() {
  const me = await requireArea("callnotes");
  const result = await recentCalls();
  if (!result.ok) {
    return (
      <>
        <h2 className="mt-0">Incoming calls</h2>
        <p className="note bad">{result.message}</p>
      </>
    );
  }
  const db = await createClient();
  const ids = result.calls.map((c) => c.id);
  const [marked, hid, skips] = await Promise.all([
    ids.length ? db.from("incoming_call_marks").select("id, called_back_at, called_back_by_name").in("id", ids) : Promise.resolve({ data: [] }),
    ids.length ? db.from("incoming_call_hidden").select("id, hidden_at, hidden_by_name").in("id", ids) : Promise.resolve({ data: [] }),
    db.from("incoming_call_skip_numbers").select("id, note").order("added_at"),
  ]);
  const marks: Record<string, Mark> = {};
  for (const m of marked.data ?? []) marks[m.id as string] = { at: m.called_back_at as string, by: (m.called_back_by_name as string) || "" };
  const hidden: Record<string, Mark> = {};
  for (const h of hid.data ?? []) hidden[h.id as string] = { at: h.hidden_at as string, by: (h.hidden_by_name as string) || "" };
  const skip = (skips.data ?? []).map((s) => ({ number: s.id as string, note: (s.note as string) || "" }));
  return (
    <IncomingCallsScreen
      calls={result.calls}
      marks={marks}
      hidden={hidden}
      skip={skip}
      canMark={me.role === "admin" || me.perms.callnotes >= 2}
      isAdmin={me.role === "admin"}
    />
  );
}
