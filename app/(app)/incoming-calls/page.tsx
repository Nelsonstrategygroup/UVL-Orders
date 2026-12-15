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
  const { data } = ids.length
    ? await db.from("incoming_call_marks").select("id, called_back_at, called_back_by_name").in("id", ids)
    : { data: [] };
  const marks: Record<string, Mark> = {};
  for (const m of data ?? []) marks[m.id as string] = { at: m.called_back_at as string, by: (m.called_back_by_name as string) || "" };
  return <IncomingCallsScreen calls={result.calls} marks={marks} canMark={me.role === "admin" || me.perms.callnotes >= 2} />;
}
