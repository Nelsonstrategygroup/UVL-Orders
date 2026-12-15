import Link from "next/link";
import { requireArea } from "@/lib/auth/current-user";
import { callDetail } from "@/lib/calls/elevenlabs";
import { formatDateTime } from "@/lib/format";

export const metadata = { title: "Incoming call · Umpqua Valley Lamb" };
export const dynamic = "force-dynamic";

export default async function IncomingCallPage({ params }: { params: Promise<{ id: string }> }) {
  await requireArea("callnotes");
  const { id } = await params;
  const r = await callDetail(id);
  return (
    <>
      <p className="mt-0">
        <Link href="/incoming-calls">← Incoming calls</Link>
      </p>
      {!r.ok ? (
        <p className="note bad">{r.message}</p>
      ) : (
        <>
          <h2 className="mt-0 mb-0">{[r.call.name, r.call.business].filter(Boolean).join(", ") || "Caller didn't say their name"}</h2>
          <p className="muted mt-0">
            {formatDateTime(r.call.at)} · {r.call.source === "phone" ? `Phone call${r.call.from ? ` from ${r.call.from}` : ""}` : "Website chat"} ·{" "}
            {Math.max(1, Math.round(r.call.seconds / 60))} min
          </p>
          {r.call.about && <p className="text-[1.05rem]">{r.call.about}</p>}
          <section className="panel">
            {r.lines.length === 0 && <p className="empty my-0">Nothing was said on this call.</p>}
            {r.lines.map((l, i) => (
              <p key={i} className="my-2 text-[1.05rem]">
                <b>{l.who === "caller" ? (r.call.source === "phone" ? "Caller" : "Visitor") : "Assistant"}:</b> {l.text}
              </p>
            ))}
          </section>
        </>
      )}
    </>
  );
}
