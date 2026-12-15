"use client";

// Sales > Incoming calls (12/15/26, Lucas): calls to the main line, and
// website chats, from the Umpqua Valley Lamb assistant in ElevenLabs. Calls
// that need a reply first, each with a "Called back" button; the rest below.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { needsReply, type IncomingCall } from "@/lib/calls/incoming";
import { formatDateTime } from "@/lib/format";
import { setCalledBack, type MarkResult } from "./actions";

export type Mark = { at: string; by: string };

function CallCard({ c, mark, canMark }: { c: IncomingCall; mark?: Mark; canMark: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<MarkResult | null>(null);
  const who = [c.name, c.business].filter(Boolean).join(", ") || (c.source === "phone" ? "Caller didn't say their name" : "Visitor didn't say their name");
  const toggle = (on: boolean) =>
    start(async () => {
      const r = await setCalledBack(c.id, on);
      setResult(r);
      if (r.ok) router.refresh();
    });
  return (
    <section className="panel mb-3">
      <h3 className="mt-0 mb-0">{who}</h3>
      <p className="muted mt-0 mb-1">
        {formatDateTime(c.at)} · {c.source === "phone" ? "Phone call" : "Website chat"}
        {c.town ? ` · ${c.town}` : ""}
      </p>
      {c.from && (
        <p className="mt-1 mb-0 text-[1.15rem]">
          <a href={`tel:${c.from.replace(/-/g, "")}`}>{c.from}</a>
          {c.callbackNumber && (
            <>
              {" "}· call back on <a href={`tel:${c.callbackNumber.replace(/-/g, "")}`}>{c.callbackNumber}</a>
            </>
          )}
        </p>
      )}
      {!c.from && c.callbackNumber && (
        <p className="mt-1 mb-0 text-[1.15rem]">
          Call back on <a href={`tel:${c.callbackNumber.replace(/-/g, "")}`}>{c.callbackNumber}</a>
        </p>
      )}
      {c.about && <p className="mt-2 mb-0 text-[1.05rem]">{c.about}</p>}
      <p className="small mt-1 mb-0">
        {[c.share && `Asked about a ${c.share.toLowerCase()} lamb.`, c.wantsCallback && "Wants a call back.", c.transferred && "Put through to the staff phone."]
          .filter(Boolean)
          .join(" ")}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {needsReply(c) &&
          (mark ? (
            <>
              <span className="small">
                ✓ Called back{mark.by ? ` by ${mark.by}` : ""}, {formatDateTime(mark.at)}
              </span>
              {canMark && (
                <button type="button" className="btn ghost min-h-[44px] px-4" disabled={pending} onClick={() => toggle(false)}>
                  Undo
                </button>
              )}
            </>
          ) : (
            canMark && (
              <button type="button" className="btn min-h-[52px] px-5 text-[1.05rem]" disabled={pending} onClick={() => toggle(true)}>
                Called back
              </button>
            )
          ))}
        {!c.dropped && (
          <Link className="btn ghost min-h-[52px] px-5 text-[1.05rem]" href={`/incoming-calls/${c.id}`}>
            Show the call
          </Link>
        )}
      </div>
      {result && !result.ok && <p className="note bad mt-2 mb-0">{result.message}</p>}
    </section>
  );
}

export default function IncomingCallsScreen({ calls, marks, canMark }: { calls: IncomingCall[]; marks: Record<string, Mark>; canMark: boolean }) {
  const waiting = calls.filter((c) => needsReply(c) && !marks[c.id]);
  const rest = calls.filter((c) => !(needsReply(c) && !marks[c.id]));
  return (
    <>
      <h2 className="mt-0">Incoming calls</h2>
      <p className="muted mt-0">Calls to the main line, 541-391-5111, and chats on the website, newest first.</p>
      <h3 className="mb-2">Waiting for a call back ({waiting.length})</h3>
      {waiting.length === 0 && <p className="panel empty">Nobody is waiting for a call back.</p>}
      {waiting.map((c) => (
        <CallCard key={c.id} c={c} mark={marks[c.id]} canMark={canMark} />
      ))}
      <h3 className="mt-6 mb-2">Other calls</h3>
      {rest.length === 0 && <p className="panel empty">No other calls yet.</p>}
      {rest.map((c) => (
        <CallCard key={c.id} c={c} mark={marks[c.id]} canMark={canMark} />
      ))}
    </>
  );
}
