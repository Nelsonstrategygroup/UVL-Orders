"use client";

// Sales > Incoming calls (12/15/26, Lucas): calls to the main line, and
// website chats, from the Umpqua Valley Lamb assistant in ElevenLabs. Calls
// that need a reply first, each with a "Called back" button; the rest below.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { hiddenWhy, needsReply, phoneText, type IncomingCall } from "@/lib/calls/incoming";
import { formatDateTime } from "@/lib/format";
import { setCalledBack, setHidden, setSkipNumber, type MarkResult } from "./actions";

export type Mark = { at: string; by: string };

function CallCard({ c, mark, canMark, hidden }: { c: IncomingCall; mark?: Mark; canMark: boolean; hidden?: { why: "hidden" | "skip"; mark?: Mark } }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<MarkResult | null>(null);
  const who = [c.name, c.business].filter(Boolean).join(", ") || (c.source === "phone" ? "Caller didn't say their name" : "Visitor didn't say their name");
  const run = (f: () => Promise<MarkResult>) =>
    start(async () => {
      const r = await f();
      setResult(r);
      if (r.ok) router.refresh();
    });
  const toggle = (on: boolean) => run(() => setCalledBack(c.id, on));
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
        {!hidden &&
          needsReply(c) &&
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
        {canMark && !hidden && (
          <button type="button" className="btn ghost min-h-[52px] px-5 text-[1.05rem]" disabled={pending} onClick={() => run(() => setHidden(c.id, true))}>
            Hide
          </button>
        )}
        {hidden?.why === "hidden" && (
          <>
            <span className="small">
              Hidden{hidden.mark?.by ? ` by ${hidden.mark.by}` : ""}
              {hidden.mark?.at ? `, ${formatDateTime(hidden.mark.at)}` : ""}
            </span>
            {canMark && (
              <button type="button" className="btn ghost min-h-[44px] px-4" disabled={pending} onClick={() => run(() => setHidden(c.id, false))}>
                Show again
              </button>
            )}
          </>
        )}
        {hidden?.why === "skip" && <span className="small">Hidden: {c.from} is on the list of numbers to hide.</span>}
      </div>
      {result && !result.ok && <p className="note bad mt-2 mb-0">{result.message}</p>}
    </section>
  );
}

function SkipNumbers({ skip }: { skip: { number: string; note: string }[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<MarkResult | null>(null);
  const [number, setNumber] = useState("");
  const [note, setNote] = useState("");
  const run = (f: () => Promise<MarkResult>, clear = false) =>
    start(async () => {
      const r = await f();
      setResult(r);
      if (r.ok) {
        if (clear) {
          setNumber("");
          setNote("");
        }
        router.refresh();
      }
    });
  return (
    <details className="panel mt-6">
      <summary className="cursor-pointer text-[1.05rem]">Numbers to hide ({skip.length})</summary>
      <p className="small muted">Calls from these numbers never show above, for example staff phones used for testing. Only admins see this list.</p>
      {skip.map((s) => (
        <p key={s.number} className="my-2 flex flex-wrap items-center gap-2">
          <span className="text-[1.05rem]">{phoneText(s.number)}</span>
          {s.note && <span className="muted">{s.note}</span>}
          <button type="button" className="btn ghost min-h-[44px] px-4" disabled={pending} onClick={() => run(() => setSkipNumber(s.number, "", false))}>
            Remove
          </button>
        </p>
      ))}
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div>
          <label className="lbl" htmlFor="skip-number">
            Phone number
          </label>
          <input id="skip-number" className="field" inputMode="tel" value={number} placeholder="541-555-0100" onChange={(e) => setNumber(e.target.value)} />
        </div>
        <div>
          <label className="lbl" htmlFor="skip-note">
            Whose (optional)
          </label>
          <input id="skip-note" className="field" maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <button type="button" className="btn min-h-[48px] px-5" disabled={pending || !number.trim()} onClick={() => run(() => setSkipNumber(number, note, true), true)}>
          Add
        </button>
      </div>
      {result && <p className={`note ${result.ok ? "" : "bad"} mt-2 mb-0`}>{result.message}</p>}
    </details>
  );
}

export default function IncomingCallsScreen({
  calls,
  marks,
  hidden,
  skip,
  canMark,
  isAdmin,
}: {
  calls: IncomingCall[];
  marks: Record<string, Mark>;
  hidden: Record<string, Mark>;
  skip: { number: string; note: string }[];
  canMark: boolean;
  isAdmin: boolean;
}) {
  const hiddenSet = new Set(Object.keys(hidden));
  const skipSet = new Set(skip.map((s) => s.number));
  const why = (c: IncomingCall) => hiddenWhy(c, hiddenSet, skipSet);
  const shown = calls.filter((c) => !why(c));
  const out = calls.filter((c) => why(c));
  const waiting = shown.filter((c) => needsReply(c) && !marks[c.id]);
  const rest = shown.filter((c) => !(needsReply(c) && !marks[c.id]));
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
      <details className="mt-6">
        <summary className="cursor-pointer text-[1.05rem]">Hidden calls ({out.length})</summary>
        <p className="small muted">Tests, wrong numbers and other calls that don&apos;t need anything. Show again puts one back.</p>
        {out.map((c) => (
          <CallCard key={c.id} c={c} mark={marks[c.id]} canMark={canMark} hidden={{ why: why(c)!, mark: hidden[c.id] }} />
        ))}
      </details>
      {isAdmin && <SkipNumbers skip={skip} />}
    </>
  );
}
